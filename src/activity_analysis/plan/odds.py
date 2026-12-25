"""A goal's odds on each day of its plan, from what was known that day.

``analysis.goal_odds`` has the definition. Here each day gets the version that
was in force, the series and the past errors as they stood, and the gain that
version still expected from that day to the race:

    expected on race day = series that day + (race week's value - the plan's line that day)

The plan's line runs from the series' value the version was written on, at its
``data_through``, through each later week's ``expected_vdot``, as
``planMath.expectedLine`` draws it. It starts on the day the version was written
rather than on ``data_through``, so on that day none of the gain is spent and
the sum is the race week's ``expected_vdot``, which the verdict is read from.

Nothing is stored here and nothing is measured here: the series and its errors
come from ``recompute``, and ``recompute`` never reads a plan, so a plan
accepted a moment ago has its odds without one.
"""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np

from activity_analysis.analysis.fitness import (
    BAND_HORIZON_DAYS,
    MIN_BAND_SCORED_DAYS,
    MIN_PREDICTION_DISTANCE_M,
    vdot,
)
from activity_analysis.analysis.goal_odds import expected_ceiling, needed_vdot, odds
from activity_analysis.plan.models import GoalIndex, PlanVersion
from activity_analysis.plan.rule_checks import conversion_slower
from activity_analysis.plan.rules import registry, rule_distance

_DAY = timedelta(days=1)


@dataclass(frozen=True)
class Measured:
    """What ``recompute`` stored, as the queries read it."""

    #: ``fitness_series`` on each run's local day, oldest first; a null is a
    #: run with no best-efforts value.
    series: Sequence[tuple[date, float | None]]
    #: ``prediction_errors``: the day an error was made on, and the error.
    errors: Sequence[tuple[date, float]]
    #: Distance run per Monday, zeros included.
    weekly_m: Mapping[date, float]
    #: Every local day with a run.
    run_days: frozenset[date]


@dataclass(frozen=True)
class DayOdds:
    day: date
    version: int
    target_time_s: float
    race_date: date
    #: The share of past errors that reached the gap, 0 to 1.
    probability: float


@dataclass(frozen=True)
class GoalOdds:
    days: list[DayOdds]
    #: Why the newest day has no odds, or None when the last of ``days`` is it.
    reason: str | None


@dataclass(frozen=True)
class _Span:
    """The days ``version`` was the plan: from ``first``, up to but not on ``end``."""

    version: PlanVersion
    first: date
    end: date


def written_on(version: PlanVersion) -> date:
    """The local day a version was written, on the server's clock, which is the athlete's."""
    return version.provenance.created_at.astimezone().date()


def _in_force(index: GoalIndex) -> list[int]:
    """The versions that were the plan at some time, oldest first.

    Every accepted one, and before the first of those every proposal, since
    until then the newest proposal is all the goal has. When a version was
    accepted is not stored, so each counts from the day it was written.
    """
    accepted = [e.number for e in index.versions if e.status in ("accepted", "superseded")]
    first = min(accepted, default=None)
    return sorted(
        e.number
        for e in index.versions
        if e.number in accepted or first is None or e.number < first
    )


def _spans(
    index: GoalIndex,
    versions: Mapping[int, PlanVersion],
    shown: int,
    today: date,
    over: date | None,
) -> list[_Span]:
    """The days of the versions up to ``shown``, which ends the list.

    ``shown`` runs to today, the race or the day another goal took over, or to
    the next version in force. A revision that was turned down has the one day
    it was written on. A closing version plans nothing and has no day, so its
    goal's odds end with the version before it.
    """
    in_force = _in_force(index)
    status = {e.number: e.status for e in index.versions}
    stop = today + _DAY if over is None else min(today + _DAY, over)
    chain = [n for n in in_force if n < shown] + [shown]
    after = next((n for n in in_force if n > shown), None)
    spans = []
    for number, following in zip(chain, [*chain[1:], after], strict=True):
        version = versions[number]
        first = written_on(version)
        end = stop if following is None else min(stop, written_on(versions[following]))
        if number == shown:
            turned_down = shown not in in_force and status[shown] != "proposed"
            end = first + _DAY if turned_down else max(end, first + _DAY)
        end = min(end, version.goal.race_date)
        if version.result is None and first < end:
            spans.append(_Span(version, first, end))
    return spans


