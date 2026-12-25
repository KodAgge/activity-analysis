"""The pace under a heart rate ceiling, on synthetic runs with known answers."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pytest

from activity_analysis.analysis.ceiling_pace import (
    LONG_RUN_SECONDS,
    LONG_WINDOW_DAYS,
    MIN_LONG_RUNS,
    MIN_NEAR_RUNS,
    MIN_RUNS,
    NEAR_BPM,
    WINDOW_DAYS,
    CeilingRun,
    ceiling_paces,
    ceiling_run,
)
from activity_analysis.analysis.efficiency import ActivitySample

NEWEST = date(2026, 6, 30)
REST = 50.0
HOUR = LONG_RUN_SECONDS


def _run(
    days_ago: int = 0, speed: float = 2.5, level: float = 150.0, moving_s: int = 2400
) -> CeilingRun:
    return CeilingRun(NEWEST - timedelta(days=days_ago), moving_s, speed, level, REST)


def _sample(speed: np.ndarray, hr: np.ndarray, effort_tag: str | None = "easy") -> ActivitySample:
    return ActivitySample("a", effort_tag, speed, hr, np.full(len(speed), 170.0), 0.0)


def test_a_run_is_read_after_its_warm_up_at_the_level_it_stayed_under() -> None:
    """The first ten minutes, a crawl and seconds without heart rate say nothing."""
    speed, hr = np.full(2600, 2.5), np.full(2600, 140.0)
    speed[:600], hr[:600] = 4.0, 90.0
    hr[600:1000] = np.nan  # A misread start is nulled before it gets here.
    speed[1000:1100], hr[1000:1100] = 0.5, 190.0
    hr[1100:1175] = 160.0  # 5% of the 1500 usable seconds, so not the level.

    run = ceiling_run(_sample(speed, hr), NEWEST, REST)

    assert run == CeilingRun(NEWEST, 2600, 2.5, 140.0, REST)


@pytest.mark.parametrize("tag", ["all_out", "intervals", None])
def test_a_run_that_is_not_easy_or_steady_is_left_out(tag: str | None) -> None:
    assert ceiling_run(_sample(np.full(2600, 3.0), np.full(2600, 140.0), tag), NEWEST, REST) is None


@pytest.mark.parametrize(
    ("seconds", "rest"),
    [(1199, REST), (2600, None), (2600, float("nan")), (2600, 140.0)],
    ids=["too short", "no resting rate", "unknown resting rate", "rest at the level"],
)
def test_a_run_the_scaling_cannot_read_is_left_out(seconds: int, rest: float | None) -> None:
    sample = _sample(np.full(seconds, 2.5), np.full(seconds, 140.0))
    assert ceiling_run(sample, NEWEST, rest) is None


def test_speed_is_proportional_to_the_heart_rate_above_rest() -> None:
    """Every run at 2.5 m/s with its level at 150: 100 bpm above rest."""
    paces = ceiling_paces([_run(d) for d in range(MIN_RUNS)]).set_index("ceiling_bpm")

    # Covered as far as NEAR_BPM either side of the level, and no further.
    assert list(paces.index) == list(range(140, 161))
    assert paces.loc[150, "speed_mps"] == pytest.approx(2.5)
    assert paces.loc[140, "speed_mps"] == pytest.approx(2.5 * 90 / 100)
    assert paces["long_speed_mps"].isna().all()
    assert set(paces["runs"]) == {MIN_RUNS}
    assert set(paces["newest_run_date"]) == {NEWEST}


def test_the_middle_run_is_the_estimate() -> None:
    """One race-like run and one crawl do not move it, as they would a mean."""
    runs = [_run(d, speed) for d, speed in enumerate([2.4, 2.5, 2.5, 5.0, 1.2])]
    paces = ceiling_paces(runs).set_index("ceiling_bpm")
    assert paces.loc[150, "speed_mps"] == pytest.approx(2.5)


def test_a_ceiling_few_runs_came_near_has_no_estimate() -> None:
    low, high = 130.0, 170.0
    assert low + NEAR_BPM < high - NEAR_BPM
    runs = [_run(d, level=high) for d in range(MIN_RUNS)]
    runs += [_run(d, level=low) for d in range(MIN_NEAR_RUNS - 1)]
    assert set(ceiling_paces(runs)["ceiling_bpm"]) == set(range(160, 181))
    # One more low run covers it, and leaves the gap between the two.
    covered = set(ceiling_paces([*runs, _run(9, level=low)])["ceiling_bpm"])
    assert covered == set(range(120, 141)) | set(range(160, 181))


def test_only_the_runs_of_the_window_count() -> None:
    runs = [_run(d) for d in range(MIN_RUNS - 1)]
    assert ceiling_paces(runs).empty
    assert ceiling_paces([*runs, _run(WINDOW_DAYS + 1)]).empty
    assert not ceiling_paces([*runs, _run(WINDOW_DAYS)]).empty
    assert ceiling_paces([]).empty


def test_a_run_of_over_an_hour_is_estimated_from_runs_that_long() -> None:
    """Looked for twice as far back, and never faster than a shorter run."""
    short = [_run(d) for d in range(20)]
    # The oldest long ones lie outside the shorter runs' window.
    ages = [WINDOW_DAYS + 1, LONG_WINDOW_DAYS, 1, 2][:MIN_LONG_RUNS]
    long = [_run(age, 2.3, moving_s=HOUR + 1) for age in ages]

    paces = ceiling_paces([*short, *long]).set_index("ceiling_bpm")
    assert paces.loc[150, "speed_mps"] == pytest.approx(2.5)
    assert paces.loc[150, "long_speed_mps"] == pytest.approx(2.3)
    assert set(paces["long_runs"]) == {MIN_LONG_RUNS}

    one_too_few = ceiling_paces([*short, *long[1:]])
    assert one_too_few["long_speed_mps"].isna().all()

    faster = [_run(age, 2.9, moving_s=HOUR + 1) for age in ages]
    capped = ceiling_paces([*short, *faster]).set_index("ceiling_bpm")
    assert capped.loc[150, "long_speed_mps"] == capped.loc[150, "speed_mps"]
