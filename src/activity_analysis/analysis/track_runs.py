"""Which runs were run on a 400 m track, told from the shape of the trace.

No device setting says it reliably: a track session recorded on the ordinary
running profile is stored exactly as a road run is. The trace does say it. A
400 m track is an oval of one standard size, run round and round, and nothing
else a runner circles has both that size and that shape.

Two stages, the shape ``routes`` and ``territory`` have: find the ground, then
place runs on it.

1. **Find the tracks.** Cut every outdoor run into whole laps about its
   densest spot and keep the laps the size of a 400 m track. A run with at
   least ``MIN_LAPS_TO_FIND`` of them, whose laps taken together trace a
   stadium's outline, has found one, and finds whose centres lie together are
   one track.
2. **Place the runs.** A run with at least ``MIN_ON_TRACK_M`` of moving
   distance on a found track is a track run. That catches the short recording
   beside a session, which has too few laps to find a track on its own.

Nothing here corrects a distance. ``analysis.track_lanes`` does, from the lane
the athlete gives, and each row keeps what it reads off the trace for that.

Not to be confused with ``analysis.tracks``, which simplifies every
activity's path, its GPS track, for the browser's thumbnails.

Maths: ``docs/reference/math/track-runs.md`` derives the stadium's area and
perimeter, and states what the constants were fitted to: one track, one watch.
"""

from __future__ import annotations

import math
from collections.abc import Iterator, Sequence
from dataclasses import asdict, dataclass

import numpy as np
import numpy.typing as npt
import pandas as pd

from activity_analysis.analysis.track_lanes import (
    STRAIGHT_M,
    Stretch,
    lane_totals,
    ring_perimeter,
    stretches,
)
from activity_analysis.geo import EARTH_RADIUS_M
from activity_analysis.models import TRACK_RUN_SCHEMA, TRACK_SCHEMA, empty_frame

Floats = npt.NDArray[np.float64]
Bools = npt.NDArray[np.bool_]

#: The three values of ``activity_metrics.surface``.
SURFACE_ROAD = "road"
SURFACE_TRACK = "track"
SURFACE_TREADMILL = "treadmill"

#: How far from the infield's centre a run still counts as being at the
#: track. Lane 8 reaches 88.5 m, so this leaves 30 m for GPS error.
DISC_RADIUS_M = 120.0

#: What a lap must enclose, and the box it must fit, to be a lap of a 400 m
#: track. Lane 1's running line encloses 10 465 m^2 in 158 by 73.6 m, lane 8's
#: 14 110 m^2 in 175 by 90.7 m.
LAP_AREA_M2 = (9_000.0, 15_000.0)
LAP_LENGTH_M = (150.0, 190.0)
LAP_WIDTH_M = (65.0, 100.0)

#: The least of their boxes a run's track-sized laps may fill, at the median. A
#: slanted block fills 0.61, a trapezoid 0.76 and an ellipse pi/4, while the
#: runs that find a real track have medians of 0.84 and up. Not a bound on one
#: lap: GPS noise widens the box, and single real laps fill as little as 0.76.
MIN_MEDIAN_LAP_FILL = 0.81

#: The most, at the median. A stadium fills at most 0.900 and noise lowers it,
#: to 0.84 to 0.877 on the runs that find a real track. A city block with 20 m
#: corners fills about 0.96, and still over 0.91 with 2 m of drifting noise.
MAX_MEDIAN_LAP_FILL = 0.91

#: The most a run's averaged lap may stray from a stadium's outline, in metres:
#: the standard deviation, round the lap, of its distance to the segment
#: joining the bend centres, which is constant in every lane. Runs that find a
#: real track reach 2.06. A 160 by 70 m city block starts at 2.6, but a wider
#: one with 20 m corners can be under 2, which is left to the median fill.
MAX_OUTLINE_SPREAD_M = 2.35

#: The equal bins of the angle about the centre that outline is averaged in.
_OUTLINE_BINS = 36

#: Laps of that size one run needs before it finds a track.
MIN_LAPS_TO_FIND = 3

#: Finds whose centres are this close are the same track.
SAME_TRACK_M = 30.0

#: Distance from the segment joining the two bend centres at which a position
#: is on the track: 36.5 m is lane 1's inner edge and 46.3 m lane 8's outer.
BAND_M = (30.0, 52.0)

#: Moving distance on a track that makes a run a track run: one lap.
MIN_ON_TRACK_M = 400.0

