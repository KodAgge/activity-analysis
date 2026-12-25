"""A goal's odds, on synthetic series and errors with known answers.

The errors are the whole numbers' worth of VDOT from -5 to +5 in equal
shares unless a test says otherwise, so a gap's share is counted by hand.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import numpy as np
import pytest

from activity_analysis.analysis.fitness import (
    BAND_HORIZON_DAYS,
    BAND_QUANTILES,
    MIN_BAND_SCORED_DAYS,
    time_for_vdot,
    vdot,
)
from activity_analysis.analysis.goal_odds import odds
from activity_analysis.plan.models import GoalIndex, PlanVersion, Provenance
from activity_analysis.plan.odds import GoalOdds, Measured, goal_odds
from tests.test_plan_rule_checks import (
    AT_RACE,
    MONDAY,
    NOW,
    THROUGH,
    band,
    check,
    context,
    day,
    history,
    ten_k,
)

ERRORS = np.tile(np.arange(-5.0, 6.0), 40)
#: The race of ``ten_k``, on its last Sunday.
RACE = day(7, 6)


def test_the_odds_are_the_share_of_errors_that_reach_the_gap() -> None:
    found = [odds(ERRORS, gap) for gap in (-6.0, 0.0, 0.5, 4.0, 4.5, 6.0)]
    assert found == pytest.approx([1.0, 6 / 11, 5 / 11, 2 / 11, 1 / 11, 0.0])
    assert odds(ERRORS[: MIN_BAND_SCORED_DAYS - 1], 0.0) is None


# -- the days of a plan ---------------------------------------------------------


def version(number: int, written: date, needs: float = AT_RACE + 1.5, **fields: Any) -> PlanVersion:
    provenance = Provenance(
        number=number,
        revises=None,
        created_at=datetime(written.year, written.month, written.day, 12, tzinfo=UTC),
        data_through=written - timedelta(days=1),
        snapshot=[],
    )
    return PlanVersion(**ten_k(needs=needs, **fields).model_dump(), provenance=provenance)


def measured(
    series: dict[date, float | None] | None = None, *, errors_end: date | None = None
) -> Measured:
    """``NOW`` on every day from two years before the plan to its race, ``series`` over it."""
    days = [MONDAY + timedelta(days=n) for n in range(-730, 100)]
    values = {d: NOW for d in days} | (series or {})
    end = errors_end or THROUGH - timedelta(days=BAND_HORIZON_DAYS)
    dated = [(end - timedelta(days=ERRORS.size - 1 - n), float(e)) for n, e in enumerate(ERRORS)]
    return Measured(sorted(values.items()), dated, {}, frozenset(days))


def run(
    versions: list[PlanVersion],
    statuses: list[str],
    *,
    shown: int | None = None,
    today: date,
    over: date | None = None,
    stored: Measured | None = None,
    status: str = "active",
) -> GoalOdds:
    numbered = {v.provenance.number: v for v in versions}
    index = GoalIndex.model_validate(
        {
            "goal_id": "synthetic",
            "status": status,
            "versions": [
                {"number": n, "status": s} for n, s in zip(numbered, statuses, strict=True)
            ],
        }
    )
    return goal_odds(
        index,
        numbered,
        max(numbered) if shown is None else shown,
        measured() if stored is None else stored,
        today=today,
        over=over,
    )


def spans(found: GoalOdds) -> list[tuple[int, date, date]]:
    """Each version's first and last day among the points, in order."""
    out: list[tuple[int, date, date]] = []
    for point in found.days:
        if out and out[-1][0] == point.version:
            out[-1] = (point.version, out[-1][1], point.day)
        else:
            out.append((point.version, point.day, point.day))
    return out


