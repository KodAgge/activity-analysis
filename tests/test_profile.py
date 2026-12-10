"""Profile versioning, tested on fabricated observation sequences."""

from __future__ import annotations

import pandas as pd
import pytest

from activity_analysis.analysis.profile import (
    observations_for_sport,
    profile_at,
    version_profile,
)


def _observations(rows: list[dict[str, object]]) -> pd.DataFrame:
    frame = pd.DataFrame(rows)
    if frame.empty:
        frame = pd.DataFrame(
            columns=[
                "athlete_id",
                "observed_at",
                "weight_kg",
                "height_m",
                "resting_hr_bpm",
                "max_hr_bpm",
                "hr_zone_boundaries",
                "hr_calc_type",
            ]
        )
    frame["observed_at"] = pd.to_datetime(frame["observed_at"], utc=True)
    for column in ("weight_kg", "height_m", "resting_hr_bpm", "max_hr_bpm"):
        if column not in frame:
            frame[column] = None
    if "hr_zone_boundaries" not in frame:
        frame["hr_zone_boundaries"] = [None] * len(frame)
    if "hr_calc_type" not in frame:
        frame["hr_calc_type"] = None
    if "athlete_id" not in frame:
        frame["athlete_id"] = "tester"
    return frame


def test_identical_consecutive_observations_collapse_into_one_interval() -> None:
    frame = version_profile(
        _observations(
            [
                {"observed_at": "2025-01-01T10:00:00Z", "weight_kg": 92.0},
                {"observed_at": "2025-02-01T10:00:00Z", "weight_kg": 92.0},
                {"observed_at": "2025-03-01T10:00:00Z", "weight_kg": 92.0},
            ]
        )
    )
    assert len(frame) == 1
    assert frame["effective_from"].iloc[0] == pd.Timestamp("2025-01-01T10:00:00Z")


def test_a_changed_value_opens_a_new_interval_and_closes_the_previous_one() -> None:
    frame = version_profile(
        _observations(
            [
                {"observed_at": "2025-01-01T10:00:00Z", "weight_kg": 93.0},
                {"observed_at": "2025-06-01T10:00:00Z", "weight_kg": 92.0},
            ]
        )
    )
    assert len(frame) == 2
    assert frame["effective_to"].iloc[0] == pd.Timestamp("2025-06-01T10:00:00Z")
    assert frame["effective_from"].iloc[1] == pd.Timestamp("2025-06-01T10:00:00Z")


def test_the_latest_interval_stays_open() -> None:
    frame = version_profile(
        _observations([{"observed_at": "2025-01-01T10:00:00Z", "weight_kg": 93.0}])
    )
    assert pd.isna(frame["effective_to"].iloc[0])


def test_observations_out_of_order_are_sorted_before_collapsing() -> None:
    frame = version_profile(
        _observations(
            [
                {"observed_at": "2025-06-01T10:00:00Z", "weight_kg": 92.0},
                {"observed_at": "2025-01-01T10:00:00Z", "weight_kg": 93.0},
            ]
        )
    )
    assert frame["weight_kg"].tolist() == [93.0, 92.0]


def test_a_value_returning_to_an_earlier_one_opens_a_third_interval() -> None:
    # The athlete edited the setting back. That is a change, not a return to
    # the first interval, because the interval in between really happened.
    frame = version_profile(
        _observations(
            [
                {"observed_at": "2025-01-01T10:00:00Z", "weight_kg": 93.0},
                {"observed_at": "2025-03-01T10:00:00Z", "weight_kg": 92.0},
                {"observed_at": "2025-06-01T10:00:00Z", "weight_kg": 93.0},
            ]
        )
    )
    assert len(frame) == 3
    assert frame["weight_kg"].tolist() == [93.0, 92.0, 93.0]


def test_zone_boundaries_take_part_in_the_comparison() -> None:
    frame = version_profile(
        _observations(
            [
                {"observed_at": "2025-01-01T10:00:00Z", "hr_zone_boundaries": [100.0, 120.0]},
                {"observed_at": "2025-02-01T10:00:00Z", "hr_zone_boundaries": [100.0, 120.0]},
                {"observed_at": "2025-03-01T10:00:00Z", "hr_zone_boundaries": [105.0, 125.0]},
            ]
        )
    )
    assert len(frame) == 2