#: The grid the densest spot is searched on, and the refinement steps after.
_CELL_M = 20.0
_CELLS_AT_ONCE = 256
_MEAN_SHIFT_STEPS = 5


@dataclass(frozen=True)
class TrackInput:
    """One outdoor GPS run, on its 1 Hz grid."""

    activity_id: str
    start_time_utc: pd.Timestamp
    lat_deg: Floats
    lon_deg: Floats
    #: The device's own odometer, before any correction the athlete made.
    distance_m: Floats
    #: Not in a recording gap, a stop or an outage. A recorded standstill is
    #: in it, so that what the lanes correct is all the distance recorded.
    moving: Bools


@dataclass(frozen=True)
class Lap:
    """One whole turn about a centre, with no recording gap, stop or outage, in it."""

    #: What the device recorded over the lap.
    recorded_m: float
    area_m2: float
    #: The extents along and across the lap's own long axis.
    length_m: float
    width_m: float
    #: The middle of the lap's box, on the plane it was cut on.
    centre: tuple[float, float]
    #: The long axis, in radians anticlockwise from east, in [0, pi).
    axis_rad: float
    #: The positions, on that same plane.
    x: Floats
    y: Floats

    @property
    def box_fill(self) -> float:
        return self.area_m2 / (self.length_m * self.width_m)

    @property
    def is_track_sized(self) -> bool:
        return (
            LAP_AREA_M2[0] <= self.area_m2 <= LAP_AREA_M2[1]
            and LAP_LENGTH_M[0] <= self.length_m <= LAP_LENGTH_M[1]
            and LAP_WIDTH_M[0] <= self.width_m <= LAP_WIDTH_M[1]
        )

    @property
    def ring_radius_m(self) -> float:
        return ring_radius(self.area_m2)


@dataclass(frozen=True)
class FoundTrack:
    #: The earliest run that found it, so the id holds as later runs join.
    track_id: str
    lat_deg: float
    lon_deg: float
    axis_rad: float
    ring_radius_m: float


@dataclass(frozen=True)
class TrackRun:
    activity_id: str
    start_time_utc: pd.Timestamp
    track_id: str
    oval_laps: int
    on_track_recorded_m: float
    on_track_share: float
    #: Null together when the run closed no whole lap.
    ring_radius_m: float | None
    watch_over_ring: float | None
    #: The on-track time cut into reps and rest.
    stretches: tuple[Stretch, ...]


@dataclass(frozen=True)
class TrackTables:
    """The ``tracks`` and ``track_runs`` rows, without their version."""

    tracks: pd.DataFrame
    runs: pd.DataFrame
    #: Each track run's stretches by its id, which ``track_runs`` holds the sums of.
    stretches: dict[str, tuple[Stretch, ...]]


def ring_radius(area_m2: float) -> float:
    """The bend radius of the standard-straight stadium enclosing ``area_m2``.

    The positive root of ``pi r^2 + 2 L r = A``, with ``L`` the straight.
    """
    return (math.sqrt(STRAIGHT_M**2 + math.pi * area_m2) - STRAIGHT_M) / math.pi


def _project(run: TrackInput, lat0: float, lon0: float) -> tuple[Floats, Floats]:
    """Metres east and north of a point, on a plane that touches the Earth there.

    Longitudes are differenced on the circle, so a track beside the
    antimeridian is as whole as any other.
    """
    east = (run.lon_deg - lon0 + 180.0) % 360.0 - 180.0
    x = np.radians(east) * EARTH_RADIUS_M * math.cos(math.radians(lat0))
    y = np.radians(run.lat_deg - lat0) * EARTH_RADIUS_M
    return x, y


def _unproject(x: float, y: float, lat0: float, lon0: float) -> tuple[float, float]:
    lat = lat0 + math.degrees(y / EARTH_RADIUS_M)
    lon = lon0 + math.degrees(x / (EARTH_RADIUS_M * math.cos(math.radians(lat0))))
    return lat, (lon + 180.0) % 360.0 - 180.0


