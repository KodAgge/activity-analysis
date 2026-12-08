"""`activity-analysis log`: body entries and run efforts, written beside the canonical layer."""

from __future__ import annotations

import json
import shutil
from datetime import UTC, date, datetime
from pathlib import Path

from typer.testing import CliRunner

from activity_analysis import athlete_log
from activity_analysis.analysis.pipeline import recompute
from activity_analysis.cli import app
from activity_analysis.config import DEFAULT_ATHLETE_ID, Paths
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.store.writer import read_activities

runner = CliRunner()

#: The fixture run on 2026-08-28, the only run that day.
REFERENCE_DAY = "2026-08-28"


def _log(paths: Paths, *args: str):
    return runner.invoke(app, ["log", *args, "--root", str(paths.root)])


def _run_on(paths: Paths, day: str) -> str:
    stored = read_activities(paths)
    local = stored["start_time_utc"] + stored["utc_offset_s"].fillna(0).astype("timedelta64[s]")
    return str(stored.loc[local.dt.date == date.fromisoformat(day), "activity_id"].item())


def test_body_entries_are_logged_and_listed_oldest_first(tmp_path: Path):
    paths = Paths(root=tmp_path)
    result = _log(paths, "injury", "--site", "Left Calf", "--severity", "6", "--date", "2026-08-27")
    assert result.exit_code == 0, result.output
    assert "logged 2026-08-27-1: left calf, injury, severity 6" in result.output
    _log(paths, "niggle", "--site", "left calf", "--severity", "3", "--date", "2026-08-20",
         "--note", "tight")  # fmt: skip
    _log(paths, "resolved", "--site", "left calf", "--date", "2026-09-02")

    listed = _log(paths, "list")
    assert listed.exit_code == 0, listed.output
    lines = [line.strip() for line in listed.output.splitlines()]
    assert lines[:4] == [
        "body entries:",
        "2026-08-20-1  left calf, niggle, severity 3  tight",
        "2026-08-27-1  left calf, injury, severity 6",
        "2026-09-02-1  left calf, resolved, severity 0",
    ]
    assert "efforts: none" in listed.output
    since = _log(paths, "list", "--since", "2026-08-27")
    assert "2026-08-20-1" not in since.output


def test_a_future_date_or_a_bad_severity_is_refused_and_nothing_is_written(tmp_path: Path):
    paths = Paths(root=tmp_path)
    future = _log(paths, "niggle", "--site", "knee", "--severity", "2", "--date", "2999-01-01")
    assert future.exit_code == 1
    assert "today" in future.output
    bad = _log(paths, "injury", "--site", "knee", "--severity", "11")
    assert bad.exit_code == 1
    assert "0 to 10" in bad.output
    assert "Traceback" not in bad.output
    assert not paths.athlete_log.exists()


def test_remove_deletes_one_entry(tmp_path: Path):
    paths = Paths(root=tmp_path)
    _log(paths, "niggle", "--site", "knee", "--severity", "2", "--date", "2026-08-20")
    _log(paths, "niggle", "--site", "hip", "--severity", "2", "--date", "2026-08-20")
    assert _log(paths, "remove", "2026-08-20-1").exit_code == 0
    assert [e.site for e in athlete_log.read(paths, DEFAULT_ATHLETE_ID).entries] == ["hip"]
    missing = _log(paths, "remove", "2026-08-20-1")
    assert missing.exit_code == 1
    assert "entries: 2026-08-20-2" in missing.output


def test_an_effort_is_logged_by_date_or_by_id_and_replaced(ingested_store: Paths):
    run_id = _run_on(ingested_store, REFERENCE_DAY)
    by_date = _log(ingested_store, "effort", REFERENCE_DAY, "--rpe", "7", "--note", "last rep hard")
    assert by_date.exit_code == 0, by_date.output
    assert f"logged RPE 7 for {run_id}  {REFERENCE_DAY}" in by_date.output

    by_id = _log(ingested_store, "effort", run_id, "--rpe", "6")
    assert by_id.exit_code == 0, by_id.output
    efforts = athlete_log.read(ingested_store, DEFAULT_ATHLETE_ID).efforts
    assert [(e.activity_id, e.rpe, e.note) for e in efforts] == [(run_id, 6, None)]

    listed = _log(ingested_store, "list")
    assert f"{run_id}  {REFERENCE_DAY}" in listed.output
    assert "RPE 6" in listed.output

    cleared = _log(ingested_store, "effort", REFERENCE_DAY, "--clear")
    assert cleared.exit_code == 0, cleared.output
    assert athlete_log.read(ingested_store, DEFAULT_ATHLETE_ID).efforts == []


