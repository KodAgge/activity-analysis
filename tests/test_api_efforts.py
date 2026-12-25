"""``/api/efforts`` and ``/api/activities/{id}/effort``: run efforts read and written by the app.

The writes go through the functions ``log effort`` calls, so what the app
stores is what ``plan context`` reads; these tests read it back through
``athlete_log`` rather than through the API alone.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from activity_analysis import athlete_log
from activity_analysis.api.main import create_app
from activity_analysis.config import Paths
from activity_analysis.store.writer import read_activities


@pytest.fixture
def client(ingested_store: Paths) -> Iterator[TestClient]:
    with TestClient(create_app(ingested_store), base_url="http://localhost") as test_client:
        yield test_client


def _first_run(paths: Paths) -> str:
    stored = read_activities(paths).sort_values("start_time_utc")
    return str(stored["activity_id"].iloc[0])


def test_no_log_is_no_efforts(empty_api_client: TestClient):
    response = empty_api_client.get("/api/efforts")
    assert response.status_code == 200
    assert response.json() == {"items": []}


def test_an_effort_set_in_the_app_is_the_one_the_log_holds(client: TestClient, ingested_store):
    run = _first_run(ingested_store)
    response = client.put(f"/api/activities/{run}/effort", json={"rpe": 7, "note": "  heavy legs "})

    assert response.status_code == 200
    body = response.json()
    assert body["activity_id"] == run
    assert body["rpe"] == 7
    assert body["note"] == "heavy legs"
    assert datetime.fromisoformat(body["recorded_at"]).utcoffset() is not None
    stored = athlete_log.served(ingested_store).effort_for(run)
    assert stored is not None
    assert (stored.rpe, stored.note) == (7, "heavy legs")
    assert client.get("/api/efforts").json()["items"] == [body]


def test_setting_again_replaces_the_effort_and_a_blank_note_is_none(
    client: TestClient, ingested_store
):
    run = _first_run(ingested_store)
    client.put(f"/api/activities/{run}/effort", json={"rpe": 7, "note": "heavy legs"})
    response = client.put(f"/api/activities/{run}/effort", json={"rpe": 4, "note": "   "})

    assert response.status_code == 200
    log = athlete_log.served(ingested_store)
    assert [(e.activity_id, e.rpe, e.note) for e in log.efforts] == [(run, 4, None)]


def test_a_run_not_in_the_store_is_404_and_nothing_is_written(client: TestClient, ingested_store):
    response = client.put("/api/activities/0000000000000000/effort", json={"rpe": 5})
    assert response.status_code == 404
    assert "0000000000000000" in response.json()["detail"]
    assert not ingested_store.athlete_log.exists()


@pytest.mark.parametrize(
    "body",
    [
        {"rpe": 0},
        {"rpe": 11},
        {"rpe": 6.5},
        {"note": "no rpe"},
        {"rpe": 5, "note": "x" * (athlete_log.MAX_EFFORT_NOTE_LENGTH + 1)},
        {"rpe": 5, "activity_id": "another"},
    ],
)
def test_an_invalid_effort_is_422_and_nothing_is_written(
    client: TestClient, ingested_store, body: dict[str, object]
):
    run = _first_run(ingested_store)
    response = client.put(f"/api/activities/{run}/effort", json=body)
    assert response.status_code == 422
    assert not ingested_store.athlete_log.exists()


def test_the_note_limit_is_checked_after_trimming(client: TestClient, ingested_store):
    """The check ``log effort --note`` meets, in ``athlete_log.set_effort``, not a second one."""
    run = _first_run(ingested_store)
    padded = "  " + "x" * athlete_log.MAX_EFFORT_NOTE_LENGTH + "  "
    assert client.put(f"/api/activities/{run}/effort", json={"rpe": 5, "note": padded}).is_success


def test_removing_an_effort_forgets_it_and_a_second_remove_is_404(
    client: TestClient, ingested_store
):
    run = _first_run(ingested_store)
    client.put(f"/api/activities/{run}/effort", json={"rpe": 6})

    removed = client.delete(f"/api/activities/{run}/effort")
    assert removed.status_code == 204
    assert removed.content == b""
    assert client.get("/api/efforts").json() == {"items": []}
    assert athlete_log.served(ingested_store).effort_for(run) is None

    again = client.delete(f"/api/activities/{run}/effort")
    assert again.status_code == 404
    assert "has no effort logged" in again.json()["detail"]


def test_an_effort_naming_a_run_no_longer_stored_can_still_be_removed(
    client: TestClient, ingested_store
):
    """As ``log effort ID --clear`` takes it, since ``log list`` asks to clear exactly these."""
    athlete_id = athlete_log.served_athlete(ingested_store)
    athlete_log.log_effort(
        ingested_store,
        athlete_id,
        activity_id="gone",
        rpe=3,
        note=None,
        now=datetime.fromisoformat("2026-12-01T18:00:00+00:00"),
    )
    assert client.delete("/api/activities/gone/effort").status_code == 204
    assert athlete_log.served(ingested_store).efforts == []


def test_an_unreadable_log_is_503_on_every_route_and_is_left_alone(
    client: TestClient, ingested_store
):
    run = _first_run(ingested_store)
    ingested_store.athlete_log.write_text("{")

    assert client.get("/api/efforts").status_code == 503
    put = client.put(f"/api/activities/{run}/effort", json={"rpe": 5})
    assert put.status_code == 503
    assert "athlete_log.json" in put.json()["detail"]
    assert client.delete(f"/api/activities/{run}/effort").status_code == 503
    assert ingested_store.athlete_log.read_text() == "{"


def test_the_effort_and_lane_routes_are_the_only_ones_that_write(empty_api_client: TestClient):
    """``docs/reference/api.md`` names exactly these as the routes that write."""
    paths = empty_api_client.get("/openapi.json").json()["paths"]
    writing = {
        (method.upper(), path)
        for path, operations in paths.items()
        for method in operations
        if method != "get"
    }
    assert writing == {
        ("PUT", "/api/activities/{activity_id}/effort"),
        ("DELETE", "/api/activities/{activity_id}/effort"),
        ("PUT", "/api/activities/{activity_id}/track-lanes"),
        ("DELETE", "/api/activities/{activity_id}/track-lanes"),
    }
