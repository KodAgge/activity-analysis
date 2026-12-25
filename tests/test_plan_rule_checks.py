"""The training rules a draft is held to, each on both sides of its limit.

Every plan here is synthetic. ``ten_k`` keeps every rule, and each test changes
the one thing its rule looks at.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from activity_analysis.analysis.fitness import time_for_vdot, vdot
from activity_analysis.plan.models import PlanDraft, PlanVersion, Provenance
from activity_analysis.plan.rule_checks import RuleReport, check_rules

MONDAY = date(2027, 3, 1)
#: The last day with training: the Sunday before the plan's first week.
THROUGH = MONDAY - timedelta(days=1)
#: The best-efforts series today, the race week's expected value, and how far
#: above the prediction the band's fast edge sits.
NOW, AT_RACE, FAST = 45.0, 46.0, 2.0

Week = dict[str, Any]


def day(week: int, offset: int = 0) -> date:
    return MONDAY + timedelta(weeks=week, days=offset)


def detailed(*runs: tuple[int, str, float], **fields: Any) -> Week:
    """A week written session by session, from ``(weekday, kind, km)``."""
    return {"runs": list(runs), "detailed": True, **fields}


def outline(km: float, long_km: float | None, hard: int | None = 1, **fields: Any) -> Week:
    return {
        "detailed": False,
        "planned_distance_m": km * 1000,
        "long_run_m": None if long_km is None else long_km * 1000,
        "hard_sessions": hard,
        **fields,
    }


def usual(easy: float, hard: float, long: float, **fields: Any) -> Week:
    return detailed((1, "easy", easy), (3, "intervals", hard), (6, "long", long), **fields)


def ten_k_weeks() -> list[Week]:
    """31, 34, 37, 28, 37.5, 40, 31 km, then 14 km and the race."""
    return [
        usual(8, 10, 13),
        usual(9, 11, 14),
        usual(10, 12, 15),
        usual(8, 9, 11),
        usual(10, 12, 15.5),
        usual(11, 13, 16),
        usual(9, 10, 12),
        detailed((1, "easy", 8), (3, "strides", 6), (6, "race", 10)),
    ]


def plan(
    weeks: list[Week],
    *,
    distance_m: float = 10000.0,
    needs: float = 46.0,
    runs_per_week: int = 3,
    race_offset: int = 6,
    first: int = 0,
    **fields: Any,
) -> PlanDraft:
    """A draft of ``weeks`` whose race ends the last one and whose goal needs VDOT ``needs``."""
    built = []
    for n, week in enumerate(weeks, start=first):
        week = dict(week)
        sessions = [
            {
                "id": f"w{n}-{offset}-{kind.replace('_', '-')}",
                "date": day(n, offset),
                "kind": kind,
                "title": kind,
                "description": "Synthetic",
                "planned_distance_m": km * 1000,
                "rules": ["single-run"],
            }
            for offset, kind, km in week.pop("runs", [])
        ]
        built.append(
            {
                "start_date": day(n),
                "phase": "build",
                "focus": "Synthetic",
                "sessions": sessions,
                "planned_zone_minutes": [60, 60, 0, 15, 0],
                "expected_vdot": AT_RACE,
                "rules": ["week-distance"],
                **week,
            }
        )
    data = {
        "goal": {
            "goal_id": "synthetic",
            "distance_m": distance_m,
            "target_time_s": time_for_vdot(distance_m, needs),
            "race_date": day(first + len(weeks) - 1, race_offset),
            "surface": "road",
        },
        "constraints": {"runs_per_week": runs_per_week},
        "assessment": {
            "summary": "Verdict:\n- Synthetic",
            "estimate_s": time_for_vdot(distance_m, NOW),
            "estimate_reasoning": "Synthetic",
            "verdict": "unlikely",
            "rules": ["verdict"],
        },
        "weeks": built,
        **fields,
    }
    return PlanDraft.model_validate(data)


def ten_k(**fields: Any) -> PlanDraft:
    return plan(ten_k_weeks(), **fields)


def band(distance_m: float = 10000.0, *, low: bool = True) -> dict[str, Any]:
    return {
        "distance_m": distance_m,
        "models": [
            {
                "source": "best_efforts",
                "model": "best_efforts",
                "predicted_time_s": time_for_vdot(distance_m, NOW),
                "low_s": time_for_vdot(distance_m, NOW + FAST) if low else None,
                "high_s": time_for_vdot(distance_m, NOW - FAST) if low else None,
            }
        ],
    }


def effort(distance_m: float, *, best: date = THROUGH, newest: date = THROUGH) -> Week:
    """A distance's best effort, run on ``best``, and the day of its newest one."""
    return {
        "distance_m": distance_m,
        "local_date": best.isoformat(),
        "newest_local_date": newest.isoformat(),
    }


def history(weekly_km: list[float], longest_km: float, *, trimp: float | None = None) -> Week:
    """The context's weeks and runs up to ``THROUGH``, the newest week last."""
    count = len(weekly_km)
    return {
        "weekly": [
            {
                "period_start": day(n - count).isoformat(),
                "distance_m": km * 1000,
                "trimp_running": trimp,
                # Other cardio on top, which no rule may read.
                "trimp": None if trimp is None else 2 * trimp,
            }
            for n, km in enumerate(weekly_km)
        ],
        "recent_runs": [
            {
                "local_date": (THROUGH - timedelta(days=5)).isoformat(),
                "distance_m": longest_km * 1000,
                "moving_time_s": longest_km * 360,
            }
        ],
    }


def context(**changes: Any) -> dict[str, Any]:
    return {
        "generated_for": MONDAY.isoformat(),
        "freshness": {"newest_run_local_date": THROUGH.isoformat()},
        **history([30, 30, 30, 30], 12),
        "zones": None,
        "fitness_now": {"best_efforts_vdot": NOW},
        "fitness_peak": {"best_efforts_vdot": NOW, "local_date": THROUGH.isoformat()},
        "predictions": {"items": [band()], "recent_best_efforts": [effort(5000.0)]},
        **changes,
    }


def check(
    draft: PlanDraft,
    ctx: dict[str, Any] | None = None,
    *,
    through: date | None = THROUGH,
    previous: PlanVersion | None = None,
    others: list[PlanDraft] | None = None,
) -> RuleReport:
    return check_rules(
        draft,
        previous=previous,
        context=context() if ctx is None else ctx,
        data_through=through,
        others=others or [],
    )


def broken(report: RuleReport, rule: str) -> list[date | None]:
    return [b.week for b in report.breaches if b.rule == rule]


def changed(index: int, week: Week, weeks: list[Week] | None = None) -> list[Week]:
    out = list(ten_k_weeks() if weeks is None else weeks)
    out[index] = week
    return out


