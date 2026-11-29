"""The Garmin Personal API client, against canned responses: no test touches the network."""

from __future__ import annotations

import io
import json
import urllib.request
import zipfile
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

from activity_analysis.ingest.garmin_api import (
    BASE_URL,
    TOKEN_PATH,
    GarminApiError,
    GarminClient,
    NoFitFile,
    read_key,
)

FIT_HEADER = b"\x0e\x10\x00\x00\x00\x00\x00\x00.FIT\x00\x00"


class FakeFetch:
    """Replays ``(status, body)`` pairs in order and records every request."""

    def __init__(self, *responses: tuple[int, bytes]) -> None:
        self.responses = list(responses)
        self.requests: list[urllib.request.Request] = []

    def __call__(self, request: urllib.request.Request) -> tuple[int, bytes]:
        self.requests.append(request)
        return self.responses.pop(0)


def _query(request: urllib.request.Request) -> dict[str, list[str]]:
    return parse_qs(urlsplit(request.full_url).query)


def _client(*responses: tuple[int, bytes], sleeps: list[float] | None = None):
    fetch = FakeFetch((200, b"t"), *responses)
    recorded = sleeps if sleeps is not None else []
    client = GarminClient.connect("k", fetch=fetch, sleep=recorded.append)
    return client, fetch


def test_read_key_prefers_env_and_strips(tmp_path: Path) -> None:
    key_file = tmp_path / "key.txt"
    key_file.write_text("from-file\n")
    assert read_key({"GARMIN_PERSONAL_API_KEY": " k \n"}, key_file) == "k"
    assert read_key({}, key_file) == "from-file"


def test_read_key_missing_names_both_places(tmp_path: Path) -> None:
    with pytest.raises(GarminApiError) as caught:
        read_key({}, tmp_path / "key.txt")
    assert "GARMIN_PERSONAL_API_KEY" in str(caught.value)
    assert "key.txt" in str(caught.value)


def test_read_key_blank_file_counts_as_missing(tmp_path: Path) -> None:
    key_file = tmp_path / "key.txt"
    key_file.write_text("  \n")
    with pytest.raises(GarminApiError):
        read_key({}, key_file)


@pytest.mark.parametrize("token_body", [b"t", b'{"access_token": "t"}'])
def test_connect_sends_api_key_then_bearer(token_body: bytes) -> None:
    fetch = FakeFetch((200, token_body), (200, b"[]"))
    client = GarminClient.connect("k", fetch=fetch, sleep=lambda _: None)
    client.list_activities(date(2026, 11, 24))
    token, listing = fetch.requests
    assert token.get_method() == "POST"
    assert token.full_url == BASE_URL + TOKEN_PATH
    assert token.get_header("Authorization") == "ApiKey k"
    assert listing.get_header("Authorization") == "Bearer t"


def test_connect_failure_hides_key() -> None:
    fetch = FakeFetch((401, b'{"message": "bad key"}'))
    with pytest.raises(GarminApiError) as caught:
        GarminClient.connect("secret-key-value", fetch=fetch, sleep=lambda _: None)
    assert caught.value.status == 401
    assert "secret-key-value" not in str(caught.value)


def test_list_activities_pages_until_short_page() -> None:
    page = [{"activityId": n} for n in range(100)]
    client, fetch = _client(
        (200, json.dumps(page).encode()),
        (200, json.dumps(page).encode()),
        (200, json.dumps(page[:3]).encode()),
    )
    rows = client.list_activities(date(2026, 11, 24))
    assert len(rows) == 203
    listings = fetch.requests[1:]
    assert [_query(r)["start"] for r in listings] == [["0"], ["100"], ["200"]]
    assert all(_query(r)["startDate"] == ["2026-11-24"] for r in listings)
    assert all(_query(r)["limit"] == ["100"] for r in listings)


def test_download_fit_unzips() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("x_ACTIVITY.fit", FIT_HEADER + b"zipped")
    client, fetch = _client((200, buffer.getvalue()), (200, FIT_HEADER + b"bare"))
    assert client.download_fit(42) == FIT_HEADER + b"zipped"
    assert client.download_fit(43) == FIT_HEADER + b"bare"
    assert fetch.requests[1].full_url == BASE_URL + "/download-service/files/activity/42"


def test_download_fit_failure_raises_with_status() -> None:
    client, _ = _client((500, b"oops"))
    with pytest.raises(GarminApiError) as caught:
        client.download_fit(42)
    assert caught.value.status == 500


def test_429_waits_retry_in_seconds_capped() -> None:
    sleeps: list[float] = []
    client, _ = _client((429, b'{"retryInSeconds": 900}'), (200, b"[]"), sleeps=sleeps)
    assert client.list_activities(date(2026, 11, 24)) == []
    assert sleeps == [301]


def test_429_without_a_wait_sleeps_thirty() -> None:
    sleeps: list[float] = []
    client, _ = _client((429, b""), (200, b"[]"), sleeps=sleeps)
    client.list_activities(date(2026, 11, 24))
    assert sleeps == [31]