@pytest.mark.parametrize("gap", [-0.5, -0.05, 0.05, 1.5, 3.95, 4.05, 6.0])
def test_on_the_day_it_is_written_a_plans_odds_come_from_the_verdicts_gap(gap: float) -> None:
    needs = AT_RACE + gap
    fast = float(np.quantile(ERRORS, BAND_QUANTILES[1]))
    item = band()
    item["models"][0]["low_s"] = time_for_vdot(10000.0, NOW + fast)
    draft = ten_k(needs=needs)
    report = check(draft, context(predictions={"items": [item], "recent_best_efforts": []}))
    assert report.verdict is not None
    [point] = run([version(1, MONDAY, needs)], ["accepted"], today=MONDAY).days
    shortfall = report.verdict.needed - report.verdict.expected
    assert point.probability == pytest.approx((shortfall <= ERRORS).mean())
    # The band's edge is a quantile of the same errors, so unlikely is always the low end.
    assert (report.verdict.allowed == "unlikely") == (point.probability < 0.16)


def test_a_day_reads_the_series_that_day_and_the_gain_the_plan_still_expected() -> None:
    """The plan expects 45 on its first day and 46 from its first Sunday on, and
    needs 47.5: a gap of 1.5 to begin with. A series that has gained the whole
    1 by then keeps it; one that has gained 2 has 0.5 left; one still on 45 has 2.5."""
    sunday = day(0, 6)

    def on_sunday(value: float) -> float:
        stored = measured({sunday + timedelta(days=n): value for n in range(3)})
        return (
            run([version(1, MONDAY)], ["accepted"], today=sunday, stored=stored)
            .days[-1]
            .probability
        )

    assert on_sunday(NOW + 1) == pytest.approx((ERRORS >= 1.5).mean())
    assert on_sunday(NOW + 2) == pytest.approx((ERRORS >= 0.5).mean())
    assert on_sunday(NOW) == pytest.approx((ERRORS >= 2.5).mean())


def test_a_day_uses_nothing_run_after_it() -> None:
    """The same first week, whatever the series and the errors do from the second on."""
    through = day(1)
    later = {day(1, n): NOW + 5 for n in range(20)}
    versions = [version(1, MONDAY)]
    known = run(versions, ["accepted"], today=through).days[:7]
    assert len(known) == 7
    rewritten = run(versions, ["accepted"], today=through, stored=measured(later)).days[:7]
    assert rewritten == known
    # An error is known once its four weeks are over: a store whose errors run on
    # for 100 days more has the same ones on the first day, and too few long before.
    long = measured(errors_end=THROUGH + timedelta(days=100))
    early = run(versions, ["accepted"], today=MONDAY, stored=long)
    assert early.days == [] and early.reason is not None
    # Short enough for the lines the plan's card keeps for it; `web/tests/plan.spec.ts` draws it.
    assert early.reason == (
        f"It needs 365 days soon followed by a race or an all-out run, and has {ERRORS.size - 127}."
    )


def test_a_new_target_starts_on_the_day_its_version_was_written() -> None:
    versions = [version(1, MONDAY), version(2, day(1), AT_RACE + 3.5)]
    found = run(versions, ["superseded", "accepted"], today=day(1, 2))
    assert spans(found) == [(1, day(0), day(0, 6)), (2, day(1), day(1, 2))]
    assert found.days[0].target_time_s == versions[0].goal.target_time_s
    assert found.days[-1].target_time_s == versions[1].goal.target_time_s
    # The past keeps the target it had, seen from the old version too.
    assert (
        run(versions, ["superseded", "accepted"], shown=1, today=day(1, 2)).days == found.days[:7]
    )


@pytest.mark.parametrize(
    ("statuses", "shown", "expected"),
    [
        # Before the first acceptance the newest proposal is the plan.
        (["rejected", "proposed"], 2, [(1, day(0), day(0, 6)), (2, day(1), day(2))]),
        (["withdrawn", "accepted"], 2, [(1, day(0), day(0, 6)), (2, day(1), day(2))]),
        # A pending revision runs on; the accepted version beside it does too.
        (["accepted", "proposed"], 2, [(1, day(0), day(0, 6)), (2, day(1), day(2))]),
        (["accepted", "proposed"], 1, [(1, day(0), day(2))]),
        # A revision that was turned down had the day it was written.
        (["accepted", "rejected"], 2, [(1, day(0), day(0, 6)), (2, day(1), day(1))]),
        (["accepted", "rejected"], 1, [(1, day(0), day(2))]),
    ],
)
def test_the_versions_in_force(
    statuses: list[str], shown: int, expected: list[tuple[int, date, date]]
) -> None:
    versions = [version(1, MONDAY), version(2, day(1))]
    assert spans(run(versions, statuses, shown=shown, today=day(2))) == expected


