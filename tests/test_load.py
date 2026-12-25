"""The heart-rate histogram and the daily and weekly series, against known answers."""

from __future__ import annotations

import math
from datetime import timedelta

import numpy as np
import pandas as pd
import pytest

from activity_analysis.analysis.load import (
    ATL_TAU_DAYS,
    CTL_TAU_DAYS,
    daily_series,
    decay_tail_since,
    decay_to,
    decay_warning,
    hr_histogram,
    weekly_estimated,
    weekly_series,
)
from activity_analysis.models import TRAINING_LOAD_WEEKLY_SCHEMA, empty_frame


def test_histogram_counts_seconds_per_whole_bpm() -> None:
    grid = pd.DataFrame(
        {
            "t_s": np.arange(5, dtype="float64"),
            "hr_bpm": [150.4, 150.6, 151.0, np.nan, 160.0],
        }
    )
    histogram = hr_histogram(grid)
    assert dict(zip(histogram["hr_bpm"], histogram["seconds_s"], strict=True)) == {
        150: 1.0,
        151: 2.0,
        160: 1.0,
    }
    assert histogram["hr_bpm"].dtype == np.int16


def _d(text: str) -> object:
    return pd.Timestamp(text).date()


def test_daily_series_sums_a_run_and_a_match_and_decays_over_empty_days() -> None:
    day1, day3 = _d("2026-06-01"), _d("2026-06-03")
    runs = pd.DataFrame(
        {
            "local_date": [day1, day1, day3],
            "trimp": [70.0, 30.0, 0.0],
            "trimp_running": [70.0, 0.0, 0.0],
            "distance_m": [1.0, 0.0, 3.0],
        }
    )
    series = daily_series(runs)
    assert len(series) == 3
    assert series["trimp"].iloc[0] == pytest.approx(100.0)
    assert series["trimp_running"].tolist() == [70.0, 0.0, 0.0]
    for column, tau in (("atl", ATL_TAU_DAYS), ("ctl", CTL_TAU_DAYS)):
        first = 100.0 * (1 - math.exp(-1 / tau))
        assert series[column].iloc[0] == pytest.approx(first)
        assert series[column].iloc[2] == pytest.approx(first * math.exp(-2 / tau))
    assert (series["form"] == series["ctl"] - series["atl"]).all()


def test_distance_7d_counts_the_seven_days_ending_that_day() -> None:
    runs = pd.DataFrame(
        {
            "local_date": [_d("2026-06-01"), _d("2026-06-07"), _d("2026-06-08")],
            "trimp": [10.0, 10.0, 0.0],
            "trimp_running": [10.0, 10.0, 0.0],
            "distance_m": [5000.0, 10000.0, 0.0],
        }
    )
    series = daily_series(runs).set_index("local_date")
    assert series.loc[_d("2026-06-07"), "distance_7d_m"] == 15000.0
    assert series.loc[_d("2026-06-08"), "distance_7d_m"] == 10000.0


def test_a_run_without_trimp_still_counts_its_distance() -> None:
    runs = pd.DataFrame(
        {
            "local_date": [_d("2026-06-01"), _d("2026-06-02")],
            "trimp": [50.0, None],
            "trimp_running": [50.0, None],
            "distance_m": [1000.0, 4000.0],
        }
    )
    series = daily_series(runs)
    assert series["trimp"].iloc[1] == 0.0
    assert series["distance_m"].iloc[1] == 4000.0
    assert series["distance_7d_m"].iloc[1] == 5000.0


def test_weekly_series_means_and_counts_days() -> None:
    days = pd.date_range("2026-06-01", periods=7, freq="D")  # Monday to Sunday
    daily = pd.DataFrame(
        {
            "local_date": [d.date() for d in days],
            "trimp": np.arange(1.0, 8.0),
            "trimp_running": np.arange(0.0, 7.0),
            "ctl": np.arange(10.0, 17.0),
            "atl": np.arange(20.0, 27.0),
            "form": np.arange(-10.0, -3.0),
            "distance_m": np.full(7, 1000.0),
        }
    )
    weekly = weekly_series(daily)
    assert len(weekly) == 1
    row = weekly.iloc[0]
    assert row["week_start"] == _d("2026-06-01")
    assert row["days"] == 7
    assert row["trimp"] == 28.0
    assert row["trimp_running"] == 21.0
    assert row["ctl_mean"] == 13.0
    assert row["atl_mean"] == 23.0
    assert row["form_mean"] == -7.0
    assert row["distance_m"] == 7000.0
    thursday = weekly_series(daily.iloc[3:])
    assert thursday["days"].tolist() == [4]


def test_weekly_series_of_no_days_is_a_typed_empty_frame() -> None:
    daily = daily_series(
        pd.DataFrame({"local_date": [], "trimp": [], "trimp_running": [], "distance_m": []})
    )
    weekly = weekly_series(daily)
    assert weekly.empty
    expected = empty_frame(TRAINING_LOAD_WEEKLY_SCHEMA).drop(
        columns=["trimp_estimated", "analysis_version"]
    )
    assert weekly.dtypes.to_dict() == expected.dtypes.to_dict()


