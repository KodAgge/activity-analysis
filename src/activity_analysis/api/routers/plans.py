"""The training plans: ``data/plans/`` served read-only.

Every route but ``/api/plans/rules`` and the odds reads only the files
``activity-analysis plan`` wrote and computes nothing. Like the basemap, the
plans are read as files and never through DuckDB, and these routes never write
to them: proposing, accepting and rejecting are done by the CLI and, under
``serve --planner``, by ``routers/planner.py``. The context files a version was
written from are not served.

Two figures are derived. ``expected_prediction`` is each week's stored
``expected_vdot`` inverted to a time at the goal distance, as
``/api/predictions`` inverts the stored series, so the plan's expected trend is
in the same unit as the measured one. ``expected_race_time`` is the version's
estimate made faster by the training rules' typical gain up to race day.
Neither is stored in a plan.

``/api/plans/{goal_id}/odds`` joins the plans to the stored series: a version's
gap on a day, looked up in the errors ``recompute`` stored. ``recompute`` never
reads a plan, so there is no stored place for it; see ``plan/odds.py``.

``/api/plans/rules`` is the one route that reads no store: the training rules
ship with the package.
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from activity_analysis.analysis.consistency import week_end
from activity_analysis.analysis.fitness import time_for_vdot
from activity_analysis.analysis.goal_odds import MIN_RACES_AGAINST_TREND
from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep, PathsDep, TodayDep
from activity_analysis.api.models import (
    ExpectedPredictionPoint,
    ExpectedRaceTime,
    ExpectedRaceTimePoint,
    GoalOdds,
    GoalOddsPoint,
    PlanDetail,
    Plans,
    PlanSummary,
    PlanVersionEntry,
    RacesAgainstTrend,
)
from activity_analysis.plan import odds
from activity_analysis.plan.models import ID_PATTERN, GoalIndex, PlanVersion
from activity_analysis.plan.rules import RuleRegistry, registry
from activity_analysis.plan.store import PlanStore, PlanStoreError

router = APIRouter(tags=["plans"])

_GOAL_ID = re.compile(ID_PATTERN)


def _expected_prediction(plan: PlanVersion) -> list[ExpectedPredictionPoint]:
    """One point per week with an ``expected_vdot``, dated its last day or the race."""
    return [
        ExpectedPredictionPoint(
            local_date=min(week.start_date + timedelta(days=6), plan.goal.race_date),
            time_s=time_for_vdot(plan.goal.distance_m, week.expected_vdot),
        )
        for week in plan.weeks
        if week.expected_vdot is not None
    ]


def _expected_race_time(plan: PlanVersion) -> ExpectedRaceTime:
    """The version's estimate, faster by race day by what studies found training to give.

    The ``improvement`` rule's gain is what blocks of ``study_weeks_min`` weeks
    or more gave, so a race nearer than that gets its share of it, and one
    further off gets no more. The slow edge is no gain at all.
    ``docs/reference/math/predictions.md``, "The expected race time", has why.
    """
    race = plan.goal.race_date
    estimate = plan.assessment.estimate_s
    # The day it was written where the athlete is, as the server's today is.
    written = plan.provenance.created_at.astimezone().date()
    if written >= race:
        return ExpectedRaceTime(points=[], missing="written_after_race")
    # Only the rules a plan names say that it was written for a new runner.
    named = {
        *plan.assessment.rules,
        *(r for w in plan.weeks for r in w.rules),
        *(r for w in plan.weeks for s in w.sessions for r in s.rules),
    }
    if "newcomer" in named:
        return ExpectedRaceTime(points=[], missing="newcomer")
    if estimate is None:
        return ExpectedRaceTime(points=[], missing="no_estimate")

    def rule(name: str) -> float:
        return registry().value("improvement", name)

    share = min(1.0, (race - written).days / (rule("study_weeks_min") * 7))
    typical, most = (rule(name) / 100 * share for name in ("typical_pct", "outer_pct"))
    return ExpectedRaceTime(
        points=[
            ExpectedRaceTimePoint(
                local_date=written, time_s=estimate, low_s=estimate, high_s=estimate
            ),
            ExpectedRaceTimePoint(
                local_date=race,
                time_s=estimate * (1 - typical),
                low_s=estimate * (1 - most),
                high_s=estimate,
            ),
        ],
        missing=None,
    )


def _unreadable(error: PlanStoreError) -> HTTPException:
    """503, the store being unreadable: a truncated or hand-edited plan file.

    The message names the file, the same convention as the basemap manifest.
    """
    return HTTPException(status_code=503, detail=str(error))


@router.get("/api/plans")
def plans(paths: PathsDep) -> Plans:
    store = PlanStore(paths)
    try:
        items = []
        for index in store.goals():
            # Pending, else accepted, else newest: a rejected revision never
            # described the goal, so its figures are not the goal's.
            shown = store.current(index)
            by_status = {e.status: e.number for e in index.versions}
            items.append(
                PlanSummary(
                    goal_id=index.goal_id,
                    status=index.status,
                    distance_m=shown.goal.distance_m,
                    target_time_s=shown.goal.target_time_s,
                    race_date=shown.goal.race_date,
                    accepted_version=by_status.get("accepted"),
                    pending_version=by_status.get("proposed"),
                )
            )
    except PlanStoreError as error:
        raise _unreadable(error) from error
    return Plans(items=items)


@router.get("/api/plans/rules")
def plan_rules() -> RuleRegistry:
    """The training rules every plan is checked against, and their sources.

    Declared before the goal route, which would otherwise read ``rules`` as a
    goal id. A plan names rules by id only, so a client joins the two.
    """
    return registry()


def _store_with(goal_id: str, paths: PathsDep) -> PlanStore:
    """404 for an id that is not a goal id, before any path is built from it."""
    if not _GOAL_ID.fullmatch(goal_id) or not (paths.plan_dir(goal_id) / "index.json").is_file():
        raise HTTPException(status_code=404, detail=f"no plan for goal {goal_id}")
    return PlanStore(paths)


@router.get("/api/plans/{goal_id}")
def plan(goal_id: str, paths: PathsDep) -> PlanDetail:
    store = _store_with(goal_id, paths)
    try:
        index = store.index(goal_id)
        versions = []
        for e in index.versions:
            stored = store.version(goal_id, e.number)
            versions.append(
                PlanVersionEntry(
                    number=e.number,
                    status=e.status,
                    plan=stored,
                    expected_prediction=_expected_prediction(stored),
                    expected_race_time=_expected_race_time(stored),
                )
            )
    except PlanStoreError as error:
        raise _unreadable(error) from error
    return PlanDetail(goal_id=index.goal_id, status=index.status, versions=versions)


def _first_accepted(store: PlanStore, index: GoalIndex) -> PlanVersion | None:
    """The goal's first accepted version, or None without one."""
    for entry in index.versions:
        if entry.status in ("accepted", "superseded"):
            return store.version(index.goal_id, entry.number)
    return None


