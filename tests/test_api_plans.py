"""``GET /api/plans``: the plan files served read-only, with speeds in m/s."""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

import pandas as pd
import pyarrow as pa
import pytest
from fastapi.testclient import TestClient

from activity_analysis.analysis.fitness import time_for_vdot
from activity_analysis.api.deps import local_today
from activity_analysis.api.main import create_app
from activity_analysis.config import Paths
from activity_analysis.models import (
    ACTIVITY_SCHEMA,
    FITNESS_SERIES_SCHEMA,
    PREDICTION_ERROR_SCHEMA,
    RACE_SCORECARD_SCHEMA,
)
from activity_analysis.plan.models import PlanDraft
from activity_analysis.plan.rules import registry
from activity_analysis.plan.store import PlanStore
from activity_analysis.store.writer import (
    upsert_activities,
    write_fitness_series,
    write_prediction_errors,
    write_race_scorecard,
)
from tests.test_plan_models import five_week_draft

GOAL = "5k-2027-03-13"
NOW = datetime(2027, 2, 6, 12, 0, tzinfo=UTC)
CONTEXT: dict[str, Any] = {
    "freshness": {"newest_run_local_date": "2027-02-05"},
    "predictions": {"items": [{"distance_key": "5k", "distance_m": 5000.0, "models": []}]},
}


def _draft(goal_id: str = GOAL, target_time_s: float = 1500.0) -> PlanDraft:
    data = five_week_draft().model_dump(mode="json")
    data["goal"] |= {"goal_id": goal_id, "target_time_s": target_time_s}
    if target_time_s != 1500.0:
        data["changes"] = [{"title": "Faster target", "reason": "Fit", "goal_change": True}]
    data["weeks"][0]["sessions"][1]["steps"] = [
        {"role": "work", "distance_m": 5000.0, "speed": {"low_mps": 3.0, "high_mps": 3.4}}
    ]
    # A session with steps goes as far as they add up to.
    data["weeks"][0]["sessions"][1]["planned_distance_m"] = None
    return PlanDraft.model_validate(data)


@pytest.fixture
def paths(tmp_path: Path) -> Paths:
    return Paths(tmp_path)


@pytest.fixture
def client(paths: Paths) -> Iterator[TestClient]:
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        yield client


def _two_versions(paths: Paths) -> None:
    store = PlanStore(paths)
    store.propose(_draft(), CONTEXT, now=NOW)
    store.accept(GOAL)
    store.propose(_draft(target_time_s=1450.0), CONTEXT, now=NOW)


def test_no_plans_is_an_empty_list(empty_api_client: TestClient) -> None:
    response = empty_api_client.get("/api/plans")
    assert response.status_code == 200
    assert response.json() == {"items": []}


def test_the_rules_are_served_whole_without_a_store(empty_api_client: TestClient) -> None:
    response = empty_api_client.get("/api/plans/rules")
    assert response.status_code == 200
    body = response.json()
    assert body == registry().model_dump(mode="json")
    # What a page needs to draw a rule: its text filled in, its grade and its sources by id.
    [step] = [r for r in body["rules"] if r["id"] == "single-run"]
    assert step["text"].startswith("No run is more than about 10% longer")
    sources = {s["id"]: s for s in body["sources"]}
    assert sources[step["sources"][0]]["url"].startswith("https://")


def test_a_plans_rules_exceptions_and_registry_version_are_served(
    paths: Paths, client: TestClient
) -> None:
    reason = {"rule": "week-distance", "week_start": "2027-02-08", "reason": "Back from a trip"}
    data = _draft().model_dump(mode="json") | {"rule_exceptions": [reason]}
    PlanStore(paths).propose(PlanDraft.model_validate(data), CONTEXT, now=NOW)
    [entry] = client.get(f"/api/plans/{GOAL}").json()["versions"]
    plan = entry["plan"]
    assert plan["rule_exceptions"] == [reason]
    assert plan["provenance"]["rules_version"] == registry().version
    assert plan["assessment"]["rules"] == ["verdict"]
    assert plan["weeks"][3]["long_run_m"] == 5000.0
    assert plan["weeks"][3]["hard_sessions"] == 1


def test_a_version_stored_before_the_rules_is_served_with_none(
    paths: Paths, client: TestClient
) -> None:
    PlanStore(paths).propose(_draft(), CONTEXT, now=NOW)
    path = paths.plans_dir / GOAL / "v001.json"
    old = json.loads(path.read_text(encoding="utf-8"))
    del old["rule_exceptions"], old["provenance"]["rules_version"], old["assessment"]["rules"]
    for week in old["weeks"]:
        del week["rules"], week["long_run_m"], week["hard_sessions"]
        for session in week["sessions"]:
            del session["rules"]
    path.write_text(json.dumps(old), encoding="utf-8")
    [entry] = client.get(f"/api/plans/{GOAL}").json()["versions"]
    assert entry["plan"]["rule_exceptions"] == []
    assert entry["plan"]["provenance"]["rules_version"] is None
    assert entry["plan"]["weeks"][3]["long_run_m"] is None


