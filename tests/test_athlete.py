"""Which sex and birth date the derived layer grades by, and the age it reads from them."""

from __future__ import annotations

from datetime import date

import pandas as pd
import pytest

from activity_analysis.analysis.athlete import (
    SOURCE_FIT,
    SOURCE_GARMIN_EXPORT,
    SOURCE_SETTING,
    age_on,
    athlete_table,
    resolve_athletes,
)
from activity_analysis.models import ATHLETE_DETAILS_SCHEMA, PROFILE_OBSERVATION_SCHEMA, empty_frame
from activity_analysis.settings import AthleteSettings


def _details(**row: object) -> pd.DataFrame:
    base: dict[str, object] = {
        "athlete_id": "default",
        "sex": None,
        "birth_date": None,
        "source_file_sha256": "a",
        "ingested_at": pd.Timestamp("2026-11-01", tz="UTC"),
    }
    return pd.DataFrame([{**base, **row}], columns=ATHLETE_DETAILS_SCHEMA.names)


def _observations(*rows: tuple[str, str | None]) -> pd.DataFrame:
    """One observation per ``(observed_at, sex)``, everything else empty."""
    frame = pd.DataFrame(
        [
            {
                "activity_id": f"a{i}",
                "athlete_id": "default",
                "observed_at": pd.Timestamp(observed, tz="UTC"),
                "sex": sex,
            }
            for i, (observed, sex) in enumerate(rows)
        ]
    )
    return frame.reindex(columns=PROFILE_OBSERVATION_SCHEMA.names)


NO_DETAILS = empty_frame(ATHLETE_DETAILS_SCHEMA)
NO_OBSERVATIONS = empty_frame(PROFILE_OBSERVATION_SCHEMA)


def test_the_setting_wins_over_the_export_and_the_fit_files():
    athletes = resolve_athletes(
        ["default"],
        settings={"default": AthleteSettings(sex="female", birth_date=date(1990, 5, 1))},
        details=_details(sex="male", birth_date=date(1997, 3, 3)),
        observations=_observations(("2026-01-01", "male")),
    )
    athlete = athletes["default"]
    assert (athlete.sex, athlete.sex_source) == ("female", SOURCE_SETTING)
    assert (athlete.birth_date, athlete.birth_date_source) == (date(1990, 5, 1), SOURCE_SETTING)


def test_the_export_wins_over_the_fit_files():
    athlete = resolve_athletes(
        ["default"],
        settings={},
        details=_details(sex="female", birth_date=date(1997, 3, 3)),
        observations=_observations(("2026-01-01", "male")),
    )["default"]
    assert (athlete.sex, athlete.sex_source) == ("female", SOURCE_GARMIN_EXPORT)
    assert athlete.birth_date_source == SOURCE_GARMIN_EXPORT


def test_fit_supplies_the_sex_alone_and_its_latest_observation_wins():
    athlete = resolve_athletes(
        ["default"],
        settings={},
        details=NO_DETAILS,
        observations=_observations(
            ("2025-01-01", "female"), ("2026-01-01", "male"), ("2026-02-01", None)
        ),
    )["default"]
    assert (athlete.sex, athlete.sex_source) == ("male", SOURCE_FIT)
    # FIT carries no birth date, so nothing supplies one.
    assert athlete.birth_date is None and athlete.birth_date_source is None


def test_a_setting_for_one_value_leaves_the_other_to_the_files():
    athlete = resolve_athletes(
        ["default"],
        settings={"default": AthleteSettings(sex="female")},
        details=_details(sex="male", birth_date=date(1997, 3, 3)),
        observations=NO_OBSERVATIONS,
    )["default"]
    assert athlete.sex_source == SOURCE_SETTING
    assert (athlete.birth_date, athlete.birth_date_source) == (date(1997, 3, 3), "garmin_export")


def test_an_export_value_the_file_lacks_falls_through_to_fit():
    athlete = resolve_athletes(
        ["default"],
        settings={},
        details=_details(sex=None, birth_date=date(1997, 3, 3)),
        observations=_observations(("2026-01-01", "male")),
    )["default"]
    assert athlete.sex_source == SOURCE_FIT


def test_nothing_known_is_unknown_rather_than_guessed():
    athlete = resolve_athletes(
        ["default"], settings={}, details=NO_DETAILS, observations=NO_OBSERVATIONS
    )["default"]
    assert athlete.sex is None and athlete.birth_date is None


def test_the_table_says_whether_a_birth_date_is_known_but_not_what_it_is():
    athletes = resolve_athletes(
        ["default"],
        settings={},
        details=_details(sex="male", birth_date=date(1997, 3, 3)),
        observations=NO_OBSERVATIONS,
    )
    table = athlete_table(athletes)
    assert "birth_date" not in table.columns
    assert table.iloc[0]["has_birth_date"]


@pytest.mark.parametrize(
    ("born", "on", "age"),
    [
        (date(1997, 6, 15), date(2026, 6, 14), 28),
        (date(1997, 6, 15), date(2026, 6, 15), 29),
        (date(1997, 6, 15), date(2026, 12, 31), 29),
        # A 29 February birthday rises on 1 March in a year without one.
        (date(2000, 2, 29), date(2023, 2, 28), 22),
        (date(2000, 2, 29), date(2023, 3, 1), 23),
        (date(2000, 2, 29), date(2024, 2, 29), 24),
    ],
)
def test_age_counts_whole_years_and_rises_on_the_birthday(born: date, on: date, age: int):
    assert age_on(born, on) == age
