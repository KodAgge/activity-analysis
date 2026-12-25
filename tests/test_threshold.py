"""The threshold heart-rate estimate, against synthetic grids with known answers."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from activity_analysis.analysis.threshold import (
    MIN_HR_COVERAGE,
    MIN_HR_SLOPE_BPM_PER_MIN,
    MIN_TAIL_S,
    STOP_DROP_BPM,
    WINDOW_DAYS,
    estimate_at,
    hr_slope,
    is_hard,
    reading,
    run_readings,
    zone_boundaries,
)

T0 = pd.Timestamp("2026-06-01T08:00:00Z")


def make_grid(
    hr: list[float | None], activity_id: str = "a", misread_until: int = 0
) -> pd.DataFrame:
    """A grid at ``hr``, its first ``misread_until`` seconds left out as wrong."""
    n = len(hr)
    kept = pd.Series(hr, dtype="float64")
    kept[:misread_until] = np.nan
    return pd.DataFrame(
        {
            "activity_id": activity_id,
            "t_s": np.arange(n, dtype="float64"),
            "hr_bpm": kept,
            "hr_recorded_bpm": pd.Series(hr, dtype="float64"),
            "paused": False,
            "outage": False,
        }
    )


def effort(
    activity_id: str = "a",
    start: float = 0.0,
    elapsed: float = 2400.0,
    distance_m: float = 8000.0,
    key: str = "8k",
) -> dict[str, object]:
    return {
        "activity_id": activity_id,
        "distance_key": key,
        "distance_m": distance_m,
        "elapsed_time_s": elapsed,
        "start_t_s": start,
        "end_t_s": start + elapsed,
        "contains_outage": False,
        "contains_jump": False,
    }


#: 90% of it is 162, so a grid at 170 bpm is hard throughout.
MAX_HR = {"a": 180.0}


def runs_frame(*ids: str) -> pd.DataFrame:
    return pd.DataFrame({"activity_id": list(ids), "start_time_utc": [T0] * len(ids)})


def test_reading_is_the_mean_of_the_final_1200_seconds() -> None:
    grid = make_grid([150.0] * 1201 + [180.0] * 1200)
    out = reading(grid, pd.Series(effort()))
    assert out is not None
    assert out["final_hr_bpm"] == 180.0
    assert out["hr_coverage"] == 1.0


def test_a_reading_needs_ninety_percent_heart_rate_coverage() -> None:
    assert MIN_HR_COVERAGE == 0.9
    hr: list[float | None] = [150.0] * 1201 + [180.0] * 1200
    for i in range(2401 - 121, 2401):
        hr[i] = None
    assert reading(make_grid(hr), pd.Series(effort())) is None
    hr2: list[float | None] = [150.0] * 1201 + [180.0] * 1200
    for i in range(2401 - 120, 2401):
        hr2[i] = None
    out = reading(make_grid(hr2), pd.Series(effort()))
    assert out is not None
    assert out["hr_coverage"] == 0.9


def test_a_wrong_start_is_cut_and_the_reading_taken_from_the_tail() -> None:
    """The seconds before the watch had found the pulse leave the window."""
    wrong = 1201 + 250
    hr = [130.0] * wrong + [188.0] * (2401 - wrong)
    out = reading(make_grid(hr, misread_until=wrong), pd.Series(effort()))
    assert out is not None
    assert out["final_hr_bpm"] == 188.0
    assert out["hr_coverage"] == 1.0


def test_a_tail_shorter_than_the_minimum_gives_no_reading() -> None:
    assert MIN_TAIL_S == 900.0
    hr = [130.0] * 1501 + [188.0] * 900
    assert reading(make_grid(hr, misread_until=1501), pd.Series(effort())) is not None
    assert reading(make_grid(hr, misread_until=1502), pd.Series(effort())) is None


def test_a_low_start_nothing_shows_to_be_wrong_counts_as_missing() -> None:
    """Whether the start is wrong is decided once, for the whole run, not here again."""
    hr = [150.0] * 1201 + [130.0] * 250 + [188.0] * 950
    assert reading(make_grid(hr), pd.Series(effort())) is None


def test_a_dip_inside_the_window_counts_as_missing_heart_rate() -> None:
    """A dip is not cut, it is not counted.

    Its seconds leave the mean and count against coverage, as seconds with no
    heart rate do, so a walk of more than a tenth of the window rejects it.
    """
    hr = [150.0] * 1201 + [180.0] * 500 + [130.0] * 100 + [180.0] * 600
    out = reading(make_grid(hr), pd.Series(effort()))
    assert out is not None
    assert out["final_hr_bpm"] == 180.0
    assert out["hr_coverage"] == pytest.approx(1100 / 1200)
    hr = [150.0] * 1201 + [180.0] * 500 + [130.0] * 121 + [180.0] * 579
    assert reading(make_grid(hr), pd.Series(effort())) is None


def test_missing_heart_rate_at_the_start_is_not_cut() -> None:
    """Only a wrong reading is cut; no reading counts against coverage."""
    hr: list[float | None] = [150.0] * 1201 + [None] * 121 + [180.0] * 1079
    assert reading(make_grid(hr), pd.Series(effort())) is None


def test_a_second_exactly_the_drop_below_the_median_is_kept() -> None:
    hr = [150.0] * 1201 + [180.0 - STOP_DROP_BPM] * 200 + [180.0] * 1000
    out = reading(make_grid(hr), pd.Series(effort()))
    assert out is not None
    assert out["hr_coverage"] == 1.0
    assert out["final_hr_bpm"] == pytest.approx((200 * 160.0 + 1000 * 180.0) / 1200)


def test_a_clean_rising_window_is_read_untouched() -> None:
    """A heart rate that climbs steadily through the window is not a dip."""
    rising = list(np.linspace(160.0, 199.0, 1200))
    out = reading(make_grid([150.0] * 1201 + rising), pd.Series(effort()))
    assert out is not None
    assert out["hr_coverage"] == 1.0
    assert out["final_hr_bpm"] == pytest.approx(float(np.mean(rising)))


def test_only_efforts_of_thirty_to_sixty_minutes_and_clean_count() -> None:
    grid = make_grid([170.0] * 4000)
    efforts = pd.DataFrame([effort(elapsed=1799.0), effort(elapsed=3601.0)])
    out = run_readings(efforts, {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR)
    assert out.empty

    # A stop the watch recorded has a heart rate to judge; one it fell silent
    # through does not.
    grid.loc[1500:1530, "paused"] = True
    efforts = pd.DataFrame([effort()])
    assert len(run_readings(efforts, {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR)) == 1
    grid.loc[1500:1530, ["hr_bpm", "hr_recorded_bpm"]] = np.nan
    assert run_readings(efforts, {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR).empty


def test_a_run_contributes_its_highest_vdot_effort_only() -> None:
    grid = make_grid([170.0] * 4000)
    slow8 = effort(elapsed=2400.0, distance_m=8000.0, key="8k")
    fast10 = effort(elapsed=2700.0, distance_m=10000.0, key="10k")
    out = run_readings(
        pd.DataFrame([slow8, fast10]), {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR
    )
    assert len(out) == 1
    assert out.iloc[0]["distance_key"] == "10k"
    assert out.iloc[0]["activity_id"] == "a"


@pytest.mark.parametrize("flag", ["contains_outage", "contains_jump"])
def test_outage_and_jump_efforts_give_no_reading(flag: str) -> None:
    grid = make_grid([170.0] * 4000)
    row = effort()
    row[flag] = True
    out = run_readings(pd.DataFrame([row]), {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR)
    assert out.empty


def test_a_higher_vdot_effort_without_heart_rate_falls_through() -> None:
    hr: list[float | None] = [170.0] * 2401 + [None] * 400
    grid = make_grid(hr)
    fast10 = effort(elapsed=2800.0, distance_m=10000.0, key="10k")
    slow8 = effort(elapsed=2400.0, distance_m=8000.0, key="8k")
    out = run_readings(
        pd.DataFrame([fast10, slow8]), {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR
    )
    assert len(out) == 1
    assert out.iloc[0]["distance_key"] == "8k"


def test_a_run_not_tagged_all_out_gives_no_reading() -> None:
    grid = make_grid([170.0] * 4000)
    efforts = pd.DataFrame([effort()])
    assert run_readings(efforts, {"a": grid}, runs_frame("a"), set(), set(), MAX_HR).empty
    assert len(run_readings(efforts, {"a": grid}, runs_frame("a"), set(), {"a"}, MAX_HR)) == 1


def test_an_effort_needs_a_tenth_of_its_seconds_at_ninety_percent_of_max() -> None:
    """The effort itself must have been hard, as the all-out tag's first branch reads a run.

    Max 200 puts the line at 180. 241 of the effort's 2401 seconds at 190 is
    10.04%, 240 is 9.996%. The hard seconds lie before the final window, so
    the reading itself is the 170 after them.
    """
    for hard_s, expected in ((241, 1), (240, 0)):
        grid = make_grid([190.0] * hard_s + [170.0] * (4000 - hard_s))
        assert is_hard(grid, pd.Series(effort()), 200.0) is (expected == 1)
        out = run_readings(
            pd.DataFrame([effort()]), {"a": grid}, runs_frame("a"), set(), {"a"}, {"a": 200.0}
        )
        assert len(out) == expected
        if expected:
            assert out.iloc[0]["final_hr_bpm"] == 170.0


def test_a_run_without_a_maximum_heart_rate_gives_no_reading() -> None:
    grid = make_grid([170.0] * 4000)
    efforts = pd.DataFrame([effort()])
    for max_hr in ({}, {"a": float("nan")}):
        assert run_readings(efforts, {"a": grid}, runs_frame("a"), set(), {"a"}, max_hr).empty


def test_a_faster_effort_that_was_not_hard_falls_through_to_one_that_was() -> None:
    """A long run's fast segment is not hard; its later, slower effort is."""
    grid = make_grid([170.0] * 3401 + [190.0] * 400 + [170.0] * 199)
    fast10 = effort(start=0.0, elapsed=2700.0, distance_m=10000.0, key="10k")
    slow8 = effort(start=1000.0, elapsed=2800.0, distance_m=8000.0, key="8k")
    out = run_readings(
        pd.DataFrame([fast10, slow8]), {"a": grid}, runs_frame("a"), set(), {"a"}, {"a": 200.0}
    )
    assert len(out) == 1
    assert out.iloc[0]["distance_key"] == "8k"
    assert out.iloc[0]["final_hr_bpm"] == pytest.approx((800 * 170.0 + 400 * 190.0) / 1200)


