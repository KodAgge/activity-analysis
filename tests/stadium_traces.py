"""Synthetic runs on a 400 m track, and on things that are not one.

A path is a list of corners in metres, or a stadium of a known bend radius,
walked at a constant speed and sampled once a second, so the laps, the areas
and the distances in ``tests/test_track_runs.py`` are known before the code
under test sees them.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from activity_analysis.analysis.track_lanes import STRAIGHT_M, ring_perimeter
from activity_analysis.analysis.track_runs import TrackInput
from activity_analysis.geo import EARTH_RADIUS_M

#: The bend radius of lane 1's running line, 30 cm out from the kerb, and of
#: lane 8's, seven lanes of 1.22 m further out.
LANE_1_M = 36.8
LANE_8_M = LANE_1_M + 7 * 1.22

#: Nowhere in particular: in the sea.
LAT0, LON0 = 57.0, 18.0

START = pd.Timestamp("2026-05-01T16:00:00Z")

Points = np.ndarray


def stadium(turns: float, radius_m: float = LANE_1_M, *, speed: float = 4.0) -> Points:
    """``turns`` times round, anticlockwise from the middle of the right bend.

    One point a second, the long axis along x, the infield's middle at the
    origin.
    """
    around = ring_perimeter(radius_m)
    bend = math.pi * radius_m
    s = np.arange(0.0, turns * around + speed / 2, speed) % around
    # Measured from the start of the right bend, a quarter turn earlier.
    s = (s + bend / 2) % around
    half = STRAIGHT_M / 2
    points = np.empty((len(s), 2))
    for i, at in enumerate(s):
        if at < bend:
            angle = at / radius_m - math.pi / 2
            points[i] = half + radius_m * math.cos(angle), radius_m * math.sin(angle)
        elif at < bend + STRAIGHT_M:
            points[i] = half - (at - bend), radius_m
        elif at < 2 * bend + STRAIGHT_M:
            angle = (at - bend - STRAIGHT_M) / radius_m + math.pi / 2
            points[i] = -half + radius_m * math.cos(angle), radius_m * math.sin(angle)
        else:
            points[i] = -half + (at - 2 * bend - STRAIGHT_M), -radius_m
    return points


def polyline(corners: list[tuple[float, float]], *, speed: float = 4.0) -> Points:
    """Straight lines through ``corners``, one point a second."""
    xy = np.array(corners, dtype=float)
    along = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
    s = np.arange(0.0, along[-1] + speed / 2, speed)
    return np.column_stack([np.interp(s, along, xy[:, 0]), np.interp(s, along, xy[:, 1])])


def block(turns: float, length_m: float, width_m: float, corner_m: float) -> Points:
    """Round a rectangle whose corners are quarter circles of ``corner_m``."""
    corners: list[tuple[float, float]] = []
    for quarter, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        for angle in np.radians(np.linspace(0.0, 90.0, 10) + 90.0 * quarter):
            corners.append(
                (
                    sx * (length_m / 2 - corner_m) + corner_m * math.cos(angle),
                    sy * (width_m / 2 - corner_m) + corner_m * math.sin(angle),
                )
            )
    around = path_m(np.array([*corners, corners[0]]))[-1]
    points = polyline(corners * math.ceil(turns) + corners[:1])
    return points[path_m(points) <= turns * around]


def ellipse(turns: float, a: float, b: float, *, points_per_turn: int = 150) -> Points:
    theta = np.linspace(0.0, 2 * math.pi * turns, int(turns * points_per_turn) + 1)
    return np.column_stack([a * np.cos(theta), b * np.sin(theta)])


def turned(points: Points, degrees: float) -> Points:
    """Rotated anticlockwise about the origin."""
    angle = math.radians(degrees)
    cos, sin = math.cos(angle), math.sin(angle)
    return points @ np.array([[cos, sin], [-sin, cos]])


def to_degrees(points: Points, lat0: float = LAT0, lon0: float = LON0) -> tuple[Points, Points]:
    lat = lat0 + np.degrees(points[:, 1] / EARTH_RADIUS_M)
    lon = lon0 + np.degrees(points[:, 0] / (EARTH_RADIUS_M * math.cos(math.radians(lat0))))
    return lat, (lon + 180.0) % 360.0 - 180.0


def path_m(points: Points) -> Points:
    """Metres along the path at each point."""
    return np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(points, axis=0).T))])


def run(
    activity_id: str,
    points: Points,
    *,
    day: int = 0,
    watch: float = 1.0,
    noise_m: float = 0.0,
    seed: int = 3,
    lat0: float = LAT0,
    lon0: float = LON0,
    stopped: slice | None = None,
) -> TrackInput:
    """The path as a run. ``watch`` is how long the odometer reads."""
    seen = points
    if noise_m:
        # Slowly wandering, as GPS error is: white noise would only add length.
        rng = np.random.default_rng(seed)
        white = rng.normal(0.0, 1.0, (len(points) + 60, 2))
        drift = np.column_stack(
            [np.convolve(white[:, k], np.ones(61), "valid") / math.sqrt(61) for k in (0, 1)]
        )
        seen = points + noise_m * drift
    lat, lon = to_degrees(seen, lat0, lon0)
    moving = np.ones(len(points), dtype=bool)
    if stopped is not None:
        moving[stopped] = False
    return TrackInput(
        activity_id, START + pd.Timedelta(days=day), lat, lon, path_m(points) * watch, moving
    )
