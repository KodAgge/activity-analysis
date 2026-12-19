"""Every activity's path, simplified for a thumbnail.

The activity browser draws each card's route as a small square map, and a
card needs the shape of the run, not every recorded fix: the real store's
runs hold hundreds to tens of thousands of positions each, and a page of 50
cards cannot ship them. So ``recompute`` simplifies each activity's recorded
positions once and stores the result, and the API serves it as stored.

The positions are the canonical stream's, as recorded, for every sport: the
1 Hz grid exists for running alone and interpolates across gaps, and a card
for a ride or a walk needs its route as much as a run's card does.

Maths: ``docs/reference/math/tracks.md`` derives the tolerance, the point cap
and the error the rounding leaves.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
from shapely.geometry import LineString

from activity_analysis.geo import EARTH_RADIUS_M

#: The tolerance, as a fraction of the track's larger extent. A thumbnail is
#: drawn about 90 CSS px square at up to twice that in device pixels, so the
#: track's extent spans about 180 device px and 0.5% of it is under one.
TOLERANCE_FRACTION = 0.005

#: The tolerance never goes below this, in metres: a fix is not more precise.
MIN_TOLERANCE_M = 1.0

#: The most points a stored track keeps. Past it the tolerance doubles until
#: the track fits: a court sport's hour of shuffling or a long mountain day
#: can hold far more detail than any thumbnail shows.
MAX_POINTS = 200

#: Decimal places a stored coordinate keeps: 1e-5 degrees is 1.1 m of
#: latitude, under a device pixel at the closest a thumbnail frames.
COORDINATE_DECIMALS = 5


@dataclass(frozen=True)
class SimplifiedTrack:
    lat_deg: list[float]
    lon_deg: list[float]
    #: Positions the simplification read: the stream's finite fixes.
    recorded_points: int
    #: The tolerance the stored track was simplified at, in metres.
    tolerance_m: float


def simplify_track(
    lat_deg: npt.NDArray[np.float64], lon_deg: npt.NDArray[np.float64]
) -> SimplifiedTrack | None:
    """The track as a thumbnail draws it, or ``None`` when there is no track.

    No track is fewer than two finite fixes, or fixes that never move: a
    treadmill run, a strength session, or a watch that never found the sky.
    A null fix is dropped rather than breaking the line, since at a
    thumbnail's scale the gap a lost fix leaves is under a pixel or is a
    straight chord the eye reads as the same route.
    """
    lat = np.asarray(lat_deg, dtype=np.float64)
    lon = np.asarray(lon_deg, dtype=np.float64)
    finite = np.isfinite(lat) & np.isfinite(lon)
    lat, lon = lat[finite], lon[finite]
    if len(lat) < 2:
        return None

    # A local equirectangular projection about the track's mean latitude, in
    # metres. Over a few tens of kilometres its scale error is far under the
    # tolerance; see the maths document.
    lat0 = math.radians(float(np.mean(lat)))
    x = np.radians(lon) * EARTH_RADIUS_M * math.cos(lat0)
    y = np.radians(lat) * EARTH_RADIUS_M
    extent = max(float(np.ptp(x)), float(np.ptp(y)))
    if extent == 0.0:
        return None

    line = LineString(np.column_stack([x, y]))
    tolerance = max(extent * TOLERANCE_FRACTION, MIN_TOLERANCE_M)
    kept = line.simplify(tolerance, preserve_topology=False)
    while len(kept.coords) > MAX_POINTS:
        tolerance *= 2.0
        kept = line.simplify(tolerance, preserve_topology=False)

    coords = np.asarray(kept.coords, dtype=np.float64)
    kept_lon = np.degrees(coords[:, 0] / (EARTH_RADIUS_M * math.cos(lat0)))
    kept_lat = np.degrees(coords[:, 1] / EARTH_RADIUS_M)
    return SimplifiedTrack(
        lat_deg=[round(float(v), COORDINATE_DECIMALS) for v in kept_lat],
        lon_deg=[round(float(v), COORDINATE_DECIMALS) for v in kept_lon],
        recorded_points=len(lat),
        tolerance_m=tolerance,
    )