def accepted(draft: PlanDraft) -> PlanVersion:
    provenance = Provenance(
        number=1,
        revises=None,
        created_at=datetime(2027, 3, 1, 8, tzinfo=UTC),
        data_through=THROUGH,
        snapshot=[],
    )
    return PlanVersion(**draft.model_dump(), provenance=provenance)


def test_the_synthetic_plan_keeps_every_rule() -> None:
    report = check(ten_k())
    assert report.breaches == []
    assert report.problems == []
    [note] = report.notes
    assert note.startswith("Verdict by the rules: likely.")


# -- a breach, its reason and the verdict that takes none ----------------------


def _long_step() -> PlanDraft:
    return plan(changed(0, usual(8, 10, 14)))


def test_a_breach_is_refused_until_its_week_gives_a_reason() -> None:
    draft = _long_step()
    [problem] = check(draft).problems
    assert "(single-run)" in problem and "week_start 2027-03-01" in problem

    reason = {"rule": "single-run", "week_start": day(0), "reason": "A hilly relay with friends"}
    data = draft.model_dump()
    data["rule_exceptions"] = [reason]
    report = check(PlanDraft.model_validate(data))
    assert report.problems == []
    # The breach is still reported, for whoever wants to list what the plan breaks.
    assert broken(report, "single-run") == [day(0)]


def test_a_reason_for_another_week_does_not_excuse_a_breach_and_is_remarked_on() -> None:
    data = _long_step().model_dump()
    data["rule_exceptions"] = [{"rule": "single-run", "week_start": day(1), "reason": "A relay"}]
    report = check(PlanDraft.model_validate(data))
    assert len(report.problems) == 1
    assert any("matches no breach" in n and "2027-03-08" in n for n in report.notes)


@pytest.mark.parametrize(
    ("exception", "problem"),
    [
        ({"rule": "made-up", "week_start": None}, "made-up, which is not in the registry"),
        ({"rule": "taper-marathon", "week_start": None}, "is for marathon and not for this goal"),
        ({"rule": "verdict", "week_start": None}, "the rule verdict takes no exception"),
        ({"rule": "single-run", "week_start": day(20)}, "is not a week of the plan"),
    ],
)
def test_an_exception_names_a_rule_that_takes_one_and_a_week_of_the_plan(
    exception: dict[str, Any], problem: str
) -> None:
    report = check(ten_k(rule_exceptions=[{**exception, "reason": "Because"}]))
    assert any(problem in p for p in report.problems)


def test_an_exception_needs_a_written_reason() -> None:
    with pytest.raises(ValueError, match="reason must not be blank"):
        ten_k(rule_exceptions=[{"rule": "single-run", "week_start": None, "reason": "  "}])


def _with_verdict(verdict: str, **fields: Any) -> PlanDraft:
    data = ten_k(**fields).model_dump()
    data["assessment"]["verdict"] = verdict
    return PlanDraft.model_validate(data)


@pytest.mark.parametrize(
    ("needs", "allowed"),
    [
        (AT_RACE - 0.05, "likely"),
        (AT_RACE + 0.05, "possible"),
        (AT_RACE + FAST - 0.05, "possible"),
        (AT_RACE + FAST + 0.05, "unlikely"),
    ],
)
def test_the_verdict_follows_the_expected_fitness_and_the_band(needs: float, allowed: str) -> None:
    order = ["likely", "possible", "unlikely"]
    for verdict in order:
        report = check(_with_verdict(verdict, needs=needs))
        assert report.verdict is not None and report.verdict.allowed == allowed
        # A more careful verdict is the coach's to give; a more hopeful one is refused.
        too_hopeful = order.index(verdict) < order.index(allowed)
        assert bool(report.problems) == too_hopeful
        assert all("The verdict takes no exception" in p for p in report.problems)


@pytest.mark.parametrize(("faster_pct", "allowed"), [(3.8, "possible"), (4.2, "unlikely")])
def test_without_a_band_possible_reaches_four_percent(faster_pct: float, allowed: str) -> None:
    needs = vdot(10000.0, time_for_vdot(10000.0, AT_RACE) * (1 - faster_pct / 100))
    items = {"items": [band(low=False)], "recent_best_efforts": [effort(5000.0)]}
    report = check(ten_k(needs=needs), context(predictions=items))
    assert report.verdict is not None and report.verdict.allowed == allowed


@pytest.mark.parametrize(
    ("distance_m", "allowed"),
    [(5000.0, "likely"), (20000.0, "likely"), (3000.0, "possible"), (25000.0, "possible")],
)
def test_a_verdict_far_from_any_recent_effort_is_at_most_possible(
    distance_m: float, allowed: str
) -> None:
    efforts = {"items": [band()], "recent_best_efforts": [effort(distance_m)]}
    report = check(ten_k(needs=45.0), context(predictions=efforts))
    assert report.verdict is not None and report.verdict.allowed == allowed


@pytest.mark.parametrize(
    ("best_ago", "newest_ago", "allowed"),
    [(89, 89, "likely"), (90, 90, "likely"), (91, 91, "possible"), (100, 40, "likely")],
)
def test_only_an_effort_of_the_last_ninety_days_keeps_a_verdict_likely(
    best_ago: int, newest_ago: int, allowed: str
) -> None:
    """Counted back from today; a slower effort since an old best one is still recent."""
    best, newest = (MONDAY - timedelta(days=ago) for ago in (best_ago, newest_ago))
    ran = effort(10000.0, best=best, newest=newest)
    efforts = {"items": [band()], "recent_best_efforts": [ran]}
    report = check(ten_k(needs=45.0), context(predictions=efforts))
    assert report.verdict is not None and report.verdict.allowed == allowed


#: The distances ``best_efforts`` are kept at, in metres.
EFFORT_DISTANCES = [1000.0, 1609.344, 3000.0, 5000.0, 10000.0, 15000.0, 21097.5, 42195.0]


@pytest.mark.parametrize(
    ("goal_m", "near"),
    [
        (5000.0, [3000.0, 5000.0, 10000.0]),
        (10000.0, [5000.0, 10000.0, 15000.0]),
        (21097.5, [10000.0, 15000.0, 21097.5, 42195.0]),
        (42195.0, [21097.5, 42195.0]),
    ],
)
def test_the_efforts_near_a_goal_run_from_about_half_to_twice_it(
    goal_m: float, near: list[float]
) -> None:
    """A half marathon plan's own checkpoint is a 10 km, so it counts, and a 5 km does not."""
    draft = ten_k(distance_m=goal_m, needs=40.0)
    likely = []
    for metres in EFFORT_DISTANCES:
        predictions = {"items": [band()], "recent_best_efforts": [effort(metres)]}
        report = check(draft, context(predictions=predictions))
        assert report.verdict is not None
        if report.verdict.allowed == "likely":
            likely.append(metres)
        else:
            assert report.verdict.allowed == "possible"
            assert any("no effort in the last 90 days" in c for c in report.verdict.capped_by)
    assert likely == near


