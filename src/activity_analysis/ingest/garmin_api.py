"""A client for the Garmin Connect Personal API, which ``pull`` reads.

Garmin issues an athlete a Personal API key for their own data. The key is
exchanged for a short-lived bearer token at :data:`TOKEN_PATH`, and the token
then reads three endpoints:

- ``/activitylist-service/activities/search/activities``: the activity list,
  paged by ``start`` and ``limit``, from ``startDate`` on.
- ``/download-service/files/activity/<activityId>``: the activity's original
  file, a zip holding one FIT. A spike on 2026-11-28 found it byte-identical
  to the Garmin export's copy of the same activity, which is why a pulled
  file is stored as ``garmin_fit``.
- ``/metrics-service/metrics/maxmet/daily/<from>/<to>``: the running VO2max
  per day, read by ``garmin_metrics.read_api_max_met``.

Garmin's supplemental terms make the key personal and forbid disclosing it,
so it is read from the environment or a file outside the store and never
appears in an error message. Standard library only: the project takes no
HTTP dependency for four requests.
"""

from __future__ import annotations

import http.client
import io
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections.abc import Callable, Mapping
from datetime import date
from pathlib import Path
from typing import Any

BASE_URL = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
_ACTIVITIES_PATH = "/activitylist-service/activities/search/activities"
_DOWNLOAD_PATH = "/download-service/files/activity/{activity_id}"
_MAX_MET_PATH = "/metrics-service/metrics/maxmet/daily/{start}/{end}"

#: The environment variable read for the key before the key file.
KEY_ENV = "GARMIN_PERSONAL_API_KEY"

#: Activities asked for per page of the list.
PAGE_SIZE = 100

#: A 429 is retried this many times, each after the wait the body names.
MAX_RETRIES = 5
#: The wait when a 429's body names none, and the cap on any wait, seconds.
DEFAULT_RETRY_S = 30.0
MAX_RETRY_S = 300.0

_TIMEOUT_S = 60

#: Sends a request, returning the status and body of any HTTP response,
#: including an error one, so the client decides what a status means.
Fetch = Callable[[urllib.request.Request], tuple[int, bytes]]


