"""Telling track runs from road runs, on synthetic traces with known answers.

`tests/test_track_runs_pipeline.py` proves what `recompute` feeds the pass and
where the answer is stored.
"""

from __future__ import annotations

import itertools
import math
from dataclasses import replace

import numpy as np
import pytest

from activity_analysis.analysis.track_lanes import STRAIGHT_M, ring_perimeter
from activity_analysis.analysis.track_runs import (
    MIN_ON_TRACK_M,
    TrackInput,
    find_tracks,
    place_runs,
    ring_radius,
    surface_of,
    track_tables,
    whole_laps,
)
from tests.stadium_traces import (
    LANE_1_M,
    LANE_8_M,
    LAT0,
    LON0,
    Points,
    block,
    ellipse,
    path_m,
    polyline,
    run,
    stadium,
    turned,
)

#: In from a road 600 m away to the start line, on the right bend.
WAY_IN = polyline([(700.0, 0.0), (STRAIGHT_M / 2 + LANE_1_M, 0.0)])


def _stadium_area(radius_m: float) -> float:
    return math.pi * radius_m**2 + 2 * radius_m * STRAIGHT_M


def _moved(points: Points, x: float, y: float) -> Points:
    return points + np.array([x, y])


def _metres_from(lat: float, lon: float, lat0: float = LAT0, lon0: float = LON0) -> float:
    east = (lon - lon0 + 180.0) % 360.0 - 180.0
    return 6_371_000.0 * math.hypot(
        math.radians(lat - lat0), math.radians(east) * math.cos(math.radians(lat0))
    )


# The geometry.


def test_lane_ones_running_line_is_a_400_m_ring() -> None:
    assert ring_perimeter(LANE_1_M) == pytest.approx(400.0, abs=0.1)
    assert ring_radius(_stadium_area(LANE_1_M)) == pytest.approx(LANE_1_M)
    assert ring_radius(_stadium_area(LANE_8_M)) == pytest.approx(LANE_8_M)


@pytest.mark.parametrize("anticlockwise", [True, False])
def test_a_session_gives_one_lap_fewer_than_its_turns(anticlockwise: bool) -> None:
    points = stadium(6.1)
    if not anticlockwise:
        points = points * [1.0, -1.0]
    laps = whole_laps(points[:, 0], points[:, 1], path_m(points) * 1.03, np.ones(len(points), bool))

    assert len(laps) == 5
    for lap in laps:
        assert lap.is_track_sized
        # A 4 m chord cuts the bends' corners by well under half a percent.
        assert lap.area_m2 == pytest.approx(_stadium_area(LANE_1_M), rel=0.005)
        assert lap.recorded_m == pytest.approx(1.03 * 400.0, rel=0.002)
        assert lap.length_m == pytest.approx(STRAIGHT_M + 2 * LANE_1_M, rel=0.01)
        assert lap.width_m == pytest.approx(2 * LANE_1_M, rel=0.01)