@pytest.mark.parametrize(("days_ahead", "allowed"), [(112, "likely"), (113, "possible")])
def test_a_race_over_sixteen_weeks_away_is_at_most_possible(days_ahead: int, allowed: str) -> None:
    draft = ten_k(needs=45.0)
    today = draft.goal.race_date - timedelta(days=days_ahead)
    report = check(draft, context(generated_for=today.isoformat()))
    assert report.verdict is not None and report.verdict.allowed == allowed


def _expecting(value: float, **fields: Any) -> PlanDraft:
    weeks = ten_k_weeks()
    weeks[-1]["expected_vdot"] = value
    return plan(weeks, **fields)


def test_an_expected_gain_past_six_percent_counts_only_when_held_before() -> None:
    ceiling = vdot(10000.0, time_for_vdot(10000.0, NOW) * 0.94)
    report = check(_expecting(ceiling + 2, needs=ceiling + 0.5))
    assert report.verdict is not None
    assert report.verdict.expected == pytest.approx(ceiling)
    assert report.verdict.allowed == "possible"

    held = context(fitness_peak={"best_efforts_vdot": ceiling + 1, "local_date": "2026-05-01"})
    report = check(_expecting(ceiling + 2, needs=ceiling + 0.5), held)
    assert report.verdict is not None
    assert report.verdict.expected == pytest.approx(ceiling + 1)
    assert report.verdict.allowed == "likely"


@pytest.mark.parametrize(("weekly_km", "slower"), [(39.0, 1.08), (41.0, 1.05)])
def test_a_marathon_needs_more_than_its_converted_time(weekly_km: float, slower: float) -> None:
    draft = plan([outline(40, 20)] * 3 + ten_k_weeks()[-1:], distance_m=42195.0)
    report = check(draft, context(**history([weekly_km] * 4, 20)))
    assert report.verdict is not None
    goal = draft.goal
    assert report.verdict.needed == pytest.approx(
        vdot(goal.distance_m, goal.target_time_s / slower)
    )


# -- the limits ----------------------------------------------------------------


@pytest.mark.parametrize(("gain_pct", "breaks"), [(3.9, False), (4.1, True)])
def test_improvement(gain_pct: float, breaks: bool) -> None:
    then = vdot(10000.0, time_for_vdot(10000.0, NOW) * (1 - gain_pct / 100))
    assert broken(check(_expecting(then)), "improvement") == [None] * breaks


@pytest.mark.parametrize(("long_km", "breaks"), [(13.7, False), (13.8, True)])
def test_single_run(long_km: float, breaks: bool) -> None:
    """12 km within 30 days allows 13.2 km, and 0.5 km for round figures."""
    report = check(plan(changed(0, usual(8, 9, long_km))))
    assert broken(report, "single-run") == [day(0)] * breaks


@pytest.mark.parametrize(("days_before", "breaks"), [(30, False), (31, True)])
def test_single_run_looks_back_thirty_days(days_before: int, breaks: bool) -> None:
    """The plan's first run, 11 km, against a 10 km run that many days earlier and 5 km since."""
    ctx = context()
    first = day(0, 1)
    ctx["recent_runs"] = [
        {"local_date": (first - timedelta(days=days_before)).isoformat(), "distance_m": 10000.0},
        {"local_date": (first - timedelta(days=3)).isoformat(), "distance_m": 5000.0},
    ]
    report = check(plan(changed(0, usual(11, 9, 11))), ctx)
    assert (day(0) in broken(report, "single-run")) == breaks


def test_the_goal_race_is_exempt_from_the_single_run_step() -> None:
    weeks = [*ten_k_weeks()[:-1], detailed((1, "easy", 8), (3, "strides", 6), (6, "race", 30))]
    assert broken(check(plan(weeks)), "single-run") == []


def test_a_tune_up_race_is_not_exempt_from_the_single_run_step() -> None:
    week = detailed((1, "easy", 8), (3, "easy", 6), (6, "race", 16))
    assert broken(check(plan(changed(0, week))), "single-run") == [day(0)]


def test_an_outline_weeks_long_run_is_held_to_the_step_and_steps_the_next() -> None:
    weeks = changed(4, outline(37.5, 17.1))
    assert broken(check(plan(weeks)), "single-run") == [day(4)]
    # Week 5's 16 km now follows a 15.5 km outline.
    assert broken(check(plan(changed(4, outline(37.5, 15.5)))), "single-run") == []


@pytest.mark.parametrize(("km", "breaks"), [(33.4, False), (33.6, True)])
def test_week_distance(km: float, breaks: bool) -> None:
    """30 km in the four weeks before allows 33 km, and 0.5 km for round figures."""
    report = check(plan(changed(0, usual(10, km - 23, 13))))
    assert broken(report, "week-distance") == [day(0)] * breaks


def test_week_distance_compares_with_the_highest_of_four_weeks() -> None:
    draft = plan(changed(0, usual(10, 11, 13)))
    recent = check(draft, context(**history([32, 20, 20, 20], 12)))
    assert broken(recent, "week-distance") == []
    older = check(draft, context(**history([32, 20, 20, 20, 20], 12)))
    assert broken(older, "week-distance") == [day(0)]


@pytest.mark.parametrize(("km", "remarked"), [(38.9, False), (39.2, True)])
def test_a_week_over_thirty_percent_up_is_remarked_on(km: float, remarked: bool) -> None:
    notes = check(plan(changed(0, usual(12, km - 25, 13)))).notes
    assert any("has to be a strong one" in n for n in notes) == remarked


def _priced(minutes: float) -> tuple[PlanDraft, dict[str, Any]]:
    """Week 0 planned at ``minutes`` of zone 1, a TRIMP a minute, after weeks of 100 TRIMP."""
    week = usual(8, 10, 13, planned_zone_minutes=[minutes, 0, 0, 0, 0])
    ctx = context(
        **history([30] * 4, 12, trimp=100.0), zones={"trimp_per_minute": [1.0, 2.0, 3.0, 4.0, 5.0]}
    )
    return plan(changed(0, week)), ctx


@pytest.mark.parametrize(("minutes", "breaks"), [(111.9, False), (112.1, True)])
def test_week_load(minutes: float, breaks: bool) -> None:
    """100 TRIMP allows 110, and two percentage points for round figures."""
    draft, ctx = _priced(minutes)
    assert (day(0) in broken(check(draft, ctx), "week-load")) == breaks