class _Known:
    """The stored figures as they stood at the end of a day."""

    def __init__(self, measured: Measured) -> None:
        self._measured = measured
        self._series_days = [d for d, _ in measured.series]
        self._error_days = [d for d, _ in measured.errors]
        self._errors = np.array([e for _, e in measured.errors], dtype=float)
        self._years = registry().value("improvement", "held_within_years")

    def series(self, day: date) -> float | None:
        """The newest run's value on or before ``day``, as ``queries.fitness_on`` has it."""
        count = bisect_right(self._series_days, day)
        return None if count == 0 else self._measured.series[count - 1][1]

    def held(self, day: date) -> float | None:
        """The series' highest value in the years the improvement rule looks back."""
        since = day - timedelta(days=round(365.25 * self._years))
        values = [v for d, v in self._measured.series if since <= d <= day and v is not None]
        return max(values, default=None)

    def errors(self, day: date) -> np.ndarray:
        """The errors whose four weeks were over at the newest run on or before ``day``."""
        count = bisect_right(self._series_days, day)
        if count == 0:
            return self._errors[:0]
        newest = self._series_days[count - 1] - timedelta(days=BAND_HORIZON_DAYS)
        return self._errors[: bisect_right(self._error_days, newest)]

    def slower(self, distance_m: float, day: date) -> float:
        """The marathon's correction on ``day``, whose last whole weeks decide it."""
        through = day if day in self._measured.run_days else day - _DAY
        return conversion_slower(rule_distance(distance_m), through, self._measured.weekly_m.get)


def _line(version: PlanVersion, known: _Known) -> tuple[list[int], list[float]]:
    """The plan's expected line as day ordinals and values, ending on the race."""
    race = version.goal.race_date
    points = [
        (min(w.start_date + timedelta(days=6), race), w.expected_vdot)
        for w in version.weeks
        if w.expected_vdot is not None
    ]
    written, through = written_on(version), version.provenance.data_through
    start = None if through is None else known.series(through)
    if start is None and version.assessment.estimate_s is not None:
        start = vdot(version.goal.distance_m, version.assessment.estimate_s)
    if start is not None:
        points = [(written, start), *((d, v) for d, v in points if d > written)]
    return [d.toordinal() for d, _ in points], [v for _, v in points]


def _day_odds(
    span: _Span, day: date, line: tuple[list[int], list[float]], known: _Known
) -> float | str:
    """The odds on one day, or why there are none."""
    goal = span.version.goal
    now = known.series(day)
    if now is None:
        return "No recent best effort of 1 km or more to start from."
    still_to_gain = line[1][-1] - float(np.interp(day.toordinal(), *line))
    ceiling = expected_ceiling(
        goal.distance_m,
        now,
        known.held(day),
        most_faster=registry().value("improvement", "outer_pct") / 100,
    )
    expected = min(now + still_to_gain, ceiling)
    needed = needed_vdot(
        goal.distance_m, goal.target_time_s, slower=known.slower(goal.distance_m, day)
    )
    errors = known.errors(day)
    found = odds(errors, needed - expected)
    if found is None:
        return (
            f"It needs {MIN_BAND_SCORED_DAYS} days soon followed by a race or an all-out run, "
            f"and has {errors.size}."
        )
    return found


def goal_odds(
    index: GoalIndex,
    versions: Mapping[int, PlanVersion],
    shown: int,
    measured: Measured,
    *,
    today: date,
    over: date | None,
) -> GoalOdds:
    """The odds of ``shown``'s goal on each day from the goal's first version.

    ``over`` is the day another goal became the plan, or None. A day without
    odds is left out. No day reads anything run or planned after it.
    """
    if versions[shown].goal.distance_m < MIN_PREDICTION_DISTANCE_M:
        return GoalOdds([], "There is no prediction for a race under 1 km.")
    spans = _spans(index, versions, shown, today, over)
    known = _Known(measured)
    days: list[DayOdds] = []
    reason: str | None = "This plan has no day before its race."
    for span in spans:
        goal = span.version.goal
        if not span.version.weeks or span.version.weeks[-1].expected_vdot is None:
            reason = "This version was written without an expected fitness on race day."
            continue
        line = _line(span.version, known)
        for n in range((span.end - span.first).days):
            day = span.first + timedelta(days=n)
            found = _day_odds(span, day, line, known)
            reason = found if isinstance(found, str) else None
            if isinstance(found, float):
                number = span.version.provenance.number
                days.append(DayOdds(day, number, goal.target_time_s, goal.race_date, found))
    return GoalOdds(days, reason)
