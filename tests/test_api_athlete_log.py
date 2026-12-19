"""``GET /api/athlete-log``: the athlete's body entries, read from the file on every request."""

from __future__ import annotations

from datetime import UTC, date, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from activity_analysis import athlete_log
from activity_analysis.api.main import create_app
from activity_analysis.config import DEFAULT_ATHLETE_ID, Paths

NOW = datetime(2026, 12, 4, 19, 0, tzinfo=UTC)


def _write(paths: Paths, *days: str) -> None:
    log = athlete_log.AthleteLog()
    for day in days:
        log, _ = athlete_log.add_entry(
            log,
            on=date.fromisoformat(day),
            site="left calf",
            status="niggle",
            severity=3,
            note="tight",
            now=NOW,
        )
    log, _ = athlete_log.set_effort(log, activity_id="a", rpe=6, note=None, now=NOW)
    athlete_log.write(paths, DEFAULT_ATHLETE_ID, log)


def test_no_log_is_no_entries(empty_api_client: TestClient):
    response = empty_api_client.get("/api/athlete-log")
    assert response.status_code == 200
    assert response.json() == {"entries": []}


def test_entries_are_served_as_stored_within_inclusive_dates(tmp_path: Path):
    paths = Paths(root=tmp_path)
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        # Written after the server started: an entry shows without a recompute or restart.
        _write(paths, "2026-11-01", "2026-11-10", "2026-11-20")
        everything = client.get("/api/athlete-log").json()
        window = client.get("/api/athlete-log?from=2026-11-10&to=2026-11-20").json()

    assert [e["id"] for e in everything["entries"]] == [
        "2026-11-01-1",
        "2026-11-10-1",
        "2026-11-20-1",
    ]
    assert everything["entries"][0] == {
        "id": "2026-11-01-1",
        "date": "2026-11-01",
        "site": "left calf",
        "status": "niggle",
        "severity": 3,
        "note": "tight",
        "recorded_at": "2026-12-04T19:00:00Z",
    }
    assert "efforts" not in everything
    assert [e["date"] for e in window["entries"]] == ["2026-11-10", "2026-11-20"]


def test_an_unreadable_log_is_503_naming_the_file(tmp_path: Path):
    paths = Paths(root=tmp_path)
    paths.data.mkdir()
    paths.athlete_log.write_text("{")
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        response = client.get("/api/athlete-log")
    assert response.status_code == 503
    assert "athlete_log.json" in response.json()["detail"]
