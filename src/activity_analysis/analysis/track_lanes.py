"""How far a track run went, from the lanes the athlete ran it in.

A watch reads a lap of a track long: GPS noise adds a couple of percent, and
an outer lane is longer than lane 1. The trace cannot name the lane, so the
athlete does, one average lane for the reps and one for the rest between
them, and this module turns the seconds spent on the track into metres along
those lanes. The seconds off it keep the watch's metres.

Three steps:

1. **Cut the time on the track into stretches**, each a rep or a rest, by
   speed against the run's own fast running (``stretches``).
2. **Measure each along the oval**: the metres of straight it covered and the
   angle it turned through on the bends. Neither depends on the lane, and
   ``straight + radius * angle`` is its length in any lane.
3. **Scale the watch's metres** in each stretch to that length
   (``step_factors``), so the watch still says how the pace varied inside it.

A run's sums of step 2 are stored in ``track_runs`` (``LaneTotals``), which is
how the app can say what a lane does before ``recompute`` applies it.

Maths: ``docs/reference/math/track-runs.md``, "Correcting the distance from the
lane".
"""

from __future__ import annotations

import math
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
import pandas as pd

from activity_analysis.corrections import CorrectionsError

Floats = npt.NDArray[np.float64]
Bools = npt.NDArray[np.bool_]

#: One straight of a standard 400 m track, in metres. Every lane shares it;
#: only the bends widen.
STRAIGHT_M = 84.39

#: A lap in lane 1, which with the straight gives its bend radius: 36.8 m.
LANE_1_LAP_M = 400.0
LANE_1_RADIUS_M = (LANE_1_LAP_M - 2.0 * STRAIGHT_M) / (2.0 * math.pi)

#: How much further out each lane's bend lies.
LANE_WIDTH_M = 1.22

#: A second is a rep when the run was at least this fraction of its own fast
#: running speed. On the 24 real track runs, on-track seconds thin out to a
#: trough between 0.8 and 0.9, with rests, jogs, warm-ups and cool-downs under
#: it and reps over it.
REP_SPEED_SHARE = 0.8

#: The run's fast running speed is this quantile of its on-track speeds, not
#: its maximum: a finishing kick would otherwise make the rest of a steady run
#: a rest.
FAST_SPEED_QUANTILE = 0.9

#: Speed is read over this many seconds either side, never past the end of an
#: unbroken stretch on the track.
_SPEED_HALF_WINDOW_S = 10

#: A stretch is measured on its own when the watch recorded at least this much
#: over it and read between these ratios of the line the trace itself ran. A
#: shorter one is mostly GPS error at its two ends, and one outside the ratios
#: turned back or milled about, which progress round the oval cannot measure.
#: Real stretches of 150 m and more read 1.00 to 1.07 from the 5th to the 95th
#: percentile.
STEADY_MIN_M = 100.0
STEADY_WATCH_RATIO = (0.95, 1.10)

#: The share of the reps' recorded distance that a lane usually takes away or
#: adds. Over a session the watch reads 1.5% to 8.9% over 400 m a lap, so a
#: rep lane outside this is more likely a slip than a lane. The rest is not
#: held to it: its usual lane, 7 or 8, falls outside in many real sessions.
USUAL_CHANGE = (-0.10, 0.05)

#: A change to the distance on the track this large is refused: no lane of a
#: 400 m track explains it, so the watch's own metres are wrong.
MAX_CHANGE = 0.15


def lane_radius(lane: float) -> float:
    """The bend radius of a lane's running line. A half is the line between two lanes."""
    return LANE_1_RADIUS_M + (lane - 1.0) * LANE_WIDTH_M


def ring_perimeter(radius_m: float) -> float:
    """Metres once around the stadium with bends of ``radius_m``."""
    return 2.0 * STRAIGHT_M + 2.0 * math.pi * radius_m


