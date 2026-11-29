"""The athlete's own settings file."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from activity_analysis import settings
from activity_analysis.config import Paths

TODAY = date(2026, 11, 28)


def test_a_setting_written_reads_back(tmp_path: Path):
    paths = Paths(root=tmp_path)
    settings.write(paths, "default", settings.AthleteSettings("female", date(1990, 5, 1)))
    assert settings.read(paths, "default", today=TODAY) == settings.AthleteSettings(
        "female", date(1990, 5, 1)
    )
    assert json.loads(paths.athlete_settings.read_text()) == {
        "default": {"sex": "female", "birth_date": "1990-05-01"}
    }


def test_an_athlete_with_nothing_set_is_removed_rather_than_stored_empty(tmp_path: Path):
    paths = Paths(root=tmp_path)
    settings.write(paths, "default", settings.AthleteSettings("male"))
    settings.write(paths, "default", settings.AthleteSettings())
    assert json.loads(paths.athlete_settings.read_text()) == {}


def test_no_file_reads_as_nothing_set(tmp_path: Path):
    assert settings.read(Paths(root=tmp_path), "default", today=TODAY) == settings.AthleteSettings()


@pytest.mark.parametrize("value", ["other", "", "M"])
def test_a_sex_the_tables_are_not_published_for_is_refused(value: str):
    with pytest.raises(settings.SettingsError):
        settings.validate_sex(value)


def test_a_sex_is_read_in_any_case():
    assert settings.validate_sex(" Female ") == "female"


@pytest.mark.parametrize("value", ["1997-13-01", "28/11/1997", "1899-12-31", "2026-11-29"])
def test_a_birth_date_that_is_not_a_date_or_not_plausible_is_refused(value: str):
    with pytest.raises(settings.SettingsError):
        settings.validate_birth_date(value, today=TODAY)


def test_a_hand_edited_file_with_a_bad_value_is_an_error_not_a_silent_drop(tmp_path: Path):
    paths = Paths(root=tmp_path)
    paths.athlete_settings.parent.mkdir(parents=True)
    paths.athlete_settings.write_text(json.dumps({"default": {"sex": "x"}}))
    with pytest.raises(settings.SettingsError):
        settings.read(paths, "default", today=TODAY)
    paths.athlete_settings.write_text(json.dumps({"default": {"age": 30}}))
    with pytest.raises(settings.SettingsError, match="unknown setting"):
        settings.read(paths, "default", today=TODAY)