def _densest_spot(x: Floats, y: Floats) -> tuple[float, float]:
    """The point with the most of the run's seconds within ``DISC_RADIUS_M``.

    The best cell of a coarse grid, then a few mean-shift steps, which walk
    it to the middle of the laps.
    """
    cells, seconds = np.unique(
        np.round(np.column_stack([x, y]) / _CELL_M), axis=0, return_counts=True
    )
    cells = cells * _CELL_M
    # A block of rows at a time: a day-long run visits thousands of cells.
    east, north = cells[:, 0], cells[:, 1]
    near_cells = np.concatenate(
        [
            ((e[:, None] - east) ** 2 + (n[:, None] - north) ** 2 <= DISC_RADIUS_M**2) @ seconds
            for e, n in (
                (east[at : at + _CELLS_AT_ONCE], north[at : at + _CELLS_AT_ONCE])
                for at in range(0, len(cells), _CELLS_AT_ONCE)
            )
        ]
    )
    cx, cy = (float(v) for v in cells[int(np.argmax(near_cells))])
    for _ in range(_MEAN_SHIFT_STEPS):
        near = (x - cx) ** 2 + (y - cy) ** 2 <= DISC_RADIUS_M**2
        if not near.any():
            break
        cx, cy = float(x[near].mean()), float(y[near].mean())
    return cx, cy


def _stretches(mask: Bools) -> Iterator[tuple[int, int]]:
    """The ``[start, stop)`` bounds of each run of True."""
    edges = np.flatnonzero(np.diff(np.concatenate([[False], mask, [False]]).astype(np.int8)))
    yield from zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True)


def _measure_lap(x: Floats, y: Floats, recorded_m: float) -> Lap:
    """The enclosed area and the box of one closed turn."""
    area = 0.5 * abs(float(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1))))
    centred = np.stack([x - x.mean(), y - y.mean()])
    _, vectors = np.linalg.eigh(np.cov(centred))
    # `eigh` orders its eigenvalues ascending, so the long axis is the last.
    along_axis, across_axis = vectors[:, 1], vectors[:, 0]
    along, across = along_axis @ centred, across_axis @ centred
    # The box's middle rather than the mean position, which sits towards
    # whichever end of the track the runner was slower at.
    middle_along = (float(along.max()) + float(along.min())) / 2.0
    middle_across = (float(across.max()) + float(across.min())) / 2.0
    offset = middle_along * along_axis + middle_across * across_axis
    return Lap(
        recorded_m=recorded_m,
        area_m2=area,
        length_m=float(np.ptp(along)),
        width_m=float(np.ptp(across)),
        centre=(float(x.mean() + offset[0]), float(y.mean() + offset[1])),
        axis_rad=math.atan2(float(along_axis[1]), float(along_axis[0])) % math.pi,
        x=x,
        y=y,
    )


def whole_laps(x: Floats, y: Floats, distance_m: Floats, moving: Bools) -> list[Lap]:
    """Every whole turn about the origin made without a recording gap inside the disc.

    Each unbroken stretch in the disc is cut where the angle about the origin
    has turned through a full circle since the stretch began. **The first turn
    of a stretch is dropped**: it holds the way in from the road or the walk
    to the start line. So a stretch of ``n`` turns gives ``n - 1`` laps,
    whichever way round it was run.
    """
    inside = moving & np.isfinite(distance_m) & (np.hypot(x, y) <= DISC_RADIUS_M)
    laps: list[Lap] = []
    for start, stop in _stretches(inside):
        turned = np.unwrap(np.arctan2(y[start:stop], x[start:stop])) / (2.0 * math.pi)
        turned = turned - turned[0]
        # Whichever way round went further, for a runner who turned back.
        if turned.max() < -turned.min():
            turned = -turned
        # The running maximum, so a wobble back over the line is not a lap.
        furthest = np.maximum.accumulate(turned)
        turns = int(furthest[-1])
        if turns < 2:
            continue
        # The first second at or past each whole turn, and the part of the
        # second before it at which the line was crossed.
        after = start + np.searchsorted(furthest, np.arange(1, turns + 1), side="left")
        before = after - 1
        span = turned[after - start] - turned[before - start]
        part = (np.arange(1, turns + 1) - turned[before - start]) / span
        crossed_m = distance_m[before] + part * (distance_m[after] - distance_m[before])
        for i in range(turns - 1):
            cut = slice(int(before[i]), int(after[i + 1]))
            laps.append(_measure_lap(x[cut], y[cut], float(crossed_m[i + 1] - crossed_m[i])))
    return laps


def _mean_axis(laps: Sequence[Lap]) -> float:
    """The laps' mean long axis, in radians anticlockwise from east, in [0, pi)."""
    # An axis has no direction, so it is averaged at twice its angle, where
    # 1 degree and 179 degrees are neighbours.
    doubled = 2.0 * np.array([lap.axis_rad for lap in laps])
    axis = math.atan2(float(np.sin(doubled).mean()), float(np.cos(doubled).mean())) / 2.0
    return axis % math.pi


