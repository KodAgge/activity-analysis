"""The last four weeks' distance against the four weeks before them.

The last four weeks are known only up to the latest recorded activity: the
week in progress is unfinished, and a store may end some days before today.
The comparison stops both spans on that day, the earlier one four weeks before
it, so each holds the same number of days. Four whole earlier weeks would read
as a drop for an athlete who trains evenly.

See ``docs/reference/math/volume-change.md`` for the derivation.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date

from activity_analysis.analysis.consistency import WEEK, week_end, week_start

#: How many weeks each side holds, the current one included.
SPAN_WEEKS = 4

#: Below this distance in the earlier weeks no ratio is given: a percentage
#: of almost nothing says how small the base was, not how much more was run.
MIN_RATIO_BASE_M = 10_000.0


@dataclass(frozen=True)
class VolumeChange:
    earlier_distance_m: float
    change_m: float
    #: ``change_m`` over ``earlier_distance_m``. ``None`` when the earlier
    #: weeks hold less than ``MIN_RATIO_BASE_M``, nothing included.
    change_ratio: float | None


@dataclass(frozen=True)
class RecentVolume:
    distance_m: float
    #: ``None`` when the two spans cannot be compared; see ``recent_volume``.
    change: VolumeChange | None


def recent_volume(
    runs: Iterable[tuple[date, float | None]], *, today: date, history_through: date | None
) -> RecentVolume:
    """The last four weeks' distance, and its change from the four before.

    ``runs`` is every run's local date and distance. ``history_through`` is
    the date of the latest activity of any sport, where the store's history
    ends.

    The recent span ends on the current week's Sunday rather than today, the
    bound every overview field has, so a run a wrong clock stamped later this
    week counts here as it does in the week's own total.

    The change stops both spans at ``history_through``, never later than
    today, so the days after the latest activity are in neither.

    There is no change when the history does not cover both spans: the first
    run is after the earlier span's first week, or the latest activity is
    before the last finished week, which makes that week unknown rather than
    a week off.
    """
    this_week = week_start(today)
    recent_from = this_week - WEEK * (SPAN_WEEKS - 1)
    earlier_from = recent_from - WEEK * SPAN_WEEKS
    through = today if history_through is None else min(history_through, today)
    earlier_through = through - WEEK * SPAN_WEEKS

    recent = compared = earlier = 0.0
    first: date | None = None
    for day, distance_m in runs:
        first = day if first is None else min(first, day)
        if recent_from <= day <= week_end(today):
            recent += distance_m or 0.0
            if day <= through:
                compared += distance_m or 0.0
        elif earlier_from <= day <= earlier_through:
            earlier += distance_m or 0.0

    covered = (
        first is not None
        and week_start(first) <= earlier_from
        and history_through is not None
        and history_through >= this_week - WEEK
    )
    if not covered:
        return RecentVolume(distance_m=recent, change=None)
    change_m = compared - earlier
    return RecentVolume(
        distance_m=recent,
        change=VolumeChange(
            earlier_distance_m=earlier,
            change_m=change_m,
            change_ratio=change_m / earlier if earlier >= MIN_RATIO_BASE_M else None,
        ),
    )