@dataclass(frozen=True)
class Stretch:
    """Unbroken time on the track, all of it reps or all of it rest."""

    #: The grid steps it covers, ``[start, stop)``; step ``i`` runs from
    #: second ``i`` to second ``i + 1``.
    start: int
    stop: int
    is_rep: bool
    #: What the watch recorded over it.
    recorded_m: float
    #: Progress round the oval: along the straights, and round the bends.
    straight_m: float
    turned_rad: float
    #: Whether that progress measures it; see ``STEADY_WATCH_RATIO``.
    is_steady: bool

    def lane_m(self, lane: float) -> float:
        return self.straight_m + lane_radius(lane) * self.turned_rad


@dataclass(frozen=True)
class LaneTotals:
    """What a run's reps and its rest sum to, in a form any lane can be read from.

    ``straight_m`` and ``turned_rad`` are those of the steady stretches scaled
    up to all of ``recorded_m``, so ``straight_m + radius * turned_rad`` is the
    whole distance in a lane. With no steady stretch there is no turn, and the
    distance is ``recorded_m`` in every lane.
    """

    rep_recorded_m: float
    rep_straight_m: float
    rep_turned_rad: float
    rest_recorded_m: float
    rest_straight_m: float
    rest_turned_rad: float

    def rep_m(self, lane: float) -> float:
        return self.rep_straight_m + lane_radius(lane) * self.rep_turned_rad

    def rest_m(self, lane: float) -> float:
        return self.rest_straight_m + lane_radius(lane) * self.rest_turned_rad


@dataclass(frozen=True)
class LaneEffect:
    """What a pair of lanes does to the distance on the track."""

    on_track_recorded_m: float
    on_track_corrected_m: float
    #: Why the rep lane looks unlikely, for the athlete to read; None when it does not.
    rep_warning: str | None


def _runs_of(mask: Bools) -> Iterator[tuple[int, int]]:
    """The ``[start, stop)`` bounds of each run of True."""
    edges = np.flatnonzero(np.diff(np.concatenate([[False], mask, [False]]).astype(np.int8)))
    yield from zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True)


def _oval_position(along: Floats, across: Floats) -> tuple[Floats, Floats]:
    """Where on the oval each position is: metres of straight and radians of bend.

    Going round once from the end of the lower straight, the bends add
    ``2 pi`` to the second and the straights ``2 * STRAIGHT_M`` to the first.
    One of the two always stands still, whatever the lane.
    """
    half = STRAIGHT_M / 2.0
    right, left, upper = along > half, along < -half, across > 0.0
    straight = np.select(
        [right, left, upper], [0.0, STRAIGHT_M, half - along], STRAIGHT_M + half + along
    )
    turned = np.select(
        [right, left, upper],
        [
            np.arctan2(across, along - half),
            np.arctan2(across, along + half) % (2.0 * math.pi),
            math.pi / 2.0,
        ],
        1.5 * math.pi,
    )
    return straight, turned


def _wrapped_steps(values: Floats, around: float) -> Floats:
    """Step to step change of a value that starts again after ``around``."""
    steps: Floats = (np.diff(values) + around / 2.0) % around - around / 2.0
    return steps


def _speeds(distance_m: Floats, blocks: Sequence[tuple[int, int]]) -> Floats:
    """The speed at each on-track second, over a window inside its own block."""
    speed = np.full(len(distance_m), np.nan)
    for start, stop in blocks:
        at = np.arange(start, stop)
        low = np.maximum(at - _SPEED_HALF_WINDOW_S, start)
        high = np.minimum(at + _SPEED_HALF_WINDOW_S, stop - 1)
        speed[start:stop] = (distance_m[high] - distance_m[low]) / (high - low)
    return speed