def test_week_load_is_not_checked_without_heart_rate_zones() -> None:
    draft, ctx = _priced(500.0)
    assert broken(check(draft, {**ctx, "zones": None}), "week-load") == []


@pytest.mark.parametrize(("km", "breaks"), [(32.0, False), (32.3, True)])
def test_recovery_week(km: float, breaks: bool) -> None:
    """After three building weeks the fourth is 15% below 37 km, less two points."""
    report = check(plan(changed(3, usual(9, km - 20, 11))))
    assert (day(3) in broken(report, "recovery-week")) == breaks


def test_a_week_lighter_in_load_alone_counts_as_a_recovery_week() -> None:
    weeks = ten_k_weeks()
    weeks[3] = usual(10, 12, 14, planned_zone_minutes=[90, 0, 0, 0, 0])
    zones = {"trimp_per_minute": [1.0, 1.0, 1.0, 1.0, 1.0]}
    assert broken(check(plan(weeks)), "recovery-week")[:1] == [day(3)]
    priced = check(plan(weeks), context(**history([30] * 4, 12, trimp=130.0), zones=zones))
    assert day(3) not in broken(priced, "recovery-week")


@pytest.mark.parametrize(("hard", "breaks"), [(26.9, False), (27.1, True)])
def test_easy_share_of_a_week(hard: float, breaks: bool) -> None:
    """75%, less two points for round figures."""
    week = usual(8, 10, 13, planned_zone_minutes=[100 - hard, 0, 0, hard, 0])
    assert broken(check(plan(changed(0, week))), "easy-share") == [day(0)] * breaks


@pytest.mark.parametrize(("hard", "breaks"), [(31.9, False), (32.1, True)])
def test_a_marathon_week_may_hold_less_easy_running(hard: float, breaks: bool) -> None:
    week = usual(8, 10, 13, planned_zone_minutes=[100 - hard, 0, 0, hard, 0])
    draft = plan(changed(0, week), distance_m=42195.0)
    assert broken(check(draft), "easy-share") == [day(0)] * breaks


@pytest.mark.parametrize(("hard", "breaks"), [(21.9, False), (22.1, True)])
def test_easy_share_of_the_plan(hard: float, breaks: bool) -> None:
    weeks = [{**w, "planned_zone_minutes": [100 - hard, 0, 0, hard, 0]} for w in ten_k_weeks()]
    weeks[-1]["planned_zone_minutes"] = [60, 0, 0, 0, 0]
    # The race week's own hour is easy, so the limit sits a little higher.
    share = 1 - 7 * hard / 760
    assert broken(check(plan(weeks)), "easy-share") == ([None] if share < 0.78 else [])


@pytest.mark.parametrize(("open_easy", "breaks"), [(82, False), (77, True)])
def test_the_plans_easy_share_leaves_out_weeks_that_have_ended(
    open_easy: float, breaks: bool
) -> None:
    race_min = time_for_vdot(10000.0, 46.0) / 60
    weeks = ten_k_weeks()
    for n, week in enumerate(weeks):
        easy = 60 if n < 4 else open_easy
        week["planned_zone_minutes"] = [easy, 0, 0, 100 - easy, 0]
    weeks[-1]["planned_zone_minutes"][3] += race_min
    through = day(3, 6)
    ctx = _revision_context([31, 34, 37, 28], 15, through)
    report = check(plan(weeks), ctx, through=through)
    assert broken(report, "easy-share") == [None] * breaks


@pytest.mark.parametrize(("minutes_after", "breaks"), [(0, False), (200, True)])
def test_running_after_the_race_does_not_add_to_the_easy_share(
    minutes_after: float, breaks: bool
) -> None:
    """Seven weeks at 77% need the race week's 200 easy minutes to come before the race."""
    weeks = [{**w, "planned_zone_minutes": [77, 0, 0, 23, 0]} for w in ten_k_weeks()]
    race_min = time_for_vdot(10000.0, 46.0) / 60
    weeks[-1] = detailed(
        (1, "easy", 16),
        (5, "race", 10),
        (6, "easy", 10),
        planned_zone_minutes=[200, 0, 0, race_min, 0],
    )
    draft = plan(weeks, race_offset=5)
    draft.weeks[-1].sessions[-1].planned_duration_s = minutes_after * 60
    assert broken(check(draft), "easy-share") == [None] * breaks


@pytest.mark.parametrize("extra", ["tempo", "threshold", "time_trial", "race", "intervals"])
def test_two_hard_sessions_are_too_many_on_three_runs_and_not_on_four(extra: str) -> None:
    three = detailed((1, extra, 8), (3, "intervals", 10), (6, "long", 13))
    assert broken(check(plan(changed(0, three))), "hard-sessions") == [day(0)]
    four = detailed((1, extra, 6), (3, "intervals", 7), (5, "easy", 5), (6, "long", 13))
    assert broken(check(plan(changed(0, four))), "hard-sessions") == []


def test_a_long_run_with_race_pace_is_one_of_the_hard_sessions() -> None:
    three = detailed((1, "easy", 8), (3, "intervals", 10), (6, "tempo", 13))
    assert broken(check(plan(changed(0, three))), "hard-sessions") == [day(0)]
    four = detailed((1, "threshold", 6), (3, "intervals", 7), (5, "easy", 5), (6, "tempo", 13))
    assert broken(check(plan(changed(0, four))), "hard-sessions") == [day(0)]


def test_a_marathon_week_holds_threshold_and_a_long_run_with_race_pace_on_four_runs() -> None:
    week = detailed((1, "threshold", 7), (3, "easy", 6), (5, "easy", 5), (6, "tempo", 13))
    draft = plan(changed(0, week), distance_m=42195.0, runs_per_week=4)
    assert day(0) not in [b.week for b in check(draft).breaches]


@pytest.mark.parametrize(("runs", "hard", "breaks"), [(3, 1, 0), (3, 2, 1), (4, 2, 0), (5, 3, 1)])
def test_an_outline_states_its_hard_sessions(runs: int, hard: int, breaks: int) -> None:
    draft = plan(changed(4, outline(37.5, 11, hard)), runs_per_week=runs)
    assert broken(check(draft), "hard-sessions") == [day(4)] * breaks


def _long_share(runs: int, share: float) -> PlanDraft:
    """Week 0 at 30 km, its long run ``share`` of it, the rest split over ``runs`` - 1."""
    rest = 30 * (1 - share) / (runs - 1)
    kinds = ["easy"] * (runs - 1)
    week = detailed(*[(n, k, rest) for n, k in enumerate(kinds)], (6, "long", 30 * share))
    return plan(changed(0, week), runs_per_week=runs)


