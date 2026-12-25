"""The facts a training plan is written from, as one JSON document.

Claude reads this before writing or revising a plan, and ``propose`` stores it
beside the version so a cited figure can be resolved later. It computes no
metric of its own: every figure is read through the query and analysis
functions the API already calls, and the predictions, records and trends pass
through the API's own response models, so a figure here and the same figure
in the app cannot disagree.

Local dates are the athlete's calendar days, ``queries.LOCAL_DATE_SQL``'s,
because a plan is written in days and a run at 23:30 belongs to the day it
was run on.
"""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta
from typing import Any

import duckdb
import pandas as pd

from activity_analysis.analysis.best_efforts import VDOT_DISTANCES_M
from activity_analysis.analysis.consistency import week_end, week_start
from activity_analysis.analysis.fitness import (
    MIN_PREDICTION_DISTANCE_M,
    PREDICTION_WINDOW_DAYS,
    local_date,
    race_predictions,
)
from activity_analysis.analysis.pipeline import RUNNING_SPORT
from activity_analysis.analysis.reclassification import WALK_SPORT
from activity_analysis.analysis.threshold import zone_boundaries
from activity_analysis.api import queries
from activity_analysis.api.load_series import LoadSeries, load_series
from activity_analysis.api.models import (
    Predictions,
    Record,
    ReferencePacesOut,
    TrendPoint,
    Trends,
)
from activity_analysis.athlete_log import AthleteLog
from activity_analysis.plan.models import GoalIndex
from activity_analysis.plan.rules import registry
from activity_analysis.plan.store import PlanStore
from activity_analysis.plan.validate import checkpoints_without_result

#: How far back the recent runs and the trend points reach: twelve weeks,
#: enough to judge a block of training without handing over the history.
RECENT_DAYS = 84

#: How many weeks of volume the context carries, the current one included.
WEEKLY_WEEKS = 26


