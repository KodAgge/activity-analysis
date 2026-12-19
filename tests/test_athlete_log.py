"""The athlete log's model and file: ids, validation, and the atomic write."""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from pathlib import Path

import pytest

from activity_analysis import athlete_log
from activity_analysis.athlete_log import AthleteLog, AthleteLogError
from activity_analysis.config import DEFAULT_ATHLETE_ID, Paths

NOW = datetime(2026, 12, 4, 19, 0, tzinfo=UTC)


def _entry(log: AthleteLog, on: date, site: str = "left calf", **kwargs: object) -> AthleteLog:
    fields: dict[str, object] = {"status": "niggle", "severity": 3, "note": None} | kwargs
    updated, _ = athlete_log.add_entry(log, on=on, site=site, now=NOW, **fields)  # type: ignore[arg-type]
    return updated


def test_entry_ids_count_up_within_a_date_and_entries_stay_oldest_first():
    log = _entry(AthleteLog(), date(2026, 12, 2))
    log = _entry(log, date(2026, 11, 30))
    log = _entry(log, date(2026, 12, 2), status="injury", severity=6)
    assert [e.id for e in log.entries] == ["2026-11-30-1", "2026-12-02-1", "2026-12-02-2"]


def test_a_removed_entry_does_not_hand_its_counter_to_an_earlier_one():
    log = _entry(_entry(AthleteLog(), date(2026, 12, 2)), date(2026, 12, 2))
    log = athlete_log.remove_entry(log, "2026-12-02-1")
    log = _entry(log, date(2026, 12, 2))
    assert [e.id for e in log.entries] == ["2026-12-02-2", "2026-12-02-3"]


def test_a_site_is_stored_trimmed_lowercased_and_collapsed():
    log = _entry(AthleteLog(), date(2026, 12, 2), site="  Left   Calf ")
    assert log.entries[0].site == "left calf"


@pytest.mark.parametrize("site", ["", "   ", "x" * 61])
def test_an_empty_or_overlong_site_is_refused(site: str):
    with pytest.raises(AthleteLogError):
        _entry(AthleteLog(), date(2026, 12, 2), site=site)


def test_a_resolved_entry_has_severity_zero():
    with pytest.raises(AthleteLogError, match="severity 0"):
        _entry(AthleteLog(), date(2026, 12, 2), status="resolved", severity=2)


@pytest.mark.parametrize("severity", [-1, 11])
def test_severity_runs_from_zero_to_ten(severity: int):
    with pytest.raises(AthleteLogError, match="0 to 10"):
        _entry(AthleteLog(), date(2026, 12, 2), severity=severity)


def test_an_empty_note_is_stored_as_none():
    log = _entry(AthleteLog(), date(2026, 12, 2), note="   ")
    assert log.entries[0].note is None


def test_logging_a_run_again_replaces_its_effort():
    log, _ = athlete_log.set_effort(AthleteLog(), activity_id="a", rpe=7, note="hard", now=NOW)
    log, _ = athlete_log.set_effort(log, activity_id="b", rpe=3, note=None, now=NOW)
    log, _ = athlete_log.set_effort(log, activity_id="a", rpe=6, note=None, now=NOW)
    assert [(e.activity_id, e.rpe, e.note) for e in log.efforts] == [("a", 6, None), ("b", 3, None)]


@pytest.mark.parametrize("rpe", [0, 11])
def test_rpe_runs_from_one_to_ten(rpe: int):
    with pytest.raises(AthleteLogError, match="1 to 10"):
        athlete_log.set_effort(AthleteLog(), activity_id="a", rpe=rpe, note=None, now=NOW)


def test_clearing_or_removing_what_is_not_there_is_refused():
    with pytest.raises(AthleteLogError, match="no effort"):
        athlete_log.clear_effort(AthleteLog(), "a")
    with pytest.raises(AthleteLogError, match="entries: none"):
        athlete_log.remove_entry(AthleteLog(), "2026-12-02-1")


def test_the_file_round_trips_and_leaves_no_temporary_file(tmp_path: Path):
    paths = Paths(root=tmp_path)
    log = _entry(AthleteLog(), date(2026, 12, 2), note="tight")
    log, _ = athlete_log.set_effort(log, activity_id="a", rpe=7, note=None, now=NOW)
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, log)

    assert athlete_log.read(paths, DEFAULT_ATHLETE_ID) == log
    assert [p.name for p in paths.data.iterdir()] == ["athlete_log.json"]
    stored = json.loads(paths.athlete_log.read_text())
    assert stored["default"]["entries"][0]["recorded_at"] == "2026-12-04T19:00:00Z"


def test_an_emptied_log_removes_its_athlete(tmp_path: Path):
    paths = Paths(root=tmp_path)
    athlete_log.write(paths, "other", _entry(AthleteLog(), date(2026, 12, 2)))
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, _entry(AthleteLog(), date(2026, 12, 2)))
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, AthleteLog())
    assert list(json.loads(paths.athlete_log.read_text())) == ["other"]