def test_a_window_whose_heart_rate_falls_gives_no_reading() -> None:
    """A linear fall a little gentler than the limit is read; a little steeper is not.

    A fall of 10 bpm over the window stays inside the floor, so only the
    slope can reject it.
    """
    assert MIN_HR_SLOPE_BPM_PER_MIN == -0.5
    minutes = np.arange(1200) / 60.0
    for per_min, read in ((-0.49, True), (-0.51, False)):
        falling = list(190.0 + per_min * minutes)
        out = reading(make_grid([150.0] * 1201 + falling), pd.Series(effort()))
        assert (out is not None) is read
        if out is not None:
            assert out["hr_coverage"] == 1.0
            assert out["final_hr_bpm"] == pytest.approx(float(np.mean(falling)))


def test_hr_slope_is_the_least_squares_slope_per_minute() -> None:
    t = np.arange(0.0, 1200.0, 2.0)
    assert hr_slope(t, 180.0 - 0.75 * t / 60.0) == pytest.approx(-0.75)
    assert hr_slope(t, np.full_like(t, 180.0)) == 0.0


def test_a_hard_block_then_a_cool_down_gives_no_reading() -> None:
    """A threshold session: warm-up, three hard steps, then a cool-down.

    Its fastest effort covers the block and two thirds of the cool-down after
    it, so the window's final 1200 s are 399 s of the block's last step and
    801 s of cool-down. The cool-down sets the window's median, so the floor
    keeps every second, and the mean would read 14 bpm under the block's. The
    fall rejects that effort and ends the walk: the run gives no reading, even
    though its slower effort that ends with the block would read the block.
    """
    hr = [130.0] * 1000 + [172.0] * 400 + [180.0] * 400 + [186.0] * 400 + [155.0] * 1200
    grid = make_grid(hr)
    with_cool_down = effort(start=1000.0, elapsed=2000.0, distance_m=6000.0, key="6k")
    block = effort(start=399.0, elapsed=1800.0, distance_m=5000.0, key="5k")
    window = np.array(hr[1801:3001])
    assert np.median(window) - STOP_DROP_BPM < window.min()
    assert window.mean() == pytest.approx((399 * 186 + 801 * 155) / 1200)
    assert is_hard(grid, pd.Series(with_cool_down), 200.0)
    assert reading(grid, pd.Series(with_cool_down)) is None
    on_block = reading(grid, pd.Series(block))
    assert on_block is not None
    assert on_block["final_hr_bpm"] == pytest.approx((400 * 172 + 400 * 180 + 400 * 186) / 1200)
    for efforts in ([with_cool_down, block], [block, with_cool_down], [with_cool_down]):
        out = run_readings(
            pd.DataFrame(efforts), {"a": grid}, runs_frame("a"), set(), {"a"}, {"a": 200.0}
        )
        assert out.empty


