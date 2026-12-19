"""The ``Host`` check ``create_app`` puts in front of every route.

A page on another domain that rebinds its name to 127.0.0.1 reaches the
server as its own origin, with no CORS preflight, and its requests carry its
own name in ``Host``. These tests send such requests and check the server
refuses them before a route reads the store or writes the athlete log, and
that the names a browser on this machine reaches it by still work.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from activity_analysis import athlete_log
from activity_analysis.api.main import create_app
from activity_analysis.cli import app as cli_app
from activity_analysis.config import Paths
from activity_analysis.store.writer import read_activities


@contextmanager
def _client(paths: Paths, origin: str, bind: str = "127.0.0.1") -> Iterator[TestClient]:
    with TestClient(create_app(paths, host=bind), base_url=origin) as client:
        yield client


def _first_run(paths: Paths) -> str:
    return str(read_activities(paths).sort_values("start_time_utc")["activity_id"].iloc[0])


@pytest.mark.parametrize("host", ["attacker.example", "attacker.example:8000", "[::2]:8000"])
def test_a_request_naming_another_host_is_refused_and_writes_nothing(
    ingested_store: Paths, host: str
):
    run = _first_run(ingested_store)
    named = {"host": host}
    with _client(ingested_store, "http://localhost") as client:
        written = client.put(f"/api/activities/{run}/effort", json={"rpe": 7}, headers=named)
        removed = client.delete(f"/api/activities/{run}/effort", headers=named)
        read = client.get("/api/activities", headers=named)

    assert (written.status_code, removed.status_code, read.status_code) == (400, 400, 400)
    assert not ingested_store.athlete_log.exists()


@pytest.mark.parametrize(
    "host", ["localhost", "localhost:5180", "127.0.0.1:8000", "LOCALHOST:8000", "[::1]:8000"]
)
def test_the_loopback_names_reach_the_writes(ingested_store: Paths, host: str):
    run = _first_run(ingested_store)
    with _client(ingested_store, "http://localhost") as client:
        response = client.put(
            f"/api/activities/{run}/effort", json={"rpe": 6}, headers={"host": host}
        )
    assert response.status_code == 200
    stored = athlete_log.served(ingested_store).effort_for(run)
    assert stored is not None and stored.rpe == 6


def test_a_bind_beyond_loopback_is_reached_by_its_own_address(ingested_store: Paths):
    run = _first_run(ingested_store)
    with _client(ingested_store, "http://192.168.1.5:8000", bind="192.168.1.5") as client:
        assert client.put(f"/api/activities/{run}/effort", json={"rpe": 5}).status_code == 200
    with _client(ingested_store, "http://localhost:8000", bind="192.168.1.5") as client:
        assert client.get("/api/efforts").status_code == 200
    with _client(ingested_store, "http://attacker.example", bind="192.168.1.5") as client:
        assert client.get("/api/efforts").status_code == 400


@pytest.mark.parametrize("bind", ["0.0.0.0", "::"])
def test_a_wildcard_bind_is_reached_by_any_name(ingested_store: Paths, bind: str):
    with _client(ingested_store, "http://192.168.1.5:8000", bind=bind) as client:
        assert client.get("/api/efforts").status_code == 200


def test_serve_checks_the_host_it_was_told_to_bind(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    import uvicorn

    served: list[object] = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **kwargs: served.append(app))
    result = CliRunner().invoke(
        cli_app, ["serve", "--host", "192.168.1.5", "--root", str(tmp_path / "store")]
    )
    assert result.exit_code == 0, result.stdout

    with TestClient(served[0], base_url="http://192.168.1.5:8000") as client:  # type: ignore[arg-type]
        assert client.get("/api/efforts").status_code == 200
    with TestClient(served[0], base_url="http://attacker.example") as client:  # type: ignore[arg-type]
        assert client.get("/api/efforts").status_code == 400
