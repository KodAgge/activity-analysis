"""The wrong heart rate at a run's start, on synthetic runs with a known answer.

Each reason a real heart rate rises fast has a run on both sides of its limit.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd
import pytest

from activity_analysis.analysis.best_efforts import best_efforts
from activity_analysis.analysis.hr_misreading import (
    LOG_RISE_BPM,
    MAX_CADENCE_RISE_SPM,
    MAX_CLIMB_M,
    MAX_PICKUP_MPS,
    MIN_RISE_BPM,
    SETTLED_S,
    at_speeds_of,
    estimated_heart_rate,
    find_misreading,
    kept_mean,
    lap_heart_rates,
    leave_out,
    misread_seconds,
)
from activity_analysis.analysis.tags import classify_effort

#: The run every test starts from: 40 minutes at 3 m/s and 170 spm, read at
#: 125 bpm until the watch finds 158 at 15:00, in ten seconds.
RUN_S = 2400
STEP_S = 900


def run(
    hr: Any = None, speed: Any = 3.0, cadence: Any = 170.0, altitude: Any = 20.0, n: int = RUN_S
) -> pd.DataFrame:
    heart = np.array(step(n=n) if hr is None else hr, dtype=float)
    pace = np.broadcast_to(np.asarray(speed, dtype=float), (n,)).copy()
    t = np.arange(n, dtype=float)
    return pd.DataFrame(
        {
            "t_s": t,
            "timestamp_utc": pd.Timestamp("2026-06-01T08:00:00Z") + pd.to_timedelta(t, unit="s"),
            "altitude_m": np.broadcast_to(np.asarray(altitude, dtype=float), (n,)).copy(),
            "distance_m": np.nancumsum(pace),
            "speed_mps": pace,
            "hr_bpm": heart,
            "hr_recorded_bpm": heart,
            "cadence_spm": np.broadcast_to(np.asarray(cadence, dtype=float), (n,)).copy(),
            "paused": np.zeros(n, dtype=bool),
            "outage": np.zeros(n, dtype=bool),
        }
    )


def step(
    low: float = 125.0, high: float = 158.0, at: int = STEP_S, over: int = 10, n: int = RUN_S
) -> np.ndarray:
    return np.interp(np.arange(n), [at, at + over], [low, high])


def after(value: float, from_s: int, base: float, n: int = RUN_S) -> np.ndarray:
    """``base`` up to ``from_s`` and ``value`` from it."""
    return np.where(np.arange(n) < from_s, base, value)


def test_a_step_at_an_even_pace_ends_the_wrong_start() -> None:
    found = find_misreading(run())
    assert found is not None
    assert found.end_t_s == pytest.approx(STEP_S + 9, abs=2)
    # The evidence is the whole rise.
    assert (found.step_t_s, found.rise_s) == (STEP_S, 10)
    assert (found.hr_before_bpm, found.hr_after_bpm) == (125.0, 158.0)
    assert found.speed_before_mps == found.speed_after_mps == pytest.approx(3.0)
    assert found.cadence_before_spm == found.cadence_after_spm == 170.0
    assert found.level_bpm == pytest.approx(158.0)


def test_a_fall_of_the_same_size_is_left_alone() -> None:
    """The mirror image, which the rule's false alarms are counted with."""
    assert find_misreading(run(step(low=158.0, high=125.0))) is None


def test_a_rise_under_the_limit_is_left_alone() -> None:
    assert find_misreading(run(step(high=125.0 + MIN_RISE_BPM))) is not None
    assert find_misreading(run(step(high=125.0 + MIN_RISE_BPM - 1.0))) is None


@pytest.mark.parametrize("over", [10, 30])
def test_the_evidence_is_never_under_the_limits_it_was_judged_by(over: int) -> None:
    """The middle four fifths of a rise of 22 bpm are 17.6, under the 20 asked for."""
    found = find_misreading(run(step(high=147.0, over=over)))
    assert found is not None
    assert found.hr_after_bpm - found.hr_before_bpm == pytest.approx(22.0)
    assert (found.step_t_s, found.rise_s) == (STEP_S, over)
    # The wrong seconds still end where nine tenths of the rise is done.
    assert found.end_t_s == pytest.approx(STEP_S + 0.9 * over, abs=1)