#: A session whose cool-down runs on for 25 minutes past the block.
LONG_COOL_DOWN_HR = [130.0] * 1200 + [172.0] * 400 + [180.0] * 400 + [186.0] * 400 + [155.0] * 1501


def long_cool_down_efforts(activity_id: str) -> list[dict[str, object]]:
    """The session's fastest effort, ending in the cool-down, and a longer one ending later."""
    return [
        effort(activity_id, start=1497.0, elapsed=1800.0, distance_m=8000.0, key="8k"),
        effort(activity_id, start=1197.0, elapsed=2703.0, distance_m=10000.0, key="10k"),
    ]


def test_a_long_cool_down_gives_no_reading_from_a_longer_effort() -> None:
    """The fall ends the walk before a longer effort's all cool-down window is read.

    The fastest effort's window falls from the block into the cool-down, so the
    guard rejects it. The run's longer, slower effort ends 10 minutes later, and
    its final 1200 s are all cool-down: a flat window whose median the
    cool-down sets, from an effort the block makes hard. Read, it would give
    the cool-down's 155 bpm; the run gives no reading instead.
    """
    grid = make_grid(LONG_COOL_DOWN_HR)
    with_cool_down, all_cool_down = (pd.Series(e) for e in long_cool_down_efforts("a"))
    assert reading(grid, with_cool_down) is None
    assert is_hard(grid, all_cool_down, 200.0)
    flat = reading(grid, all_cool_down)
    assert flat is not None and flat["final_hr_bpm"] == 155.0
    out = run_readings(
        pd.DataFrame(long_cool_down_efforts("a")),
        {"a": grid},
        runs_frame("a"),
        set(),
        {"a"},
        {"a": 200.0},
    )
    assert out.empty