def test_athletes_are_versioned_independently() -> None:
    observations = _observations(
        [
            {"observed_at": "2025-01-01T10:00:00Z", "weight_kg": 92.0, "athlete_id": "a"},
            {"observed_at": "2025-02-01T10:00:00Z", "weight_kg": 70.0, "athlete_id": "b"},
        ]
    )
    frame = version_profile(observations)
    assert len(frame) == 2
    assert set(frame["athlete_id"]) == {"a", "b"}
    assert frame["effective_to"].isna().all()


def test_lookup_returns_the_interval_in_force_at_a_moment() -> None:
    frame = version_profile(
        _observations(
            [
                {"observed_at": "2025-01-01T10:00:00Z", "max_hr_bpm": 200.0},
                {"observed_at": "2025-06-01T10:00:00Z", "max_hr_bpm": 207.0},
            ]
        )
    )
    early = profile_at(frame, "tester", pd.Timestamp("2025-03-01T10:00:00Z"))
    late = profile_at(frame, "tester", pd.Timestamp("2025-07-01T10:00:00Z"))
    assert early is not None and early["max_hr_bpm"] == 200.0
    assert late is not None and late["max_hr_bpm"] == 207.0


def test_lookup_before_any_observation_returns_nothing() -> None:
    """The 84 oldest runs predate the first profile message.

    They also carry no heart rate at all, so there is nothing to attribute to
    a maximum and nothing to backfill.
    """
    frame = version_profile(
        _observations([{"observed_at": "2025-01-01T10:00:00Z", "max_hr_bpm": 207.0}])
    )
    assert profile_at(frame, "tester", pd.Timestamp("2024-01-01T10:00:00Z")) is None


def test_lookup_for_an_unknown_athlete_returns_nothing() -> None:
    frame = version_profile(
        _observations([{"observed_at": "2025-01-01T10:00:00Z", "max_hr_bpm": 207.0}])
    )
    assert profile_at(frame, "somebody_else", pd.Timestamp("2025-06-01T10:00:00Z")) is None


def test_no_observations_yields_an_empty_frame() -> None:
    frame = version_profile(_observations([]))
    assert frame.empty


def test_observations_are_filtered_to_one_sport_before_versioning() -> None:
    """Zone settings are per sport in FIT, and mixing them is nonsense.

    The real export has a maximum heart rate of 207 configured for running and
    205 for walking. Versioning both into one timeline yields hundreds of
    alternating intervals that record which sport happened next, not anything
    the athlete ever changed.
    """
    observations = _observations(
        [
            {"observed_at": "2025-01-01T10:00:00Z", "max_hr_bpm": 207.0, "activity_id": "run1"},
            {"observed_at": "2025-01-02T10:00:00Z", "max_hr_bpm": 205.0, "activity_id": "walk1"},
            {"observed_at": "2025-01-03T10:00:00Z", "max_hr_bpm": 207.0, "activity_id": "run2"},
        ]
    )
    activities = pd.DataFrame(
        {
            "activity_id": ["run1", "walk1", "run2"],
            "sport": ["running", "walking", "running"],
        }
    )

    running = observations_for_sport(observations, activities, "running")
    assert len(running) == 2
    assert version_profile(running)["max_hr_bpm"].tolist() == [207.0]

    # Without the filter the same data invents a change that never happened.
    assert len(version_profile(observations)) == 3


def test_filtering_a_sport_with_no_observations_yields_an_empty_frame() -> None:
    observations = _observations(
        [{"observed_at": "2025-01-01T10:00:00Z", "max_hr_bpm": 207.0, "activity_id": "run1"}]
    )
    activities = pd.DataFrame({"activity_id": ["run1"], "sport": ["running"]})
    assert observations_for_sport(observations, activities, "cycling").empty


ZONES = [104.0, 124.0, 145.0, 166.0, 186.0, 207.0]

#: A later interval recording the same zones with a maximum equal to their top,
#: as the real store's five intervals with a recorded maximum do.
CONFIRMING: dict[str, object] = {
    "observed_at": "2025-06-01T10:00:00Z",
    "max_hr_bpm": 207.0,
    "hr_zone_boundaries": ZONES,
    "hr_calc_type": "percent_max_hr",
}


def _unrecorded(**overrides: object) -> dict[str, object]:
    row: dict[str, object] = {
        "observed_at": "2025-01-01T10:00:00Z",
        "hr_zone_boundaries": ZONES,
        "hr_calc_type": "percent_max_hr",
    }
    row.update(overrides)
    return row


