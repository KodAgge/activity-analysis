"""The planning tools, run against an ingested store as the chat runs them."""

from __future__ import annotations

import json
import threading
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest

from activity_analysis import athlete_log
from activity_analysis.config import Paths
from activity_analysis.plan.store import PlanStore
from activity_analysis.planner.tools import PlannerTools
from tests.test_cli_plan import GOAL_ID, _draft, _write

TODAY = date(2027, 2, 6)
NOW = datetime(2027, 2, 6, 12, 0, tzinfo=UTC)


def _tools(store: Paths, commands: list[list[str]] | None = None) -> PlannerTools:
    def run_command(arguments: list[str]) -> tuple[int, str]:
        if commands is not None:
            commands.append(arguments)
        return 0, "listed 2, downloaded 1\nrecomputed"

    return PlannerTools(store, today=lambda: TODAY, run_command=run_command)


def _passing_draft(store: Paths, tmp_path: Path) -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads(_write(tmp_path, _draft(), store).read_text())
    return loaded


def test_get_context_reads_the_whole_or_a_slice(ingested_store: Paths) -> None:
    tools = _tools(ingested_store)
    whole = tools.run("get_context", {})
    assert not whole.is_error
    assert json.loads(whole.content)["generated_for"] == TODAY.isoformat()
    runs = json.loads(tools.run("get_context", {"pointer": "/recent_runs"}).content)
    sliced = tools.run("get_context", {"pointer": "/recent_runs", "start": 0, "end": 1})
    assert json.loads(sliced.content) == runs[:1]
    assert sliced.summary == "read /recent_runs [0:1]"


def test_get_context_names_a_pointer_it_cannot_follow(ingested_store: Paths) -> None:
    result = _tools(ingested_store).run("get_context", {"pointer": "/nope"})
    assert result.is_error
    assert "/nope" in result.content


def test_an_input_that_does_not_validate_is_an_error_result(ingested_store: Paths) -> None:
    result = _tools(ingested_store).run("log_body", {"status": "sore", "site": "calf"})
    assert result.is_error
    assert "does not validate" in result.content


def test_an_unknown_tool_is_an_error_result(ingested_store: Paths) -> None:
    assert _tools(ingested_store).run("accept_plan", {}).is_error


def test_log_body_writes_the_log_the_context_reads(ingested_store: Paths) -> None:
    tools = _tools(ingested_store)
    result = tools.run(
        "log_body",
        {"status": "niggle", "site": "Left Calf", "severity": 2, "date": "2027-02-04"},
    )
    assert not result.is_error and result.wrote
    assert result.summary == "logged left calf, niggle, severity 2"
    entries = athlete_log.served(ingested_store).entries
    assert [(e.site, e.status, e.date) for e in entries] == [
        ("left calf", "niggle", date(2027, 2, 4))
    ]
    resolved = tools.run("log_body", {"status": "resolved", "site": "left calf", "severity": 4})
    assert "severity 0" in resolved.content
    removed = tools.run("log_remove", {"entry_id": entries[0].id})
    assert not removed.is_error
    assert [e.status for e in athlete_log.served(ingested_store).entries] == ["resolved"]


def test_log_body_refuses_a_date_after_today(ingested_store: Paths) -> None:
    result = _tools(ingested_store).run(
        "log_body", {"status": "injury", "site": "knee", "severity": 5, "date": "2027-03-01"}
    )
    assert result.is_error


def test_log_effort_needs_a_stored_run(ingested_store: Paths) -> None:
    # A day the fixtures' runs fall within the context's 84 days of.
    tools = PlannerTools(ingested_store, today=lambda: date(2026, 9, 1))
    assert tools.run("log_effort", {"activity_id": "nope", "rpe": 5}).is_error
    run = json.loads(tools.run("get_context", {"pointer": "/recent_runs/0"}).content)
    result = tools.run("log_effort", {"activity_id": run["activity_id"], "rpe": 7})
    assert not result.is_error
    again = json.loads(tools.run("get_context", {"pointer": "/recent_runs/0"}).content)
    assert again["rpe"] == 7


def test_pull_and_mark_race_run_their_command_on_this_store(ingested_store: Paths) -> None:
    commands: list[list[str]] = []
    tools = _tools(ingested_store, commands)
    pulled = tools.run("pull_runs", {"since": "2027-01-01"})
    marked = tools.run("mark_race", {"activity_id": "abc"})
    assert not pulled.is_error and pulled.wrote
    assert "downloaded 1" in pulled.content
    assert marked.summary == "marked the run a race"
    root = str(ingested_store.root)
    assert commands == [
        ["pull", "--since", "2027-01-01", "--root", root],
        ["correct", "race", "abc", "--root", root],
    ]


