"""Scaling a run to its official distance, verified on synthetic runs with known answers."""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest

from activity_analysis.analysis.best_efforts import best_efforts
from activity_analysis.analysis.official_distance import (
    correct_activities,
    correct_activity,
    correction_for,
    scale_grid,
    scale_laps,
)
from activity_analysis.analysis.resample import GRID_COLUMNS
from activity_analysis.corrections import MAX_RELATIVE_CORRECTION, CorrectionsError, scale_for


def _even_grid(distance_m: float, seconds: int) -> pd.DataFrame:
    """A 1 Hz grid of a run at a perfectly even speed covering ``distance_m``."""
    t_s = np.arange(0.0, seconds + 1.0)
    speed = distance_m / seconds
    return pd.DataFrame(
        {
            "t_s": t_s,
            "timestamp_utc": pd.Timestamp("2026-12-19T10:00:00Z") + pd.to_timedelta(t_s, unit="s"),
            "lat_deg": np.full(len(t_s), 59.0),
            "lon_deg": np.full(len(t_s), 18.0),
            "altitude_m": np.full(len(t_s), 20.0),
            "distance_m": t_s * speed,
            "speed_mps": np.full(len(t_s), speed),
            "hr_bpm": np.full(len(t_s), 170.0),
            "hr_recorded_bpm": np.full(len(t_s), 170.0),
            "cadence_spm": np.full(len(t_s), 180.0),
            "paused": np.zeros(len(t_s), dtype=bool),
            "outage": np.zeros(len(t_s), dtype=bool),
        }
    )[GRID_COLUMNS]


def _activity(distance_m: float) -> pd.Series:
    return pd.Series(
        {
            "activity_id": "race",
            "distance_m": distance_m,
            "avg_speed_mps": 4.0,
            "max_speed_mps": 5.0,
        }
    )


def _five_k(grid: pd.DataFrame) -> float | None:
    efforts = best_efforts(grid, speed_is_measured=True)
    row = efforts[efforts["distance_key"] == "5k"]
    return None if row.empty else float(row["elapsed_time_s"].iloc[0])


def test_a_course_the_watch_measured_short_gains_its_missing_distance():
    # 20:00 for a 5 km the watch called 4850 m: uncorrected it holds no 5 km
    # at all, corrected the 5 km is the whole race.
    grid = _even_grid(4850.0, 1200)
    assert _five_k(grid) is None

    correction = correction_for(_activity(4851.0), grid, 5000.0)
    assert correction.scale == pytest.approx(5000.0 / 4850.0)
    assert correction.grid_distance_m == pytest.approx(4850.0)
    assert correction.recorded_distance_m == 4851.0

    corrected = scale_grid(grid, correction)
    # Exactly, since a hair short would hold no 5 km effort.
    assert corrected["distance_m"].iloc[-1] == 5000.0
    assert corrected["speed_mps"].iloc[0] == pytest.approx(5000.0 / 1200.0)
    assert _five_k(corrected) == pytest.approx(1200.0)


def test_a_course_the_watch_measured_long_is_scaled_down():
    # A track 5 km the watch called 5150 m: uncorrected the 5 km comes 150 m
    # before the finish, 1200 * 5000 / 5150 s in; corrected it is the race.
    grid = _even_grid(5150.0, 1200)
    assert _five_k(grid) == pytest.approx(1200.0 * 5000.0 / 5150.0)

    correction = correction_for(_activity(5150.0), grid, 5000.0)
    assert correction.scale < 1.0
    corrected = scale_grid(grid, correction)
    assert corrected["distance_m"].iloc[-1] == 5000.0
    assert _five_k(corrected) == pytest.approx(1200.0)


def test_scaling_leaves_every_other_channel_as_recorded():
    grid = _even_grid(4850.0, 1200)
    corrected = scale_grid(grid, correction_for(_activity(4850.0), grid, 4850.0 * 1.03))
    for column in ("t_s", "lat_deg", "lon_deg", "altitude_m", "hr_bpm", "cadence_spm"):
        pd.testing.assert_series_equal(corrected[column], grid[column])
    # The odometer and the speed move together, so the best-effort speed
    # check finds them agreeing as before.
    ratio = corrected["distance_m"].iloc[1:] / grid["distance_m"].iloc[1:]
    assert np.allclose(ratio, 1.03)
    assert np.allclose(corrected["speed_mps"] / grid["speed_mps"], 1.03)
    assert grid["distance_m"].iloc[-1] == pytest.approx(4850.0), "the input is not modified"


