"""A running server serves each recompute from the first request after it.

The server holds one DuckDB connection whose views are lazy over the files of
one derived generation. Each request compares the generation pointer, and a
new one rebuilds the views. Before that, three things went wrong with a server
left running across an ``ingest`` or a ``recompute``, each reproduced here:

- started on an empty store, it served no activities after the first ingest,
  because every view was built over no file;
- a column missing from a stored file at startup stayed null after the
  recompute that wrote it;
- a request during a recompute could read a file half written, a 503, or a
  new table beside an old one.

The last test drives the real ``serve`` and the real ``ingest`` and
``recompute`` commands as processes, the way the reproduction did.
"""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast

import pyarrow.parquet as pq
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from activity_analysis.analysis import pipeline
from activity_analysis.analysis.pipeline import recompute
from activity_analysis.api.live import LiveStore, Snapshot
from activity_analysis.api.main import create_app
from activity_analysis.config import Paths
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.store.generations import building_generation, new_generation_name, publish


def _total(client: TestClient) -> int:
    body = client.get("/api/activities").json()
    return int(body["total"])


def _ingest(paths: Paths, fixtures: list[Path], dump: Path) -> None:
    dump.mkdir(exist_ok=True)
    for fixture in fixtures:
        shutil.copy(fixture, dump / fixture.name)
    ingest(paths, dump)


def test_a_server_started_on_an_empty_store_serves_the_first_ingest(
    tmp_path: Path, all_fit_fixtures: list[Path]
) -> None:
    paths = Paths(root=tmp_path / "store")
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        assert _total(client) == 0
        _ingest(paths, all_fit_fixtures, tmp_path / "dump")
        recompute(paths)
        assert _total(client) == len(all_fit_fixtures)
        assert client.get("/api/health").json()["counts"]["streams_1hz"] > 0


def test_a_column_a_recompute_writes_is_served_without_a_restart(
    ingested_store: Paths,
) -> None:
    """A file missing a column at startup no longer fixes the view's projection."""
    table = pq.read_table(ingested_store.activity_metrics_parquet)
    pq.write_table(table.drop(["days_since_previous_run"]), ingested_store.activity_metrics_parquet)
    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        before = [
            run["days_since_previous_run"]
            for run in client.get("/api/distributions").json()["runs"]
        ]
        assert before and all(gap is None for gap in before)
        recompute(ingested_store)
        after = [
            run["days_since_previous_run"]
            for run in client.get("/api/distributions").json()["runs"]
        ]
        assert any(gap is not None for gap in after)


def test_a_rebuild_is_not_served_until_it_is_published(
    tmp_path: Path, all_fit_fixtures: list[Path]
) -> None:
    """Every table of the next generation is on disk, and still the old one is served."""
    paths = Paths(root=tmp_path / "store")
    _ingest(paths, all_fit_fixtures[:4], tmp_path / "dump")
    recompute(paths)
    _ingest(paths, all_fit_fixtures[4:], tmp_path / "dump")
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        served = client.get("/api/health").json()["counts"]
        with building_generation(paths) as building:
            pipeline._rebuild(building, pipeline.SILENT)
            assert building.activity_metrics_parquet.is_file()
            during = client.get("/api/health").json()["counts"]
            assert during["activity_metrics"] == served["activity_metrics"] == 4
        published = client.get("/api/health").json()["counts"]
        assert published["activity_metrics"] == 5