def stretches(
    along: Floats, across: Floats, on_track: Bools, distance_m: Floats
) -> tuple[Stretch, ...]:
    """The time on the track, cut into reps and rest, each measured round the oval.

    ``along`` and ``across`` are positions about the track's centre, turned to
    its long axis, and ``on_track`` the moving seconds on it.
    """
    usable = on_track & np.isfinite(distance_m)
    # A single second has no step, so it covers nothing.
    blocks = [(start, stop) for start, stop in _runs_of(usable) if stop - start > 1]
    if not blocks:
        return ()
    speed = _speeds(distance_m, blocks)
    fast = float(np.nanquantile(speed, FAST_SPEED_QUANTILE))
    is_rep = np.nan_to_num(speed) >= REP_SPEED_SHARE * fast

    straight, turned = _oval_position(along, across)
    straight_steps = _wrapped_steps(straight, 2.0 * STRAIGHT_M)
    turned_steps = _wrapped_steps(turned, 2.0 * math.pi)
    radius = np.hypot(along - np.clip(along, -STRAIGHT_M / 2, STRAIGHT_M / 2), across)

    found: list[Stretch] = []
    for block_start, block_stop in blocks:
        # A step belongs to the second it ends at.
        kinds = is_rep[block_start + 1 : block_stop]
        cuts = np.flatnonzero(np.diff(kinds)) + 1
        bounds = [0, *cuts.tolist(), len(kinds)]
        for low, high in zip(bounds[:-1], bounds[1:], strict=True):
            start, stop = block_start + low, block_start + high
            recorded = float(distance_m[stop] - distance_m[start])
            along_straights = float(straight_steps[start:stop].sum())
            round_bends = float(turned_steps[start:stop].sum())
            # Positive whichever way round the run went.
            if along_straights + LANE_1_RADIUS_M * round_bends < 0.0:
                along_straights, round_bends = -along_straights, -round_bends
            traced = along_straights + round_bends * float(np.median(radius[start : stop + 1]))
            found.append(
                Stretch(
                    start=start,
                    stop=stop,
                    is_rep=bool(kinds[low]),
                    recorded_m=recorded,
                    straight_m=along_straights,
                    turned_rad=round_bends,
                    is_steady=(
                        recorded >= STEADY_MIN_M
                        and STEADY_WATCH_RATIO[0] * traced
                        <= recorded
                        <= STEADY_WATCH_RATIO[1] * traced
                    ),
                )
            )
    return tuple(found)


def _sums(found: Sequence[Stretch], *, reps: bool) -> tuple[float, float, float]:
    """Recorded metres, and the straight and turn they stand for, of one kind of stretch."""
    kind = [stretch for stretch in found if stretch.is_rep == reps]
    recorded = sum((s.recorded_m for s in kind), 0.0)
    steady = [stretch for stretch in kind if stretch.is_steady]
    if not steady:
        return recorded, recorded, 0.0
    up = recorded / sum(s.recorded_m for s in steady)
    return (
        recorded,
        up * sum(s.straight_m for s in steady),
        up * sum(s.turned_rad for s in steady),
    )


def lane_totals(found: Sequence[Stretch]) -> LaneTotals:
    return LaneTotals(*_sums(found, reps=True), *_sums(found, reps=False))


def _change(corrected_m: float, recorded_m: float) -> float:
    return corrected_m / recorded_m - 1.0 if recorded_m > 0.0 else 0.0


def _rep_warning(lane: float, change: float) -> str | None:
    """Why a rep lane looks like a slip, or None when the watch's usual error explains it."""
    if USUAL_CHANGE[0] <= change <= USUAL_CHANGE[1]:
        return None
    if change > 0.0:
        return (
            f"Lane {lane:g} makes the reps {change:.1%} longer than the watch recorded, "
            "and a watch usually reads a track long. Check the lane."
        )
    return (
        f"Lane {lane:g} makes the reps {-change:.1%} shorter than the watch recorded, "
        f"more than the {-USUAL_CHANGE[0]:.0%} a watch usually reads long by at most. "
        "Check the lane."
    )


def require_measured(totals: LaneTotals) -> None:
    """Raises ``CorrectionsError`` when the trace measured no rep, so no lane can be applied."""
    if totals.rep_turned_rad <= 0.0:
        raise CorrectionsError(
            "the trace does not follow the track steadily enough to measure the reps"
        )