@pytest.mark.parametrize(("runs", "limit"), [(3, 0.50), (4, 0.50), (5, 0.40), (6, 0.30)])
def test_long_run_share(runs: int, limit: float) -> None:
    ctx = context(**history([30] * 4, 20))
    assert broken(check(_long_share(runs, limit + 0.019), ctx), "long-run-share") == []
    assert broken(check(_long_share(runs, limit + 0.021), ctx), "long-run-share") == [day(0)]


def test_a_marathons_biggest_weeks_allow_a_longer_long_run() -> None:
    weeks = [usual(10, 11, 24), usual(8, 8, 19), usual(6, 6, 8), ten_k_weeks()[-1]]
    ctx = context(**history([45] * 4, 24))
    # Week 0 is the peak, 45 km at 53%; week 1 is 35 km at 54%, so it breaks the 50%.
    marathon = check(plan(weeks, distance_m=42195.0), ctx)
    assert broken(marathon, "long-run-share") == [day(1)]
    assert broken(check(plan(weeks), ctx), "long-run-share") == [day(0), day(1)]


def test_a_week_of_two_runs_has_no_long_run_share() -> None:
    week = detailed((2, "easy", 8), (6, "long", 13))
    assert broken(check(plan(changed(0, week))), "long-run-share") == []


def _half(longest_km: float) -> list[Week]:
    weeks = ten_k_weeks()
    weeks[5] = usual(11, 13, longest_km)
    return weeks


@pytest.mark.parametrize(("longest_km", "breaks"), [(17.5, False), (17.4, True)])
def test_long_run_half(longest_km: float, breaks: bool) -> None:
    report = check(plan(_half(longest_km), distance_m=21097.5))
    assert broken(report, "long-run-half") == [None] * breaks


@pytest.mark.parametrize(("run_on", "breaks"), [(day(0, -1), True), (day(0), False)])
def test_a_half_marathons_long_run_counts_from_the_plans_first_day(
    run_on: date, breaks: bool
) -> None:
    ctx = context()
    ctx["recent_runs"].append({"local_date": run_on.isoformat(), "distance_m": 18000.0})
    report = check(plan(_half(16), distance_m=21097.5), ctx, through=max(THROUGH, run_on))
    assert broken(report, "long-run-half") == [None] * breaks


def _marathon(
    peak_km: float = 30.0, minutes_per_km: float = 6.0
) -> tuple[PlanDraft, dict[str, Any]]:
    """Eight weeks with one long run of ``peak_km`` in week 4, counted from 0, the rest 20 km."""
    weeks = [usual(12, 14, 20) for _ in range(7)]
    weeks[4] = usual(12, 14, peak_km)
    weeks.append(detailed((1, "easy", 8), (3, "strides", 6), (6, "race", 42.195)))
    draft = plan(weeks, distance_m=42195.0)
    for week in draft.weeks:
        for s in week.sessions:
            if s.kind == "long":
                s.planned_duration_s = (s.planned_distance_m or 0) / 1000 * minutes_per_km * 60
    return draft, context(**history([50] * 4, 30))


@pytest.mark.parametrize(
    ("peak_km", "breaks"), [(27.4, [None]), (27.5, []), (32.5, []), (32.6, [day(4)])]
)
def test_long_run_marathon_distance(peak_km: float, breaks: list[date | None]) -> None:
    draft, ctx = _marathon(peak_km=peak_km, minutes_per_km=5.5)
    assert broken(check(draft, ctx), "long-run-marathon") == breaks


@pytest.mark.parametrize(("peak_km", "breaks"), [(26.5, []), (26.6, [day(4)]), (25.4, [None])])
def test_a_slow_marathoner_stops_at_three_hours_and_a_quarter(
    peak_km: float, breaks: list[date | None]
) -> None:
    """At 7:30/km, 3 h 15 min is 26 km, which is then both the least and the most."""
    draft, ctx = _marathon(peak_km=peak_km, minutes_per_km=7.5)
    assert broken(check(draft, ctx), "long-run-marathon") == breaks


def _marathon_on(race_offset: int, weeks: list[Week]) -> PlanDraft:
    """A marathon on that weekday of the week after ``weeks``."""
    race_week = detailed((race_offset, "race", 42.195))
    return plan([*weeks, race_week], distance_m=42195.0, race_offset=race_offset)


def _long_run_breaches(draft: PlanDraft) -> list[date | None]:
    return broken(check(draft, context(recent_runs=[])), "long-run-marathon")


@pytest.mark.parametrize(
    ("race_offset", "counted"), [(0, [1, 2, 3]), (4, [2, 3, 4]), (5, [2, 3, 4]), (6, [2, 3, 4])]
)
def test_the_long_run_window_fits_every_race_day_and_an_outline_agrees(
    race_offset: int, counted: list[int]
) -> None:
    """The Sunday of week 4 is 15 days before a Monday race in week 7, and 19 before a Friday's."""
    for written in (usual(12, 14, 30), outline(56, 30)):
        passing = [
            n
            for n in range(7)
            if not _long_run_breaches(
                _marathon_on(race_offset, changed(n, written, [usual(12, 14, 20)] * 7))
            )
        ]
        assert passing == counted


@pytest.mark.parametrize(("days", "breaks"), [(17, True), (18, False), (38, False), (39, True)])
def test_the_long_run_is_three_to_five_weeks_before_to_the_nearest_week(
    days: int, breaks: bool
) -> None:
    week, weekday = divmod(7 * 7 + 6 - days, 7)
    weeks = changed(week, detailed((weekday, "long", 30)), [usual(12, 14, 20)] * 7)
    assert _long_run_breaches(_marathon_on(6, weeks)) == [None] * breaks


@pytest.mark.parametrize(("race_offset", "too_late"), [(3, True), (4, False)])
def test_a_plan_is_too_late_for_the_long_run_once_its_window_has_passed(
    race_offset: int, too_late: bool
) -> None:
    """Its first day is 17 days before a Thursday race and 18 before a Friday one."""
    draft = _marathon_on(race_offset, [usual(12, 14, 20)] * 2)
    report = check(draft, context(recent_runs=[]))
    assert broken(report, "long-run-marathon") == [None] * (not too_late)
    assert any("The plan starts too late" in n for n in report.notes) == too_late


def _race_week(km: float) -> PlanDraft:
    return plan(changed(7, detailed((1, "easy", km / 2), (3, "easy", km / 2), (6, "race", 10))))


@pytest.mark.parametrize(("km", "breaks"), [(9.3, False), (9.1, True), (24.7, False), (24.9, True)])
def test_taper(km: float, breaks: bool) -> None:
    """The biggest week is 40 km: 75% off and two points more is 9.2 km, 40% less two is 24.8 km."""
    assert broken(check(_race_week(km)), "taper-10k") == [day(7)] * breaks