def test_a_lap_with_a_stop_in_it_is_not_counted() -> None:
    """Two stretches of 2.5 turns give one lap each; unbroken they give four."""
    points = stadium(5.05)
    moving = np.ones(len(points), dtype=bool)
    args = points[:, 0], points[:, 1], path_m(points)
    assert len(whole_laps(*args, moving)) == 4
    moving[len(points) // 2] = False
    assert len(whole_laps(*args, moving)) == 2


def test_turning_round_without_stopping_keeps_the_longer_direction() -> None:
    warm_up = stadium(2.0)[::-1]
    points = np.concatenate([warm_up, stadium(7.05)])
    laps = whole_laps(points[:, 0], points[:, 1], path_m(points), np.ones(len(points), bool))
    assert len(laps) == 4
    assert all(lap.is_track_sized for lap in laps)
    # And the other way about, where the last seconds point the wrong way.
    back = points[::-1]
    assert whole_laps(back[:, 0], back[:, 1], path_m(back), np.ones(len(back), bool))


# Finding the track.


@pytest.mark.parametrize("radius_m", [LANE_1_M, LANE_1_M + 3 * 1.22, LANE_8_M])
def test_every_lane_finds_the_track(radius_m: float) -> None:
    (track,) = find_tracks([run("a", stadium(5.1, radius_m))])
    assert track.ring_radius_m == pytest.approx(radius_m, abs=0.2)
    assert _metres_from(track.lat_deg, track.lon_deg) < 1.0


def test_a_noisy_session_finds_the_track_where_it_is() -> None:
    points = np.concatenate([WAY_IN, stadium(9.1), WAY_IN[::-1]])
    (track,) = find_tracks([run("a", turned(points, 30.0), noise_m=2.0, watch=1.024)])
    assert _metres_from(track.lat_deg, track.lon_deg) < 4.0
    # 30 degrees anticlockwise from east is 60 clockwise from north.
    assert (90.0 - math.degrees(track.axis_rad)) % 180.0 == pytest.approx(60.0, abs=3.0)
    assert track.ring_radius_m == pytest.approx(LANE_1_M, abs=1.0)


def test_two_whole_laps_do_not_find_a_track() -> None:
    assert find_tracks([run("a", stadium(3.1))]) == []
    assert len(find_tracks([run("a", stadium(4.1))])) == 1


TRIANGLE = [(0.0, 50.0), (-43.0, -25.0), (43.0, -25.0), (0.0, 50.0)]
CITY_BLOCK = [(80.0, 35.0), (-80.0, 35.0), (-80.0, -35.0), (80.0, -35.0), (80.0, 35.0)]
SLANTED_BLOCK = [(-85.0, -35.0), (55.0, -35.0), (85.0, 35.0), (-55.0, 35.0), (-85.0, -35.0)]
TRAPEZOID = [(-85.0, -40.0), (85.0, -40.0), (45.0, 40.0), (-45.0, 40.0), (-85.0, -40.0)]


@pytest.mark.parametrize(
    "points",
    [
        pytest.param(ellipse(7.0, 125.0, 60.0), id="a 600 m park loop"),
        pytest.param(polyline(TRIANGLE * 7), id="a 260 m triangle"),
        pytest.param(polyline(CITY_BLOCK * 7), id="a city block the size of a track"),
        pytest.param(polyline(SLANTED_BLOCK * 7), id="a slanted block the size of a track"),
        pytest.param(polyline(TRAPEZOID * 7), id="a trapezoid the size of a track"),
        pytest.param(ellipse(7.0, 82.0, 38.0), id="a pond loop the size of a track"),
        pytest.param(stadium(9.0) * 0.5, id="a 200 m oval"),
        pytest.param(stadium(9.0) * 0.75, id="a 300 m oval"),
        pytest.param(ellipse(9.0, 64.0, 64.0), id="a 400 m circle"),
        pytest.param(polyline([(-80.0, 0.0), (80.0, 0.0)] * 9), id="shuttles on one street"),
        pytest.param(polyline([(0.0, 0.0), (9000.0, 0.0)]), id="a straight road"),
    ],
)
def test_a_loop_that_is_not_a_track_finds_none(points: Points) -> None:
    assert track_tables([run("a", points)]).runs.empty


NOISE_SEEDS = range(8)


@pytest.mark.parametrize("noise_m", [1.5, 2.0, 3.0])
@pytest.mark.parametrize(
    "points",
    [
        pytest.param(block(10.1, 160.0, 70.0, 0.0), id="160 x 70 m, sharp corners"),
        pytest.param(block(10.1, 155.0, 75.0, 10.0), id="155 x 75 m, 10 m corners"),
        pytest.param(block(10.1, 160.0, 70.0, 10.0), id="160 x 70 m, 10 m corners"),
        pytest.param(block(10.1, 160.0, 70.0, 20.0), id="160 x 70 m, 20 m corners"),
    ],
)
def test_a_noisy_city_block_finds_no_track(points: Points, noise_m: float) -> None:
    for seed in NOISE_SEEDS:
        noisy = run("a", turned(points, 30.0), noise_m=noise_m, seed=seed)
        assert find_tracks([noisy]) == [], f"seed {seed}"


@pytest.mark.parametrize("noise_m", [0.0, 1.5, 2.0])
@pytest.mark.parametrize(("length_m", "width_m"), [(155.0, 75.0), (160.0, 80.0)])
def test_a_wide_block_with_20_m_corners_finds_no_track(
    length_m: float, width_m: float, noise_m: float
) -> None:
    points = turned(block(10.1, length_m, width_m, 20.0), 30.0)
    for seed in NOISE_SEEDS:
        noisy = run("a", points, noise_m=noise_m, seed=seed)
        assert find_tracks([noisy]) == [], f"seed {seed}"


@pytest.mark.parametrize("noise_m", [1.5, 2.0, 3.0])
@pytest.mark.parametrize("radius_m", [LANE_1_M, LANE_8_M])
def test_a_noisy_track_is_found_at_the_same_noise(radius_m: float, noise_m: float) -> None:
    points = turned(stadium(10.1, radius_m), 30.0)
    for seed in NOISE_SEEDS:
        noisy = run("a", points, noise_m=noise_m, seed=seed)
        assert len(find_tracks([noisy])) == 1, f"seed {seed}"


def test_a_north_south_track_averages_its_bearing_across_the_wrap() -> None:
    sessions = [
        run("a", turned(stadium(5.1), 88.0)),
        run("b", turned(stadium(5.1), 92.0), day=1),
    ]
    tables = track_tables(sessions)
    tracks, runs = tables.tracks, tables.runs
    bearing = tracks["bearing_deg"].iloc[0]
    assert min(bearing, 180.0 - bearing) < 1.0
    assert len(runs) == 2


def test_sessions_whose_centres_drift_are_one_track() -> None:
    sessions = [
        run("b", stadium(5.1), day=1),
        run("a", _moved(stadium(5.1), 20.0, 0.0), day=2),
    ]
    (track,) = find_tracks(sessions)
    # Named for the earliest run, not the first by name.
    assert track.track_id == "b"
    assert _metres_from(track.lat_deg, track.lon_deg) == pytest.approx(10.0, abs=1.0)


def test_the_order_of_the_finds_cannot_split_a_track() -> None:
    """The outer two are 45 m apart, over the limit, and the middle one joins them."""
    for days in itertools.permutations([0, 1, 2]):
        sessions = [
            run(name, _moved(stadium(5.1), x, 0.0), day=day)
            for name, x, day in zip("abc", (0.0, 22.5, 45.0), days, strict=True)
        ]
        assert len(find_tracks(sessions)) == 1


def test_two_tracks_stay_two() -> None:
    here, there = stadium(5.1), _moved(stadium(5.1), 0.0, 3000.0)
    tables = track_tables([run("a", here), run("b", there, day=1), run("c", here, day=2)])
    tracks, runs = tables.tracks, tables.runs
    assert list(tracks["track_id"]) == ["a", "b"]
    assert dict(zip(runs["activity_id"], runs["track_id"], strict=True)) == {
        "a": "a",
        "b": "b",
        "c": "a",
    }


# Placing runs on it.

SESSION = run("session", stadium(8.1), day=5, watch=1.024)


def test_a_run_mixing_road_and_track_carries_its_share() -> None:
    points = np.concatenate([WAY_IN, stadium(8.0), WAY_IN[::-1]])
    mixed = run("mixed", points, watch=1.024)
    (placed,) = place_runs([mixed], find_tracks([mixed]))
    # The band reaches 15 m outside lane 1, so the way in counts from there.
    on_track_m = 8.0 * 400.0 + 2 * 15.0
    assert placed.on_track_recorded_m == pytest.approx(on_track_m * 1.024, abs=10.0)
    assert placed.on_track_share == pytest.approx(on_track_m / path_m(points)[-1], abs=0.005)
    assert placed.oval_laps == 7
    assert placed.ring_radius_m == pytest.approx(LANE_1_M, abs=0.2)
    assert placed.watch_over_ring == pytest.approx(1.024, abs=0.003)


@pytest.mark.parametrize("day", [0, 9])
def test_a_fragment_too_short_to_find_the_track_is_placed_on_it(day: int) -> None:
    """Before the session that found the track as well as after it."""
    fragment = run("fragment", stadium(1.3), day=day)
    assert find_tracks([fragment]) == []
    placed = {r.activity_id: r for r in place_runs([SESSION, fragment], find_tracks([SESSION]))}
    assert placed["fragment"].on_track_recorded_m == pytest.approx(1.3 * 400, rel=0.02)
    assert placed["fragment"].oval_laps == 0
    assert placed["fragment"].ring_radius_m is None
    assert placed["fragment"].watch_over_ring is None

    runs = track_tables([SESSION, fragment]).runs
    assert len(runs) == 2


def test_crossing_the_track_once_is_a_road_run() -> None:
    across = run("across", polyline([(-3000.0, 20.0), (3000.0, -20.0)]))
    # Along the home straight and away: the most a road can share with a track.
    along = run("along", polyline([(-3000.0, -LANE_1_M), (3000.0, -LANE_1_M)]))
    assert place_runs([across, along], find_tracks([SESSION])) == []


def test_one_lap_of_distance_is_the_line() -> None:
    track = find_tracks([SESSION])
    points = stadium(1.5)
    metres = path_m(points)
    for limit, count in ((MIN_ON_TRACK_M - 8.0, 0), (MIN_ON_TRACK_M + 8.0, 1)):
        kept = points[metres <= limit]
        assert len(place_runs([run("a", kept)], track)) == count


def test_standing_at_the_track_adds_no_distance() -> None:
    """The odometer creeps while the watch searches; paused seconds are not run."""
    points = stadium(3.0)
    rest = slice(100, 200)
    whole, rested = run("a", points), run("a", points, stopped=rest)
    tracks = find_tracks([SESSION])
    (a,), (b,) = place_runs([whole], tracks), place_runs([rested], tracks)
    assert b.on_track_recorded_m == pytest.approx(a.on_track_recorded_m - 404.0, abs=1.0)
    assert b.on_track_share == pytest.approx(1.0)


def test_a_run_on_two_tracks_is_placed_on_the_longer() -> None:
    far = np.array([0.0, 2000.0])
    points = np.concatenate([stadium(5.1), stadium(7.1) + far])
    both = run("both", points, day=2)
    tracks = find_tracks([run("a", stadium(5.1)), run("b", stadium(5.1) + far, day=1)])
    assert len(tracks) == 2
    (placed,) = place_runs([both], tracks)
    assert placed.track_id == "b"


def test_a_run_without_positions_is_ignored() -> None:
    nowhere = np.full(len(SESSION.lat_deg), np.nan)
    lost = replace(SESSION, activity_id="lost", lat_deg=nowhere, lon_deg=nowhere)
    none = np.zeros(0)
    empty = TrackInput("empty", SESSION.start_time_utc, none, none, none, none.astype(bool))
    still = replace(SESSION, activity_id="still", moving=np.zeros(len(nowhere), dtype=bool))
    assert find_tracks([lost, empty, still]) == []
    runs = track_tables([lost, empty, still, SESSION]).runs
    assert list(runs["activity_id"]) == ["session"]


def test_lost_fixes_do_not_poison_the_distance() -> None:
    lat, distance = SESSION.lat_deg.copy(), SESSION.distance_m.copy()
    lat[150:160] = np.nan
    distance[400:405] = np.nan
    patchy = replace(SESSION, lat_deg=lat, distance_m=distance)
    (whole,) = place_runs([SESSION], find_tracks([SESSION]))
    (placed,) = place_runs([patchy], find_tracks([patchy]))
    assert placed.on_track_recorded_m == pytest.approx(whole.on_track_recorded_m, rel=0.03)
    assert 0 < placed.on_track_share <= 1.0


def test_no_runs_give_two_empty_tables() -> None:
    tables = track_tables([])
    tracks, runs = tables.tracks, tables.runs
    assert tracks.empty and runs.empty
    assert "track_id" in tracks and "oval_laps" in runs


@pytest.mark.parametrize(
    ("is_indoor", "on_track", "expected"),
    [
        (False, False, "road"),
        (False, True, "track"),
        (True, False, "treadmill"),
        (True, True, "treadmill"),
    ],
)
def test_surface_of(is_indoor: bool, on_track: bool, expected: str) -> None:
    assert surface_of(is_indoor, on_track) == expected