def _along_across(x: Floats, y: Floats, axis_rad: float) -> tuple[Floats, Floats]:
    """Positions about a track's centre, turned to its long axis."""
    cos, sin = math.cos(axis_rad), math.sin(axis_rad)
    return x * cos + y * sin, y * cos - x * sin


def _from_spine(along: Floats, across: Floats) -> Floats:
    """Distance to the segment between the bends' centres.

    Constant along a lane, straights and bends alike.
    """
    half = STRAIGHT_M / 2.0
    distance: Floats = np.hypot(along - np.clip(along, -half, half), across)
    return distance


def outline_spread(laps: Sequence[Lap]) -> float:
    """How far the laps' averaged outline strays from a stadium, in metres.

    Averaged by the angle about each lap's own centre and then over the laps,
    so the GPS error of single laps cancels and the shape they share stays.
    0 for a stadium of any lane.
    """
    axis = _mean_axis(laps)
    outlines = np.full((len(laps), _OUTLINE_BINS), np.nan)
    for outline, lap in zip(outlines, laps, strict=True):
        along, across = _along_across(lap.x - lap.centre[0], lap.y - lap.centre[1], axis)
        turn = np.arctan2(across, along) / (2.0 * math.pi) % 1.0
        bins = (turn * _OUTLINE_BINS).astype(int) % _OUTLINE_BINS
        seconds = np.bincount(bins, minlength=_OUTLINE_BINS)
        metres = np.bincount(bins, weights=_from_spine(along, across), minlength=_OUTLINE_BINS)
        seen = seconds > 0
        outline[seen] = metres[seen] / seconds[seen]
    seen = np.isfinite(outlines).any(axis=0)
    return float(np.std(np.nanmedian(outlines[:, seen], axis=0)))


@dataclass(frozen=True)
class _Find:
    run: TrackInput
    lat_deg: float
    lon_deg: float
    laps: list[Lap]


def _find_in(run: TrackInput) -> _Find | None:
    """The track one run circled, or ``None``."""
    usable = run.moving & np.isfinite(run.lat_deg) & np.isfinite(run.lon_deg)
    if not usable.any():
        return None
    first = int(np.flatnonzero(usable)[0])
    lat0, lon0 = float(run.lat_deg[first]), float(run.lon_deg[first])
    x, y = _project(run, lat0, lon0)
    lat, lon = _unproject(*_densest_spot(x[usable], y[usable]), lat0, lon0)

    # Again about the spot itself: a run can start far enough away for the
    # first plane to stretch the oval.
    x, y = _project(run, lat, lon)
    laps = [lap for lap in whole_laps(x, y, run.distance_m, run.moving) if lap.is_track_sized]
    if len(laps) < MIN_LAPS_TO_FIND:
        return None
    fill = float(np.median([lap.box_fill for lap in laps]))
    if not MIN_MEDIAN_LAP_FILL <= fill <= MAX_MEDIAN_LAP_FILL:
        return None
    if outline_spread(laps) > MAX_OUTLINE_SPREAD_M:
        return None
    centre = (
        float(np.median([lap.centre[0] for lap in laps])),
        float(np.median([lap.centre[1] for lap in laps])),
    )
    return _Find(run, *_unproject(*centre, lat, lon), laps)


def _metres_apart(a: _Find, b: _Find) -> float:
    east = (b.lon_deg - a.lon_deg + 180.0) % 360.0 - 180.0
    return EARTH_RADIUS_M * math.hypot(
        math.radians(b.lat_deg - a.lat_deg),
        math.radians(east) * math.cos(math.radians(a.lat_deg)),
    )


def _merge(finds: list[_Find]) -> FoundTrack:
    """One track from the runs that found it, given in start-time order."""
    first = finds[0]
    laps = [lap for find in finds for lap in find.laps]
    # Medians of offsets from the first find, which stay small everywhere.
    lat = first.lat_deg + float(np.median([f.lat_deg - first.lat_deg for f in finds]))
    east = [(f.lon_deg - first.lon_deg + 180.0) % 360.0 - 180.0 for f in finds]
    lon = (first.lon_deg + float(np.median(east)) + 180.0) % 360.0 - 180.0
    return FoundTrack(
        track_id=first.run.activity_id,
        lat_deg=lat,
        lon_deg=lon,
        axis_rad=_mean_axis(laps),
        ring_radius_m=float(np.median([lap.ring_radius_m for lap in laps])),
    )