def test_a_marathon_taper_falls_every_week() -> None:
    falling, ctx = _marathon()
    weeks = falling.model_dump()["weeks"]
    weeks[6]["sessions"][2]["planned_distance_m"] = 14000.0
    down = PlanDraft.model_validate({**falling.model_dump(), "weeks": weeks})
    assert broken(check(down, ctx), "taper-marathon") == []
    # Week 6 repeats week 5's 46 km.
    assert broken(check(falling, ctx), "taper-marathon") == [day(6)]


@pytest.mark.parametrize(("before", "after", "breaks"), [(16, 10, False), (26, 0, True)])
def test_the_taper_counts_only_runs_before_the_race(
    before: float, after: float, breaks: bool
) -> None:
    """A Saturday race: 16 km is 60% below the 40 km peak, and 26 km is 35%."""
    runs = [(1, "easy", before / 2), (3, "easy", before / 2), (5, "race", 10.0)]
    if after:
        runs.append((6, "easy", after))
    draft = plan(changed(7, detailed(*runs)), race_offset=5)
    assert broken(check(draft), "taper-10k") == [day(7)] * breaks


def test_a_marathon_race_week_falls_without_the_runs_after_the_race() -> None:
    weeks = [usual(12, 14, 20)] * 4 + [usual(12, 14, 30), usual(9, 10, 16), usual(6, 7, 9)]
    runs = [(1, "easy", 9.0), (3, "easy", 8.0), (5, "race", 42.195), (6, "easy", 8.0)]
    ctx = context(**history([50] * 4, 30))
    # 17 km before the race follows 22 km, and the 8 km after it would make it 25 km.
    draft = plan([*weeks, detailed(*runs)], distance_m=42195.0, race_offset=5)
    assert broken(check(draft, ctx), "taper-marathon") == []


@pytest.mark.parametrize(("km", "breaks"), [(14, False), (22, True)])
def test_a_thursday_race_tapers_over_the_seven_days_before_it(km: float, breaks: bool) -> None:
    """The race week holds 6 km; with ``km`` from the Thursday before, 20 or 28 km of 40."""
    before = detailed((1, "easy", 8), (3, "intervals", km / 2), (6, "long", km / 2))
    race_week = detailed((1, "easy", 6), (3, "race", 10))
    draft = plan([*ten_k_weeks()[:6], before, race_week], race_offset=3)
    assert broken(check(draft), "taper-10k") == [day(7)] * breaks


def _nine_weeks() -> list[Week]:
    weeks = ten_k_weeks()
    return [*weeks[:6], usual(10, 11, 15), *weeks[6:]]


def test_checkpoint() -> None:
    assert broken(check(ten_k()), "checkpoint-10k") == []
    assert broken(check(plan(_nine_weeks())), "checkpoint-10k") == [None]

    def with_checkpoint(session: str, target: float | None) -> RuleReport:
        point = {"session_id": session, "description": "A test", "target_time_s": target}
        return check(plan(_nine_weeks(), checkpoints=[point]))

    assert broken(with_checkpoint("w4-3-intervals", 1300.0), "checkpoint-10k") == []
    assert broken(with_checkpoint("w4-3-intervals", None), "checkpoint-10k") == [None]
    assert broken(with_checkpoint("w8-6-race", 2600.0), "checkpoint-10k") == [None]


# -- the rule ids and the outline's fields --------------------------------------


def test_every_open_week_and_key_session_names_a_rule() -> None:
    data = ten_k().model_dump()
    data["assessment"]["rules"] = []
    data["weeks"][2]["rules"] = []
    for session in data["weeks"][3]["sessions"]:
        session["rules"] = []
    data["weeks"][7]["sessions"][2]["rules"] = []
    problems = check(PlanDraft.model_validate(data)).problems
    # Neither the easy run nor the goal race needs one.
    assert [p.split(" names no rule")[0] for p in problems] == [
        "the assessment",
        "week of 2027-03-15 has not ended and",
        "session w3-3-intervals is a long or hard run and",
        "session w3-6-long is a long or hard run and",
    ]


def test_a_rule_id_exists_and_covers_the_goals_distance() -> None:
    data = ten_k().model_dump()
    data["assessment"]["rules"] = ["length-10k", "length-5k"]
    data["weeks"][0]["rules"] = ["nonsense"]
    data["weeks"][0]["sessions"][0]["rules"] = ["taper-half"]
    problems = check(PlanDraft.model_validate(data)).problems
    assert [p.split(",")[0] for p in problems] == [
        "the assessment names the rule length-5k",
        "the week of 2027-03-01 names the rule nonsense",
        "session w0-1-easy names the rule taper-half",
    ]


def test_an_outline_states_its_long_run_and_hard_sessions_and_a_detailed_week_does_not() -> None:
    missing = check(plan(changed(4, outline(37.5, None, None)))).problems
    assert missing == [
        "week of 2027-03-29 is an outline and needs long_run_m",
        "week of 2027-03-29 is an outline and needs hard_sessions",
    ]
    twice = check(plan(changed(0, usual(8, 10, 13, long_run_m=13000.0)))).problems
    assert twice == [
        "week of 2027-03-01 is detailed, so its sessions give its long_run_m; leave it out"
    ]
    impossible = check(plan(changed(4, outline(10, 12)))).problems
    assert any("more than its planned distance" in p for p in impossible)


# -- the plans that do not fit the usual shape -----------------------------------


def test_a_store_without_any_history_is_checked_against_the_plan_itself() -> None:
    """No runs, no weeks, no series, no zones and no band."""
    empty: dict[str, Any] = {
        "generated_for": MONDAY.isoformat(),
        "freshness": {"newest_run_local_date": None},
        "predictions": {"items": [], "recent_best_efforts": []},
        "fitness_now": {"best_efforts_vdot": None},
        "fitness_peak": None,
        "zones": None,
    }
    # Its first run is as long as the ones after it, since nothing else says what is usual.
    draft = plan(changed(0, usual(12, 10, 13)))
    report = check(draft, empty, through=None)
    # The first run has nothing before it: that is a remark, not a breach.
    assert report.problems == []
    assert any("no run is known in the 30 days before it" in n for n in report.notes)
    assert report.verdict is not None and report.verdict.allowed == "possible"
    bare = check(draft, {}, through=None)
    assert bare.problems == []


def test_a_plan_of_the_race_week_alone() -> None:
    report = check(plan([ten_k_weeks()[-1]]))
    assert report.problems == []


@pytest.mark.parametrize("distance_m", [21097.5, 42195.0])
def test_a_goal_within_two_weeks_has_no_time_for_a_long_run(distance_m: float) -> None:
    weeks = [usual(7, 8, 13), detailed((1, "easy", 7), (3, "easy", 5), (6, "race", 21.1))]
    report = check(plan(weeks, distance_m=distance_m))
    assert not any(b.rule.startswith("long-run-") for b in report.breaches if b.week is None)
    assert any("The plan starts too late for a run of" in n for n in report.notes)