def test_a_request_holds_one_generation_for_its_paths_and_cursor(
    api_client: TestClient, ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A publish between a request's snapshot and its reads does not split it.

    Every snapshot is followed at once by publishing an empty generation, so a
    dependency that resolved the store again, or followed the pointer on its
    own, would read the empty one: the stream endpoint would find no grid, and
    health would count no rows or name the empty directory.
    """
    activity_id = api_client.get("/api/activities").json()["items"][0]["activity_id"]
    served = ingested_store.current_generation()
    empty = new_generation_name()
    (ingested_store.generation_path(empty) / "streams_1hz").mkdir(parents=True)

    store: LiveStore = cast(FastAPI, api_client.app).state.store
    take = store.snapshot
    taken: list[Snapshot] = []

    def snapshot_then_publish() -> Snapshot:
        snapshot = take()
        taken.append(snapshot)
        publish(ingested_store, empty)
        return snapshot

    monkeypatch.setattr(store, "snapshot", snapshot_then_publish)

    response = api_client.get(f"/api/activities/{activity_id}/streams")
    assert response.status_code == 200
    assert [snapshot.generation for snapshot in taken] == [served]

    publish(ingested_store, served)
    health = api_client.get("/api/health").json()
    assert [snapshot.generation for snapshot in taken] == [served, served]
    assert ingested_store.current_generation() == empty
    assert health["derived"] == str(ingested_store.generation_path(served))
    assert health["counts"]["streams_1hz"] > 0


def test_a_corrupt_pointer_is_a_503_naming_the_remedy(
    api_client: TestClient, ingested_store: Paths
) -> None:
    ingested_store.generation_pointer.write_text("not-a-generation\n", encoding="ascii")
    response = api_client.get("/api/activities")
    assert response.status_code == 503
    assert "recompute" in response.json()["detail"]
    recompute(ingested_store)
    assert api_client.get("/api/activities").status_code == 200


# The end-to-end reproduction: real processes, a real port.


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def _cli(*args: str) -> list[str]:
    return [sys.executable, "-c", "from activity_analysis.cli import app; app()", *args]


def _get(port: int, path: str) -> Any:
    import json

    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=10) as response:
        return json.load(response)


@pytest.fixture
def served_store(tmp_path: Path) -> Iterator[tuple[Paths, int]]:
    """``activity-analysis serve`` over an empty store, as a separate process."""
    paths = Paths(root=tmp_path / "store")
    port = _free_port()
    log = (tmp_path / "serve.log").open("w")
    server = subprocess.Popen(
        _cli("serve", "--root", str(paths.root), "--port", str(port)),
        stdout=log,
        stderr=subprocess.STDOUT,
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
    )
    try:
        deadline = time.monotonic() + 60
        while True:
            try:
                _get(port, "/api/health")
                break
            except OSError:
                if server.poll() is not None or time.monotonic() > deadline:
                    log.close()
                    pytest.fail((tmp_path / "serve.log").read_text())
                time.sleep(0.2)
        yield paths, port
    finally:
        server.terminate()
        server.wait(timeout=30)
        log.close()


def test_serve_picks_up_ingest_and_recompute_without_a_restart(
    served_store: tuple[Paths, int], tmp_path: Path, all_fit_fixtures: list[Path]
) -> None:
    paths, port = served_store
    assert _get(port, "/api/activities")["total"] == 0

    first = tmp_path / "first"
    first.mkdir()
    for fixture in all_fit_fixtures[:4]:
        shutil.copy(fixture, first / fixture.name)
    subprocess.run(
        _cli("ingest", str(first), "--root", str(paths.root), "--archive-kind", "garmin"),
        check=True,
        capture_output=True,
    )
    assert _get(port, "/api/activities")["total"] == 4

    second = tmp_path / "second"
    second.mkdir()
    shutil.copy(all_fit_fixtures[4], second / all_fit_fixtures[4].name)
    subprocess.run(
        _cli("ingest", str(second), "--root", str(paths.root), "--archive-kind", "garmin"),
        check=True,
        capture_output=True,
    )
    assert _get(port, "/api/activities")["total"] == 5

    generation = paths.current_generation()
    subprocess.run(_cli("recompute", "--root", str(paths.root)), check=True, capture_output=True)
    assert paths.current_generation() != generation
    assert _get(port, "/api/health")["derived"] == str(paths.derived)
    assert _get(port, "/api/health")["counts"]["activity_metrics"] == 5