def test_the_factor_is_taken_on_the_grid_not_the_session_distance():
    # A session total a few metres off the grid's odometer: taking the factor
    # from it would leave the grid short of 5000 m and the 5 km unfound.
    grid = _even_grid(4850.0, 1200)
    correction = correction_for(_activity(4855.0), grid, 5000.0)
    assert scale_grid(grid, correction)["distance_m"].iloc[-1] == 5000.0


def test_a_correction_beyond_the_bound_or_without_a_distance_is_refused():
    assert scale_for(5000.0, 4850.0) == pytest.approx(5000.0 / 4850.0)
    assert scale_for(5000.0 * (1 + MAX_RELATIVE_CORRECTION), 5000.0) == pytest.approx(1.2)
    with pytest.raises(CorrectionsError, match="at most 20%"):
        scale_for(8046.7, 5000.0)  # five miles given as kilometres
    with pytest.raises(CorrectionsError, match="at most 20%"):
        scale_for(500.0, 5000.0)
    for recorded in (None, 0.0, math.nan):
        with pytest.raises(CorrectionsError, match="no recorded distance"):
            scale_for(5000.0, recorded)
    empty = _even_grid(1000.0, 100).assign(distance_m=np.nan)
    with pytest.raises(CorrectionsError, match="no recorded distance"):
        correction_for(_activity(1000.0), empty, 1000.0)


def test_the_activity_takes_the_official_distance_and_scaled_device_speeds():
    corrected = correct_activity(_activity(4850.0), 5000.0, 1.05)
    assert corrected["distance_m"] == 5000.0
    assert corrected["avg_speed_mps"] == pytest.approx(4.2)
    assert corrected["max_speed_mps"] == pytest.approx(5.25)


def test_a_run_with_no_correction_is_unchanged():
    activities = pd.DataFrame(
        {
            "activity_id": ["race", "easy"],
            "distance_m": [4850.0, 8000.0],
            "avg_speed_mps": [4.0, 3.0],
            "max_speed_mps": [5.0, 4.0],
        }
    )
    none = pd.DataFrame(columns=["activity_id", "official_distance_m", "lane_distance_m", "scale"])
    assert correct_activities(activities, none) is activities

    corrections = pd.DataFrame(
        {
            "activity_id": ["race"],
            "official_distance_m": [5000.0],
            "lane_distance_m": [None],
            "scale": [5000.0 / 4850.0],
        }
    )
    corrected = correct_activities(activities, corrections)
    assert corrected["distance_m"].tolist() == [5000.0, 8000.0]
    assert corrected["avg_speed_mps"].tolist() == pytest.approx([4.0 * 5000.0 / 4850.0, 3.0])
    assert corrected["max_speed_mps"].tolist() == pytest.approx([5.0 * 5000.0 / 4850.0, 4.0])
    assert activities["distance_m"].tolist() == [4850.0, 8000.0], "the input is not modified"


def test_laps_scale_with_the_run():
    laps = pd.DataFrame(
        {
            "lap_index": [0, 1],
            "elapsed_time_s": [96.0, 97.0],
            "distance_m": [412.0, 412.0],
            "avg_speed_mps": [412.0 / 96.0, 412.0 / 97.0],
        }
    )
    scaled = scale_laps(laps, 400.0 / 412.0)
    assert scaled["distance_m"].tolist() == pytest.approx([400.0, 400.0])
    assert scaled["avg_speed_mps"].tolist() == pytest.approx([400.0 / 96.0, 400.0 / 97.0])
    assert scaled["elapsed_time_s"].tolist() == [96.0, 97.0]


def test_a_grid_whose_odometer_starts_above_zero_still_holds_the_official_effort():
    # The device's first record already carries a few metres of odometer, as
    # three of the five fixture runs do. A 5 km track race the watch called
    # 5150 m, its odometer reading 2.1 m at the gun: corrected to 5000 m, the
    # whole race is a 5 km, 1200 s, so the grid must cover 5000 m, not
    # 5000 m less the 2.1 m it started at.
    grid = _even_grid(5150.0, 1200)
    grid["distance_m"] = grid["distance_m"] + 2.1

    correction = correction_for(_activity(5152.1), grid, 5000.0)
    assert correction.grid_distance_m == pytest.approx(5150.0), "the distance the grid covers"
    assert correction.scale == pytest.approx(5000.0 / 5150.0)

    corrected = scale_grid(grid, correction)
    assert corrected["distance_m"].iloc[-1] - corrected["distance_m"].iloc[0] == 5000.0
    assert corrected["distance_m"].iloc[-1] == 5000.0
    assert corrected["speed_mps"].iloc[0] == pytest.approx(5000.0 / 1200.0)
    assert _five_k(corrected) == pytest.approx(1200.0)
