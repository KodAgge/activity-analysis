"""Keep single runs downloaded on their own in the store, each under its content hash.

An export is unpacked under ``data/raw/``, so the store holds the files every
row was read from and ``ingest --force`` can read them again after an upgrade.
Single runs are kept the same way, under ``data/raw/single_runs/``, so a run
whose download was deleted from a Downloads folder can still be re-read.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from activity_analysis.ingest.archive import (
    UNPACK_ERRORS,
    detect_archive_kind,
    extract_activity_files,
    zipped_export_kind,
)
from activity_analysis.ingest.discover import (
    ACTIVITY_FORMATS,
    SourceFile,
    is_unsupported,
    sha256_file,
    sniff_format,
)

#: How much of a download's SHA-256 names the directory it is kept in.
_KEY_LENGTH = 16

#: Why an export found among single runs is not read: read as single runs,
#: its files would be stored as ``fit`` rather than as the export's own.
EXPORT_REFUSAL = "an export, so not read as single runs: ingest it on its own"


@dataclass
class Staged:
    """What :func:`stage` kept, and what it met but did not keep."""

    #: The kept copies, to ingest.
    files: list[SourceFile] = field(default_factory=list)
    #: Exports and zips that were not read, each with the reason.
    unread: list[tuple[Path, str]] = field(default_factory=list)
    #: Activity files in a format no reader handles, a zip's as ``zip / member``.
    unsupported: list[Path] = field(default_factory=list)


def stage(source: Path, kept: Path) -> Staged:
    """Keep each run in ``source`` under ``kept``, and say what was not kept.

    ``source`` is a file, or a folder searched through. Every file in it is
    told by its bytes, so a renamed download is read the same: a FIT or GPX,
    gzipped or not, is copied to ``kept/<hash>/<its name>``, and a zip's FIT
    and GPX files are unpacked into ``kept/<hash>/``, where ``<hash>`` begins
    the download's SHA-256. The same download lands in the same place again,
    and two downloads sharing a name, as Strava's default activity names do,
    are both kept. A file already under ``kept`` is read where it is.

    An export inside ``source``, unpacked or zipped, is not read, and neither
    is a zip that cannot be unpacked: each is returned with the reason. An
    activity file in a format no reader handles, on its own or in a zip that
    is read, is returned too; one inside an export that is not read is not.
    """
    staged = Staged()
    files = [source] if source.is_file() else _files_outside_exports(source, staged.unread)
    for path in files:
        if is_unsupported(path):
            staged.unsupported.append(path)
            continue
        fmt = sniff_format(path)
        if fmt in ACTIVITY_FORMATS:
            staged.files.append(SourceFile(path=_keep(path, kept), fmt=fmt))
        elif fmt == "zip":
            try:
                if zipped_export_kind(path) is not None:
                    staged.unread.append((path, EXPORT_REFUSAL))
                    continue
                unpacked, unsupported = extract_activity_files(path, kept / _key(path))
            except UNPACK_ERRORS as exc:
                reason = f"cannot unpack, so its activities were not read: {exc}"
                staged.unread.append((path, reason))
                continue
            staged.files.extend(unpacked)
            staged.unsupported.extend(unsupported)
    return staged


def _files_outside_exports(folder: Path, unread: list[tuple[Path, str]]) -> list[Path]:
    """Every file under ``folder``, sorted, but none under a directory with an export's layout."""
    files: list[Path] = []
    for directory, subdirectories, names in os.walk(folder):
        here = Path(directory)
        exports = {name for name in subdirectories if detect_archive_kind(here / name)}
        unread.extend((here / name, EXPORT_REFUSAL) for name in sorted(exports))
        subdirectories[:] = [name for name in subdirectories if name not in exports]
        files.extend(here / name for name in names if (here / name).is_file())
    return sorted(files)


def _key(path: Path) -> str:
    return sha256_file(path)[:_KEY_LENGTH]


def _keep(path: Path, kept: Path) -> Path:
    if path.resolve().is_relative_to(kept.resolve()):
        return path
    target = kept / _key(path) / path.name
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)
    return target