def test_the_estimated_load_is_summed_over_each_monday_started_week() -> None:
    runs = pd.DataFrame(
        {
            "local_date": [_d("2026-06-01"), _d("2026-06-07"), _d("2026-06-07"), _d("2026-06-08")],
            "trimp_estimated": [5.0, 7.0, None, 0.0],
        }
    )
    assert weekly_estimated(runs).to_dict() == {_d("2026-06-01"): 12.0, _d("2026-06-08"): 0.0}


def _stored_series() -> pd.DataFrame:
    """Three runs over a week and a half, ending on a Wednesday."""
    runs = pd.DataFrame(
        {
            "local_date": [_d("2026-06-01"), _d("2026-06-05"), _d("2026-06-10")],
            "trimp": [80.0, 120.0, 60.0],
            "trimp_running": [80.0, 120.0, 60.0],
            "distance_m": [8000.0, 12000.0, 6000.0],
        }
    )
    return daily_series(runs)


def test_decay_matches_the_stored_recursion_over_rest_days() -> None:
    """The closed form equals ``daily_series`` with the rest days actually stored.

    A zero-TRIMP, zero-distance run on the last day extends the stored series
    through it, which is the recursion ``recompute`` runs; the decay must
    reproduce every column of it from the last stored day alone.
    """
    stored = _stored_series()
    through = _d("2026-06-24")
    last = stored["local_date"].iloc[-1]
    tail = stored[stored["local_date"] >= decay_tail_since(last)]
    decayed = decay_to(tail, through)

    runs = pd.DataFrame(
        {
            "local_date": [_d("2026-06-01"), _d("2026-06-05"), _d("2026-06-10"), through],
            "trimp": [80.0, 120.0, 60.0, 0.0],
            "trimp_running": [80.0, 120.0, 60.0, 0.0],
            "distance_m": [8000.0, 12000.0, 6000.0, 0.0],
        }
    )
    full = daily_series(runs)
    expected = full[full["local_date"] > last].reset_index(drop=True)
    assert decayed.days["local_date"].tolist() == expected["local_date"].tolist()
    for column in ("trimp", "trimp_running", "ctl", "atl", "form", "distance_m", "distance_7d_m"):
        np.testing.assert_allclose(
            decayed.days[column].to_numpy(), expected[column].to_numpy(), rtol=1e-12, atol=1e-12
        )

    weeks = weekly_series(full).set_index("week_start")
    for row in decayed.weeks.to_dict("records"):
        stored_week = weeks.loc[row["week_start"]]
        assert row["days"] == stored_week["days"]
        for column in ("trimp", "trimp_running", "ctl_mean", "atl_mean", "form_mean", "distance_m"):
            assert row[column] == pytest.approx(stored_week[column], rel=1e-12)


def test_decay_is_the_closed_form_of_the_last_day() -> None:
    stored = _stored_series()
    last = stored.iloc[-1]
    decayed = decay_to(stored, last["local_date"] + timedelta(days=10))
    tenth = decayed.days.iloc[-1]
    assert tenth["ctl"] == pytest.approx(last["ctl"] * math.exp(-10 / CTL_TAU_DAYS))
    assert tenth["atl"] == pytest.approx(last["atl"] * math.exp(-10 / ATL_TAU_DAYS))
    assert tenth["form"] == pytest.approx(tenth["ctl"] - tenth["atl"])
    # Fatigue falls faster than fitness, so form rises through the break.
    assert tenth["form"] > last["form"]


def test_decay_counts_decayed_days_per_week() -> None:
    stored = _stored_series()  # ends Wednesday 2026-06-10
    decayed = decay_to(stored, _d("2026-06-16"))  # through the next Tuesday
    weeks = decayed.weeks.set_index("week_start")
    assert weeks.loc[_d("2026-06-08"), "days"] == 7
    assert weeks.loc[_d("2026-06-08"), "decayed_days"] == 4
    assert weeks.loc[_d("2026-06-15"), "days"] == 2
    assert weeks.loc[_d("2026-06-15"), "decayed_days"] == 2
    # The 7-day distance keeps the last run until it leaves the seven days.
    by_day = decayed.days.set_index("local_date")["distance_7d_m"]
    assert by_day[_d("2026-06-16")] == 6000.0
    assert decayed.days["trimp"].eq(0.0).all()


def test_decay_after_a_sunday_leaves_the_stored_week_whole() -> None:
    runs = pd.DataFrame(
        {
            "local_date": [_d("2026-06-01"), _d("2026-06-07")],  # Monday, Sunday
            "trimp": [80.0, 60.0],
            "trimp_running": [80.0, 60.0],
            "distance_m": [8000.0, 6000.0],
        }
    )
    decayed = decay_to(daily_series(runs), _d("2026-06-09"))
    assert decayed.weeks["week_start"].tolist() == [_d("2026-06-08")]
    assert decayed.weeks["days"].tolist() == [2]
    assert decayed.weeks["decayed_days"].tolist() == [2]


def test_decay_through_the_last_day_or_earlier_is_empty() -> None:
    stored = _stored_series()
    last = stored["local_date"].iloc[-1]
    assert decay_to(stored, last).days.empty
    assert decay_to(stored, last - timedelta(days=3)).weeks.empty
    assert decay_to(stored.iloc[0:0], last).days.empty


def test_decay_warning_names_the_day_and_the_understated_fatigue() -> None:
    warning = decay_warning(_d("2026-06-10"))
    assert "2026-06-10" in warning
    assert "assume no training" in warning
    assert "fatigue is understated if a session since then has not been loaded" in warning