def test_a_version_replaced_the_day_it_was_written_leaves_no_point_but_its_own() -> None:
    versions = [version(1, MONDAY), version(2, MONDAY), version(3, day(1))]
    statuses = ["superseded", "superseded", "accepted"]
    found = run(versions, statuses, today=day(1))
    assert spans(found) == [(2, day(0), day(0, 6)), (3, day(1), day(1))]
    assert spans(run(versions, statuses, shown=1, today=day(1))) == [(1, day(0), day(0))]


def test_the_odds_end_the_day_before_the_race_or_when_another_goal_takes_over() -> None:
    plan = [version(1, MONDAY)]
    after = RACE + timedelta(days=9)
    assert run(plan, ["accepted"], today=after).days[-1].day == RACE - timedelta(days=1)
    archived = run(plan, ["accepted"], today=after, over=day(3), status="archived")
    assert archived.days[-1].day == day(2, 6)
    # A closing version plans nothing: its goal keeps the last odds before the race.
    closing = version(2, RACE + timedelta(days=1)).model_copy(update={"result": object()})
    closed = run([*plan, closing], ["superseded", "accepted"], today=after)
    assert closed.reason is None
    assert spans(closed) == [(1, day(0), RACE - timedelta(days=1))]


def test_a_day_without_odds_says_why() -> None:
    plan = [version(1, MONDAY)]
    no_series = measured({MONDAY: None})
    assert run(plan, ["accepted"], today=MONDAY, stored=no_series).reason == (
        "No recent best effort of 1 km or more to start from."
    )
    old = version(1, MONDAY)
    old.weeks[-1].expected_vdot = None
    assert "without an expected fitness" in str(run([old], ["accepted"], today=MONDAY).reason)
    short = version(1, MONDAY)
    short.goal.distance_m = 800.0
    assert "under 1 km" in str(run([short], ["accepted"], today=MONDAY).reason)
    # A later version that has them clears it.
    found = run([old, version(2, day(1))], ["superseded", "accepted"], today=day(1))
    assert found.reason is None and spans(found) == [(2, day(1), day(1))]


def test_only_a_gain_the_improvement_rule_allows_counts() -> None:
    ceiling = vdot(10000.0, time_for_vdot(10000.0, NOW) * 0.94)
    hopeful = version(1, MONDAY, ceiling + 2.5)
    hopeful.weeks[-1].expected_vdot = 60.0
    [point] = run([hopeful], ["accepted"], today=MONDAY).days
    assert point.probability == pytest.approx((ERRORS >= 2.5).mean())
    # A level the runner has held counts in full.
    held = measured({MONDAY - timedelta(days=300): 60.0})
    [point] = run([hopeful], ["accepted"], today=MONDAY, stored=held).days
    assert point.probability == 1.0


@pytest.mark.parametrize(("weekly_km", "slower"), [(30.0, 0.08), (60.0, 0.05)])
def test_a_marathon_needs_what_the_verdict_says_it_needs(weekly_km: float, slower: float) -> None:
    marathon = version(1, MONDAY)
    marathon.goal.distance_m = 42195.0
    needs = AT_RACE + 1.5
    marathon.goal.target_time_s = time_for_vdot(42195.0, needs) * (1 + slower)
    stored = measured()
    weeks = {
        date.fromisoformat(w["period_start"]): w["distance_m"]
        for w in history([weekly_km] * 4, 12)["weekly"]
    }
    stored = Measured(stored.series, stored.errors, weeks, stored.run_days)
    [point] = run([marathon], ["accepted"], today=MONDAY, stored=stored).days
    assert point.probability == pytest.approx((ERRORS >= 1.5).mean())