def test_six_429s_in_a_row_give_up() -> None:
    client, _ = _client(*[(429, b'{"retryInSeconds": 1}')] * 6)
    with pytest.raises(GarminApiError) as caught:
        client.list_activities(date(2026, 11, 24))
    assert caught.value.status == 429


def test_max_met_returns_body_and_empty_on_204() -> None:
    client, fetch = _client((200, b'[{"generic": {}}]'), (204, b""))
    assert client.max_met(date(2026, 11, 1), date(2026, 11, 29)) == b'[{"generic": {}}]'
    assert client.max_met(date(2026, 11, 1), date(2026, 11, 29)) == b"[]"
    request = fetch.requests[1]
    assert urlsplit(request.full_url).path == (
        "/metrics-service/metrics/maxmet/daily/2026-11-01/2026-11-29"
    )
    assert _query(request)["sport"] == ["RUNNING"]


def test_network_failure_raises_garmin_api_error(monkeypatch: pytest.MonkeyPatch) -> None:
    import urllib.error

    from activity_analysis.ingest import garmin_api

    def offline(*_args: object, **_kwargs: object) -> None:
        raise urllib.error.URLError("no route to host")

    monkeypatch.setattr(garmin_api.urllib.request, "urlopen", offline)
    with pytest.raises(GarminApiError) as caught:
        GarminClient.connect("secret-key-value", sleep=lambda _: None)
    assert caught.value.status is None
    assert "secret-key-value" not in str(caught.value)


def test_a_dropped_connection_mid_body_raises_garmin_api_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import http.client

    from activity_analysis.ingest import garmin_api

    def dropped(*_args: object, **_kwargs: object) -> None:
        raise http.client.IncompleteRead(b"partial")

    monkeypatch.setattr(garmin_api.urllib.request, "urlopen", dropped)
    with pytest.raises(GarminApiError):
        GarminClient.connect("k", sleep=lambda _: None)


def test_a_truncated_zip_raises_garmin_api_error() -> None:
    client, _ = _client((200, b"PK\x03\x04truncated"))
    with pytest.raises(GarminApiError):
        client.download_fit(42)


def test_a_body_that_is_not_a_fit_raises_garmin_api_error() -> None:
    client, _ = _client((200, b"<html>maintenance</html>"))
    with pytest.raises(GarminApiError) as caught:
        client.download_fit(42)
    assert not isinstance(caught.value, NoFitFile)


def test_a_zip_without_a_fit_raises_no_fit_file() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("x.gpx", "<gpx/>")
    client, _ = _client((200, buffer.getvalue()))
    with pytest.raises(NoFitFile):
        client.download_fit(42)


@pytest.mark.parametrize("key", ["secret\nkey-value", "secret key-value", "secret\x00key-value"])
def test_read_key_refuses_a_key_that_cannot_be_a_header(tmp_path: Path, key: str) -> None:
    key_file = tmp_path / "key.txt"
    key_file.write_text(key + "\n")
    for env, path in (({"GARMIN_PERSONAL_API_KEY": key}, tmp_path / "none.txt"), ({}, key_file)):
        with pytest.raises(GarminApiError) as caught:
            read_key(env, path)
        assert "secret" not in str(caught.value)
        assert "key-value" not in str(caught.value)


def test_an_unsendable_header_raises_without_the_key(monkeypatch: pytest.MonkeyPatch) -> None:
    import http.client

    def no_network(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("the request reached the network")

    monkeypatch.setattr(http.client.HTTPSConnection, "connect", no_network)
    with pytest.raises(GarminApiError) as caught:
        GarminClient.connect("secret\nkey-value", sleep=lambda _: None)
    assert "secret" not in str(caught.value)
    assert "key-value" not in str(caught.value)
    assert caught.value.__suppress_context__


@pytest.mark.parametrize(
    "token_body",
    [
        b"{secret-body",
        b'{"token": "t"}',
        b'{"access_token": 5}',
        b'{"access_token": " "}',
        b"\xff{",
    ],
)
def test_a_token_response_without_a_token_raises(token_body: bytes) -> None:
    fetch = FakeFetch((200, token_body))
    with pytest.raises(GarminApiError) as caught:
        GarminClient.connect("secret-key-value", fetch=fetch, sleep=lambda _: None)
    assert "secret-key-value" not in str(caught.value)
    assert "secret-body" not in str(caught.value)


def test_an_activity_list_that_is_not_json_raises_garmin_api_error() -> None:
    client, _ = _client((200, b"<html>maintenance</html>"))
    with pytest.raises(GarminApiError):
        client.list_activities(date(2026, 11, 24))


@pytest.mark.parametrize("body", [b"<html>maintenance</html>", b'{"error": "busy"}'])
def test_a_max_met_response_that_is_not_an_array_raises(body: bytes) -> None:
    client, _ = _client((200, body))
    with pytest.raises(GarminApiError):
        client.max_met(date(2026, 11, 1), date(2026, 11, 29))