def test_plans_lists_a_goal_with_its_accepted_and_pending_versions(
    paths: Paths, client: TestClient
) -> None:
    _two_versions(paths)
    items = client.get("/api/plans").json()["items"]
    assert items == [
        {
            "goal_id": GOAL,
            "status": "active",
            "distance_m": 5000.0,
            "target_time_s": 1450.0,
            "race_date": "2027-03-13",
            "accepted_version": 1,
            "pending_version": 2,
        }
    ]


def test_plan_detail_serves_every_version_oldest_first(paths: Paths, client: TestClient) -> None:
    _two_versions(paths)
    body = client.get(f"/api/plans/{GOAL}").json()
    assert body["goal_id"] == GOAL
    assert body["status"] == "active"
    assert [(v["number"], v["status"]) for v in body["versions"]] == [
        (1, "accepted"),
        (2, "proposed"),
    ]
    assert body["versions"][1]["plan"]["provenance"]["number"] == 2


def test_plan_endpoint_serves_expected_prediction_at_the_goal_distance(
    paths: Paths, client: TestClient
) -> None:
    data = _draft().model_dump(mode="json")
    data["goal"]["distance_m"] = 10000.0
    data["weeks"][0]["expected_vdot"] = 44.0
    data["weeks"][4]["expected_vdot"] = 45.0
    PlanStore(paths).propose(PlanDraft.model_validate(data), CONTEXT, now=NOW)
    points = client.get(f"/api/plans/{GOAL}").json()["versions"][0]["expected_prediction"]
    assert len(points) == 5
    # The first Sunday, and the race on the final week's Saturday, not its Sunday.
    assert points[0]["local_date"] == "2027-02-14"
    assert points[-1]["local_date"] == "2027-03-13"
    assert points[0]["time_s"] == pytest.approx(time_for_vdot(10000.0, 44.0))
    assert points[-1]["time_s"] == pytest.approx(time_for_vdot(10000.0, 45.0))


def test_plan_endpoint_serves_an_old_version_without_expected_vdot(
    paths: Paths, client: TestClient
) -> None:
    store = PlanStore(paths)
    store.propose(_draft(), CONTEXT, now=NOW)
    # A version stored before expected_vdot existed: strip it from the file.
    path = paths.plan_dir(GOAL) / "v001.json"
    stored = json.loads(path.read_text())
    for week in stored["weeks"]:
        del week["expected_vdot"]
    path.write_text(json.dumps(stored))
    body = client.get(f"/api/plans/{GOAL}").json()
    assert body["versions"][0]["expected_prediction"] == []


def _race_time(
    paths: Paths, client: TestClient, now: datetime = NOW, **over: Any
) -> dict[str, Any]:
    """``expected_race_time`` of a version written at ``now`` for a race on 13 March 2027.

    ``over`` is written into the stored file's assessment, past ``propose``'s checks,
    but for ``session_rules``, the rules its first session names.
    """
    PlanStore(paths).propose(_draft(), CONTEXT, now=now)
    path = paths.plan_dir(GOAL) / "v001.json"
    stored = json.loads(path.read_text())
    if "session_rules" in over:
        stored["weeks"][0]["sessions"][0]["rules"] = over.pop("session_rules")
    stored["assessment"] |= over
    path.write_text(json.dumps(stored))
    [version] = client.get(f"/api/plans/{GOAL}").json()["versions"]
    return cast("dict[str, Any]", version["expected_race_time"])


@pytest.mark.parametrize(
    ("days_before", "share"),
    [
        pytest.param(28, 0.5, id="half the shortest block studied gives half the gain"),
        pytest.param(56, 1.0, id="the shortest block studied gives all of it"),
        pytest.param(300, 1.0, id="longer than any block studied gives no more"),
    ],
)
def test_the_expected_race_time_runs_from_the_estimate_to_the_typical_gain(
    paths: Paths, client: TestClient, days_before: int, share: float
) -> None:
    written = datetime(2027, 3, 13, 12, 0, tzinfo=UTC) - timedelta(days=days_before)
    line = _race_time(paths, client, written, estimate_s=1600.0)
    start, race = line["points"]
    assert line["missing"] is None
    assert start == {
        "local_date": written.date().isoformat(),
        "time_s": 1600.0,
        "low_s": 1600.0,
        "high_s": 1600.0,
    }
    assert race["local_date"] == "2027-03-13"
    improvement = registry().find("improvement")
    assert improvement is not None
    typical, most = improvement.values["typical_pct"], improvement.values["outer_pct"]
    assert race["time_s"] == pytest.approx(1600 * (1 - share * typical / 100))
    assert race["low_s"] == pytest.approx(1600 * (1 - share * most / 100))
    assert race["high_s"] == 1600.0