def test_the_minute_after_the_step_starts_where_the_rise_ends() -> None:
    grid = run(speed=after(3.2, STEP_S + 30, 3.0), hr=step(over=30))
    found = find_misreading(grid)
    assert found is not None
    assert found.speed_before_mps == pytest.approx(3.0)
    assert found.speed_after_mps == pytest.approx(3.2)
    assert at_speeds_of(found, grid).speed_after_mps == pytest.approx(3.2)


def test_a_rise_over_a_minute_is_a_heart_s_own() -> None:
    assert find_misreading(run(step(over=30))) is not None
    assert find_misreading(run(step(over=60))) is None


def test_a_spike_that_does_not_stay_is_left_alone() -> None:
    hr = np.full(RUN_S, 125.0)
    hr[900:960] = 160.0
    assert find_misreading(run(hr)) is None


def _with_a_stop(still: float, before: int) -> pd.DataFrame:
    """Ninety seconds at ``still`` m/s, over ``before`` seconds ahead of the step."""
    speed = np.full(RUN_S, 3.0)
    speed[STEP_S - before - 90 : STEP_S - before] = still
    return run(speed=speed)


def test_what_explains_the_rise() -> None:
    """Each reason just under its limit leaves the start wrong, and just over it explains the rise.

    Slowing down does not: a heart rate does not climb 33 bpm for an easier pace.
    """
    cases = [("slowing down", run(speed=after(2.6, STEP_S - 60, 3.0)), True)]
    for gain, wrong in ((0.7, True), (1.3, False)):
        speed = after(3.0 + gain * MAX_PICKUP_MPS, STEP_S - 60, 3.0)
        cadence = after(170.0 + gain * MAX_CADENCE_RISE_SPM, STEP_S - 60, 170.0)
        altitude = np.interp(
            np.arange(RUN_S), [STEP_S - 100, STEP_S], [20.0, 20.0 + gain * MAX_CLIMB_M]
        )
        cases += [
            (f"a faster pace, {gain} of the limit", run(speed=speed), wrong),
            (f"a quicker cadence, {gain} of the limit", run(cadence=cadence), wrong),
            (f"a climb, {gain} of the limit", run(altitude=altitude), wrong),
        ]
    for still in (0.0, 1.2):
        for before, wrong in ((SETTLED_S + 60, True), (SETTLED_S - 60, False)):
            restart = f"a restart from {still} m/s, {before} s before"
            cases.append((restart, _with_a_stop(still, before), wrong))
    paused = run()
    paused.loc[STEP_S - 150 : STEP_S - 60, "paused"] = True
    cases.append(("a paused restart", paused, False))

    for reason, grid, wrong in cases:
        assert (find_misreading(grid) is not None) is wrong, reason


def test_the_natural_rise_of_the_first_minutes_is_left_alone() -> None:
    """From 80 bpm at the start towards 155, a third of the way each half minute."""
    hr = 155.0 - 75.0 * np.exp(-np.arange(RUN_S) / 40.0)
    assert hr[40] - hr[10] > MIN_RISE_BPM
    assert find_misreading(run(hr)) is None


@pytest.mark.parametrize(("at", "wrong"), [(SETTLED_S + 30, True), (SETTLED_S - 30, False)])
def test_a_step_is_judged_from_three_minutes_on(at: int, wrong: bool) -> None:
    assert (find_misreading(run(step(at=at))) is not None) is wrong


def test_a_jump_after_a_right_start_is_left_alone() -> None:
    """The watch had found the pulse, so this is not the start's misreading."""
    hr = step(at=1800)
    hr[:900] = 157.0
    assert find_misreading(run(hr)) is None