def test_a_queued_goal_is_measured_against_the_plan_before_it() -> None:
    """Its first week follows four weeks nobody has run yet."""
    first = ten_k()
    later = plan([usual(9, 10, 13), *ten_k_weeks()[3:]], first=8, distance_m=10000.0)
    alone = check(later)
    # Alone, nothing is run or planned in the month before it, so its first steps need a reason.
    assert day(8) in broken(alone, "single-run") and day(8) in broken(alone, "week-distance")
    queued = check(later, others=[first])
    # 32 km against the 40 km of three weeks before, 13 km against the 16 km.
    assert day(8) not in broken(queued, "week-distance")
    assert day(8) not in broken(queued, "single-run")
    big = plan([usual(16, 17, 20), *ten_k_weeks()[3:]], first=8)
    report = check(big, others=[first])
    assert day(8) in broken(report, "week-distance")
    assert day(8) in broken(report, "single-run")


def test_a_queued_goal_behind_a_plan_without_long_runs_is_remarked_on() -> None:
    """A plan accepted before the rules existed has outline weeks that do not say."""
    old = plan([*ten_k_weeks()[:5], outline(40, None, None), outline(30, None), ten_k_weeks()[-1]])
    later = plan([usual(9, 10, 18), *ten_k_weeks()[3:]], first=8)
    report = check(later, others=[old])
    assert broken(report, "single-run") == []
    assert any("does not say how long its long run is" in n for n in report.notes)


def _revision_context(weeks_run: list[float], longest_km: float, through: date) -> dict[str, Any]:
    ctx = context(freshness={"newest_run_local_date": through.isoformat()})
    ctx["weekly"] += [
        {"period_start": day(n).isoformat(), "distance_m": km * 1000, "trimp_running": None}
        for n, km in enumerate(weeks_run)
    ]
    ctx["recent_runs"] = [
        {"local_date": through.isoformat(), "distance_m": longest_km * 1000, "moving_time_s": 1}
    ]
    return ctx


def test_a_revision_is_not_held_to_weeks_that_have_ended() -> None:
    """Weeks 0 and 1 broke everything and named no rule; they are frozen."""
    bad = detailed((1, "intervals", 5), (3, "tempo", 5), (6, "long", 40), rules=[])
    draft = plan([bad, bad, *ten_k_weeks()[2:]])
    through = day(1, 6)
    ctx = _revision_context([31, 34], 14, through)
    report = check(draft, ctx, through=through, previous=accepted(draft))
    assert report.problems == []


def test_a_revision_is_measured_from_what_was_run_not_what_was_planned() -> None:
    """Week 1 planned 34 km and 14 km, and 20 km and 8 km were run."""
    draft = ten_k()
    through = day(1, 6)
    ctx = _revision_context([20, 20], 8, through)
    ctx["weekly"] = ctx["weekly"][-2:]
    report = check(draft, ctx, through=through, previous=accepted(draft))
    assert broken(report, "week-distance") == [day(2)]
    assert broken(report, "single-run")[0] == day(2)


@pytest.mark.parametrize("ran", [False, True])
def test_sessions_missed_in_a_layoff_do_not_count_as_training(ran: bool) -> None:
    """Weeks 0 and 1 are over: run as planned, or not run at all since the plan began."""
    through = day(1, 6) if ran else THROUGH
    ctx = _revision_context([31, 34] if ran else [0, 0], 14 if ran else 12, through)
    ctx["generated_for"] = day(2).isoformat()
    report = check(ten_k(), ctx, through=through)
    assert (day(2) in broken(report, "week-distance")) == (not ran)
    assert (day(2) in broken(report, "single-run")) == (not ran)
    assert not {day(0), day(1)} & {b.week for b in report.breaches}


def _after_weeks_off(weeks_off: int) -> tuple[list[Week], dict[str, Any], int]:
    """40 km, 16 km the longest, in week 0, then weeks off, then a 37 km week of 100 TRIMP."""
    back = weeks_off + 1
    ctx = _revision_context([40.0] + [0.0] * weeks_off, 16, day(0, 3))
    for row in ctx["weekly"]:
        row["trimp_running"] = 100.0 if row["distance_m"] else 0.0
    ctx["generated_for"] = day(back).isoformat()
    ctx["zones"] = {"trimp_per_minute": [1.0, 2.0, 3.0, 4.0, 5.0]}
    first = usual(12, 12, 13, planned_zone_minutes=[80, 10, 0, 0, 0])
    return changed(back, first), ctx, back


STEP_RULES = ["single-run", "week-distance", "week-load"]


@pytest.mark.parametrize(("weeks_off", "breaks"), [(3, False), (4, True)])
def test_the_first_run_and_week_after_a_month_off_need_a_reason(
    weeks_off: int, breaks: bool
) -> None:
    weeks, ctx, back = _after_weeks_off(weeks_off)
    report = check(plan(weeks), ctx, through=day(0, 3))
    refused = [p for p in report.problems if "has not run" in p]
    assert [r for r in STEP_RULES if day(back) in broken(report, r)] == STEP_RULES * breaks
    assert len(refused) == 3 * breaks
    assert all("nothing recent to measure" in p for p in refused)

    reasons = [
        {"rule": rule, "week_start": day(back), "reason": "Back from a month off"}
        for rule in STEP_RULES
    ]
    excused = check(plan(weeks, rule_exceptions=reasons), ctx, through=day(0, 3))
    assert not any("has not run" in p for p in excused.problems)


def test_a_new_stores_first_run_and_week_are_remarked_on_not_refused() -> None:
    ctx = context(weekly=[], recent_runs=[], zones={"trimp_per_minute": [1.0, 2.0, 3.0, 4.0, 5.0]})
    report = check(plan(changed(0, usual(12, 10, 13))), ctx, through=None)
    assert not any(day(0) in broken(report, rule) for rule in STEP_RULES)
    for rule in STEP_RULES:
        assert any(f"cannot be held to the {rule} step" in n for n in report.notes)


def test_a_week_after_runs_without_heart_rate_has_its_load_remarked_on() -> None:
    draft, ctx = _priced(100.0)
    for row in ctx["weekly"]:
        row["trimp_running"] = None
    report = check(draft, ctx)
    assert day(0) not in broken(report, "week-load")
    assert any("cannot be held to the week-load step" in n for n in report.notes)