def test_long_cool_down_sessions_leave_the_estimate_at_the_sustained_runs() -> None:
    """Four such sessions and three sustained runs at 180 bpm: the estimate is 180.

    Were the sessions read at their cool-down's 155 bpm, they would be four of
    seven readings and the median would be 155.
    """
    sessions = [f"s{i}" for i in range(4)]
    sustained = [f"r{i}" for i in range(3)]
    grids = {aid: make_grid(LONG_COOL_DOWN_HR, aid) for aid in sessions}
    grids |= {aid: make_grid([180.0] * 4000, aid) for aid in sustained}
    efforts = [e for aid in sessions for e in long_cool_down_efforts(aid)]
    efforts += [effort(aid) for aid in sustained]
    ids = sessions + sustained
    runs = pd.DataFrame(
        {
            "activity_id": ids,
            "start_time_utc": [T0 - pd.Timedelta(days=10 * i) for i in range(len(ids))],
        }
    )
    out = run_readings(
        pd.DataFrame(efforts), grids, runs, set(), set(ids), dict.fromkeys(ids, 195.0)
    )
    assert sorted(out["activity_id"]) == sustained
    assert estimate_at(out, T0) == (180.0, sustained)


def test_excluded_runs_give_no_reading() -> None:
    grid = make_grid([170.0] * 4000)
    out = run_readings(pd.DataFrame([effort()]), {"a": grid}, runs_frame("a"), {"a"}, {"a"}, MAX_HR)
    assert out.empty


def readings(vdots: list[float], hrs: list[float], ages_days: list[float]) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "activity_id": [f"r{i}" for i in range(len(vdots))],
            "start_time_utc": [T0 - pd.Timedelta(days=d) for d in ages_days],
            "vdot": vdots,
            "final_hr_bpm": hrs,
        }
    )


def test_estimate_is_the_median_of_the_readings_in_the_window() -> None:
    """Every reading in the window counts, however slow its effort.

    Intensity is decided before a reading exists, by the run's all_out tag, so
    a slower effort's reading is not dropped here.
    """
    frame = readings([50, 49, 48, 40], [178, 180, 182, 176], [1, 2, 3, 4])
    assert estimate_at(frame, T0) == (179.0, ["r0", "r1", "r2", "r3"])


def test_estimate_ignores_readings_outside_the_window() -> None:
    frame = readings([50, 49, 48], [178, 180, 182], [1, 2, WINDOW_DAYS + 1])
    assert estimate_at(frame, T0) == (None, [])


def test_estimate_is_none_below_the_minimum_reading_count() -> None:
    frame = readings([50, 49], [178, 180], [1, 2])
    assert estimate_at(frame, T0) == (None, [])


def test_zone_boundaries_are_friel_fractions() -> None:
    assert zone_boundaries(180.0) == [153.0, 162.0, 171.0, 180.0]
