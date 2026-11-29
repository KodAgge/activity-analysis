"""Unpack an export, and tell a Strava export from a Garmin Connect one.

The kind decides the source each FIT file is labelled with, and through that
which copy of a run survives deduplication. Getting it wrong is silent: a
Garmin export labelled Strava ranks equal to the Strava copies already stored,
so not one of its files displaces them.
"""

from __future__ import annotations

import zipfile
import zlib
from pathlib import Path, PurePosixPath

from activity_analysis.ingest.discover import (
    ACTIVITY_FORMATS,
    SNIFF_BYTES,
    SourceFile,
    is_unsupported,
    sniff_head,
)
from activity_analysis.progress import SILENT, Progress

STRAVA = "strava"
GARMIN = "garmin"
#: Not an export: single runs downloaded on their own, a bare FIT or GPX, a
#: zip of them, or a folder holding such files.
SINGLE_RUNS = "single_runs"
#: Not an export either: what ``pull`` downloaded from the Garmin Personal
#: API into the store's ``raw/garmin_api/``, FIT files byte-identical to a
#: Garmin export's and the daily VO2max under ``vo2max/``.
GARMIN_API = "garmin_api"

#: Where a Garmin Connect export keeps the original activity files, in zips
#: that the export's own zip does not unpack. Garmin's export FAQ names both
#: directories, read 2026-10-16; an account's export may hold either.
GARMIN_UPLOADS = (
    Path("DI_CONNECT") / "DI-Connect-Uploaded-Files",
    Path("DI_CONNECT") / "DI-Connect-Fitness-Uploaded-Files",
)


class UnsafeArchiveError(ValueError):
    """A zip member whose path would be written outside the directory it is unpacked into."""


#: What unpacking a zip raises for an archive or a disk it cannot cope with:
#: not a zip, a member that would escape, a full disk or an unwritable
#: directory, a corrupt member, an unsupported method such as Deflate64, and
#: an encrypted member.
UNPACK_ERRORS: tuple[type[Exception], ...] = (
    zipfile.BadZipFile,
    UnsafeArchiveError,
    OSError,
    zlib.error,
    EOFError,
    NotImplementedError,
    RuntimeError,
)


def _extract(
    archive: zipfile.ZipFile,
    into: Path,
    progress: Progress,
    label: str,
    members: list[zipfile.ZipInfo] | None = None,
) -> list[Path]:
    """Unpack ``members``, by default all, into ``into``, refusing all if any would escape.

    Every member is checked before anything is written, so a refused archive
    leaves nothing behind. ``zipfile`` already drops ``..`` and leading slashes
    as it extracts, but silently, writing the file somewhere it was not named;
    an archive that tries this is not an export, so it is refused instead.
    Returns where each member was written.
    """
    if members is None:
        members = archive.infolist()
    base = into.resolve()
    for member in members:
        if not (base / member.filename).resolve().is_relative_to(base):
            raise UnsafeArchiveError(f"{member.filename} would be unpacked outside {into}")
    into.mkdir(parents=True, exist_ok=True)
    return [Path(archive.extract(member, into)) for member in progress.track(members, label)]


def extract_export(zipped: Path, into: Path, progress: Progress = SILENT) -> Path:
    """Unpack an export's zip into ``into`` and return the directory the export is in.

    That is ``into`` itself for the zips Strava and Garmin send, and the one
    folder inside it for a zip that holds one, see :func:`locate_export`.
    Unpacking again over an earlier unpack overwrites it with the same files,
    and the ingest ledger's content hashes make those a no-op.
    """
    with zipfile.ZipFile(zipped) as archive:
        found = locate_export(zipfile.Path(archive))
        _extract(archive, into, progress, "unpacking the export")
    return into / found[1] if found else into


def zipped_export_kind(zipped: Path) -> str | None:
    """``strava`` or ``garmin`` for an export's zip, read from its member names; None otherwise."""
    with zipfile.ZipFile(zipped) as archive:
        found = locate_export(zipfile.Path(archive))
    return found[0] if found else None