def test_a_missing_maximum_is_taken_from_the_top_zone_boundary() -> None:
    """The real store's first running interval records zones but no maximum.

    Under percentage-of-maximum zones the top boundary is 100% of the maximum,
    so it is the maximum, here the 207 a later interval records for the same
    zones.
    """
    frame = version_profile(_observations([_unrecorded(), CONFIRMING]))
    assert frame["max_hr_bpm"].tolist() == [207.0, 207.0]


def test_a_zone_set_no_recorded_maximum_confirms_leaves_the_maximum_unknown() -> None:
    """The real store's six oldest intervals carry a zone set like this one.

    No running interval records a maximum with that set, so running
    observations alone cannot say its top was the device's setting.
    """
    frame = version_profile(_observations([_unrecorded()]))
    assert frame["max_hr_bpm"].isna().all()


def test_a_zone_set_recorded_with_a_different_maximum_leaves_it_unknown() -> None:
    """A recorded 210 over the same zones says their top is not the maximum."""
    frame = version_profile(_observations([_unrecorded(), {**CONFIRMING, "max_hr_bpm": 210.0}]))
    assert pd.isna(frame["max_hr_bpm"].iloc[0])
    assert frame["max_hr_bpm"].iloc[1] == 210.0


def test_a_different_zone_set_does_not_confirm() -> None:
    """A recorded 207 over other zones says nothing about a set ending at 190."""
    older = [95.0, 114.0, 133.0, 152.0, 171.0, 190.0]
    frame = version_profile(_observations([_unrecorded(hr_zone_boundaries=older), CONFIRMING]))
    assert pd.isna(frame["max_hr_bpm"].iloc[0])


def test_another_athletes_recorded_maximum_does_not_confirm() -> None:
    frame = version_profile(
        _observations(
            [
                _unrecorded(athlete_id="tester"),
                {**CONFIRMING, "athlete_id": "someone else"},
            ]
        )
    )
    mine = frame[frame["athlete_id"] == "tester"]
    assert mine["max_hr_bpm"].isna().all()


def test_a_recorded_maximum_is_kept_even_where_the_top_boundary_disagrees() -> None:
    frame = version_profile(_observations([_unrecorded(max_hr_bpm=210.0), CONFIRMING]))
    assert frame["max_hr_bpm"].tolist() == [210.0, 207.0]


@pytest.mark.parametrize(
    "boundaries",
    [
        None,
        [],
        [104.0, 124.0, float("nan"), 166.0, 186.0, 207.0],
        [104.0, 124.0, 145.0, 166.0, 186.0, 0.0],
        [104.0, 124.0, 166.0, 145.0, 186.0, 207.0],
        [104.0, 124.0, 124.0, 166.0, 186.0, 207.0],
    ],
    ids=["missing", "empty", "a gap", "a zero top", "out of order", "a repeat"],
)
def test_missing_or_unusable_boundaries_leave_the_maximum_unknown(
    boundaries: list[float] | None,
) -> None:
    frame = version_profile(
        _observations([_unrecorded(weight_kg=92.0, hr_zone_boundaries=boundaries), CONFIRMING])
    )
    assert pd.isna(frame["max_hr_bpm"].iloc[0])


@pytest.mark.parametrize("calc_type", ["percent_lthr", "percent_hrr", "custom", None])
def test_zones_not_anchored_on_the_maximum_leave_it_unknown(calc_type: str | None) -> None:
    """Threshold or custom zones end wherever the athlete set them.

    Heart rate reserve zones would end at the maximum, but no real file has
    shown them, so they are left unfilled.
    """
    frame = version_profile(_observations([_unrecorded(hr_calc_type=calc_type), CONFIRMING]))
    assert pd.isna(frame["max_hr_bpm"].iloc[0])


def test_filling_the_maximum_does_not_merge_or_split_intervals() -> None:
    """The intervals record what the device wrote, so they are cut first.

    A null maximum followed by the same zones with a recorded 207 is still two
    intervals, both of which now carry 207.
    """
    frame = version_profile(_observations([_unrecorded(), CONFIRMING]))
    assert len(frame) == 2
    assert frame["effective_to"].iloc[0] == pd.Timestamp("2025-06-01T10:00:00Z")
    found = profile_at(frame, "tester", pd.Timestamp("2025-01-15T10:00:00Z"))
    assert found is not None and found["max_hr_bpm"] == 207.0