@pytest.mark.parametrize(
    ("missing", "now", "over"),
    [
        ("no_estimate", NOW, {"estimate_s": None}),
        ("newcomer", NOW, {"estimate_s": 1600.0, "rules": ["newcomer"]}),
        ("newcomer", NOW, {"estimate_s": 1600.0, "session_rules": ["newcomer"]}),
        ("written_after_race", datetime(2027, 3, 13, 12, 0, tzinfo=UTC), {"estimate_s": 1600.0}),
    ],
)
def test_a_version_without_an_expected_race_time_says_why(
    paths: Paths, client: TestClient, missing: str, now: datetime, over: dict[str, Any]
) -> None:
    assert _race_time(paths, client, now, **over) == {"points": [], "missing": missing}


def test_speeds_cross_the_boundary_in_mps(paths: Paths, client: TestClient) -> None:
    _two_versions(paths)
    body = client.get(f"/api/plans/{GOAL}").json()
    step = body["versions"][0]["plan"]["weeks"][0]["sessions"][1]["steps"][0]
    assert step["speed"] == {"low_mps": 3.0, "high_mps": 3.4}

    def keys(node: Any) -> list[str]:
        if isinstance(node, dict):
            return [*node, *(k for v in node.values() for k in keys(v))]
        if isinstance(node, list):
            return [k for v in node for k in keys(v)]
        return []

    assert not [k for k in keys(body) if "pace" in k]


def test_an_unknown_goal_is_404(client: TestClient) -> None:
    assert client.get("/api/plans/nope").status_code == 404


def test_a_goal_id_with_a_slash_is_404(client: TestClient) -> None:
    assert client.get("/api/plans/..%2Fsecret").status_code == 404


def test_a_goal_id_outside_the_pattern_is_404_even_with_a_directory(
    paths: Paths, client: TestClient
) -> None:
    # The directory and its index exist, so only the id check refuses it.
    for goal_id in ("Bad_Id", "a" * 101):
        directory = paths.plan_dir(goal_id)
        directory.mkdir(parents=True)
        (directory / "index.json").write_text("{}", encoding="utf-8")
        assert client.get(f"/api/plans/{goal_id}").status_code == 404


def test_a_corrupt_plan_file_is_503_naming_it(paths: Paths, client: TestClient) -> None:
    _two_versions(paths)
    index = paths.plan_dir(GOAL) / "index.json"
    index.write_text('{"goal_id": ', encoding="utf-8")
    for url in ("/api/plans", f"/api/plans/{GOAL}"):
        response = client.get(url)
        assert response.status_code == 503
        assert str(index) in response.json()["detail"]


def test_the_server_never_writes_to_the_plans_directory(paths: Paths, client: TestClient) -> None:
    _two_versions(paths)
    before = {p: p.read_bytes() for p in paths.plans_dir.rglob("*") if p.is_file()}
    client.get("/api/plans")
    client.get(f"/api/plans/{GOAL}")
    after = {p: p.read_bytes() for p in paths.plans_dir.rglob("*") if p.is_file()}
    assert before == after
    assert json.loads((paths.plan_dir(GOAL) / "index.json").read_text())["goal_id"] == GOAL


def test_a_goal_directory_without_an_index_is_404(paths: Paths, client: TestClient) -> None:
    paths.plan_dir(GOAL).mkdir(parents=True)
    assert client.get(f"/api/plans/{GOAL}").status_code == 404
    assert client.get("/api/plans").json() == {"items": []}


def test_plans_summarises_a_goal_from_its_accepted_version_after_a_rejection(
    paths: Paths, client: TestClient
) -> None:
    _two_versions(paths)
    PlanStore(paths).reject(GOAL)
    (item,) = client.get("/api/plans").json()["items"]
    assert (item["target_time_s"], item["accepted_version"], item["pending_version"]) == (
        1500.0,
        1,
        None,
    )


def test_plans_summarises_a_goal_whose_only_version_was_rejected(
    paths: Paths, client: TestClient
) -> None:
    store = PlanStore(paths)
    store.propose(_draft(target_time_s=1450.0), CONTEXT, now=NOW)
    store.reject(GOAL)
    (item,) = client.get("/api/plans").json()["items"]
    assert (item["status"], item["target_time_s"]) == ("proposed", 1450.0)


