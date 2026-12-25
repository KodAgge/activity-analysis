"""Scale a run's distances and speeds to the official distance the athlete gave.

A watch measures a course by GPS, and over a race the error is a few
percent: short on a road course, often long on a track. Every best effort
taken from the run inherits that error, a record and a race prediction's
anchor among them. The athlete gives the course's official distance with
``activity-analysis correct distance`` (see ``corrections.py``), and
``recompute`` multiplies every distance and speed recorded for the run by
one factor, official over recorded, before any pass reads them.

The factor is taken over the distance the 1 Hz grid's odometer covers, its
end less its start, not the canonical session distance, and the corrected
odometer starts at 0, so the corrected grid covers exactly the official
distance: a 5 km race corrected to 5000 m holds a 5 km effort, which a grid
covering a few metres less would not. The session distance becomes the
official one.

One factor for the whole run assumes the error is spread evenly along the
course, which is what a GPS error accumulated over a race is. Positions stay
as recorded. See docs/reference/math/best-efforts.md, "Correcting a run to
its official distance".
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
import pandas as pd

from activity_analysis.corrections import scale_for

#: The canonical activity's speeds a correction scales; its distance becomes
#: the official one.
ACTIVITY_SPEEDS = ("avg_speed_mps", "max_speed_mps")

#: A lap's distance and speed, which a correction scales.
LAP_CHANNELS = ("distance_m", "avg_speed_mps")


def grid_distance(grid: pd.DataFrame) -> float | None:
    """The distance the grid's odometer covers, None when it recorded none.

    The odometer's end less its start: the device's first record often
    already carries a few metres, and a best effort is a difference of two
    readings, so only what the grid covers can hold one.
    """
    distance = grid["distance_m"].to_numpy(dtype=np.float64)
    if distance.size == 0 or np.isnan(distance).all():
        return None
    return float(np.nanmax(distance) - np.nanmin(distance))


@dataclass(frozen=True)
class Correction:
    """One run's correction, as ``distance_corrections`` records it.

    Either to an official distance or, on a track run, from its lanes
    (``analysis.track_lanes``); the other's fields are None.
    """

    activity_id: str
    #: The athlete's official distance, which the run now measures.
    official_distance_m: float | None
    #: The canonical session distance, None when the device wrote none.
    recorded_distance_m: float | None
    #: The distance the grid's odometer covers, before the correction.
    grid_distance_m: float
    #: The corrected distance over ``grid_distance_m``.
    scale: float
    #: The run's distance along the lanes given, and those lanes.
    lane_distance_m: float | None = None
    rep_lane: float | None = None
    rest_lane: float | None = None

    @property
    def distance_m(self) -> float:
        """The distance the run now has."""
        distance = (
            self.lane_distance_m if self.official_distance_m is None else self.official_distance_m
        )
        assert distance is not None
        return distance


def correction_for(activity: pd.Series, grid: pd.DataFrame, official_m: float) -> Correction:
    """The correction of one run to ``official_m``, its factor taken on the grid.

    Raises ``CorrectionsError`` when the grid has no distance or the official
    distance is further from it than a correction may be.
    """
    recorded_on_grid = grid_distance(grid)
    scale = scale_for(official_m, recorded_on_grid)
    assert recorded_on_grid is not None  # scale_for refuses a missing distance
    session = activity.get("distance_m")
    return Correction(
        activity_id=str(activity["activity_id"]),
        official_distance_m=float(official_m),
        recorded_distance_m=None if session is None or pd.isna(session) else float(session),
        grid_distance_m=recorded_on_grid,
        scale=scale,
    )


def scale_grid(grid: pd.DataFrame, correction: Correction) -> pd.DataFrame:
    """The grid with its odometer and speed multiplied by the correction's factor.

    Both move together, since the best-effort speed check compares the speed
    the device measured with the odometer.

    The odometer is measured from its first reading, so it starts at 0 and
    covers the official distance rather than the official distance less the
    few metres the device's first record may carry. Its end is set to the
    official distance itself rather than left at its product with the factor,
    which floating point can leave a hair short: 4850 m times 5000/4850 is
    4999.999999999999 m, and a grid that ends there holds no 5 km effort.
    Nothing else changes.
    """
    scaled = grid.copy()
    recorded = grid["distance_m"].to_numpy(dtype=np.float64)
    start = np.nanmin(recorded)
    end = np.nanmax(recorded)
    scaled["speed_mps"] = scaled["speed_mps"].to_numpy(dtype=np.float64) * correction.scale
    distance = (recorded - start) * correction.scale
    distance[recorded >= end] = correction.distance_m
    scaled["distance_m"] = distance
    return scaled


def correct_activity(activity: pd.Series, distance_m: float, scale: float) -> pd.Series:
    """One canonical activity row at its corrected distance, its speeds scaled."""
    corrected = activity.copy()
    corrected["distance_m"] = distance_m
    for column in ACTIVITY_SPEEDS:
        if column in corrected.index:
            corrected[column] = corrected[column] * scale
    return corrected


def correct_activities(activities: pd.DataFrame, corrections: pd.DataFrame) -> pd.DataFrame:
    """Canonical activity rows with every correction in ``corrections`` applied.

    ``corrections`` holds ``distance_corrections`` rows. An activity without
    one is returned unchanged.
    """
    if corrections.empty or activities.empty:
        return activities
    by_id = corrections.set_index("activity_id")
    ids = activities["activity_id"].astype(str)
    hit = ids.isin(by_id.index)
    if not hit.any():
        return activities
    corrected = activities.copy()
    distances = (
        by_id["official_distance_m"]
        .astype("float64")
        .fillna(by_id["lane_distance_m"].astype("float64"))
    )
    scale = ids[hit].map(by_id["scale"]).astype("float64")
    corrected.loc[hit, "distance_m"] = ids[hit].map(distances)
    for column in ACTIVITY_SPEEDS:
        if column in corrected.columns:
            corrected.loc[hit, column] = corrected.loc[hit, column].astype("float64") * scale
    return corrected


def scale_laps(laps: pd.DataFrame, scale: float | npt.NDArray[np.float64]) -> pd.DataFrame:
    """One run's laps with their distance and speed multiplied by ``scale``, one for all or each."""
    if laps.empty:
        return laps
    scaled = laps.copy()
    for column in LAP_CHANNELS:
        scaled[column] = scaled[column].astype("float64") * scale
    return scaled