def test_a_failed_command_is_an_error_with_its_output(ingested_store: Paths) -> None:
    tools = PlannerTools(
        ingested_store, today=lambda: TODAY, run_command=lambda _: (1, "Cannot connect")
    )
    result = tools.run("pull_runs", {})
    assert result.is_error
    assert result.content == "exited 1:\nCannot connect"


def test_vdot_and_read_reference() -> None:
    tools = PlannerTools(Paths(Path("/nonexistent")), today=lambda: TODAY)
    assert tools.run("vdot", {"distance_m": 5000, "time_s": 1200}).content.startswith("49.")
    section = tools.run("read_reference", {"name": "predictions", "section": "The lag"})
    assert not section.is_error
    assert section.content.lstrip("#").strip().startswith("The lag")
    missing = tools.run("read_reference", {"name": "plans", "section": "No such heading"})
    assert missing.is_error
    assert "# Training plans" in missing.content


def test_the_draft_is_written_patched_checked_and_proposed(
    ingested_store: Paths, tmp_path: Path
) -> None:
    tools = _tools(ingested_store)
    assert tools.run("check_draft", {}).is_error  # nothing written yet
    draft = _passing_draft(ingested_store, tmp_path)
    broken = dict(draft, goal={**draft["goal"], "goal_id": "Not An Id"})
    written = tools.run("write_draft", {"draft": broken})
    assert "does not validate yet" in written.content
    patched = tools.run(
        "patch_draft",
        {"operations": [{"op": "replace", "path": "/goal/goal_id", "value": GOAL_ID}]},
    )
    assert "validates against the schema" in patched.content
    assert patched.summary == "changed the draft in 1 place"

    checked = tools.run("check_draft", {})
    assert not checked.is_error, checked.content
    assert "nothing was stored" in checked.content
    assert "Verdict by the rules: " in checked.content
    assert PlanStore(ingested_store).goals() == []

    proposed = tools.run("propose_draft", {})
    assert not proposed.is_error, proposed.content
    assert proposed.proposal == {"goal_id": GOAL_ID, "number": 1}
    assert PlanStore(ingested_store).pending(GOAL_ID) is not None
    shown = tools.run("show_version", {})
    assert shown.summary == f"read v1 of {GOAL_ID}"


def test_check_lists_every_problem_and_propose_stores_nothing(
    ingested_store: Paths, tmp_path: Path
) -> None:
    tools = _tools(ingested_store)
    draft = _passing_draft(ingested_store, tmp_path)
    draft["constraints"]["runs_per_week"] = 1
    tools.run("write_draft", {"draft": draft})
    checked = tools.run("check_draft", {})
    assert checked.is_error
    assert "the draft was refused" in checked.content
    assert checked.summary.startswith("checked the draft: ")
    proposed = tools.run("propose_draft", {})
    assert proposed.is_error and proposed.proposal is None
    assert PlanStore(ingested_store).goals() == []


@pytest.mark.parametrize("name", ["patch_draft", "read_draft"])
def test_draft_tools_need_a_draft(ingested_store: Paths, name: str) -> None:
    arguments = {"operations": [{"op": "remove", "path": "/x"}]} if name == "patch_draft" else {}
    result = _tools(ingested_store).run(name, arguments)
    assert result.is_error
    assert "no draft yet" in result.content


def test_log_body_keeps_an_effort_set_while_it_writes(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The Plan view's effort route and the chat write one log; neither may lose the other's change.

    The effort is set while ``log_body`` holds the log it read. Before the
    tools took the log's lock, ``log_body`` then wrote that copy over it.
    """
    athlete = athlete_log.served_athlete(ingested_store)
    original = athlete_log.add_entry
    setting: list[threading.Thread] = []

    def add_while_an_effort_is_set(log: Any, **kwargs: Any) -> Any:
        thread = threading.Thread(
            target=athlete_log.log_effort,
            args=(ingested_store, athlete),
            kwargs={"activity_id": "run-1", "rpe": 6, "note": None, "now": NOW},
        )
        thread.start()
        thread.join(0.5)
        setting.append(thread)
        return original(log, **kwargs)

    monkeypatch.setattr(athlete_log, "add_entry", add_while_an_effort_is_set)
    result = _tools(ingested_store).run(
        "log_body", {"status": "niggle", "site": "calf", "severity": 2}
    )
    assert not result.is_error, result.content
    setting[0].join(5)
    stored = athlete_log.served(ingested_store)
    assert [e.site for e in stored.entries] == ["calf"]
    assert [e.activity_id for e in stored.efforts] == ["run-1"]
