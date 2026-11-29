"""`activity-analysis athlete`: show and set the sex and birth date."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from typer.testing import CliRunner

from activity_analysis.cli import app
from activity_analysis.config import Paths
from activity_analysis.store.writer import read_age_grades, read_athlete

runner = CliRunner()


def test_with_nothing_known_it_says_how_to_set_both(tmp_path: Path):
    result = runner.invoke(app, ["athlete", "--root", str(tmp_path)])
    assert result.exit_code == 0, result.output
    assert "sex: not known; set it with --sex" in result.output
    assert "birth date: not known; set it with --birth-date" in result.output
    assert not Paths(root=tmp_path).athlete_settings.exists()


def test_setting_both_stores_them_and_says_where_they_came_from(tmp_path: Path):
    result = runner.invoke(
        app, ["athlete", "--root", str(tmp_path), "--sex", "Female", "--birth-date", "1990-05-01"]
    )
    assert result.exit_code == 0, result.output
    assert "sex: female, set with this command" in result.output
    assert "birth date: 1990-05-01, set with this command" in result.output
    stored = json.loads(Paths(root=tmp_path).athlete_settings.read_text())
    assert stored == {"default": {"birth_date": "1990-05-01", "sex": "female"}}


def test_clearing_one_keeps_the_other(tmp_path: Path):
    runner.invoke(
        app, ["athlete", "--root", str(tmp_path), "--sex", "male", "--birth-date", "1990-05-01"]
    )
    result = runner.invoke(app, ["athlete", "--root", str(tmp_path), "--clear-sex"])
    assert result.exit_code == 0, result.output
    stored = json.loads(Paths(root=tmp_path).athlete_settings.read_text())
    assert stored == {"default": {"birth_date": "1990-05-01"}}


def test_a_bad_value_is_refused_and_nothing_is_written(tmp_path: Path):
    result = runner.invoke(app, ["athlete", "--root", str(tmp_path), "--birth-date", "01/05/1990"])
    assert result.exit_code == 1
    assert "YYYY-MM-DD" in result.output
    assert not Paths(root=tmp_path).athlete_settings.exists()


def test_contradicting_options_are_refused(tmp_path: Path):
    result = runner.invoke(
        app, ["athlete", "--root", str(tmp_path), "--sex", "male", "--clear-sex"]
    )
    assert result.exit_code == 1


def test_a_change_recomputes_a_store_that_has_runs(tmp_path: Path, reference_fit: Path):
    dump = tmp_path / "dump"
    dump.mkdir()
    shutil.copy(reference_fit, dump / reference_fit.name)
    root = tmp_path / "store"
    assert runner.invoke(app, ["ingest", str(dump), "--root", str(root)]).exit_code == 0
    paths = Paths(root=root)
    assert read_age_grades(paths).empty

    result = runner.invoke(app, ["athlete", "--root", str(root), "--birth-date", "1990-01-01"])
    assert result.exit_code == 0, result.output
    # The fixture's FIT names its wearer male; the birth date came from here.
    assert "sex: male, from the FIT files' user profile" in result.output
    assert "recomputing the derived layer" in result.output
    assert read_athlete(paths).iloc[0]["birth_date_source"] == "setting"
    assert not read_age_grades(paths).empty

    unchanged = runner.invoke(app, ["athlete", "--root", str(root), "--birth-date", "1990-01-01"])
    assert "recomputing" not in unchanged.output