def test_another_sports_recorded_maximum_confirms_the_same_zone_set() -> None:
    """Some watches write no maximum into any running file.

    Every running file of one athlete's two watches lacked it, while their
    other sports' files recorded it over exactly the running zone set, so a
    recorded maximum from another sport confirms that set too.
    """
    running = _observations([_unrecorded()])
    elsewhere = _observations([{**CONFIRMING, "activity_id": "walk1"}])
    frame = version_profile(running, confirming=elsewhere)
    assert frame["max_hr_bpm"].tolist() == [207.0]


def test_another_sports_different_zone_set_does_not_confirm() -> None:
    """Zone settings are per sport, so a walking set ending at 205 says nothing."""
    walking = [102.0, 123.0, 143.0, 164.0, 184.0, 205.0]
    elsewhere = _observations([{**CONFIRMING, "max_hr_bpm": 205.0, "hr_zone_boundaries": walking}])
    frame = version_profile(_observations([_unrecorded()]), confirming=elsewhere)
    assert frame["max_hr_bpm"].isna().all()


@pytest.mark.parametrize(
    "override",
    [
        {"max_hr_bpm": 210.0},
        {"max_hr_bpm": None},
        {"hr_calc_type": "custom"},
        {"athlete_id": "someone else"},
    ],
    ids=["a different maximum", "no maximum", "custom zones", "another athlete"],
)
def test_another_sport_confirms_only_with_its_maximum_at_the_top_of_maximum_zones(
    override: dict[str, object],
) -> None:
    elsewhere = _observations([{**CONFIRMING, **override}])
    frame = version_profile(_observations([_unrecorded()]), confirming=elsewhere)
    assert frame["max_hr_bpm"].isna().all()


def test_another_sport_does_not_confirm_for_an_athlete_whose_running_records_a_maximum() -> None:
    """The real store's case: its oldest running intervals record no maximum.

    The athlete's later running intervals do record one, so the watch does
    write it into running files, and the older set's silence is evidence in
    itself. Another sport recording that older set does not confirm it.
    """
    older = [95.0, 114.0, 133.0, 152.0, 171.0, 190.0]
    running = _observations([_unrecorded(hr_zone_boundaries=older), CONFIRMING])
    elsewhere = _observations(
        [{**CONFIRMING, "max_hr_bpm": 190.0, "hr_zone_boundaries": older, "activity_id": "w"}]
    )
    frame = version_profile(running, confirming=elsewhere)
    assert pd.isna(frame["max_hr_bpm"].iloc[0])
    assert frame["max_hr_bpm"].iloc[1] == 207.0


def test_another_sport_confirms_per_athlete_whose_running_never_records_one() -> None:
    """One athlete's recorded running maximum does not disable it for another."""
    running = _observations(
        [_unrecorded(athlete_id="silent watch"), {**CONFIRMING, "athlete_id": "someone else"}]
    )
    elsewhere = _observations([{**CONFIRMING, "athlete_id": "silent watch"}])
    frame = version_profile(running, confirming=elsewhere)
    silent = frame[frame["athlete_id"] == "silent watch"]
    assert silent["max_hr_bpm"].tolist() == [207.0]


def test_confirming_observations_add_no_intervals() -> None:
    """They confirm a zone set and nothing else: the running timeline is unchanged."""
    elsewhere = _observations(
        [{**CONFIRMING, "observed_at": "2025-03-01T10:00:00Z", "weight_kg": 50.0}]
    )
    frame = version_profile(_observations([_unrecorded(weight_kg=92.0)]), confirming=elsewhere)
    assert len(frame) == 1
    assert frame["weight_kg"].tolist() == [92.0]


@pytest.mark.parametrize("calc_type", ["custom", None])
def test_a_running_interval_confirms_only_under_maximum_zones(calc_type: str | None) -> None:
    """Only percentage-of-maximum zones end at the maximum by construction.

    A custom set that happens to end at its recorded maximum says nothing about
    the same boundaries under percentage-of-maximum zones, from a running
    interval or another sport alike.
    """
    frame = version_profile(
        _observations([_unrecorded(), {**CONFIRMING, "hr_calc_type": calc_type}])
    )
    assert pd.isna(frame["max_hr_bpm"].iloc[0])
