"""``pull`` end to end through the CLI, with a fake Personal API client.

The fake serves the committed reference FIT as every download and a fixed
VO2max response, so the real pipeline ingests what the command downloaded.
"""

from __future__ import annotations

import json
import urllib.request
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pandas as pd
import pytest
from typer.testing import CliRunner

from activity_analysis import cli
from activity_analysis.cli import app
from activity_analysis.config import Paths
from activity_analysis.ingest.garmin_api import TOKEN_PATH, GarminApiError, GarminClient, NoFitFile
from activity_analysis.store.writer import (
    read_activities,
    read_device_vo2max,
    upsert_activities,
)

runner = CliRunner()

VO2MAX = json.dumps(
    [
        {
            "generic": {
                "calendarDate": "2026-08-28",
                "vo2MaxPreciseValue": 50.1,
                "vo2MaxValue": 50.0,
                "sport": "RUNNING",
            },
            "cycling": None,
        }
    ]
).encode()


def _row(activity_id: int, **extra: Any) -> dict[str, Any]:
    return {
        "activityId": activity_id,
        "startTimeLocal": "2026-08-28 07:00:00",
        "activityType": {"typeKey": "running"},
        "manualActivity": False,
        **extra,
    }


class FakeClient:
    def __init__(self, rows: list[dict[str, Any]], fit: bytes, failing: set[int]) -> None:
        self.rows = rows
        self.fit = fit
        self.failing = failing
        self.without_fit: set[int] = set()
        self.since: list[date] = []
        self.max_met_calls: list[tuple[date, date]] = []
        self.downloads: list[int] = []

    def list_activities(self, since: date) -> list[dict[str, Any]]:
        self.since.append(since)
        return self.rows

    def download_fit(self, activity_id: int) -> bytes:
        self.downloads.append(activity_id)
        if activity_id in self.failing:
            raise GarminApiError(
                f"GET /download-service/files/activity/{activity_id}: HTTP 500", 500
            )
        if activity_id in self.without_fit:
            raise NoFitFile(f"activity {activity_id}: the download held no FIT file")
        return self.fit

    def max_met(self, start: date, end: date) -> bytes:
        self.max_met_calls.append((start, end))
        return VO2MAX


@pytest.fixture
def connect(monkeypatch: pytest.MonkeyPatch, reference_fit: Path):
    """Install a fake client; returns a function that sets its rows and failures."""
    monkeypatch.setenv("GARMIN_PERSONAL_API_KEY", "k")
    holder: dict[str, FakeClient] = {}

    def install(rows: list[dict[str, Any]], failing: frozenset[int] = frozenset()) -> FakeClient:
        client = FakeClient(rows, reference_fit.read_bytes(), set(failing))
        holder["client"] = client
        monkeypatch.setattr(cli, "_connect", lambda key: client)
        return client

    return install


def _pull(store: Path, *extra: str):
    return runner.invoke(app, ["pull", "--root", str(store), "--no-recompute", *extra])


def test_pull_ingests_and_reports(tmp_path: Path, connect) -> None:
    connect([_row(123)])
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 0, result.output
    paths = Paths(root=tmp_path)
    assert (paths.garmin_api / "123.fit").is_file()
    assert "from 2026-08-01" in result.output
    assert "listed 1, downloaded 1" in result.output
    assert "ingested 1" in result.output
    assert read_activities(paths)["source"].tolist() == ["garmin_fit"]
    assert list((paths.garmin_api / "vo2max").glob("*.json"))
    assert read_device_vo2max(paths)["vo2max"].tolist() == [50.1]


def test_pull_window_from_newest_garmin_fit(tmp_path: Path, connect) -> None:
    paths = Paths(root=tmp_path)
    stored = read_activities(paths).iloc[0:0].copy()
    stored.loc[0, ["activity_id", "athlete_id", "source"]] = ["x", "default", "garmin_fit"]
    stored.loc[0, "start_time_utc"] = pd.Timestamp("2025-03-05T06:00Z")
    stored.loc[1, ["activity_id", "athlete_id", "source"]] = ["y", "default", "fit"]
    stored.loc[1, "start_time_utc"] = pd.Timestamp("2025-03-07T07:00Z")
    upsert_activities(paths, stored)
    client = connect([])
    result = _pull(tmp_path)
    assert result.exit_code == 0, result.output
    assert client.since == [date(2025, 3, 2)]
    assert client.max_met_calls == [(date(2025, 3, 2), date.today())]


