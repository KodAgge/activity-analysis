"""Find ingestible files in an unpacked export archive, or recognise a file by its bytes."""

from __future__ import annotations

import hashlib
import zlib
from dataclasses import dataclass
from pathlib import Path

from activity_analysis.ingest.compression import GZIP_MAGIC

#: Suffix to format, checked after stripping a trailing ".gz".
SUPPORTED_SUFFIXES = {".fit": "fit", ".gpx": "gpx"}

#: Activity formats that exports contain but no reader handles yet. A real
#: Strava export holds a couple of TCX runs, and a silent skip would lose
#: them, so they are counted and reported instead.
UNSUPPORTED_SUFFIXES = {".tcx"}

_CHUNK = 1024 * 1024

#: The formats a reader handles.
ACTIVITY_FORMATS = frozenset(SUPPORTED_SUFFIXES.values())

#: The first four bytes of a zip file's first local file header.
ZIP_MAGIC = b"PK\x03\x04"
#: How much of a file :func:`sniff_head` is given. A GPX file names its root
#: element within its first few hundred bytes.
SNIFF_BYTES = 4096


@dataclass(frozen=True)
class SourceFile:
    path: Path
    fmt: str


def sha256_file(path: Path) -> str:
    """SHA-256 of a file's bytes, read in chunks."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def _activity_suffix(path: Path) -> str | None:
    """The format suffix of an activity file, ignoring any ``.gz`` wrapper."""
    name = path.name
    # WSL writes Windows alternate data streams as sibling files.
    if ":Zone.Identifier" in name or name.startswith("."):
        return None
    stem = Path(name[:-3]) if name.lower().endswith(".gz") else Path(name)
    return stem.suffix.lower()


def is_unsupported(path: Path) -> bool:
    """Whether ``path`` names an activity file in a format no reader handles yet."""
    return _activity_suffix(path) in UNSUPPORTED_SUFFIXES


def _classify(path: Path) -> str | None:
    suffix = _activity_suffix(path)
    if suffix is None:
        return None
    return SUPPORTED_SUFFIXES.get(suffix)


def sniff_head(head: bytes) -> str | None:
    """What a file holds, from its first bytes: ``fit``, ``gpx``, ``zip``, or None.

    Used for single runs, whose names say little: Strava's "Export Original"
    keeps whatever name the upload had, and a browser renames a download that
    collides with an earlier one. A gzipped file is recognised by what its
    first bytes decompress to.

    A FIT file says ``.FIT`` at bytes 8 to 11 of its header, and a GPX file
    names its root element ``gpx``.
    """
    if head.startswith(ZIP_MAGIC):
        return "zip"
    if head.startswith(GZIP_MAGIC):
        try:
            head = zlib.decompressobj(zlib.MAX_WBITS | 16).decompress(head, SNIFF_BYTES)
        except zlib.error:
            return None
    if head[8:12] == b".FIT":
        return "fit"
    if b"<gpx" in head:
        return "gpx"
    return None


def sniff_format(path: Path) -> str | None:
    """What the file at ``path`` holds, see :func:`sniff_head`; None if it cannot be read."""
    try:
        with path.open("rb") as handle:
            return sniff_head(handle.read(SNIFF_BYTES))
    except OSError:
        return None


def _files_under(root: Path) -> list[Path]:
    if not root.is_dir():
        return []
    return [path for path in sorted(root.rglob("*")) if path.is_file()]


def discover(root: Path) -> list[SourceFile]:
    """Every ingestible file under ``root``, sorted by path.

    A file's format is read from its suffix, which every export names
    faithfully. Single runs are told by their bytes instead, see
    :func:`sniff_head`.

    Not hashed here: ingest hashes each file as it reaches it, so that the
    progress it reports covers the hashing. A Garmin export holds tens of
    thousands of FIT files, and on a re-run hashing them is all the work.
    """
    found: list[SourceFile] = []
    for path in _files_under(root):
        fmt = _classify(path)
        if fmt is not None:
            found.append(SourceFile(path=path, fmt=fmt))
    return found


def find_unsupported(root: Path) -> list[Path]:
    """Activity files under ``root`` in a format no reader handles yet."""
    return [path for path in _files_under(root) if is_unsupported(path)]