def _taken_over(store: PlanStore, index: GoalIndex) -> date | None:
    """The day another goal replaced an archived one: the next goal's first accepted version."""
    own = _first_accepted(store, index) if index.status == "archived" else None
    if own is None:
        return None
    others = (_first_accepted(store, g) for g in store.goals() if g.goal_id != index.goal_id)
    later = [v for v in others if v and v.provenance.created_at > own.provenance.created_at]
    following = min(later, key=lambda v: v.provenance.created_at, default=None)
    return None if following is None else odds.written_on(following)


@router.get("/api/plans/{goal_id}/odds")
def plan_odds(
    goal_id: str,
    version: Annotated[int, Query(ge=1, description="The version whose odds the last day has.")],
    cur: CursorDep,
    paths: PathsDep,
    today: TodayDep,
) -> GoalOdds:
    """The odds of reaching the target on each day up to ``version``'s last."""
    store = _store_with(goal_id, paths)
    try:
        index = store.index(goal_id)
        versions = {e.number: store.version(goal_id, e.number) for e in index.versions}
        if version not in versions:
            raise HTTPException(status_code=404, detail=f"no version {version} of {goal_id}")
        over = _taken_over(store, index)
    except PlanStoreError as error:
        raise _unreadable(error) from error
    weekly = queries.volume_by_period(cur, "week", through=week_end(today), today=today)
    found = odds.goal_odds(
        index,
        versions,
        version,
        odds.Measured(
            series=queries.best_efforts_by_day(cur),
            errors=queries.prediction_errors(cur),
            weekly_m={row["period_start"]: float(row["distance_m"]) for row in weekly},
            run_days=frozenset(queries.run_local_dates(cur, through=today)),
        ),
        today=today,
        over=over,
    )
    races = ahead = 0
    if found.days:
        races, ahead = queries.races_against_the_trend(cur, through=found.days[-1].day)
    return GoalOdds(
        points=[
            GoalOddsPoint(
                local_date=d.day,
                version=d.version,
                target_time_s=d.target_time_s,
                race_date=d.race_date,
                probability=d.probability,
            )
            for d in found.days
        ],
        reason=found.reason,
        races=RacesAgainstTrend(races=races, ahead=ahead)
        if races >= MIN_RACES_AGAINST_TREND
        else None,
    )