def find_tracks(runs: Sequence[TrackInput]) -> list[FoundTrack]:
    """Every 400 m track the runs circled, by the earliest run that found it."""
    groups: list[list[_Find]] = []
    for run in sorted(runs, key=lambda r: (r.start_time_utc, r.activity_id)):
        find = _find_in(run)
        if find is None:
            continue
        # A find joins every group it is near, so the order the runs came in
        # cannot split one track into two.
        near = [g for g in groups if any(_metres_apart(find, f) <= SAME_TRACK_M for f in g)]
        merged = [f for group in near for f in group] + [find]
        groups = [g for g in groups if g not in near]
        groups.append(sorted(merged, key=lambda f: (f.run.start_time_utc, f.run.activity_id)))
    tracks = [_merge(group) for group in groups]
    return sorted(tracks, key=lambda t: t.track_id)


def _place_on(run: TrackInput, track: FoundTrack) -> TrackRun | None:
    """The run as a run on this track, or ``None`` when it was not one."""
    x, y = _project(run, track.lat_deg, track.lon_deg)
    along, across = _along_across(x, y, track.axis_rad)
    from_spine = _from_spine(along, across)
    on_track = run.moving & (from_spine >= BAND_M[0]) & (from_spine <= BAND_M[1])

    step = np.nan_to_num(np.diff(run.distance_m))
    on_track_m = float(step[on_track[1:] & on_track[:-1]].sum())
    if on_track_m < MIN_ON_TRACK_M:
        return None
    moving_m = float(step[run.moving[1:] & run.moving[:-1]].sum())

    laps = [lap for lap in whole_laps(x, y, run.distance_m, run.moving) if lap.is_track_sized]
    return TrackRun(
        activity_id=run.activity_id,
        start_time_utc=run.start_time_utc,
        track_id=track.track_id,
        oval_laps=len(laps),
        on_track_recorded_m=on_track_m,
        on_track_share=on_track_m / moving_m,
        ring_radius_m=float(np.median([lap.ring_radius_m for lap in laps])) if laps else None,
        watch_over_ring=(
            float(np.median([lap.recorded_m / ring_perimeter(lap.ring_radius_m) for lap in laps]))
            if laps
            else None
        ),
        stretches=stretches(along, across, on_track, run.distance_m),
    )


def place_runs(runs: Sequence[TrackInput], tracks: Sequence[FoundTrack]) -> list[TrackRun]:
    """Every run on a found track, once each, on the one it covered most of."""
    placed: list[TrackRun] = []
    for run in sorted(runs, key=lambda r: (r.start_time_utc, r.activity_id)):
        on = [found for track in tracks if (found := _place_on(run, track)) is not None]
        if on:
            placed.append(max(on, key=lambda found: found.on_track_recorded_m))
    return placed


def _run_row(run: TrackRun) -> dict[str, object]:
    """The run's ``track_runs`` row, its stretches summed."""
    row = {**vars(run), **asdict(lane_totals(run.stretches))}
    del row["stretches"]
    return row


def track_tables(runs: Sequence[TrackInput]) -> TrackTables:
    """Every track found and every run on one."""
    tracks = find_tracks(runs)
    placed = place_runs(runs, tracks)
    track_rows = [
        {
            "track_id": track.track_id,
            "centre_lat_deg": track.lat_deg,
            "centre_lon_deg": track.lon_deg,
            # A bearing on the map: clockwise from north, in [0, 180).
            "bearing_deg": (90.0 - math.degrees(track.axis_rad)) % 180.0,
            "ring_radius_m": track.ring_radius_m,
        }
        for track in tracks
    ]
    run_rows = [_run_row(run) for run in placed]
    return TrackTables(
        tracks=pd.DataFrame(track_rows) if track_rows else empty_frame(TRACK_SCHEMA),
        runs=pd.DataFrame(run_rows) if run_rows else empty_frame(TRACK_RUN_SCHEMA),
        stretches={run.activity_id: run.stretches for run in placed},
    )


def surface_of(is_indoor: bool, on_track: bool) -> str:
    """What a run was run on.

    Road is every outdoor run not found on a track, trails included, and one
    with no GPS: nothing shows it was on a track.
    """
    if is_indoor:
        return SURFACE_TREADMILL
    if on_track:
        return SURFACE_TRACK
    return SURFACE_ROAD