def test_an_effort_needs_a_run_the_store_holds(ingested_store: Paths):
    no_run = _log(ingested_store, "effort", "2026-08-22", "--rpe", "5")
    assert no_run.exit_code == 1
    assert "no run on 2026-08-22" in no_run.output
    unknown = _log(ingested_store, "effort", "not-an-activity", "--rpe", "5")
    assert unknown.exit_code == 1
    assert "no activity not-an-activity" in unknown.output
    assert not ingested_store.athlete_log.exists()


def test_an_effort_takes_exactly_one_of_rpe_and_clear(ingested_store: Paths):
    neither = _log(ingested_store, "effort", REFERENCE_DAY)
    assert neither.exit_code == 1
    both = _log(ingested_store, "effort", REFERENCE_DAY, "--rpe", "5", "--clear")
    assert both.exit_code == 1
    assert "exactly one of --rpe and --clear" in both.output


def test_list_flags_an_effort_whose_run_is_gone(tmp_path: Path):
    paths = Paths(root=tmp_path)
    log, _ = athlete_log.set_effort(
        athlete_log.AthleteLog(),
        activity_id="gone",
        rpe=4,
        note=None,
        now=datetime(2026, 12, 4, tzinfo=UTC),
    )
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, log)
    listed = _log(paths, "list")
    assert listed.exit_code == 0, listed.output
    assert "no longer in the store" in listed.output
    assert "gone  RPE 4" in listed.output
    assert _log(paths, "effort", "gone", "--clear").exit_code == 0


def test_the_log_survives_a_forced_reingest_and_a_recompute(
    tmp_path: Path, all_fit_fixtures: list[Path]
):
    """Nothing but ``log`` writes the file, and run ids are stable across a re-read."""
    dump = tmp_path / "dump"
    dump.mkdir()
    for fixture in all_fit_fixtures:
        shutil.copy(fixture, dump / fixture.name)
    paths = Paths(root=tmp_path / "store")
    ingest(paths, dump)
    recompute(paths)
    _log(paths, "injury", "--site", "left calf", "--severity", "5", "--date", "2026-08-27")
    assert _log(paths, "effort", REFERENCE_DAY, "--rpe", "8").exit_code == 0
    before = paths.athlete_log.read_text()

    ingest(paths, dump, force=True)
    recompute(paths)

    assert paths.athlete_log.read_text() == before
    effort = json.loads(before)["default"]["efforts"][0]
    assert effort["activity_id"] == _run_on(paths, REFERENCE_DAY)


def test_a_store_of_another_athlete_is_logged_and_shown_as_one_log(
    tmp_path: Path, all_fit_fixtures: list[Path]
):
    # The demo store's case: every activity is stored under an athlete id
    # other than the default, so that athlete is the one the app shows.
    dump = tmp_path / "dump"
    dump.mkdir()
    for fixture in all_fit_fixtures:
        shutil.copy(fixture, dump / fixture.name)
    paths = Paths(root=tmp_path / "store")
    ingest(paths, dump, athlete_id="demo")
    recompute(paths)
    run_id = _run_on(paths, REFERENCE_DAY)

    niggle = _log(paths, "niggle", "--site", "knee", "--severity", "2", "--date", "2026-08-27")
    assert niggle.exit_code == 0, niggle.output
    effort = _log(paths, "effort", run_id, "--rpe", "5")
    assert effort.exit_code == 0, effort.output

    assert list(athlete_log.read_all(paths)) == ["demo"]
    listed = _log(paths, "list")
    assert "2026-08-27-1  knee, niggle, severity 2" in listed.output
    assert f"{run_id}  {REFERENCE_DAY}" in listed.output
    assert "RPE 5" in listed.output
    served = athlete_log.served(paths)
    assert [e.site for e in served.entries] == ["knee"]
    assert [e.activity_id for e in served.efforts] == [run_id]


def test_a_log_kept_under_another_athlete_is_appended_to_unless_one_is_named(tmp_path: Path):
    paths = Paths(root=tmp_path)
    stored, _ = athlete_log.add_entry(
        athlete_log.AthleteLog(),
        on=date(2026, 8, 20),
        site="left calf",
        status="injury",
        severity=6,
        note=None,
        now=datetime(2026, 8, 20, 19, tzinfo=UTC),
    )
    athlete_log.write(paths, "demo", stored)

    assert "2026-08-20-1  left calf, injury, severity 6" in _log(paths, "list").output
    assert (
        _log(paths, "niggle", "--site", "knee", "--severity", "2", "--date", "2026-08-20").exit_code
        == 0
    )
    assert [e.id for e in athlete_log.read(paths, "demo").entries] == [
        "2026-08-20-1",
        "2026-08-20-2",
    ]

    named = _log(paths, "niggle", "--site", "hip", "--severity", "1", "--athlete", "other")
    assert named.exit_code == 0, named.output
    assert sorted(athlete_log.read_all(paths)) == ["demo", "other"]
    assert [e.site for e in athlete_log.served(paths).entries] == ["left calf", "knee"]