def lane_effect(totals: LaneTotals, rep_lane: float, rest_lane: float) -> LaneEffect:
    """What the lanes make of the distance on the track.

    Raises ``CorrectionsError`` when they cannot be applied: the trace measured
    no rep, or the change is larger than any lane explains.
    """
    require_measured(totals)
    reps, rest = totals.rep_m(rep_lane), totals.rest_m(rest_lane)
    recorded = totals.rep_recorded_m + totals.rest_recorded_m
    change = _change(reps + rest, recorded)
    if abs(change) > MAX_CHANGE:
        raise CorrectionsError(
            f"lane {rep_lane:g} for the reps and {rest_lane:g} for the rest make the "
            f"{recorded:.0f} m recorded on the track {abs(change):.0%} "
            f"{'longer' if change > 0 else 'shorter'}; a lane changes it by at most "
            f"{MAX_CHANGE:.0%}"
        )
    return LaneEffect(
        on_track_recorded_m=recorded,
        on_track_corrected_m=reps + rest,
        rep_warning=_rep_warning(rep_lane, _change(reps, totals.rep_recorded_m)),
    )


def step_factors(found: Sequence[Stretch], rep_lane: float, rest_lane: float, steps: int) -> Floats:
    """What to multiply each grid step by: 1 off the track, lane over watch on it.

    A steady stretch gets its own factor. Any other gets the one its kind has
    over the whole run, which keeps the run's total at ``LaneTotals``'s.
    """
    totals = lane_totals(found)
    whole_run = {
        True: 1.0 + _change(totals.rep_m(rep_lane), totals.rep_recorded_m),
        False: 1.0 + _change(totals.rest_m(rest_lane), totals.rest_recorded_m),
    }
    factors = np.ones(steps)
    for stretch in found:
        lane = rep_lane if stretch.is_rep else rest_lane
        factors[stretch.start : stretch.stop] = (
            stretch.lane_m(lane) / stretch.recorded_m
            if stretch.is_steady
            else whole_run[stretch.is_rep]
        )
    return factors


def correct_grid(grid: pd.DataFrame, factors: Floats) -> pd.DataFrame:
    """The grid with each step's distance and speed multiplied by its factor.

    The odometer is accumulated again from its first reading, so it goes on
    growing by the watch's own metres wherever the factor is 1. Both channels
    move together, as ``official_distance.scale_grid`` moves them.
    """
    corrected = grid.copy()
    distance = grid["distance_m"].to_numpy(dtype=np.float64)
    added = np.nan_to_num(np.diff(distance)) * (factors - 1.0)
    corrected["distance_m"] = distance + np.concatenate([[0.0], np.cumsum(added)])
    # A second has the factor of the step that ends at it.
    corrected["speed_mps"] = grid["speed_mps"].to_numpy(dtype=np.float64) * np.concatenate(
        [factors[:1], factors]
    )
    return corrected


def lap_scales(laps: pd.DataFrame, grid: pd.DataFrame, corrected: pd.DataFrame) -> Floats:
    """Each lap's corrected over recorded distance, read off the two grids at its ends.

    A ratio rather than the corrected grid's own metres, so a lap run on the
    road keeps exactly the distance the device gave it. 1 for a lap the grid
    recorded no distance over.
    """
    began = pd.Timestamp(grid["timestamp_utc"].iloc[0])
    start = (pd.to_datetime(laps["start_time_utc"], utc=True) - began).dt.total_seconds()
    ends = np.stack([start, start + laps["elapsed_time_s"].astype("float64")])
    seconds = grid["t_s"].to_numpy(dtype=np.float64)

    def covered(frame: pd.DataFrame) -> Floats:
        distance = frame["distance_m"].to_numpy(dtype=np.float64)
        known = np.isfinite(distance)
        at = np.interp(ends, seconds[known], distance[known])
        metres: Floats = at[1] - at[0]
        return metres

    recorded = covered(grid)
    scales = np.ones(len(laps))
    np.divide(covered(corrected), recorded, out=scales, where=recorded > 0.0)
    return scales
