"""``plan snapshot``: the Plan view as one HTML file, and its delivery to a synced folder."""

from __future__ import annotations

import json
import os
import re
import shutil
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from activity_analysis.analysis.pipeline import recompute
from activity_analysis.cli import app
from activity_analysis.config import PLAN_SNAPSHOT_DIR_ENV_VAR, Paths
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.plan import snapshot
from activity_analysis.plan.rules import registry
from activity_analysis.plan.snapshot import (
    FILE_NAME,
    PLACEHOLDER,
    RULES_PATH,
    Request,
    SnapshotError,
    build_snapshot,
    counted_runs,
    deliver,
    displayed_goal,
    first_page_keys,
    goal_requests,
    js_number,
    laps_requests,
    opened_version,
    plan_requests,
    plan_span_request,
    render_page,
    request_key,
    runs_only,
    write_snapshot,
)
from activity_analysis.plan.store import PlanStore
from tests.test_api_plans import CONTEXT, GOAL, NOW, _draft

runner = CliRunner()

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = json.loads((ROOT / "web" / "src" / "snapshot" / "requestContract.json").read_text())
GOAL_CONTRACT = json.loads(
    (ROOT / "web" / "src" / "components" / "plan" / "displayedGoalContract.json").read_text()
)
COUNTED_CONTRACT = json.loads(
    (ROOT / "web" / "src" / "components" / "plan" / "countedRunsContract.json").read_text()
)
E2E_DRAFT = ROOT / "web" / "tests" / "fixtures" / "plan-draft.json"

TEMPLATE = f"""<!doctype html><html><head><title>Training plan</title></head><body>
<div id="root"></div>
<script type="application/json" id="plan-snapshot-data">{PLACEHOLDER}</script>
</body></html>"""

WRITTEN = datetime(2027, 2, 6, 12, 0, tzinfo=UTC)


def _data(page: str) -> dict[str, Any]:
    match = re.search(r'id="plan-snapshot-data">(.*?)</script>', page, re.S)
    assert match is not None
    data: dict[str, Any] = json.loads(match.group(1))
    return data


