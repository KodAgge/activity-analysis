"""Correcting a track run from its lanes, on synthetic laps of known length.

`tests/test_track_lanes_pipeline.py` proves what `recompute` does with the
answer, and that the app and the command store the same lanes.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from activity_analysis.analysis.track_lanes import (
    LANE_1_RADIUS_M,
    LaneTotals,
    Stretch,
    correct_grid,
    lane_effect,
    lane_radius,
    lane_totals,
    lap_scales,
    ring_perimeter,
    step_factors,
    stretches,
)
from activity_analysis.corrections import CorrectionsError
from tests.stadium_traces import START, Points, path_m, stadium

#: What the real watch reads over the line the trace ran.
WATCH = 1.024


def _cut(
    points: Points, *, watch: float = WATCH, moving: np.ndarray | None = None
) -> tuple[Stretch, ...]:
    on_track = np.ones(len(points), dtype=bool) if moving is None else moving
    return stretches(points[:, 0], points[:, 1], on_track, path_m(points) * watch)


def _in_lane(turns: float, lane: float, *, speed: float) -> Points:
    return stadium(turns, lane_radius(lane), speed=speed)


#: 4 x 800 m in lane 1 with a 400 m jog in lane 7.5 after each. Every part
#: starts and ends at the same place on the oval, so they join up.
SESSION = np.concatenate(
    [part for _ in range(4) for part in (_in_lane(2, 1, speed=4.0), _in_lane(1, 7.5, speed=2.2))]
)


@pytest.mark.parametrize(("lane", "lap_m"), [(1, 400.0), (2, 407.67), (7.5, 449.83), (8, 453.66)])
def test_a_lap_is_400_m_in_lane_1_and_7_67_m_more_a_lane(lane: float, lap_m: float) -> None:
    assert ring_perimeter(lane_radius(lane)) == pytest.approx(lap_m, abs=0.01)


def test_reps_and_rest_are_told_apart_and_measured_in_their_own_lanes() -> None:
    found = _cut(SESSION)
    assert [s.is_rep for s in found] == [True, False] * 4

    totals = lane_totals(found)
    # The step out to lane 7.5 and back is 8 m of path that is not along the oval.
    assert totals.rep_m(1) == pytest.approx(4 * 800.0, rel=0.01)
    assert totals.rest_m(7.5) == pytest.approx(4 * 449.83, rel=0.02)
    # The same reps in lane 4 were 3 x 7.67 m a lap longer.
    assert totals.rep_m(4) - totals.rep_m(1) == pytest.approx(8 * 3 * 7.665, rel=0.02)


@pytest.mark.parametrize("lane", [1, 2.5, 8])
def test_the_lane_run_in_gives_back_the_distance_run(lane: float) -> None:
    turns = 6.25
    totals = lane_totals(_cut(_in_lane(turns, lane, speed=4.0)))
    assert totals.rest_recorded_m == 0.0
    assert totals.rep_m(lane) == pytest.approx(turns * ring_perimeter(lane_radius(lane)), abs=5.0)


def test_the_way_round_does_not_matter() -> None:
    mirrored = SESSION * np.array([1.0, -1.0])
    there, back = lane_totals(_cut(SESSION)), lane_totals(_cut(mirrored))
    assert vars(back) == pytest.approx(vars(there))


def test_a_steady_run_is_all_reps_even_with_a_finishing_kick() -> None:
    steady = _in_lane(10, 1, speed=3.3)
    kick = _in_lane(0.5, 1, speed=5.0)
    assert {s.is_rep for s in _cut(np.concatenate([steady, kick]))} == {True}


def test_a_warm_up_on_the_track_is_rest() -> None:
    found = _cut(np.concatenate([_in_lane(3, 7, speed=2.8), _in_lane(5, 1, speed=4.0)]))
    assert [s.is_rep for s in found] == [False, True]


def test_a_rep_is_a_rep_from_its_first_second_after_a_pause() -> None:
    """The speed window never reaches back over the standing still before it."""
    moving = np.ones(len(SESSION) + 60, dtype=bool)
    moving[:60] = False
    points = np.concatenate([np.repeat(SESSION[:1], 60, axis=0), SESSION])
    first = _cut(points, moving=moving)[0]
    assert (first.is_rep, first.start) == (True, 60)


def test_a_stretch_that_turned_back_takes_the_factor_of_its_kind() -> None:
    """Progress round the oval cancels when a jog turns round, so it measures nothing."""
    there = _in_lane(0.5, 7.5, speed=2.2)
    rep = _in_lane(2, 1, speed=4.0)
    jog = _in_lane(1, 7.5, speed=2.2)
    found = _cut(np.concatenate([rep, jog, rep, there, there[::-1]]))
    assert [(s.is_rep, s.is_steady) for s in found] == [
        (True, True),
        (False, True),
        (True, True),
        (False, False),
    ]
    points = len(rep) * 2 + len(jog) + 2 * len(there)
    factors = step_factors(found, 1, 7.5, points - 1)
    steady_jog, turned_back = factors[found[1].start], factors[found[3].start]
    assert turned_back == pytest.approx(steady_jog)
    assert turned_back == pytest.approx(1 / WATCH, abs=0.02)


def test_the_steps_sum_to_the_totals_and_leave_the_road_alone() -> None:
    road = np.column_stack([np.linspace(1000.0, 80.0, 230), np.zeros(230)])
    points = np.concatenate([road, SESSION, road[::-1]])
    on_track = np.zeros(len(points), dtype=bool)
    on_track[len(road) : len(road) + len(SESSION)] = True
    found = _cut(points, moving=on_track)
    factors = step_factors(found, 3, 6, len(points) - 1)
    steps = np.diff(path_m(points) * WATCH)
    outside = ~(on_track[1:] & on_track[:-1])
    assert (factors[outside] == 1.0).all()
    totals = lane_totals(found)
    corrected = float((steps * factors)[~outside].sum())
    assert corrected == pytest.approx(totals.rep_m(3) + totals.rest_m(6))


def _grid(points: Points, *, watch: float = WATCH) -> pd.DataFrame:
    n = len(points)
    return pd.DataFrame(
        {
            "t_s": np.arange(n, dtype=float),
            "timestamp_utc": START + pd.to_timedelta(np.arange(n), unit="s"),
            "distance_m": 3.0 + path_m(points) * watch,
            "speed_mps": 4.0 * watch,
        }
    )


def test_a_corrected_grid_grows_from_where_it_started_and_scales_the_speed_with_it() -> None:
    points = _in_lane(3, 1, speed=4.0)
    grid = _grid(points)
    # A device that wrote no distance in its first two seconds.
    grid.loc[:1, "distance_m"] = np.nan
    factors = np.full(len(points) - 1, 0.95)
    corrected = correct_grid(grid, factors)

    assert corrected["distance_m"].isna().tolist() == grid["distance_m"].isna().tolist()
    first, last = grid["distance_m"].iloc[2], grid["distance_m"].iloc[-1]
    assert corrected["distance_m"].iloc[2] == first
    assert corrected["distance_m"].iloc[-1] - first == pytest.approx(0.95 * (last - first))
    assert (np.diff(corrected["distance_m"].iloc[2:]) > 0).all()
    assert corrected["speed_mps"].to_numpy() == pytest.approx(0.95 * 4.0 * WATCH)


def test_a_lap_is_scaled_by_what_changed_under_it() -> None:
    points = _in_lane(3, 1, speed=4.0)
    grid = _grid(points)
    factors = np.ones(len(points) - 1)
    factors[100:] = 0.95
    laps = pd.DataFrame(
        {
            "start_time_utc": [START + pd.Timedelta(seconds=s) for s in (0, 50, 150, 200)],
            "elapsed_time_s": [50.0, 100.0, 50.0, 0.0],
        }
    )
    scales = lap_scales(laps, grid, correct_grid(grid, factors))
    # Before the change, across it, after it, and a lap that covered nothing.
    assert scales[0] == 1.0
    assert scales[1:3] == pytest.approx([0.975, 0.95], abs=1e-3)
    assert scales[3] == 1.0


def _totals(points: Points, *, watch: float = WATCH) -> LaneTotals:
    return lane_totals(_cut(points, watch=watch))


def test_a_likely_lane_is_not_warned_about() -> None:
    effect = lane_effect(_totals(SESSION), 1, 7.5)
    assert effect.rep_warning is None
    assert effect.on_track_corrected_m < effect.on_track_recorded_m


def test_a_rep_lane_the_watchs_error_does_not_explain_is_warned_about() -> None:
    outside = lane_effect(_totals(SESSION), 8, 7.5).rep_warning
    assert outside is not None
    assert outside.startswith("Lane 8 makes the reps ")
    assert "longer than the watch recorded" in outside

    in_lane_8 = _totals(_in_lane(6, 8, speed=4.0))
    inside = lane_effect(in_lane_8, 1, 7.5).rep_warning
    assert inside is not None
    assert inside.startswith("Lane 1 makes the reps ")
    assert "shorter than the watch recorded" in inside


def test_a_rest_traced_near_the_inside_is_not_warned_about() -> None:
    rest_in_lane_1 = np.concatenate(
        [part for _ in range(4) for part in (_in_lane(2, 1, speed=4.0), _in_lane(1, 1, speed=2.2))]
    )
    totals = _totals(rest_in_lane_1)
    # 449.83 m a lap for 400 m times the watch's error: well past what a rep may change by.
    assert totals.rest_m(7.5) / totals.rest_recorded_m == pytest.approx(
        449.83 / (400.0 * WATCH), abs=0.02
    )
    assert lane_effect(totals, 1, 7.5).rep_warning is None


def test_a_change_no_lane_explains_is_refused() -> None:
    # Steady along the oval, by a watch at the edge of what counts as steady.
    totals = _totals(_in_lane(6, 8, speed=4.0), watch=1.08)
    with pytest.raises(CorrectionsError, match="18% shorter; a lane changes it by at most 15%"):
        lane_effect(totals, 1, 1)


def test_a_trace_that_measures_no_rep_is_refused() -> None:
    there = _in_lane(0.4, 1, speed=4.0)
    milling = np.concatenate([there, there[::-1], there, there[::-1]])
    with pytest.raises(CorrectionsError, match="not follow the track steadily enough"):
        lane_effect(_totals(milling), 1, 7.5)


def test_no_time_on_the_track_is_no_stretch() -> None:
    points = _in_lane(1, 1, speed=4.0)
    assert _cut(points, moving=np.zeros(len(points), dtype=bool)) == ()
    # One second alone covers nothing.
    alone = np.zeros(len(points), dtype=bool)
    alone[5] = True
    assert _cut(points, moving=alone) == ()


def test_the_lane_1_radius_is_the_running_line() -> None:
    assert pytest.approx(36.8, abs=0.01) == LANE_1_RADIUS_M
