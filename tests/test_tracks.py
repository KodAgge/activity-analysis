"""The thumbnail track's simplification, on synthetic tracks with known shapes."""

import math

import numpy as np
import pytest

from activity_analysis.analysis.tracks import (
    COORDINATE_DECIMALS,
    MAX_POINTS,
    MIN_TOLERANCE_M,
    TOLERANCE_FRACTION,
    simplify_track,
)
from activity_analysis.geo import EARTH_RADIUS_M

LAT0 = 57.78
LON0 = 14.16


def _metres_to_degrees(x_m: np.ndarray, y_m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """A local plane in metres back to degrees about ``(LAT0, LON0)``."""
    lat = LAT0 + np.degrees(y_m / EARTH_RADIUS_M)
    lon = LON0 + np.degrees(x_m / (EARTH_RADIUS_M * math.cos(math.radians(LAT0))))
    return lat, lon


def test_a_straight_line_keeps_only_its_ends() -> None:
    x = np.linspace(0.0, 2000.0, 2001)
    lat, lon = _metres_to_degrees(x, np.zeros_like(x))
    track = simplify_track(lat, lon)
    assert track is not None
    assert len(track.lat_deg) == len(track.lon_deg) == 2
    assert track.recorded_points == 2001
    assert track.lat_deg[0] == pytest.approx(lat[0], abs=1e-5)
    assert track.lon_deg[-1] == pytest.approx(lon[-1], abs=1e-5)


def test_an_out_and_back_keeps_its_turnaround() -> None:
    """Out 1 km and back along the same line: the far end is the shape."""
    out = np.linspace(0.0, 1000.0, 1001)
    x = np.concatenate([out, out[::-1][1:]])
    lat, lon = _metres_to_degrees(x, np.zeros_like(x))
    track = simplify_track(lat, lon)
    assert track is not None
    assert len(track.lon_deg) == 3
    assert max(track.lon_deg) == pytest.approx(lon.max(), abs=1e-5)
    assert track.lon_deg[0] == pytest.approx(track.lon_deg[-1], abs=1e-5)


def test_a_loop_that_closes_exactly_keeps_its_shape() -> None:
    """A loop whose last fix is its first must not collapse to a point."""
    theta = np.linspace(0.0, 2 * math.pi, 3601)
    lat, lon = _metres_to_degrees(500.0 * np.cos(theta), 500.0 * np.sin(theta))
    lat[-1], lon[-1] = lat[0], lon[0]
    track = simplify_track(lat, lon)
    assert track is not None
    assert len(track.lat_deg) >= 8
    assert max(track.lat_deg) - min(track.lat_deg) > 0.008


def test_every_recorded_fix_is_within_the_tolerance_of_the_kept_line() -> None:
    """The Douglas-Peucker bound, checked on a wiggly 5 km track."""
    rng = np.random.default_rng(7)
    t = np.linspace(0.0, 1.0, 3000)
    x = 5000.0 * t
    y = 300.0 * np.sin(12 * math.pi * t) + rng.normal(0.0, 3.0, t.size)
    lat, lon = _metres_to_degrees(x, y)
    track = simplify_track(lat, lon)
    assert track is not None
    assert track.tolerance_m == pytest.approx(5000.0 * TOLERANCE_FRACTION)

    kept_x = (
        np.radians(np.array(track.lon_deg) - LON0) * EARTH_RADIUS_M * math.cos(math.radians(LAT0))
    )
    kept_y = np.radians(np.array(track.lat_deg) - LAT0) * EARTH_RADIUS_M
    worst = 0.0
    for px, py in zip(x, y, strict=True):
        ax, ay, bx, by = kept_x[:-1], kept_y[:-1], kept_x[1:], kept_y[1:]
        dx, dy = bx - ax, by - ay
        length2 = np.maximum(dx * dx + dy * dy, 1e-12)
        u = np.clip(((px - ax) * dx + (py - ay) * dy) / length2, 0.0, 1.0)
        worst = max(worst, float(np.min(np.hypot(ax + u * dx - px, ay + u * dy - py))))
    # The tolerance, plus the rounding to 1e-5 degrees and the projection's
    # own error over 5 km, both about a metre.
    assert worst <= track.tolerance_m + 1.5


def test_a_track_with_too_much_detail_is_capped() -> None:
    """A court sport's hour: thousands of turns in a 20 m box."""
    rng = np.random.default_rng(3)
    x = rng.uniform(0.0, 20.0, 5000)
    y = rng.uniform(0.0, 10.0, 5000)
    lat, lon = _metres_to_degrees(x, y)
    track = simplify_track(lat, lon)
    assert track is not None
    assert len(track.lat_deg) <= MAX_POINTS
    assert track.tolerance_m > MIN_TOLERANCE_M


def test_a_short_track_is_simplified_no_finer_than_a_fix() -> None:
    x = np.linspace(0.0, 40.0, 41)
    lat, lon = _metres_to_degrees(x, 0.5 * np.sin(x))
    track = simplify_track(lat, lon)
    assert track is not None
    assert track.tolerance_m == MIN_TOLERANCE_M


def test_coordinates_are_rounded_to_the_stored_precision() -> None:
    x = np.linspace(0.0, 1000.0, 11)
    lat, lon = _metres_to_degrees(x, 0.1 * x)
    track = simplify_track(lat, lon)
    assert track is not None
    for value in [*track.lat_deg, *track.lon_deg]:
        assert value == round(value, COORDINATE_DECIMALS)


def test_null_fixes_are_dropped_rather_than_ending_the_track() -> None:
    x = np.linspace(0.0, 1000.0, 101)
    lat, lon = _metres_to_degrees(x, np.zeros_like(x))
    lat[10:40] = np.nan
    lon[50] = np.nan
    track = simplify_track(lat, lon)
    assert track is not None
    assert track.recorded_points == 101 - 30 - 1


@pytest.mark.parametrize(
    ("lat", "lon"),
    [
        pytest.param([], [], id="no fixes"),
        pytest.param([math.nan] * 50, [math.nan] * 50, id="treadmill: every fix null"),
        pytest.param([LAT0], [LON0], id="one fix"),
        pytest.param([LAT0] * 20, [LON0] * 20, id="fixes that never move"),
    ],
)
def test_no_track_is_none(lat: list[float], lon: list[float]) -> None:
    assert simplify_track(np.array(lat, dtype=float), np.array(lon, dtype=float)) is None