def test_pull_without_anchor_or_since_exits_1(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def never(key: str) -> None:
        raise AssertionError("connected")

    monkeypatch.setattr(cli, "_connect", never)
    monkeypatch.setenv("GARMIN_PERSONAL_API_KEY", "k")
    result = _pull(tmp_path)
    assert result.exit_code == 1
    assert "--since" in result.output


def test_pull_skips_downloaded_files(tmp_path: Path, connect) -> None:
    connect([_row(123)])
    _pull(tmp_path, "--since", "2026-08-01")
    client = connect([_row(123)])
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 0, result.output
    assert client.downloads == []
    assert "listed 1, downloaded 0" in result.output
    assert "ingested 0" in result.output


def test_pull_skips_manual_activity_without_failing(tmp_path: Path, connect) -> None:
    client = connect([_row(7, manualActivity=True), _row(8, isParent=True)])
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 0, result.output
    assert client.downloads == []


def test_pull_failed_download_exits_1_after_ingesting_the_rest(tmp_path: Path, connect) -> None:
    connect([_row(500), _row(123)], failing=frozenset({500}))
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 1
    assert "500" in result.output
    assert len(read_activities(Paths(root=tmp_path))) == 1
    assert not (Paths(root=tmp_path).garmin_api / "500.fit").exists()


def test_pull_token_failure_exits_1_without_traceback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refused(key: str) -> None:
        raise GarminApiError("the key was refused: HTTP 401", 401)

    monkeypatch.setattr(cli, "_connect", refused)
    monkeypatch.setenv("GARMIN_PERSONAL_API_KEY", "secret-key-value")
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 1
    assert "401" in result.output
    assert "renew" in result.output
    assert "secret-key-value" not in result.output
    assert isinstance(result.exception, SystemExit)


def test_pull_without_a_key_exits_1(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GARMIN_PERSONAL_API_KEY", raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 1
    assert "GARMIN_PERSONAL_API_KEY" in result.output


def test_pull_reports_activities_skipped_without_a_fit(tmp_path: Path, connect) -> None:
    client = connect([_row(7, manualActivity=True), _row(9), _row(123)])
    client.without_fit = {9}
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 0, result.output
    assert "listed 3, downloaded 1, skipped 2 with no FIT file" in result.output
    assert len(read_activities(Paths(root=tmp_path))) == 1


def _real_client(monkeypatch: pytest.MonkeyPatch, bodies: dict[str, bytes]) -> None:
    """Install the real client over a fetch that answers by path prefix, and the token first."""

    def fetch(request: urllib.request.Request) -> tuple[int, bytes]:
        path = urlsplit(request.full_url).path
        if path == TOKEN_PATH:
            return 200, b"t"
        return next((200, body) for prefix, body in bodies.items() if path.startswith(prefix))

    monkeypatch.setenv("GARMIN_PERSONAL_API_KEY", "k")
    monkeypatch.setattr(
        cli, "_connect", lambda key: GarminClient.connect(key, fetch=fetch, sleep=lambda _: None)
    )


def test_pull_keeps_no_vo2max_response_that_is_not_an_array(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _real_client(
        monkeypatch,
        {"/activitylist-service/": b"[]", "/metrics-service/": b"<html>maintenance</html>"},
    )
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 1
    assert "VO2max not downloaded" in result.output
    assert isinstance(result.exception, SystemExit)
    assert not list(Paths(root=tmp_path).garmin_api.rglob("*.json"))

    _real_client(monkeypatch, {"/activitylist-service/": b"[]", "/metrics-service/": VO2MAX})
    again = _pull(tmp_path, "--since", "2026-08-01")
    assert again.exit_code == 0, again.output
    assert read_device_vo2max(Paths(root=tmp_path))["vo2max"].tolist() == [50.1]


def test_pull_activity_list_that_is_not_json_exits_1_without_traceback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _real_client(monkeypatch, {"/activitylist-service/": b"<html>maintenance</html>"})
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 1
    assert "Cannot list Garmin activities" in result.output
    assert isinstance(result.exception, SystemExit)


def test_pull_with_a_two_line_key_exits_1_without_the_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("GARMIN_PERSONAL_API_KEY", "secret-key\nmy note")
    result = _pull(tmp_path, "--since", "2026-08-01")
    assert result.exit_code == 1
    assert "Cannot connect to Garmin" in result.output
    assert "secret-key" not in result.output
    assert isinstance(result.exception, SystemExit)
