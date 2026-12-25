"""Generations of the derived layer: building one aside, publishing it, pruning.

``recompute`` never writes into the derived layer a reader is using. It
writes a whole new ``data/derived/<generation>/`` beside it, and only once
every table and grid is on disk does it replace ``data/derived/CURRENT`` to
name the new one. Replacing the pointer is a single rename, so a reader sees
either the previous generation or the next one, whole, and never a rebuild
half written. The pointer is also the generation marker the server compares on
each request to notice a rebuild; see "Connection model" in
``docs/reference/api.md``.

Writing in place was what this replaced, and it tore: polling the API during a
``recompute`` read a file mid-write often enough to answer 503 with
``too small to be a Parquet file``, and could pair a new table with an old
one.

The previous generation is kept when a new one is published, because a server
request that pinned it a moment earlier may still be reading it. Every older
one is pruned. A delete that fails, as it does on Windows for a file another
process holds open, is left for the next ``recompute`` to retry.

Two ``recompute`` runs at once on one store are not supported, as they never
were: the one that finishes first prunes the other's half-built generation,
which the other then recreates and publishes without the grids it had written
before the prune.
"""

from __future__ import annotations

import os
import secrets
import shutil
import time
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from dataclasses import replace
from datetime import UTC, datetime

from activity_analysis.config import (
    GENERATION_NAME,
    LEGACY_GENERATION,
    CorruptGenerationPointer,
    Paths,
)

#: How long publishing keeps retrying a pointer replacement Windows refuses
#: because a reader has the pointer open. A read holds it for microseconds.
_PUBLISH_ATTEMPTS = 50
_PUBLISH_RETRY_S = 0.1

#: The start of a generation's name.
_STAMP = "%Y%m%dT%H%M%SZ"

#: The legacy generation's grid directory, directly under ``data/derived/``.
_LEGACY_GRID_DIR = "streams_1hz"


def new_generation_name() -> str:
    """A generation directory name: when it was started, then a random suffix."""
    stamp = datetime.now(UTC).strftime(_STAMP)
    return f"{stamp}-{secrets.token_hex(4)}"


def generation_started(name: str) -> datetime:
    """When the recompute that built a generation started, to the second below."""
    return datetime.strptime(name.partition("-")[0], _STAMP).replace(tzinfo=UTC)


@contextmanager
def building_generation(paths: Paths) -> Iterator[Paths]:
    """Paths pinned to a new, empty generation, published when the block ends.

    Published only when the block returns. One that raises, including a
    ``KeyboardInterrupt``, leaves the pointer where it was and removes what it
    had written, so the store goes on serving the generation it had.

    A corrupt pointer names no generation to keep, so publishing replaces it
    and pruning keeps only the new one.
    """
    try:
        keep = {paths.current_generation()}
    except CorruptGenerationPointer:
        keep = set()
    name = new_generation_name()
    building = replace(paths, generation=name)
    building.derived_streams_dir.mkdir(parents=True)
    try:
        yield building
    except BaseException:
        shutil.rmtree(building.derived, ignore_errors=True)
        raise
    publish(paths, name)
    prune(paths, keep={name, *keep})


def publish(paths: Paths, generation: str) -> None:
    """Point readers at ``generation``, in one rename.

    The new pointer is written whole beside the old one and then renamed over
    it, so no reader can read a partial name. Windows refuses the rename while
    a reader holds the pointer open, which lasts microseconds, so it is
    retried rather than failed.
    """
    if not GENERATION_NAME.match(generation):
        raise ValueError(f"not a generation name: {generation!r}")
    pointer = paths.generation_pointer
    staged = pointer.with_name(f"{pointer.name}.{generation}.tmp")
    with staged.open("w", encoding="ascii") as handle:
        handle.write(generation + "\n")
        handle.flush()
        os.fsync(handle.fileno())
    for attempt in range(_PUBLISH_ATTEMPTS):
        try:
            os.replace(staged, pointer)
            return
        except PermissionError:
            if attempt == _PUBLISH_ATTEMPTS - 1:
                raise
            time.sleep(_PUBLISH_RETRY_S)


def prune(paths: Paths, keep: set[str]) -> None:
    """Delete every generation not in ``keep``, tolerating a delete that fails.

    The legacy generation, a pre-generation store's files directly under
    ``data/derived/``, is pruned like any other once it is not kept. A staged
    pointer left by a publish that crashed goes too.
    """
    root = paths.derived_root
    if not root.is_dir():
        return
    for entry in root.iterdir():
        if entry.is_dir() and GENERATION_NAME.match(entry.name) and entry.name not in keep:
            shutil.rmtree(entry, ignore_errors=True)
        elif entry.is_file() and entry.name.startswith(f"{paths.generation_pointer.name}."):
            entry.unlink(missing_ok=True)
    if LEGACY_GENERATION not in keep:
        for table in root.glob("*.parquet"):
            with suppress(OSError):
                table.unlink()
        shutil.rmtree(root / _LEGACY_GRID_DIR, ignore_errors=True)
