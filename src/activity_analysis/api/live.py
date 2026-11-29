"""The server's view of the store, rebuilt when a recompute publishes.

One DuckDB connection serves every request through a cursor, because building
the views costs far more than the queries behind most endpoints. The views
are lazy over the files of one derived generation, so the connection is right
until ``recompute`` publishes the next one. Each request therefore reads the
generation pointer first, a few microseconds, and only when it names a
different generation does it build a new connection over that one. See
"Connection model" in ``docs/reference/api.md`` for the measurements.

A canonical file that ``ingest`` rewrites is read in place by every
generation, so a request that lands during an ingest's own write phase can
still read one half written. Ingest writes the canonical files in seconds and
recomputes after, so the window is that write, not the recompute.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass

import duckdb

from activity_analysis.config import Paths
from activity_analysis.store.db import connect


@dataclass(frozen=True)
class Snapshot:
    """One generation of the store: paths pinned to it, and views over it."""

    paths: Paths
    con: duckdb.DuckDBPyConnection

    @property
    def generation(self) -> str | None:
        return self.paths.generation


class LiveStore:
    """The current ``Snapshot``, replaced when the pointer moves.

    A request keeps the snapshot it started with even if another request
    replaces it meanwhile: the old connection is not closed but dropped, so
    DuckDB closes it once the last cursor over it is gone, and the generation
    it reads is kept on disk until the next recompute after this one.
    """

    def __init__(self, paths: Paths) -> None:
        self._paths = paths
        self._lock = threading.Lock()
        self._current = self._open()

    def _open(self) -> Snapshot:
        pinned = self._paths.pinned()
        return Snapshot(paths=pinned, con=connect(pinned))

    def snapshot(self) -> Snapshot:
        """The snapshot of the generation the pointer names now."""
        current = self._current
        if self._paths.current_generation() == current.generation:
            return current
        with self._lock:
            # Another request may have rebuilt it while this one waited.
            if self._paths.current_generation() != self._current.generation:
                self._current = self._open()
            return self._current

    def close(self) -> None:
        self._current.con.close()
