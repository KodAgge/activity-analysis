"""Request-scoped access to the store."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, date, datetime
from typing import Annotated

import duckdb
from fastapi import Depends, Request

from activity_analysis.api.live import LiveStore, Snapshot
from activity_analysis.config import Paths


def get_snapshot(request: Request) -> Snapshot:
    """The store as of this request, the same for every dependency of it.

    FastAPI resolves a dependency once per request, so a request's cursor and
    its paths come from one snapshot even if a recompute publishes between
    resolving them.
    """
    store: LiveStore = request.app.state.store
    return store.snapshot()


SnapshotDep = Annotated[Snapshot, Depends(get_snapshot)]


def get_cursor(snapshot: SnapshotDep) -> Iterator[duckdb.DuckDBPyConnection]:
    """A cursor over the connection of this request's snapshot.

    Cursors from a single connection share its catalog and run concurrently,
    which is what FastAPI's threadpool needs for synchronous endpoints.
    Reconnecting per request would instead rebuild every view over files that
    did not change, which costs far more than the queries behind these
    endpoints do. The connection is rebuilt only when a recompute publishes a
    new derived generation; see "Connection model" in ``docs/reference/api.md``.
    """
    cur = snapshot.con.cursor()
    try:
        yield cur
    finally:
        cur.close()


def get_paths(snapshot: SnapshotDep) -> Paths:
    """The store's paths, pinned to this request's derived generation."""
    return snapshot.paths


def local_today() -> date:
    """The server's local calendar date.

    The server runs on the athlete's machine, so its clock is the athlete's.
    A dependency rather than a call, so a test can stand on any day.
    """
    return datetime.now(tz=UTC).astimezone().date()


CursorDep = Annotated[duckdb.DuckDBPyConnection, Depends(get_cursor)]
PathsDep = Annotated[Paths, Depends(get_paths)]
TodayDep = Annotated[date, Depends(local_today)]