def _rows(schema: pa.Schema, **columns: Any) -> pd.DataFrame:
    """Rows of a stored table, the columns not named null."""
    frame = pd.DataFrame(columns)
    return frame.assign(**{name: None for name in schema.names if name not in frame})


def test_a_goals_odds_are_read_from_the_stored_series_and_errors(paths: Paths) -> None:
    """The series stands at 37, the errors are 1 above and 1 below it in turn, and
    the plan needs 37.5: half the days reached it. Two of six races beat the series."""
    written = NOW.date()
    days = [written - timedelta(days=n) for n in range(500, 0, -1)]
    started = [datetime(d.year, d.month, d.day, 10, tzinfo=UTC) for d in days]
    runs = {"activity_id": [f"r{n}" for n in range(len(days))], "start_time_utc": started}
    upsert_activities(paths, _rows(ACTIVITY_SCHEMA, **runs, sport="running", utc_offset_s=0))
    write_fitness_series(paths, _rows(FITNESS_SERIES_SCHEMA, **runs, best_efforts_vdot=37.0))
    errors = [(-1.0) ** n for n in range(len(days) - 28)]
    write_prediction_errors(
        paths, _rows(PREDICTION_ERROR_SCHEMA, local_date=days[:-28], error_vdot=errors)
    )
    raced = {name: values[-6:] for name, values in runs.items()}
    results = [38.0, 36.0, 36.0, 38.0, 36.0, 36.0]
    write_race_scorecard(
        paths, _rows(RACE_SCORECARD_SCHEMA, **raced, result_vdot=results, trend_vdot=37.0)
    )
    PlanStore(paths).propose(_draft(target_time_s=time_for_vdot(5000.0, 37.5)), CONTEXT, now=NOW)
    app = create_app(paths)
    app.dependency_overrides[local_today] = lambda: written
    with TestClient(app, base_url="http://localhost") as client:
        body = client.get(f"/api/plans/{GOAL}/odds", params={"version": 1}).json()
    assert body["reason"] is None
    assert body["points"] == [
        {
            "local_date": written.isoformat(),
            "version": 1,
            "target_time_s": pytest.approx(time_for_vdot(5000.0, 37.5)),
            "race_date": "2027-03-13",
            "probability": 0.5,
        }
    ]
    assert body["races"] == {"races": 6, "ahead": 2}


def test_an_archived_goals_odds_end_when_the_next_goal_took_over(paths: Paths) -> None:
    """Three goals in turn, the first two written on one day: the second's odds run
    from that day to the day before the third's, not to the first's."""
    written = NOW.date()
    days = [written - timedelta(days=n) for n in range(500, 0, -1)]
    started = [datetime(d.year, d.month, d.day, 10, tzinfo=UTC) for d in days]
    runs = {"activity_id": [f"r{n}" for n in range(len(days))], "start_time_utc": started}
    upsert_activities(paths, _rows(ACTIVITY_SCHEMA, **runs, sport="running", utc_offset_s=0))
    write_fitness_series(paths, _rows(FITNESS_SERIES_SCHEMA, **runs, best_efforts_vdot=37.0))
    errors = [(-1.0) ** n for n in range(len(days) - 28)]
    write_prediction_errors(
        paths, _rows(PREDICTION_ERROR_SCHEMA, local_date=days[:-28], error_vdot=errors)
    )
    store = PlanStore(paths)
    for goal_id, now in (
        ("first-goal", NOW - timedelta(minutes=5)),
        ("second-goal", NOW),
        ("third-goal", NOW + timedelta(days=9)),
    ):
        store.propose(_draft(goal_id), CONTEXT, now=now)
        store.accept(goal_id)
    app = create_app(paths)
    app.dependency_overrides[local_today] = lambda: written + timedelta(days=20)
    with TestClient(app, base_url="http://localhost") as client:
        body = client.get("/api/plans/second-goal/odds", params={"version": 1}).json()
    assert [p["local_date"] for p in body["points"]] == [
        (written + timedelta(days=n)).isoformat() for n in range(9)
    ]


def test_a_goals_odds_need_a_goal_a_version_and_a_history(paths: Paths, client: TestClient) -> None:
    _two_versions(paths)
    assert client.get("/api/plans/nope/odds", params={"version": 1}).status_code == 404
    assert client.get(f"/api/plans/{GOAL}/odds", params={"version": 9}).status_code == 404
    body = client.get(f"/api/plans/{GOAL}/odds", params={"version": 2}).json()
    assert body["points"] == [] and body["races"] is None
