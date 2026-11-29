"""Open an activity file whether or not it is gzipped, told from its bytes."""

from __future__ import annotations

import gzip
import io
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

#: The first two bytes of every gzip stream, RFC 1952 section 2.3.1.
GZIP_MAGIC = b"\x1f\x8b"


def is_gzipped(path: Path) -> bool:
    """Whether ``path`` holds a gzip stream, from its first two bytes rather than its name.

    Strava's export names its gzipped files ``.fit.gz``, but a file handed to
    ``ingest`` on its own may have been renamed by a browser or by hand.
    """
    with path.open("rb") as handle:
        return handle.read(len(GZIP_MAGIC)) == GZIP_MAGIC


@contextmanager
def open_maybe_gzipped(path: Path) -> Iterator[io.BufferedIOBase]:
    """Yield a binary stream of the file's contents, decompressing a gzipped file.

    fitdecode cannot open a gzipped path itself; handed one it raises
    FitHeaderError("not a FIT file @ 0"). It accepts a file object, so the
    decompression happens here.
    """
    if is_gzipped(path):
        with gzip.open(path, "rb") as handle:
            yield handle
    else:
        with path.open("rb") as handle:
            yield handle