def _json_ready(value: Any) -> Any:
    """``value`` with dates as ISO text and non-finite floats as null.

    A NaN in a stored column means no value, and ``json.dumps`` would
    otherwise write it as ``NaN``, which is not JSON.
    """
    if isinstance(value, dict):
        return {key: _json_ready(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_ready(item) for item in value]
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def _freshness(cur: duckdb.DuckDBPyConnection, today: date, load: LoadSeries) -> dict[str, Any]:
    """The newest run and the newest measured resting heart rate on or before
    today, and how many days old each is, and where the measured load ends.

    A run stamped after today is a wrong device clock, not news, so it does
    not make a stale store look fresh. The resting series comes only with a
    full Garmin export, so it ages while single-run exports keep the runs
    fresh, and TRIMP is then weighed against an older rest or the device
    setting. The ``load`` days after ``load_measured_through`` assume no
    training, which ``load_decay_warning`` says in words for the skill to
    pass on.
    """
    dates = queries.run_local_dates(cur, through=today)
    newest = dates[-1] if dates else None
    resting = queries.resting_hr_measured_through(cur, through=today)
    return {
        "newest_run_local_date": newest,
        "days_since_newest_run": None if newest is None else (today - newest).days,
        "resting_hr_measured_through": resting,
        "days_since_resting_hr": None if resting is None else (today - resting).days,
        "load_measured_through": load.measured_through,
        "load_decay_warning": load.warning,
    }


def _predictions(cur: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    """``/api/predictions``' payload, plus the best efforts behind it."""
    served = Predictions.model_validate(
        race_predictions(*queries.latest_prediction_vdots(cur))
    ).model_dump(mode="json")
    efforts = queries.recent_eligible_efforts(cur, window_days=PREDICTION_WINDOW_DAYS)
    served["recent_best_efforts"] = _recent_best_efforts(cur, efforts)
    return served


def _recent_best_efforts(
    cur: duckdb.DuckDBPyConnection, efforts: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The best effort in the prediction window at each distance of 1 km or more.

    Shortest first, each with the run it came from and the day of the newest
    effort at the distance, which may be a slower one. These are what a plan's
    estimate rests on, so a distance with no eligible effort is absent.
    """
    out: list[dict[str, Any]] = []
    for effort in efforts:
        if effort["distance_m"] < MIN_PREDICTION_DISTANCE_M:
            continue
        source = queries.effort_source(
            cur,
            distance_key=str(effort["distance_key"]),
            elapsed_time_s=float(effort["elapsed_time_s"]),
        )
        if source is None:
            continue
        out.append(
            {
                "distance_key": effort["distance_key"],
                "distance_m": effort["distance_m"],
                "elapsed_time_s": effort["elapsed_time_s"],
                "activity_id": source["activity_id"],
                "local_date": source["local_date"],
                "newest_local_date": effort["newest_local_date"],
            }
        )
    return out


def _records(cur: duckdb.DuckDBPyConnection) -> list[dict[str, Any]]:
    """The all-time record at each prediction distance, with the fitness of its day.

    The prediction distances are the ones ``race_predictions`` serves, so a
    record and a prediction at the same distance can be set side by side.
    """
    prediction_keys = {
        key for key, metres in VDOT_DISTANCES_M.items() if metres >= MIN_PREDICTION_DISTANCE_M
    }
    out: list[dict[str, Any]] = []
    for row in queries.records(cur):
        if row["distance_key"] not in prediction_keys:
            continue
        record = Record.model_validate(row).model_dump(mode="json")
        record["local_date"] = row["local_date"]
        record["fitness_then"] = queries.fitness_on(cur, on=row["local_date"])
        out.append(record)
    return out


def _trends(cur: duckdb.DuckDBPyConnection, since: date, through: date) -> dict[str, Any]:
    """``/api/trends``' payload with only the points from ``since`` through ``through``."""
    fit, rows = queries.trends(cur, since=since, through=through)
    shared = fit or {}
    return Trends(
        references=ReferencePacesOut(
            slow_mps=shared.get("ref_slow_mps"),
            median_mps=shared.get("ref_median_mps"),
            fast_mps=shared.get("ref_fast_mps"),
        ),
        hr_slope_shared_bpm_per_mps=shared.get("hr_slope_shared_bpm_per_mps"),
        cadence_slope_shared_spm_per_mps=shared.get("cadence_slope_shared_spm_per_mps"),
        items=[TrendPoint.model_validate(row) for row in rows],
    ).model_dump(mode="json")


def _zones(cur: duckdb.DuckDBPyConnection, today: date) -> dict[str, Any] | None:
    """The threshold estimate at the newest run, its zone edges and the athlete's
    TRIMP per minute in each zone over the last 84 days, or None."""
    now = queries.threshold_now(cur)
    if now is None:
        return None
    return {
        **now,
        "boundaries_bpm": zone_boundaries(float(now["lthr_bpm"])),
        "trimp_per_minute": queries.trimp_per_minute_by_zone(
            cur, since=today - timedelta(days=RECENT_DAYS), through=today
        ),
    }


def _fitness_peak(cur: duckdb.DuckDBPyConnection, today: date) -> dict[str, Any] | None:
    """The best-efforts series' highest value in the years the improvement rule looks back.

    A plan may expect an athlete to regain a level they have held sooner than
    to reach a new one, so ``rule_checks.rules_verdict`` reads it.
    """
    years = registry().value("improvement", "held_within_years")
    return queries.best_efforts_peak(
        cur, since=today - timedelta(days=round(365.25 * years)), through=today
    )


#: What ``queries.weekly_load`` adds to a week.
_WEEKLY_LOAD = ("trimp", "trimp_running", "zone_minutes", "zone_minutes_running")


def _weekly(
    cur: duckdb.DuckDBPyConnection, *, today: date, first_week: date
) -> list[dict[str, Any]]:
    """Weekly volume with each week's TRIMP and minutes per estimated zone.

    Each is there twice: of the runs and other cardio together, and of the
    runs alone, which is what a plan's running is measured against. Null for a
    week of sessions without heart rate, as ``weekly_load`` reports it.
    """
    loads = {
        row["period_start"]: row
        for row in queries.weekly_load(cur, since=first_week, through=week_end(today))
    }
    out: list[dict[str, Any]] = []
    for row in queries.volume_by_period(cur, "week", through=week_end(today), today=today):
        if row["period_start"] < first_week:
            continue
        load = loads.get(row["period_start"], {})
        out.append(row | {key: load.get(key) for key in _WEEKLY_LOAD})
    return out


def _plan_goal(store: PlanStore) -> GoalIndex | None:
    """The active goal, else the newest goal with a version awaiting a verdict."""
    active = store.active_goal()
    if active is not None:
        return active
    return next((g for g in store.goals() if store.pending(g.goal_id) is not None), None)


def _pending_new_goal(store: PlanStore, goal_id: str) -> dict[str, Any] | None:
    """The newest proposal for a goal other than ``goal_id`` that is not yet under way.

    Without it, re-running the skill while one goal is active and a new one
    awaits a verdict would propose blind to the proposal already made.
    """
    for goal in store.goals():
        if goal.goal_id == goal_id or goal.status != "proposed":
            continue
        pending = store.pending(goal.goal_id)
        if pending is not None:
            return pending.model_dump(mode="json")
    return None


def _plan(store: PlanStore, data_through: date | None) -> dict[str, Any] | None:
    goal = _plan_goal(store)
    if goal is None:
        return None
    accepted = store.accepted(goal.goal_id)
    pending = store.pending(goal.goal_id)
    # The accepted version's, since a revision is checked against it: an
    # outcome of done without a result there is what ``propose`` refuses next.
    owed = [] if accepted is None else checkpoints_without_result(accepted, data_through)
    return {
        "goal_id": goal.goal_id,
        "accepted": None if accepted is None else accepted.model_dump(mode="json"),
        "pending": None if pending is None else pending.model_dump(mode="json"),
        "pending_new_goal": _pending_new_goal(store, goal.goal_id),
        "checkpoints_without_result": [
            {
                "session_id": checkpoint.session_id,
                "date": session.date,
                "kind": session.kind,
                "target_time_s": checkpoint.target_time_s,
                "outcome": None if outcome is None else outcome.verdict,
                "activity_ids": [] if outcome is None else outcome.activity_ids,
            }
            for checkpoint, session, outcome in owed
        ],
    }


def _with_efforts(runs: list[dict[str, Any]], log: AthleteLog) -> list[dict[str, Any]]:
    """Each run with the RPE the athlete logged for it and its note, both null when none."""
    for run in runs:
        effort = log.effort_for(run["activity_id"])
        run["rpe"] = None if effort is None else effort.rpe
        run["rpe_note"] = None if effort is None else effort.note
    return runs


#: How many activities ``_other_sports`` reads per page of ``activity_page``.
_PAGE = 500


def _other_sports(
    cur: duckdb.DuckDBPyConnection, since: date, through: date
) -> list[dict[str, Any]]:
    """Every activity of another sport from one local date through another, oldest first.

    Read through ``queries.activity_page``, the reader behind ``GET
    /api/activities`` that the Plan calendar's other-sport cards are drawn
    from, and filtered as the calendar's ``splitRuns`` filters it: runs are
    ``recent_runs``' and walks are left out, as the athlete asked of the
    calendar. A run ``recompute`` counted as a walk is a walk here too.

    ``duration_s`` is the card's time, the device's timer, else the elapsed
    time. ``distance_m`` is null where the activity recorded none or zero,
    as an indoor ride or a gym session does. ``local_date`` is
    ``LOCAL_DATE_SQL``'s day, the one ``recent_runs`` and the window use.
    ``trimp`` is the session's training load, null for a sport the load does
    not count, such as the gym or golf, and for a session without heart rate.
    """
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        total, page = queries.activity_page(
            cur,
            sport=None,
            start=since,
            end=through + timedelta(days=1),
            source=None,
            has_hr=None,
            q=None,
            sort="start_time_utc",
            descending=False,
            limit=_PAGE,
            offset=offset,
        )
        rows.extend(page)
        offset += len(page)
        if not page or offset >= total:
            break
    loaded = {
        str(activity_id): trimp
        for activity_id, trimp in cur.execute(
            "SELECT activity_id, trimp FROM run_load "
            "WHERE list_contains(?::VARCHAR[], activity_id)",
            [[row["activity_id"] for row in rows]],
        ).fetchall()
    }
    out = []
    for row in rows:
        if row["sport"] in (RUNNING_SPORT, WALK_SPORT):
            continue
        distance = row["distance_m"]
        duration = row["timer_time_s"]
        out.append(
            {
                "activity_id": row["activity_id"],
                # In UTC first: DuckDB hands the instant over in the session's
                # timezone, and its calendar day there is not the athlete's.
                "local_date": local_date(
                    pd.Timestamp(row["start_time_utc"]).tz_convert("UTC"), row["utc_offset_s"]
                ),
                "sport": row["sport"],
                "sub_sport": row["sub_sport"],
                "duration_s": row["elapsed_time_s"] if duration is None else duration,
                "distance_m": distance if distance is not None and distance > 0 else None,
                "avg_hr_bpm": row["avg_hr_bpm"],
                "max_hr_bpm": row["max_hr_bpm"],
                "trimp": loaded.get(str(row["activity_id"])),
            }
        )
    return out


def build_context(
    cur: duckdb.DuckDBPyConnection, *, today: date, store: PlanStore, log: AthleteLog
) -> dict[str, Any]:
    """Everything Claude plans from, as of ``today``, ready for ``json.dumps``.

    ``today`` is a parameter rather than read from the clock so that a test
    can stand at any distance from the newest run, and so that the CLI states
    the one date every window here is measured from.

    ``log`` is the athlete's own log, ``athlete_log.read``'s. Its body entries
    go in whole and across goals, since a previous injury is the most
    consistent risk factor for the next one and an archived goal's notes
    would otherwise take it out of sight. Entries dated after ``today`` are
    left out, as every other window here ends at it.
    """
    since = today - timedelta(days=RECENT_DAYS)
    first_week = week_start(today) - timedelta(weeks=WEEKLY_WEEKS - 1)
    load = load_series(cur, since=since, through=today, today=today)
    freshness = _freshness(cur, today, load)
    context = {
        "generated_for": today,
        "freshness": freshness,
        "profile": {
            "max_hr_bpm": queries.current_max_hr_bpm(cur),
            "zone_boundaries_bpm": queries.current_zone_boundaries(cur),
        },
        "recent_runs": _with_efforts(queries.recent_runs(cur, since=since, through=today), log),
        "other_sports": _other_sports(cur, since, today),
        "weekly": _weekly(cur, today=today, first_week=first_week),
        "zones": _zones(cur, today),
        "load": [{k: v for k, v in row.items() if k != "distance_m"} for row in load.days],
        "predictions": _predictions(cur),
        "records": _records(cur),
        "fitness_now": queries.fitness_on(cur, on=today),
        "fitness_peak": _fitness_peak(cur, today),
        "trends": _trends(cur, since, today),
        "plan": _plan(store, freshness["newest_run_local_date"]),
        "athlete_log": {
            "entries": [e.model_dump(mode="json") for e in log.entries if e.date <= today],
        },
    }
    ready: dict[str, Any] = _json_ready(context)
    return ready