def extract_activity_files(zipped: Path, into: Path) -> tuple[list[SourceFile], list[Path]]:
    """Unpack the FIT and GPX files a zip holds, told by their bytes, into ``into``.

    Garmin Connect's "Export Original" of one run is a zip of its FIT file.
    Nothing else is unpacked, so an unrelated zip in a folder of downloads
    costs a read of each member's first bytes and leaves nothing behind.
    Returns the files unpacked, and the zip's activity files in a format no
    reader handles, as ``zipped / <member>``.
    """
    with zipfile.ZipFile(zipped) as archive:
        members: list[zipfile.ZipInfo] = []
        formats: list[str] = []
        unsupported: list[Path] = []
        for member in archive.infolist():
            if member.is_dir():
                continue
            if is_unsupported(Path(member.filename)):
                unsupported.append(zipped / member.filename)
                continue
            with archive.open(member) as handle:
                fmt = sniff_head(handle.read(SNIFF_BYTES))
            if fmt in ACTIVITY_FORMATS:
                members.append(member)
                formats.append(fmt)
        if not members:
            return [], unsupported
        written = _extract(archive, into, SILENT, f"unpacking {zipped.name}", members)
    files = [SourceFile(path=path, fmt=fmt) for path, fmt in zip(written, formats, strict=True)]
    return files, unsupported


def detect_archive_kind(root: Path | zipfile.Path) -> str | None:
    """``strava`` or ``garmin`` from the export's layout, or None if it is neither.

    A Strava export has its activity index, ``activities.csv``, at the top.
    A Garmin export has ``DI_CONNECT``, the Garmin Connect half of the dump.
    ``root`` is a directory, or a folder inside a zip that is not unpacked.
    """
    if (root / "activities.csv").is_file():
        return STRAVA
    if (root / "DI_CONNECT").is_dir():
        return GARMIN
    return None


def locate_export(top: Path | zipfile.Path) -> tuple[str, str] | None:
    """The kind of export at ``top`` and the folder under ``top`` it is in, or None.

    The folder is ``""`` for the zips Strava and Garmin send, which keep their
    layout at the top. A zip holding a single folder, which is what zipping an
    unpacked export again produces, has its export in that folder.
    """
    kind = detect_archive_kind(top)
    if kind is not None:
        return kind, ""
    entries = [entry for entry in top.iterdir() if entry.name != "__MACOSX"]
    if len(entries) == 1 and entries[0].is_dir():
        kind = detect_archive_kind(entries[0])
        if kind is not None:
            return kind, entries[0].name
    return None


def packed_garmin_uploads(root: Path) -> list[Path]:
    """The upload zips of a Garmin export that hold activities not yet unpacked.

    Unpacking the export leaves these zipped, so ingesting it then misses every
    activity inside them. A zip counts as unpacked once each FIT file it lists
    sits somewhere under its uploads directory, matched by file name, however
    it was unpacked. A zip that cannot be read is reported too, since its
    activities were not read either.
    """
    packed = []
    for directory in GARMIN_UPLOADS:
        if (root / directory).is_dir():
            packed.extend(_packed_in(root / directory))
    return packed


def _packed_in(uploads: Path) -> list[Path]:
    unpacked = {
        path.name for path in uploads.rglob("*") if path.is_file() and path.suffix.lower() == ".fit"
    }
    packed = []
    for zipped in sorted(uploads.glob("*.zip")):
        try:
            with zipfile.ZipFile(zipped) as archive:
                members = archive.namelist()
        except zipfile.BadZipFile:
            packed.append(zipped)
            continue
        fit_names = {
            PurePosixPath(member).name
            for member in members
            if PurePosixPath(member).suffix.lower() == ".fit"
        }
        if not fit_names <= unpacked:
            packed.append(zipped)
    return packed


def unpack_garmin_uploads(
    root: Path, progress: Progress = SILENT
) -> tuple[list[Path], list[tuple[Path, str]]]:
    """Unpack each upload zip :func:`packed_garmin_uploads` finds, beside itself.

    ``UploadedFiles_0-_Part1.zip`` is unpacked into ``UploadedFiles_0-_Part1/``,
    which is where unpacking it by hand puts it, so a zip unpacked either way
    is found unpacked next time and never unpacked twice. Returns the zips
    unpacked, and the ones that could not be read with the reason.
    """
    unpacked: list[Path] = []
    errors: list[tuple[Path, str]] = []
    for zipped in packed_garmin_uploads(root):
        try:
            with zipfile.ZipFile(zipped) as archive:
                _extract(archive, zipped.with_suffix(""), progress, f"unpacking {zipped.name}")
        except UNPACK_ERRORS as exc:
            errors.append((zipped, str(exc)))
            continue
        unpacked.append(zipped)
    return unpacked, errors