def test_an_easy_warm_up_before_a_faster_stretch_is_left_alone() -> None:
    """At an easy pace 130 bpm is right, however low it lies under the later level."""
    speed = after(3.4, STEP_S, 2.4)
    assert find_misreading(run(speed=speed)) is None
    # Nor does a watch that then reads low for a while make the warm-up wrong.
    hr = np.concatenate([np.full(900, 140.0), np.full(600, 125.0), np.full(900, 160.0)])
    assert find_misreading(run(hr, speed=after(3.4, STEP_S, 2.9))) is None


def test_a_watch_that_finds_the_pulse_in_stages_ends_at_the_last() -> None:
    t = np.arange(RUN_S)
    hr = np.interp(t, [600, 610, 1200, 1210], [100.0, 124.0, 124.0, 160.0])
    found = find_misreading(run(hr))
    assert found is not None
    assert found.end_t_s == pytest.approx(1209, abs=2)


def test_a_long_run_wrong_for_most_of_its_length_is_found() -> None:
    n = 7200
    found = find_misreading(run(step(at=5400, n=n), n=n))
    assert found is not None
    assert found.end_t_s == pytest.approx(5409, abs=2)


@pytest.mark.parametrize(("left", "wrong"), [(120, True), (70, False)])
def test_a_step_needs_a_minute_after_it_to_show_it_stayed(left: int, wrong: bool) -> None:
    n = STEP_S + left
    assert (find_misreading(run(step(n=n), n=n)) is not None) is wrong


def test_channels_a_run_lacks_do_not_hide_a_step() -> None:
    found = find_misreading(run(cadence=np.nan, altitude=np.nan))
    assert found is not None
    assert np.isnan(found.cadence_before_spm)


def test_a_run_without_speed_or_heart_rate_is_not_judged() -> None:
    """Nothing shows the runner was running evenly, or there is nothing to judge."""
    assert find_misreading(run(speed=np.nan)) is None
    assert find_misreading(run(np.full(RUN_S, np.nan))) is None
    assert find_misreading(run(np.full(60, 120.0), n=60)) is None
    assert find_misreading(run().iloc[:0]) is None


def test_the_wrong_seconds_are_nulled_and_the_recorded_ones_kept() -> None:
    grid = run()
    found = find_misreading(grid)
    assert found is not None
    kept = leave_out(grid, found)
    end = int(found.end_t_s)
    assert kept["hr_bpm"][:end].isna().all()
    assert (kept["hr_bpm"][end:] == grid["hr_bpm"][end:]).all()
    assert (kept["hr_recorded_bpm"] == grid["hr_bpm"]).all()
    assert misread_seconds(kept).sum() == end
    assert leave_out(grid, None) is grid
    # The grid it was read from is not changed.
    assert grid["hr_bpm"].notna().all()


def test_a_second_without_a_recorded_heart_rate_is_not_a_wrong_one() -> None:
    grid = run()
    grid.loc[100:149, ["hr_bpm", "hr_recorded_bpm"]] = np.nan
    found = find_misreading(grid)
    assert found is not None
    assert misread_seconds(leave_out(grid, found)).sum() == found.end_t_s - 50


def test_the_evidence_reads_its_speeds_at_the_corrected_distance() -> None:
    grid = run()
    found = find_misreading(grid)
    assert found is not None
    scaled = at_speeds_of(found, grid.assign(speed_mps=grid["speed_mps"] * 1.02))
    assert scaled.speed_before_mps == pytest.approx(3.06)
    assert scaled.end_t_s == found.end_t_s


def test_an_average_needs_half_of_the_heart_rate_left() -> None:
    hr = np.concatenate([np.full(50, np.nan), np.full(50, 150.0)])
    wrong = np.arange(100) < 50
    assert kept_mean(hr, wrong) == 150.0
    assert np.isnan(kept_mean(hr[:99], wrong[:99]))
    assert np.isnan(kept_mean(np.full(10, np.nan), np.zeros(10, dtype=bool)))