def test_weeks_without_running_are_not_building_weeks() -> None:
    """Two weeks run, seven empty, then 12, 13, 14 and 15 km: only the fourth back breaches."""
    back = [usual(3, 3, 6), usual(3, 4, 6), usual(4, 4, 6), usual(4, 4, 7)]
    weeks = [*ten_k_weeks()[:2], *[usual(8, 10, 13)] * 7, *back, ten_k_weeks()[-1]]
    ctx = _revision_context([31.0, 34.0] + [0.0] * 7, 14, day(1, 6))
    ctx["generated_for"] = day(9).isoformat()
    report = check(plan(weeks), ctx, through=day(1, 6))
    assert broken(report, "recovery-week") == [day(12)]


def test_a_marathon_goal_after_a_layoff_counts_the_weeks_without_running() -> None:
    """Four weeks of 41 km and then two of none average 20.5 km over the last four."""
    ctx = context(**history([41] * 4, 20))
    ctx["weekly"] += [{"period_start": day(n).isoformat(), "distance_m": 0.0} for n in (0, 1)]
    ctx["generated_for"] = day(2).isoformat()
    draft = plan([outline(40, 20)] * 5 + ten_k_weeks()[-1:], distance_m=42195.0)
    report = check(draft, ctx)
    assert report.verdict is not None
    assert report.verdict.needed == pytest.approx(vdot(42195.0, draft.goal.target_time_s / 1.08))


@pytest.mark.parametrize(("run_km", "breaks"), [(9.0, False), (20.0, True)])
def test_a_week_under_way_counts_what_was_run_and_what_is_left(run_km: float, breaks: bool) -> None:
    """Week 1 has 25 km left after its Tuesday run, and follows a week of 31 km."""
    through = day(1, 1)
    ctx = _revision_context([31, run_km], run_km, through)
    ctx["generated_for"] = day(1, 2).isoformat()
    report = check(ten_k(), ctx, through=through)
    assert (day(1) in broken(report, "week-distance")) == breaks


def _under_way(today: int, run_on: int, km: float) -> dict[str, Any]:
    """Week 0 on weekday ``today``, its newest stored run ``km`` long on weekday ``run_on``."""
    ctx = _revision_context([km if run_on >= 0 else 0], km, day(0, run_on))
    ctx["generated_for"] = day(0, today).isoformat()
    return ctx


@pytest.mark.parametrize(
    ("verdict", "run_on", "breaks"),
    [
        ("missed", 2, False),
        ("done", 1, True),
        ("moved", 2, True),
        ("replaced", 1, False),
        (None, -1, False),
        (None, 1, True),
        (None, 2, True),
    ],
)
def test_a_hard_session_counts_in_the_week_under_way_only_when_it_was_run(
    verdict: str | None, run_on: int, breaks: bool
) -> None:
    """Tuesday's intervals are over on Thursday, whose intervals are the week's one left."""
    week = detailed((1, "intervals", 8), (3, "intervals", 10), (6, "long", 13))
    outcomes = [] if verdict is None else [{"session_id": "w0-1-intervals", "verdict": verdict}]
    draft = plan(changed(0, week), outcomes=outcomes)
    report = check(draft, _under_way(3, run_on, 8), through=day(0, run_on))
    assert broken(report, "hard-sessions") == [day(0)] * breaks


def test_a_replaced_session_is_still_one_of_the_weeks_runs() -> None:
    """Two hard sessions are left on four runs, which allow two; three runs allow one."""
    week = detailed((1, "intervals", 8), (3, "intervals", 7), (5, "tempo", 6), (6, "long", 13))
    for verdict, breaks in (("replaced", False), ("missed", True)):
        outcomes = [{"session_id": "w0-1-intervals", "verdict": verdict}]
        draft = plan(changed(0, week), runs_per_week=4, outcomes=outcomes)
        report = check(draft, _under_way(2, 1, 8), through=day(0, 1))
        assert broken(report, "hard-sessions") == [day(0)] * breaks


@pytest.mark.parametrize(
    ("ran", "long_km", "breaks"), [(False, 16, False), (False, 17, True), (True, 17, False)]
)
def test_the_long_run_share_of_the_week_under_way_leaves_out_a_missed_run(
    ran: bool, long_km: float, breaks: bool
) -> None:
    """Without Tuesday's 10 km the week is 15 km and the long run: 16 is 51.6% and 17 is 53%."""
    week = detailed((1, "easy", 10), (2, "easy", 10), (4, "easy", 5), (6, "long", long_km))
    run_on = 1 if ran else -1
    draft = plan(changed(0, week), runs_per_week=4)
    report = check(draft, _under_way(2, run_on, 10), through=day(0, run_on))
    assert broken(report, "long-run-share") == [day(0)] * breaks


def test_the_long_run_share_reads_a_long_run_already_done_at_what_was_run() -> None:
    """Tuesday's 13 km of 31 were run as 20 km, with 18 km left: 53%."""
    week = detailed((1, "long", 13), (3, "easy", 10), (6, "easy", 8))
    draft = plan(changed(0, week))
    report = check(draft, _under_way(2, 1, 20), through=day(0, 1))
    assert broken(report, "long-run-share") == [day(0)]


def test_an_ended_weeks_exception_is_kept_and_none_is_added() -> None:
    reason = {"rule": "single-run", "week_start": day(0), "reason": "A relay"}
    through = day(1, 6)
    ctx = _revision_context([31, 34], 14, through)
    before = accepted(ten_k(rule_exceptions=[reason]))

    kept = check(ten_k(rule_exceptions=[reason]), ctx, through=through, previous=before)
    assert kept.problems == []
    # A kept reason matches no breach any more, and nothing is said about it.
    assert not any("matches no breach" in n for n in kept.notes)
    [dropped] = check(ten_k(), ctx, through=through, previous=before).problems
    assert "missing from the draft or differs" in dropped
    [added] = check(
        ten_k(rule_exceptions=[reason]), ctx, through=through, previous=accepted(ten_k())
    ).problems
    assert "past weeks are frozen" in added


def test_a_retired_rule_in_a_frozen_week_does_not_block_a_revision() -> None:
    weeks = ten_k_weeks()
    weeks[0]["rules"] = ["retired-rule"]
    through = day(1, 6)
    ctx = _revision_context([31, 34], 14, through)
    draft = plan(weeks)
    assert check(draft, ctx, through=through, previous=accepted(draft)).problems == []


def test_a_closing_version_is_not_held_to_the_rules() -> None:
    weeks = [usual(20, 20, 40, rules=[])] * 3 + ten_k_weeks()[-1:]
    draft = plan(weeks, needs=60.0, result={"time_s": 2700.0, "achieved": False})
    assert check(draft, through=day(3, 6)).problems == []


def test_weeks_out_of_order_are_left_to_the_structural_checks() -> None:
    data = ten_k().model_dump()
    data["weeks"].reverse()
    assert check(PlanDraft.model_validate(data)).breaches == []
    data["weeks"] = []
    assert check(PlanDraft.model_validate(data)).breaches == []