class GarminApiError(Exception):
    """A request the Personal API refused or failed, with its HTTP status when there was one."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class NoFitFile(GarminApiError):
    """An activity whose original file is not a FIT, such as a GPX upload: skipped, not failed."""


def key_file() -> Path:
    """Where the key is read from when :data:`KEY_ENV` is unset."""
    return Path.home() / "garmin" / "key.txt"


def read_key(env: Mapping[str, str] = os.environ, path: Path | None = None) -> str:
    """The Personal API key: :data:`KEY_ENV` when set, else the key file.

    A key holding whitespace or a control character inside it is refused,
    without quoting it, since it cannot be sent as a header.
    """
    key = env.get(KEY_ENV, "").strip()
    where = KEY_ENV
    path = path if path is not None else key_file()
    if not key and path.is_file():
        key = path.read_text().strip()
        where = str(path)
    if not key:
        raise GarminApiError(f"no Garmin Personal API key: set {KEY_ENV} or put the key in {path}")
    if any(char.isspace() or not char.isprintable() for char in key):
        raise GarminApiError(
            f"the Garmin Personal API key in {where} holds whitespace or a control character: "
            "it must be the key alone, on one line"
        )
    return key


def urllib_fetch(request: urllib.request.Request) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(request, timeout=_TIMEOUT_S) as response:
            return int(response.status), bytes(response.read())
    except urllib.error.HTTPError as err:
        return err.code, err.read()
    except (OSError, http.client.HTTPException) as err:
        # OSError covers URLError, timeouts, refused connections and TLS
        # errors; HTTPException a connection dropped mid-body. The reason
        # names the host or the failure, never the request's headers.
        reason = getattr(err, "reason", None) or type(err).__name__
        raise GarminApiError(f"cannot reach Garmin: {reason}") from None
    except ValueError:
        raise GarminApiError("cannot send the request to Garmin: a header was invalid") from None


class GarminClient:
    """The token and the requests made with it."""

    def __init__(self, token: str, fetch: Fetch, sleep: Callable[[float], None]) -> None:
        self._token = token
        self._fetch = fetch
        self._sleep = sleep

    @classmethod
    def connect(
        cls,
        key: str,
        *,
        fetch: Fetch = urllib_fetch,
        sleep: Callable[[float], None] = time.sleep,
    ) -> GarminClient:
        """Exchange ``key`` for a token. A refusal raises with the status alone."""
        request = urllib.request.Request(
            BASE_URL + TOKEN_PATH,
            method="POST",
            headers={"Authorization": f"ApiKey {key}", "Accept": "*/*"},
        )
        status, body = _send(fetch, sleep, request)
        if status != 200:
            raise GarminApiError(f"the key was refused: HTTP {status}", status)
        token = _token(body)
        if not token:
            raise GarminApiError("the token response held no token", status)
        return cls(token, fetch, sleep)

    def list_activities(self, since: date) -> list[dict[str, Any]]:
        """Every activity Garmin lists from ``since`` on, newest first, all pages."""
        rows: list[dict[str, Any]] = []
        while True:
            body = self._get(
                _ACTIVITIES_PATH,
                {"start": len(rows), "limit": PAGE_SIZE, "startDate": since.isoformat()},
            )
            page = _json_array(body, "the activity list")
            rows.extend(page)
            if len(page) < PAGE_SIZE:
                return rows

    def download_fit(self, activity_id: int) -> bytes:
        """The activity's original FIT, taken out of the zip Garmin wraps it in.

        Raises :class:`NoFitFile` when the original is not a FIT, and
        :class:`GarminApiError` when the body is neither a zip nor a FIT, so a
        bad response is never kept as a ``.fit`` that every later pull skips.
        """
        body = self._get(_DOWNLOAD_PATH.format(activity_id=activity_id), accept="*/*")
        if body[:2] == b"PK":
            try:
                with zipfile.ZipFile(io.BytesIO(body)) as zf:
                    names = [name for name in zf.namelist() if name.lower().endswith(".fit")]
                    if not names:
                        raise NoFitFile(f"activity {activity_id}: its original file is not a FIT")
                    body = zf.read(names[0])
            except zipfile.BadZipFile:
                raise GarminApiError(
                    f"activity {activity_id}: the download is a broken zip"
                ) from None
        if body[8:12] != b".FIT":
            raise GarminApiError(f"activity {activity_id}: the download is not a FIT file")
        return body

    def max_met(self, start: date, end: date) -> bytes:
        """The running VO2max response for ``start`` through ``end``, ``[]`` when empty.

        Raises :class:`GarminApiError` unless the body is a JSON array, so a
        bad response is never kept as a file every later ingest fails on.
        """
        path = _MAX_MET_PATH.format(start=start.isoformat(), end=end.isoformat())
        body = self._get(path, {"sport": "RUNNING"}) or b"[]"
        _json_array(body, "the VO2max response")
        return body

    def _get(
        self,
        path: str,
        params: Mapping[str, object] | None = None,
        accept: str = "application/json",
    ) -> bytes:
        url = BASE_URL + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        request = urllib.request.Request(
            url, headers={"Authorization": f"Bearer {self._token}", "Accept": accept}
        )
        status, body = _send(self._fetch, self._sleep, request)
        if status == 204:
            return b""
        if status != 200:
            raise GarminApiError(f"GET {path}: HTTP {status}", status)
        return body


def _token(body: bytes) -> str:
    """The token a response holds, bare or as a JSON object's ``access_token``, else ``""``."""
    try:
        text = body.decode().strip()
        if not text.startswith("{"):
            return text
        parsed = json.loads(text)
    except ValueError:
        return ""
    token = parsed.get("access_token") if isinstance(parsed, dict) else None
    return token.strip() if isinstance(token, str) else ""


def _json_array(body: bytes, what: str) -> list[Any]:
    """``body`` parsed, an empty body as ``[]``; raises unless it is a JSON array."""
    try:
        parsed = json.loads(body or b"[]")
    except ValueError:
        parsed = None
    if not isinstance(parsed, list):
        raise GarminApiError(f"{what} was not a JSON array")
    return parsed


def _send(
    fetch: Fetch, sleep: Callable[[float], None], request: urllib.request.Request
) -> tuple[int, bytes]:
    """Send ``request``, waiting out a 429 as its body asks up to :data:`MAX_RETRIES` times."""
    for _ in range(MAX_RETRIES):
        status, body = fetch(request)
        if status != 429:
            return status, body
        sleep(_retry_wait(body) + 1)
    status, body = fetch(request)
    if status == 429:
        raise GarminApiError("rate limited by Garmin: try again later", status)
    return status, body


def _retry_wait(body: bytes) -> float:
    try:
        wait = float(json.loads(body)["retryInSeconds"])
    except (ValueError, KeyError, TypeError):
        wait = DEFAULT_RETRY_S
    return min(wait, MAX_RETRY_S)