def test_laps_in_the_wrong_start_read_what_is_left_of_them() -> None:
    grid = run()
    found = find_misreading(grid)
    assert found is not None
    laps = pd.DataFrame(
        {
            "lap_index": range(4),
            "start_time_utc": grid["timestamp_utc"].iloc[[0, 600, 1000, 1500]].to_numpy(),
            "elapsed_time_s": [600.0, 800.0, 500.0, 900.0],
        }
    )
    rates = lap_heart_rates(laps, leave_out(grid, found), found).set_index("lap_index")
    # Lap 0 is wrong throughout, lap 1 for its first 309 of 800 seconds, and
    # the laps after it keep the device's own figures.
    assert list(rates.index) == [0, 1]
    assert rates.loc[0].isna().all()
    assert rates.loc[1, "avg_hr_bpm"] == pytest.approx(158.0, abs=0.1)
    assert rates.loc[1, "max_hr_bpm"] == 158.0


@pytest.mark.parametrize(("found_at", "average"), [(900, 158.0), (1200, None)])
def test_a_best_effort_has_an_average_when_half_of_it_read_right(
    found_at: int, average: float | None
) -> None:
    """The fastest 5 km is the 1515 s at 3.3 m/s from 5:00 to 30:15.

    A watch that finds the pulse at 15:00 leaves 906 of them, and one that
    finds it at 20:00 leaves 606, which is under half.
    """
    t = np.arange(RUN_S)
    grid = run(step(at=found_at), speed=np.where((t >= 300) & (t < 1820), 3.3, 3.0))
    misreading = find_misreading(grid)
    assert misreading is not None
    efforts = best_efforts(leave_out(grid, misreading), speed_is_measured=True)
    five = efforts.set_index("distance_key").loc["5k"]
    assert five["start_t_s"] == pytest.approx(300, abs=5)
    assert five["end_t_s"] == pytest.approx(1815, abs=5)
    if average is None:
        assert np.isnan(five["avg_hr_bpm"])
    else:
        assert five["avg_hr_bpm"] == pytest.approx(average, abs=0.1)


def test_a_run_mostly_wrong_is_unclassified_and_says_why() -> None:
    grid = run(step(at=1500))
    kept = leave_out(grid, find_misreading(grid))
    effort = classify_effort(pd.DataFrame({"trigger": []}), kept, 333.0, 190.0)
    assert effort.tag is None
    assert "the watch read heart rate wrong for the run's first 25:0" in effort.reason


def test_the_load_estimate_rises_slowly_to_the_level_after_the_step() -> None:
    grid = run()
    found = find_misreading(grid)
    assert found is not None
    filled = estimated_heart_rate(leave_out(grid, found), found)["hr_bpm"].to_numpy()
    end = int(found.end_t_s)
    assert np.isfinite(filled).all()
    assert (np.diff(filled[1:end]) > 0).all()
    # It meets the level, and lies LOG_RISE_BPM under it at each factor of e before.
    middle = (found.level_from_t_s + found.level_to_t_s) / 2.0
    assert filled[end - 1] == pytest.approx(158.0, abs=3.0)
    assert filled[round(middle / np.e)] == pytest.approx(158.0 - LOG_RISE_BPM, abs=0.1)
    # Seconds that read right are the recorded ones.
    assert (filled[end:] == grid["hr_bpm"].to_numpy()[end:]).all()


def test_the_load_estimate_recovers_a_run_that_rises_as_runs_do() -> None:
    """Hide the start of a run on the law and the estimate gives it back."""
    t = np.arange(RUN_S)
    true = 158.0 + LOG_RISE_BPM * np.log(np.maximum(t, 1) / STEP_S)
    seen = np.where(t < STEP_S, true - 33.0, true)
    grid = run(seen)
    found = find_misreading(grid)
    assert found is not None
    filled = estimated_heart_rate(leave_out(grid, found), found)["hr_bpm"].to_numpy()
    assert np.abs(filled[60:STEP_S] - true[60:STEP_S]).max() < 1.0
