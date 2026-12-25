"""The last four weeks against the four before, on synthetic runs with known answers."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from activity_analysis.analysis.volume_change import RecentVolume, recent_volume

#: A Wednesday, so the current week holds three days: Monday to Wednesday.
WEDNESDAY = date(2026, 8, 26)
MONDAY = date(2026, 8, 24)


def _volume(runs: dict[date, float | None], today: date = WEDNESDAY) -> RecentVolume:
    return recent_volume(runs.items(), today=today, history_through=today)


def _daily(metres: float, days: int = 100, today: date = WEDNESDAY) -> dict[date, float | None]:
    return {today - timedelta(days=n): metres for n in range(days)}


@pytest.mark.parametrize("weekday", range(7))
def test_an_even_history_shows_no_change_on_any_day_of_the_week(weekday: int):
    """Four whole earlier weeks would read as a drop on every day but Sunday."""
    today = MONDAY + timedelta(days=weekday)
    volume = _volume(_daily(5000.0, today=today), today)
    # Three whole weeks and the week so far, today included.
    assert volume.distance_m == 5000.0 * (21 + weekday + 1)
    assert volume.change is not None
    assert volume.change.change_m == 0.0
    assert volume.change.change_ratio == 0.0


@pytest.mark.parametrize(
    ("ends", "days"),
    [(date(2026, 8, 17), 15), (date(2026, 8, 23), 21), (date(2026, 8, 27), 25)],
)
def test_an_even_history_shows_no_change_when_the_store_ends_before_today(ends: date, days: int):
    """Today is a Sunday; the days since the last activity are in neither span."""
    runs = _daily(5000.0, today=ends)
    volume = recent_volume(runs.items(), today=date(2026, 8, 30), history_through=ends)
    assert volume.distance_m == 5000.0 * days
    assert volume.change is not None
    assert volume.change.earlier_distance_m == 5000.0 * days
    assert volume.change.change_m == 0.0


def test_a_rest_counts_once_the_next_activity_is_loaded():
    runs = {day: m for day, m in _daily(5000.0).items() if day <= date(2026, 8, 23)}
    resting = recent_volume(runs.items(), today=WEDNESDAY, history_through=date(2026, 8, 23))
    assert resting.change is not None
    assert resting.change.change_m == 0.0
    # A ride on Wednesday says Monday to Wednesday were off running.
    rode = recent_volume(runs.items(), today=WEDNESDAY, history_through=WEDNESDAY)
    assert rode.change is not None
    assert rode.change.change_m == -15_000.0


def test_the_spans_meet_at_their_edges_and_stop_four_weeks_apart():
    runs: dict[date, float | None] = {
        date(2026, 7, 5): 1.0,  # the Sunday before the earlier span
        date(2026, 7, 6): 10_000.0,  # its first Monday
        date(2026, 7, 29): 10_000.0,  # its last day, a Wednesday
        date(2026, 7, 30): 1000.0,  # the Thursday after, in neither span
        date(2026, 8, 2): 1000.0,  # that week's Sunday, in neither span
        date(2026, 8, 3): 11_000.0,  # the recent span's first Monday
        WEDNESDAY: 12_000.0,
    }
    volume = _volume(runs)
    assert volume.distance_m == 23_000.0
    assert volume.change is not None
    assert volume.change.earlier_distance_m == 20_000.0
    assert volume.change.change_m == 3000.0
    assert volume.change.change_ratio == pytest.approx(0.15)


def test_nothing_in_the_earlier_weeks_gives_no_ratio():
    volume = _volume({date(2026, 1, 5): 5000.0, WEDNESDAY: 8000.0})
    assert volume.change is not None
    assert volume.change.earlier_distance_m == 0.0
    assert volume.change.change_m == 8000.0
    assert volume.change.change_ratio is None


@pytest.mark.parametrize(("earlier_m", "ratio"), [(9999.0, None), (10_000.0, 1.0)])
def test_a_small_earlier_distance_gives_no_ratio(earlier_m: float, ratio: float | None):
    volume = _volume({date(2026, 7, 6): earlier_m, WEDNESDAY: 20_000.0})
    assert volume.change is not None
    assert volume.change.change_ratio == ratio


def test_a_history_starting_after_the_earlier_first_week_has_no_change():
    # Eight weeks of buckets, the first run midway through the first of them.
    assert _volume({date(2026, 7, 9): 5000.0, WEDNESDAY: 5000.0}).change is not None
    # Seven weeks.
    assert _volume({date(2026, 7, 13): 5000.0, WEDNESDAY: 5000.0}).change is None


def test_a_store_ending_before_the_last_finished_week_has_no_change():
    """The weeks after an export ends are unknown, not weeks off."""
    runs = {day: m for day, m in _daily(5000.0).items() if day <= date(2026, 8, 16)}
    stale = recent_volume(runs.items(), today=WEDNESDAY, history_through=date(2026, 8, 16))
    assert stale.change is None
    # A ride on the last finished week's Monday says that day was off running.
    rode = recent_volume(runs.items(), today=WEDNESDAY, history_through=date(2026, 8, 17))
    assert rode.change is not None
    assert rode.change.change_m == -5000.0


def test_a_run_without_a_distance_adds_nothing():
    runs = _daily(5000.0)
    runs[WEDNESDAY] = None
    assert _volume(runs).distance_m == 5000.0 * 23


def test_no_runs():
    assert recent_volume([], today=WEDNESDAY, history_through=None) == RecentVolume(0.0, None)
