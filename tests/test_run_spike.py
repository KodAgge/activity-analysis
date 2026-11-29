"""The single-run spike, against run sequences whose answers are known by hand."""

from __future__ import annotations

import math

import pandas as pd
import pytest

from activity_analysis.analysis.run_spike import longest_prior_runs

#: The day every sequence below starts on, so "day 40" reads as an offset.
_DAY0 = pd.Timestamp("2026-01-01T07:00Z")


def _runs(*rows: tuple[str, float, float | None]) -> pd.DataFrame:
    """Runs as (id, days after day 0, distance in metres)."""
    return pd.DataFrame(
        {
            "activity_id": [r[0] for r in rows],
            "start_time_utc": [_DAY0 + pd.Timedelta(days=r[1]) for r in rows],
            "distance_m": pd.array([r[2] for r in rows], dtype="Float64"),
        }
    )


def test_a_run_is_measured_against_the_longest_of_the_previous_30_days() -> None:
    # The history starts on day 0, so a run from day 30 on has a known window.
    out = longest_prior_runs(
        _runs(
            ("first", 0, 5000.0),
            ("long", 20, 10000.0),
            ("short", 25, 6000.0),
            ("step", 40, 11400.0),
        )
    )
    # Day 40's window is days 10 to 40: the 10 km on day 20 and the 6 km on day 25.
    assert out.loc["step", "longest_prior_30d_m"] == 10000.0
    assert out.loc["step", "longest_prior_30d_ratio"] == pytest.approx(1.14)


def test_a_run_older_than_30_days_leaves_the_window() -> None:
    out = longest_prior_runs(
        _runs(
            ("first", 0, 20000.0),
            ("a", 29, 6000.0),
            ("b", 31, 6600.0),
        )
    )
    # Day 31's window opens on day 1, after the 20 km on day 0.
    assert out.loc["b", "longest_prior_30d_m"] == 6000.0
    assert out.loc["b", "longest_prior_30d_ratio"] == pytest.approx(1.1)


def test_the_window_is_closed_at_its_start() -> None:
    # A run exactly 30 x 24 hours earlier is inside the window.
    out = longest_prior_runs(_runs(("first", 0, 8000.0), ("next", 30, 4000.0)))
    assert out.loc["next", "longest_prior_30d_m"] == 8000.0
    assert out.loc["next", "longest_prior_30d_ratio"] == pytest.approx(0.5)


def test_a_second_run_on_one_day_is_measured_against_the_first() -> None:
    out = longest_prior_runs(
        _runs(
            ("first", 0, 5000.0),
            ("morning", 35, 8000.0),
            ("evening", 35.4, 9000.0),
        )
    )
    assert out.loc["evening", "longest_prior_30d_m"] == 8000.0
    assert out.loc["morning", "longest_prior_30d_m"] == 0.0


def test_no_run_in_the_window_is_a_longest_of_zero_and_no_ratio() -> None:
    # The history reaches back 30 days from day 50, and holds nothing in them.
    out = longest_prior_runs(_runs(("first", 0, 5000.0), ("return", 50, 3000.0)))
    assert out.loc["return", "longest_prior_30d_m"] == 0.0
    assert math.isnan(out.loc["return", "longest_prior_30d_ratio"])


def test_a_window_reaching_before_the_history_is_not_known() -> None:
    out = longest_prior_runs(
        _runs(("first", 0, 5000.0), ("early", 10, 9000.0), ("known", 30, 9900.0))
    )
    for activity_id in ("first", "early"):
        assert math.isnan(out.loc[activity_id, "longest_prior_30d_m"])
        assert math.isnan(out.loc[activity_id, "longest_prior_30d_ratio"])
    assert out.loc["known", "longest_prior_30d_m"] == 9000.0


def test_order_is_by_instant_not_by_row() -> None:
    forward = _runs(("first", 0, 5000.0), ("a", 31, 7000.0), ("b", 32, 7700.0))
    out = longest_prior_runs(forward.iloc[::-1])
    assert out.loc["b", "longest_prior_30d_m"] == 7000.0
    assert out.loc["b", "longest_prior_30d_ratio"] == pytest.approx(1.1)


def test_a_run_without_a_distance_is_skipped_as_a_prior_run_and_has_no_ratio() -> None:
    out = longest_prior_runs(
        _runs(
            ("first", 0, 5000.0),
            ("a", 31, 6000.0),
            ("unknown", 32, None),
            ("b", 33, 6600.0),
        )
    )
    assert out.loc["b", "longest_prior_30d_m"] == 6000.0
    assert out.loc["unknown", "longest_prior_30d_m"] == 6000.0
    assert math.isnan(out.loc["unknown", "longest_prior_30d_ratio"])


def test_a_first_run_without_a_distance_still_starts_the_history() -> None:
    out = longest_prior_runs(_runs(("first", 0, None), ("next", 30, 5000.0)))
    assert out.loc["next", "longest_prior_30d_m"] == 0.0


def test_an_empty_history_gives_an_empty_frame() -> None:
    out = longest_prior_runs(_runs())
    assert out.empty
    assert list(out.columns) == ["longest_prior_30d_m", "longest_prior_30d_ratio"]