@pytest.fixture
def template(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A template standing in for the frontend build's, which the commands find."""
    path = tmp_path / "plan-snapshot.html"
    path.write_text(TEMPLATE, encoding="utf-8")
    monkeypatch.setattr(snapshot, "find_template", lambda: path)
    return path


@pytest.fixture
def planned(tmp_path: Path) -> Paths:
    """A store with no runs and one goal: version 1 accepted, version 2 pending."""
    paths = Paths(tmp_path / "store")
    store = PlanStore(paths)
    store.propose(_draft(), CONTEXT, now=NOW)
    store.accept(GOAL)
    store.propose(_draft(target_time_s=1450.0), CONTEXT, now=NOW)
    return paths


@pytest.fixture
def drive(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    folder = tmp_path / "My Drive" / "Training"
    folder.mkdir(parents=True)
    monkeypatch.setenv(PLAN_SNAPSHOT_DIR_ENV_VAR, str(folder))
    yield folder


# The requests -----------------------------------------------------------------


def _span_runs(plan: dict[str, Any], runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The runs ``/api/activities`` serves over the version's span, by local date.

    The span is asked for every sport, and only its runs reach ``laps_requests``.
    """
    span = plan_span_request(plan)
    if span is None:
        return []
    params = dict(span.params)
    start, end = date.fromisoformat(params["from"]), date.fromisoformat(params["to"])
    return runs_only([r for r in runs if start <= snapshot._local_day(r) < end])


def test_the_requests_are_the_contract_the_plan_view_is_held_to() -> None:
    """``planRequests.test.tsx`` holds the Plan view to the same list."""
    detail = CONTRACT["detail"]
    version = opened_version(detail)
    assert version is not None
    assert version["number"] == CONTRACT["version"]
    laps = laps_requests(version["plan"], _span_runs(version["plan"], CONTRACT["runs"]))
    computed = [
        "/api/plans",
        request_key(f"/api/plans/{detail['goal_id']}"),
        *first_page_keys(goal_requests(detail)),
        *first_page_keys(list(dict.fromkeys(laps))),
    ]
    assert computed == CONTRACT["requests"]


def _goal(*statuses: str) -> dict[str, Any]:
    """A goal's detail with one version of the contract's first plan per status, numbered from 1."""
    plan = CONTRACT["detail"]["versions"][0]["plan"]
    versions = [{"number": n, "status": s, "plan": plan} for n, s in enumerate(statuses, 1)]
    return {"goal_id": GOAL, "status": "active", "versions": versions}


@pytest.mark.parametrize(
    ("statuses", "opened"),
    [
        # A goal with one version: that one, accepted or still pending.
        (("accepted",), 1),
        (("proposed",), 1),
        # A pending version: the one the page opens on, the older accepted one left out.
        (("accepted", "proposed"), 2),
        (("superseded", "accepted", "proposed"), 3),
        # A closed goal: its accepted version, the superseded and rejected ones left out.
        (("superseded", "accepted", "rejected"), 2),
        (("superseded", "accepted", "withdrawn", "rejected"), 2),
        # Nothing accepted or pending: the newest, as planMath.shownVersion falls back.
        (("rejected", "withdrawn"), 2),
        ((), None),
    ],
)
def test_the_page_embeds_only_the_version_it_opens_on(
    statuses: tuple[str, ...], opened: int | None
) -> None:
    """``planMath.shownVersion`` with no ``?version=N``."""
    version = opened_version(_goal(*statuses))
    assert (None if version is None else version["number"]) == opened


def test_the_requests_of_a_version_the_page_does_not_embed_are_not_asked_for() -> None:
    detail = _goal("superseded", "accepted")
    # An older version over other weeks, so it asks for other spans.
    older = json.loads(json.dumps(detail["versions"][0]["plan"]))
    older["weeks"] = older["weeks"][1:]
    detail["versions"][0]["plan"] = older
    assert set(plan_requests(older)) - set(plan_requests(detail["versions"][1]["plan"]))
    assert set(goal_requests(detail)) == {
        Request("/api/threshold"),
        Request("/api/ceiling-paces"),
        Request("/api/fitness"),
        Request("/api/trends"),
        Request(RULES_PATH),
        *plan_requests(detail["versions"][1]["plan"]),
    }


def _run(activity_id: str, start: str, offset: int | None = 3600) -> dict[str, Any]:
    return {"activity_id": activity_id, "start_time_utc": start, "utc_offset_s": offset}


def _laps_plan(outcomes: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """The contract's first version with only its intervals and easy session, and these outcomes."""
    plan = json.loads(json.dumps(CONTRACT["detail"]["versions"][0]["plan"]))
    plan["weeks"] = plan["weeks"][:1]
    plan["weeks"][0]["sessions"] = [
        s for s in plan["weeks"][0]["sessions"] if s["id"] in ("w1-easy", "w1-intervals")
    ]
    plan["outcomes"] = outcomes or []
    return plan


def test_laps_are_asked_for_the_one_run_on_a_session_day_with_reps() -> None:
    late = _run("late", "2027-02-11T22:30:00Z")
    easy = _run("easy", "2027-02-09T07:00:00Z")
    assert laps_requests(_laps_plan(), [late, easy]) == [Request("/api/activities/late/laps")]
    # Without an offset the UTC day stands, still the 11th.
    assert laps_requests(_laps_plan(), [_run("utc", "2027-02-11T22:30:00Z", None)]) == [
        Request("/api/activities/utc/laps")
    ]
    # At +02:00 it is past midnight, on the 12th, which has no session.
    assert laps_requests(_laps_plan(), [_run("next", "2027-02-11T22:30:00Z", 7200)]) == []


def test_two_runs_on_the_day_are_compared_whole_and_ask_for_no_laps() -> None:
    runs = [_run("a", "2027-02-11T07:00:00Z"), _run("b", "2027-02-11T17:00:00Z")]
    assert laps_requests(_laps_plan(), runs) == []


def test_an_outcome_decides_the_run_compared() -> None:
    runs = [_run("a", "2027-02-11T07:00:00Z"), _run("moved", "2027-02-12T07:00:00Z")]
    moved = {
        "session_id": "w1-intervals",
        "verdict": "moved",
        "activity_ids": ["moved"],
        "note": "",
    }
    assert laps_requests(_laps_plan([moved]), runs) == [Request("/api/activities/moved/laps")]
    missed = moved | {"verdict": "missed", "activity_ids": []}
    assert laps_requests(_laps_plan([missed]), runs) == []


@pytest.mark.parametrize("case", COUNTED_CONTRACT["cases"], ids=lambda c: c["name"])
def test_the_runs_a_session_counts_are_the_plan_views(case: dict[str, Any]) -> None:
    """``planMath.test.ts`` holds the Plan view's ``countedRuns`` to the same cases."""
    plan = {
        "weeks": [{"start_date": "2026-11-23", "sessions": case["sessions"]}],
        "outcomes": case["outcomes"],
    }
    counted = counted_runs(plan, case["runs"])
    assert {k: [r["activity_id"] for r in v] for k, v in counted.items()} == case["counted"]


def test_laps_are_asked_for_a_session_run_the_day_after() -> None:
    plan = _laps_plan()
    for s in plan["weeks"][0]["sessions"]:
        s["planned_duration_s"] = 3000.0
    late = _run("late", "2027-02-12T07:00:00Z") | {"session_time_s": 3100.0}
    assert laps_requests(plan, [late]) == [Request("/api/activities/late/laps")]


def test_a_version_without_weeks_asks_for_its_history_alone() -> None:
    plan = CONTRACT["detail"]["versions"][0]["plan"] | {"weeks": []}
    assert plan_requests(plan) == [
        Request("/api/predictions/history", (("distance_m", "5000"),)),
        Request(f"/api/plans/{GOAL}/odds", (("version", "1"),)),
    ]


@pytest.mark.parametrize("distance_m", [800.0, 100_000.5])
def test_a_goal_the_history_does_not_cover_asks_for_none(distance_m: float) -> None:
    plan = CONTRACT["detail"]["versions"][0]["plan"]
    plan = plan | {"goal": plan["goal"] | {"distance_m": distance_m}}
    assert all(r.path != "/api/predictions/history" for r in plan_requests(plan))


def test_numbers_are_written_as_javascript_writes_them() -> None:
    assert js_number(5000.0) == "5000"
    assert js_number(21097.5) == "21097.5"
    assert js_number(42195) == "42195"


def test_a_key_sorts_its_parameters() -> None:
    assert request_key("/api/x", {"to": "b", "from": "a"}) == "/api/x?from=a&to=b"
    assert request_key("/api/x") == "/api/x"


@pytest.mark.parametrize("case", GOAL_CONTRACT["cases"], ids=lambda c: c["name"])
def test_the_goal_is_the_one_the_app_opens(case: dict[str, Any]) -> None:
    """``displayedGoalContract.json``: ``planMath.test.ts`` holds the app to the same cases."""
    assert displayed_goal(case["plans"]) == case["goal"]


# The page ---------------------------------------------------------------------


def test_the_page_embeds_every_response_the_plan_view_reads(planned: Paths, template: Path) -> None:
    output = write_snapshot(planned, planned.root / "plan.html", now=WRITTEN)
    data = _data(output.read_text(encoding="utf-8"))

    assert data["format"] == snapshot.SNAPSHOT_FORMAT
    assert data["goal_id"] == GOAL
    assert data["generated_at"].startswith("2027-02-06T")
    # No runs in this store, so the overview has no last activity.
    assert data["data_through"] is None
    responses = data["responses"]
    detail = responses[f"/api/plans/{GOAL}"]["body"]
    expected = [
        "/api/plans",
        f"/api/plans/{GOAL}",
        *first_page_keys(goal_requests(detail)),
    ]
    assert sorted(responses) == sorted(expected)
    rules = responses[RULES_PATH]["body"]
    assert rules == registry().model_dump(mode="json")
    assert [v["number"] for v in detail["versions"]] == [1, 2]
    # Version 2 is pending, so it is the one the page opens on: the page
    # holds nothing of version 1 but its place in the detail.
    assert data["version"] == 2
    for key, response in responses.items():
        # The threshold is a 200 with no estimate on an empty store; every
        # status is whatever the server answered, kept with the body.
        assert response["status"] == 200, key


def test_a_proposed_goal_does_not_take_the_active_plan_off_the_phone(tmp_path: Path) -> None:
    """A 5k plan active and a marathon proposed: the page holds the 5k, as trained to,
    as the app's ``/plan`` does."""
    paths = Paths(tmp_path / "store")
    store = PlanStore(paths)
    store.propose(_draft(), CONTEXT, now=NOW)
    store.accept(GOAL)
    marathon = "marathon-2027-05-01"
    store.propose(_draft(goal_id=marathon), CONTEXT, now=NOW)

    data = build_snapshot(paths)

    plans = {p["goal_id"]: p for p in data["responses"]["/api/plans"]["body"]["items"]}
    assert plans[GOAL]["pending_version"] is None
    assert plans[marathon]["pending_version"] == 1
    assert data["goal_id"] == GOAL
    assert f"/api/plans/{GOAL}" in data["responses"]
    assert f"/api/plans/{marathon}" not in data["responses"]


def test_text_in_a_plan_cannot_end_the_data_element(planned: Paths) -> None:
    data = {"note": "</script><script>alert(1)</script> & <!--"}
    page = render_page(TEMPLATE, data)
    assert "</script><script>" not in page
    assert _data(page) == data


def test_a_template_without_its_placeholder_once_is_refused() -> None:
    with pytest.raises(SnapshotError, match="exactly once"):
        render_page(TEMPLATE.replace(PLACEHOLDER, ""), {})
    with pytest.raises(SnapshotError, match="exactly once"):
        render_page(TEMPLATE + PLACEHOLDER, {})


def test_the_runs_are_paged_as_the_plan_view_pages_them(
    ingested_store: Paths, tmp_path: Path, template: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _propose_e2e_plan(ingested_store)
    whole = _data(write_snapshot(ingested_store, tmp_path / "whole.html").read_text())["responses"]
    monkeypatch.setattr(snapshot, "EVERY_ACTIVITY_PAGE", 2)
    paged = _data(write_snapshot(ingested_store, tmp_path / "paged.html").read_text())["responses"]

    for key, response in whole.items():
        if not key.startswith("/api/activities?"):
            continue
        items = response["body"]["items"]
        pages = [
            paged[request_key("/api/activities", _with_page(key, offset))]
            for offset in range(0, max(len(items), 1), 2)
        ]
        assert [i for p in pages for i in p["body"]["items"]] == items
    runs = [r for k, r in whole.items() if k.startswith("/api/activities?")]
    assert any(len(r["body"]["items"]) > 2 for r in runs)


def _propose_e2e_plan(store: Paths) -> None:
    """The e2e suite's plan, proposed as ``scripts/e2e-api-server.mjs`` proposes it."""
    args = ["plan", "propose", str(E2E_DRAFT), "--root", str(store.root), "--today", "2026-08-29"]
    result = runner.invoke(app, args)
    assert result.exit_code == 0, result.output


def _with_page(key: str, offset: int) -> dict[str, str]:
    params = dict(pair.split("=", 1) for pair in key.split("?", 1)[1].split("&"))
    return params | {"limit": "2", "offset": str(offset)}


def test_the_page_embeds_the_laps_of_a_run_on_a_session_day_with_reps(
    ingested_store: Paths, tmp_path: Path, template: Path
) -> None:
    """The e2e plan's intervals of 25 August have reps, and the fixture run
    of that day is the one run on it: its laps are embedded for the
    session's comparison, and no other run's are."""
    _propose_e2e_plan(ingested_store)
    responses = _data(write_snapshot(ingested_store, tmp_path / "plan.html").read_text())[
        "responses"
    ]
    laps = {k: r for k, r in responses.items() if k.endswith("/laps")}
    assert len(laps) == 1
    (response,) = laps.values()
    assert response["status"] == 200
    assert len(response["body"]["laps"]) > 1


def test_nothing_embedded_holds_a_position(
    ingested_store: Paths, tmp_path: Path, template: Path
) -> None:
    _propose_e2e_plan(ingested_store)
    data = _data(write_snapshot(ingested_store, tmp_path / "plan.html").read_text())
    assert data["data_through"] is not None

    def keys(value: Any) -> Iterator[str]:
        if isinstance(value, dict):
            for k, v in value.items():
                yield k
                yield from keys(v)
        elif isinstance(value, list):
            for v in value:
                yield from keys(v)

    found = set(keys(data["responses"]))
    # A coordinate as a word of a snake_case key, `start_lat`, `lon_deg` or
    # `latitude`, rather than anywhere in one: `/api/fitness` names its VO2max
    # `populations`, which holds no position.
    positional = r"(^|_)(lat|lon|lng|latitude|longitude)(_|$)|position|coordinates|geometry|place"
    assert not {k for k in found if re.search(positional, k)}


def test_no_embedded_activity_carries_a_track(
    ingested_store: Paths, tmp_path: Path, template: Path
) -> None:
    """Every fixture run has a stored track, and none reaches the page."""
    _propose_e2e_plan(ingested_store)
    responses = _data(write_snapshot(ingested_store, tmp_path / "plan.html").read_text())[
        "responses"
    ]
    rows = [
        item
        for key, response in responses.items()
        if key.startswith("/api/activities?")
        for item in response["body"]["items"]
    ]
    assert rows
    assert all(row.get("track") is None for row in rows)


# The command ------------------------------------------------------------------


def test_snapshot_writes_the_file_it_is_told_to(
    planned: Paths, template: Path, tmp_path: Path
) -> None:
    output = tmp_path / "out.html"
    result = runner.invoke(
        app, ["plan", "snapshot", "--root", str(planned.root), "-o", str(output)]
    )
    assert result.exit_code == 0, result.output
    assert result.output == f"plan snapshot written to {output}\n"
    assert _data(output.read_text())["goal_id"] == GOAL


def test_snapshot_writes_into_the_configured_folder(
    planned: Paths, template: Path, drive: Path
) -> None:
    result = runner.invoke(app, ["plan", "snapshot", "--root", str(planned.root)])
    assert result.exit_code == 0, result.output
    assert (drive / FILE_NAME).is_file()


def test_snapshot_without_a_folder_writes_into_the_current_directory(
    planned: Paths, template: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    result = runner.invoke(app, ["plan", "snapshot", "--root", str(planned.root)])
    assert result.exit_code == 0, result.output
    assert (tmp_path / FILE_NAME).is_file()


def test_snapshot_with_no_plans_at_all_exits_1(tmp_path: Path, template: Path) -> None:
    result = runner.invoke(
        app, ["plan", "snapshot", "--root", str(tmp_path / "empty"), "-o", str(tmp_path / "x.html")]
    )
    assert result.exit_code == 1
    assert "there is no plan yet" in result.output


def test_snapshot_without_a_built_frontend_says_how_to_build_it(
    planned: Paths, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(snapshot, "find_template", lambda: None)
    result = runner.invoke(
        app, ["plan", "snapshot", "--root", str(planned.root), "-o", str(tmp_path / "x.html")]
    )
    assert result.exit_code == 1
    assert "npm run build" in result.output


def test_a_configured_folder_that_is_missing_is_not_created(
    planned: Paths, template: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    missing = tmp_path / "G" / "My Drive"
    monkeypatch.setenv(PLAN_SNAPSHOT_DIR_ENV_VAR, str(missing))
    result = runner.invoke(app, ["plan", "snapshot", "--root", str(planned.root)])
    assert result.exit_code == 1
    assert "which is not a folder" in result.output
    assert not missing.exists()


# Delivery ---------------------------------------------------------------------


def test_delivery_does_nothing_without_a_folder(planned: Paths, template: Path) -> None:
    said: list[str] = []
    deliver(planned, said.append)
    assert said == []


def test_delivery_says_where_it_wrote(planned: Paths, template: Path, drive: Path) -> None:
    said: list[str] = []
    deliver(planned, said.append)
    assert said == [f"plan snapshot written to {drive / FILE_NAME}"]


def test_delivery_that_fails_is_a_warning(tmp_path: Path, template: Path, drive: Path) -> None:
    said: list[str] = []
    deliver(Paths(tmp_path / "empty"), said.append)
    assert said == [
        "plan snapshot not written: there is no plan yet; write one with /training-plan"
    ]


def test_accept_rewrites_the_snapshot(planned: Paths, template: Path, drive: Path) -> None:
    result = runner.invoke(app, ["plan", "accept", "--root", str(planned.root)])
    assert result.exit_code == 0, result.output
    assert result.output.splitlines() == [
        f"Accepted v2 of {GOAL}.",
        f"plan snapshot written to {drive / FILE_NAME}",
    ]
    detail = _data((drive / FILE_NAME).read_text())["responses"][f"/api/plans/{GOAL}"]["body"]
    assert [v["status"] for v in detail["versions"]] == ["superseded", "accepted"]


def test_accept_without_a_folder_says_nothing_more(planned: Paths, template: Path) -> None:
    result = runner.invoke(app, ["plan", "accept", "--root", str(planned.root)])
    assert result.exit_code == 0, result.output
    assert result.output == f"Accepted v2 of {GOAL}.\n"


def test_ingest_rewrites_the_snapshot(
    ingested_store: Paths, template: Path, drive: Path, all_fit_fixtures: list[Path]
) -> None:
    _propose_e2e_plan(ingested_store)
    source = all_fit_fixtures[0].parent
    result = runner.invoke(
        app, ["ingest", str(source), "--archive-kind", "garmin", "--root", str(ingested_store.root)]
    )
    assert result.exit_code == 0, result.output
    assert result.output.splitlines()[-1] == f"plan snapshot written to {drive / FILE_NAME}"
    assert _data((drive / FILE_NAME).read_text())["goal_id"] == "e2e-five-k"


def test_ingest_with_a_broken_file_still_rewrites_the_snapshot(
    tmp_path: Path, template: Path, drive: Path, all_fit_fixtures: list[Path]
) -> None:
    """The run that was read is stored and recomputed, so the phone gets it."""
    held_back = all_fit_fixtures[3]
    first = tmp_path / "first"
    first.mkdir()
    for fixture in all_fit_fixtures:
        if fixture == held_back:
            continue
        shutil.copy(fixture, first / fixture.name)
    store = Paths(tmp_path / "store")
    ingest(store, first)
    recompute(store)
    _propose_e2e_plan(store)
    export = tmp_path / "export"
    export.mkdir()
    shutil.copy(held_back, export / held_back.name)
    (export / "broken.fit").write_bytes(b"not a FIT file")
    result = runner.invoke(
        app, ["ingest", str(export), "--archive-kind", "garmin", "--root", str(store.root)]
    )
    assert result.exit_code == 1, result.output
    assert f"error: {export / 'broken.fit'}" in result.output
    assert result.output.splitlines()[-1] == f"plan snapshot written to {drive / FILE_NAME}"
    runs = [
        body
        for key, body in _data((drive / FILE_NAME).read_text())["responses"].items()
        if key.startswith("/api/activities?")
    ]
    assert sum(len(r["body"]["items"]) for r in runs) == len(all_fit_fixtures)


def test_a_snapshot_that_fails_to_land_keeps_the_last_one(
    planned: Paths, template: Path, drive: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    output = drive / FILE_NAME
    output.write_text("the last good page", encoding="utf-8")

    def refuse(source: Path, target: Path) -> None:
        raise OSError("the drive went away")

    monkeypatch.setattr(os, "replace", refuse)
    with pytest.raises(SnapshotError, match="the drive went away"):
        write_snapshot(planned, output)
    assert output.read_text(encoding="utf-8") == "the last good page"
    assert sorted(p.name for p in drive.iterdir()) == [FILE_NAME]


def test_ingest_left_behind_by_no_recompute_writes_no_snapshot(
    tmp_path: Path, template: Path, drive: Path, all_fit_fixtures: list[Path]
) -> None:
    result = runner.invoke(
        app,
        [
            "ingest",
            str(all_fit_fixtures[0].parent),
            "--archive-kind",
            "garmin",
            "--no-recompute",
            "--root",
            str(tmp_path / "store"),
        ],
    )
    assert result.exit_code == 0, result.output
    assert "plan snapshot" not in result.output
    assert not (drive / FILE_NAME).exists()