def test_no_file_is_an_empty_log(tmp_path: Path):
    assert athlete_log.read_all(Paths(root=tmp_path)) == {}
    assert athlete_log.served(Paths(root=tmp_path)) == AthleteLog()


def test_the_served_log_is_the_default_athletes_else_the_first(tmp_path: Path):
    paths = Paths(root=tmp_path)
    first = _entry(AthleteLog(), date(2026, 12, 1))
    athlete_log.write(paths, "zeta", _entry(AthleteLog(), date(2026, 12, 3)))
    athlete_log.write(paths, "demo", first)
    assert athlete_log.served(paths) == first
    default = _entry(AthleteLog(), date(2026, 12, 2))
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, default)
    assert athlete_log.served(paths) == default


@pytest.mark.parametrize(
    "edit",
    [
        lambda entry: entry.update(site="Left Calf"),
        lambda entry: entry.update(status="resolved"),
        lambda entry: entry.update(id="2026-12-01-1"),
        lambda entry: entry.update(mood="fine"),
    ],
)
def test_a_hand_edited_file_log_would_refuse_is_an_error_naming_it(tmp_path: Path, edit):
    paths = Paths(root=tmp_path)
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, _entry(AthleteLog(), date(2026, 12, 2)))
    content = json.loads(paths.athlete_log.read_text())
    edit(content["default"]["entries"][0])
    paths.athlete_log.write_text(json.dumps(content))
    with pytest.raises(AthleteLogError, match="athlete_log.json does not validate"):
        athlete_log.read_all(paths)


def test_a_file_that_is_not_json_is_an_error_naming_it(tmp_path: Path):
    paths = Paths(root=tmp_path)
    paths.data.mkdir()
    paths.athlete_log.write_text("{")
    with pytest.raises(AthleteLogError, match="athlete_log.json"):
        athlete_log.read_all(paths)


def test_two_efforts_for_one_run_are_refused_on_read(tmp_path: Path):
    paths = Paths(root=tmp_path)
    effort = {"activity_id": "a", "rpe": 5, "note": None, "recorded_at": "2026-12-04T19:00:00Z"}
    paths.data.mkdir()
    paths.athlete_log.write_text(json.dumps({"default": {"efforts": [effort, effort]}}))
    with pytest.raises(AthleteLogError, match="same activity"):
        athlete_log.read_all(paths)


def test_an_effort_note_over_the_limit_is_refused_once_trimmed():
    limit = athlete_log.MAX_EFFORT_NOTE_LENGTH
    log, effort = athlete_log.set_effort(
        AthleteLog(), activity_id="a", rpe=5, note=f"  {'x' * limit}  ", now=NOW
    )
    assert effort.note == "x" * limit
    with pytest.raises(AthleteLogError, match=f"at most {limit} characters"):
        athlete_log.set_effort(log, activity_id="a", rpe=5, note="x" * (limit + 1), now=NOW)


def test_a_stored_note_over_the_limit_still_reads(tmp_path: Path):
    """The limit refuses a new note; a longer one stored before it is not an unreadable log."""
    paths = Paths(root=tmp_path)
    paths.data.mkdir()
    long_note = "x" * (athlete_log.MAX_EFFORT_NOTE_LENGTH + 10)
    effort = {"activity_id": "a", "rpe": 5, "note": long_note, "recorded_at": NOW.isoformat()}
    paths.athlete_log.write_text(json.dumps({DEFAULT_ATHLETE_ID: {"efforts": [effort]}}))
    assert athlete_log.read(paths, DEFAULT_ATHLETE_ID).efforts[0].note == long_note


def test_concurrent_updates_each_keep_the_others_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The server writes from a thread pool, so two efforts set at once must both be stored.

    Each read is slowed so every thread would read before any writes, which
    without the lock drops all but the last thread's effort.
    """
    paths = Paths(root=tmp_path)
    read = athlete_log.read

    def slow_read(p: Paths, athlete_id: str) -> AthleteLog:
        log = read(p, athlete_id)
        time.sleep(0.05)
        return log

    monkeypatch.setattr(athlete_log, "read", slow_read)
    runs = [f"run-{i}" for i in range(6)]
    with ThreadPoolExecutor(max_workers=len(runs)) as pool:
        list(
            pool.map(
                lambda run: athlete_log.log_effort(
                    paths, DEFAULT_ATHLETE_ID, activity_id=run, rpe=5, note=None, now=NOW
                ),
                runs,
            )
        )
    stored = read(paths, DEFAULT_ATHLETE_ID)
    assert sorted(e.activity_id for e in stored.efforts) == runs


def test_an_update_that_raises_stores_nothing(tmp_path: Path):
    paths = Paths(root=tmp_path)
    athlete_log.log_effort(paths, DEFAULT_ATHLETE_ID, activity_id="a", rpe=5, note=None, now=NOW)
    before = paths.athlete_log.read_bytes()
    with pytest.raises(AthleteLogError):
        athlete_log.forget_effort(paths, DEFAULT_ATHLETE_ID, "b")
    assert paths.athlete_log.read_bytes() == before
