"""The athlete's own log: niggles, injuries, and how hard each run felt.

Written by ``activity-analysis log`` into ``data/athlete_log.json``, which the
``/training-plan`` skill fills at each revision, by the planning chat's log
tools (``planner/tools.py``), and a run's effort also by the app, through
``PUT`` and ``DELETE /api/activities/{id}/effort``. Read as a
file by ``plan context``, ``GET /api/athlete-log`` and ``GET /api/efforts``,
never through DuckDB.

It sits beside the canonical layer, as ``data/athlete.json`` and
``data/plans/`` do, rather than in it: every canonical table can be read
again from the files under ``data/raw/``, and an athlete's report cannot. No
``ingest``, ``pull`` or ``recompute`` writes the file, and ``recompute`` does
not read it, so it survives all three and an entry needs no rebuild to show.

One JSON object keyed by athlete id, each value holding two lists:

- ``entries``, body entries: one observation of one body site on one local
  date, with a status of ``niggle``, ``injury`` or ``resolved`` and a
  severity from 0 to 10. An episode is a site's entries up to its
  ``resolved`` one; nothing here groups them, and nothing here reads the log
  to say what to do, which is the skill's to judge.
- ``efforts``, the perceived effort of a run, RPE from 1 to 10, at most one
  per activity.

The models are the one definition: the CLI writes through them, the readers
parse with them and the API serves them. Every write goes through ``update``,
which the CLI and the API share, so a change made in the app and one made by
``log`` are stored the same way. The log is health data: it stays in
the store and the plan snapshot never carries it.
"""

from __future__ import annotations

import os
import tempfile
import threading
from collections.abc import Callable
from datetime import date, datetime
from pathlib import Path
from typing import Literal, Self

import pyarrow.parquet as pq
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    model_validator,
)

from activity_analysis.config import DEFAULT_ATHLETE_ID, Paths

EntryStatus = Literal["niggle", "injury", "resolved"]

#: The severity scale's anchors, as ``log`` prints them in its help and the
#: skill asks with them. A scale the athlete reads the same way every week is
#: what lets two entries months apart be compared.
SEVERITY_ANCHORS = (
    "0 none, 1-3 noticed but running unchanged, 4-6 changed or shortened a run, 7-10 cannot run"
)

#: ``<local date>-<n>``: readable, and unique among the entries stored.
ENTRY_ID_PATTERN = r"^\d{4}-\d{2}-\d{2}-[1-9]\d*$"

#: The longest site name accepted, such as "right achilles insertion".
MAX_SITE_LENGTH = 60

#: The earliest date an entry may carry; a typo such as 1026 for 2026 is refused.
EARLIEST_DATE = date(1900, 1, 1)

#: The longest note an effort may carry: a short line in the athlete's words,
#: which the app's note field and ``log effort --note`` both write. Checked
#: when an effort is set, not when the file is read, so a longer note stored
#: before the limit still reads.
MAX_EFFORT_NOTE_LENGTH = 500


class AthleteLogError(ValueError):
    """An entry that cannot be stored, or a log file that cannot be read; the message says which."""


class AthleteLogUnreadable(AthleteLogError):
    """The log file exists but cannot be read or does not validate.

    Apart from the other errors, which refuse one change, because the API
    answers it as a broken store, 503, rather than as a refused request.
    """


def normalise_site(value: str) -> str:
    """A site as it is stored: trimmed, lowercased, inner whitespace collapsed.

    So "Left  Calf" and "left calf" are one site, which an episode needs.
    """
    site = " ".join(value.split()).lower()
    if not site:
        raise AthleteLogError("a site is needed, such as 'left calf'")
    if len(site) > MAX_SITE_LENGTH:
        raise AthleteLogError(f"a site is at most {MAX_SITE_LENGTH} characters, not {len(site)}")
    return site


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BodyEntry(_Strict):
    """One observation of one body site on one local date."""

    id: str = Field(pattern=ENTRY_ID_PATTERN)
    date: date
    site: str = Field(min_length=1, max_length=MAX_SITE_LENGTH)
    status: EntryStatus
    severity: int = Field(ge=0, le=10)
    note: str | None = None
    recorded_at: AwareDatetime

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if self.site != " ".join(self.site.split()).lower():
            raise ValueError(f"site {self.site!r} is not trimmed and lowercase")
        if not self.id.startswith(self.date.isoformat() + "-"):
            raise ValueError(f"entry id {self.id} does not start with its date {self.date}")
        if self.status == "resolved" and self.severity != 0:
            raise ValueError("a resolved entry has severity 0")
        return self


class RunEffort(_Strict):
    """How hard one run felt, RPE 1 to 10."""

    activity_id: str = Field(min_length=1)
    rpe: int = Field(ge=1, le=10)
    note: str | None = None
    recorded_at: AwareDatetime


class AthleteLog(_Strict):
    """One athlete's log. Entries are kept oldest first; efforts in the order logged."""

    entries: list[BodyEntry] = []
    efforts: list[RunEffort] = []

    @model_validator(mode="after")
    def _unique(self) -> Self:
        ids = [e.id for e in self.entries]
        if len(ids) != len(set(ids)):
            raise ValueError("two entries share an id")
        runs = [e.activity_id for e in self.efforts]
        if len(runs) != len(set(runs)):
            raise ValueError("two efforts name the same activity")
        return self

    def effort_for(self, activity_id: str) -> RunEffort | None:
        return next((e for e in self.efforts if e.activity_id == activity_id), None)


_FILE = TypeAdapter(dict[str, AthleteLog])


def _entry_key(entry: BodyEntry) -> tuple[date, int]:
    return entry.date, int(entry.id.rsplit("-", 1)[1])


def read_all(paths: Paths) -> dict[str, AthleteLog]:
    """Every athlete's log; an empty mapping when the file does not exist.

    A file edited by hand into something ``log`` would refuse is an error
    naming the file, never entries quietly dropped.
    """
    path = paths.athlete_log
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeDecodeError) as error:
        raise AthleteLogUnreadable(f"{path} cannot be read: {error}") from error
    try:
        return _FILE.validate_json(text)
    except ValidationError as error:
        raise AthleteLogUnreadable(f"{path} does not validate: {error}") from error


def read(paths: Paths, athlete_id: str) -> AthleteLog:
    return read_all(paths).get(athlete_id, AthleteLog())


def served_athlete(paths: Paths) -> str:
    """The athlete this application serves, whose log every reader shows and ``log`` writes.

    The default athlete when the stored activities or the log hold it, else
    the first of their athletes by id, as ``queries.athlete`` picks, so a
    store ingested under another athlete id, as the demo store is, is
    written and shown as one log. The default athlete on an empty store.
    """
    held = set(read_all(paths))
    if paths.activities_parquet.exists():
        column = pq.read_table(paths.activities_parquet, columns=["athlete_id"]).column(0)
        held.update(a for a in column.unique().to_pylist() if a is not None)
    if not held or DEFAULT_ATHLETE_ID in held:
        return DEFAULT_ATHLETE_ID
    return min(held)


def served(paths: Paths) -> AthleteLog:
    """The log the application shows: ``served_athlete``'s."""
    return read(paths, served_athlete(paths))


def write(paths: Paths, athlete_id: str, log: AthleteLog) -> None:
    """Store ``log`` for one athlete, replacing what was stored before.

    Written to a temporary file and renamed into place, so a reader never
    sees half a file. An athlete with an empty log is removed.
    """
    content = read_all(paths)
    if log.entries or log.efforts:
        content[athlete_id] = log
    else:
        content.pop(athlete_id, None)
    path = paths.athlete_log
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".athlete_log.", suffix=".json")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(_FILE.dump_json(content, indent=2, exclude_none=False))
            stream.write(b"\n")
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


#: Serialises ``update`` within one process. The server answers requests on
#: a thread pool, so two effort writes from the app could otherwise both read
#: the file before either writes it, and the second would drop the first's
#: change. A ``log`` command and the server are two processes this does not
#: cover; they would need to write within the same few milliseconds.
_UPDATE_LOCK = threading.Lock()


def update[T](
    paths: Paths, athlete_id: str, change: Callable[[AthleteLog], tuple[AthleteLog, T]]
) -> T:
    """Read one athlete's log, apply ``change`` and store what it returns.

    ``change`` returns the updated log and a value handed back to the caller,
    such as the entry it added. Every writer goes through here, the ``log``
    commands and the API's effort routes alike, so one change is one read and
    one write under one lock. A ``change`` that raises stores nothing.
    """
    with _UPDATE_LOCK:
        updated, result = change(read(paths, athlete_id))
        write(paths, athlete_id, updated)
    return result


def log_effort(
    paths: Paths, athlete_id: str, *, activity_id: str, rpe: int, note: str | None, now: datetime
) -> RunEffort:
    """Store how hard a run felt, replacing any effort it had, and return what was stored."""
    return update(
        paths,
        athlete_id,
        lambda log: set_effort(log, activity_id=activity_id, rpe=rpe, note=note, now=now),
    )


def forget_effort(paths: Paths, athlete_id: str, activity_id: str) -> None:
    """Remove a run's effort; an ``AthleteLogError`` when it has none."""
    update(paths, athlete_id, lambda log: (clear_effort(log, activity_id), None))


def validate_date(value: date, *, today: date) -> date:
    if not EARLIEST_DATE <= value <= today:
        raise AthleteLogError(
            f"the date must fall between {EARLIEST_DATE.isoformat()} and today, "
            f"not {value.isoformat()}"
        )
    return value


def _clean_note(note: str | None) -> str | None:
    if note is None:
        return None
    stripped = note.strip()
    return stripped or None


def add_entry(
    log: AthleteLog,
    *,
    on: date,
    site: str,
    status: EntryStatus,
    severity: int,
    note: str | None,
    now: datetime,
) -> tuple[AthleteLog, BodyEntry]:
    """``log`` with one more body entry, and that entry.

    Its id is its date and one more than the highest counter among that
    date's stored entries, so ids stay unique without reading anything but
    the log; removing a date's highest entry frees its id for the next.
    """
    if status == "resolved" and severity != 0:
        raise AthleteLogError("a resolved entry has severity 0")
    if not 0 <= severity <= 10:
        raise AthleteLogError(f"severity runs from 0 to 10, not {severity}")
    prefix = on.isoformat() + "-"
    used = [int(e.id[len(prefix) :]) for e in log.entries if e.id.startswith(prefix)]
    entry = BodyEntry(
        id=f"{prefix}{max(used, default=0) + 1}",
        date=on,
        site=normalise_site(site),
        status=status,
        severity=severity,
        note=_clean_note(note),
        recorded_at=now,
    )
    entries = sorted([*log.entries, entry], key=_entry_key)
    return log.model_copy(update={"entries": entries}), entry


def remove_entry(log: AthleteLog, entry_id: str) -> AthleteLog:
    if not any(e.id == entry_id for e in log.entries):
        known = ", ".join(e.id for e in log.entries) or "none"
        raise AthleteLogError(f"no entry {entry_id}; entries: {known}")
    return log.model_copy(update={"entries": [e for e in log.entries if e.id != entry_id]})


def set_effort(
    log: AthleteLog, *, activity_id: str, rpe: int, note: str | None, now: datetime
) -> tuple[AthleteLog, RunEffort]:
    """``log`` with the run's effort set, replacing any it had, and that effort."""
    if not 1 <= rpe <= 10:
        raise AthleteLogError(f"RPE runs from 1 to 10, not {rpe}")
    cleaned = _clean_note(note)
    if cleaned is not None and len(cleaned) > MAX_EFFORT_NOTE_LENGTH:
        raise AthleteLogError(
            f"a note is at most {MAX_EFFORT_NOTE_LENGTH} characters, not {len(cleaned)}"
        )
    effort = RunEffort(activity_id=activity_id, rpe=rpe, note=cleaned, recorded_at=now)
    efforts = [effort if e.activity_id == activity_id else e for e in log.efforts]
    if log.effort_for(activity_id) is None:
        efforts.append(effort)
    return log.model_copy(update={"efforts": efforts}), effort


def clear_effort(log: AthleteLog, activity_id: str) -> AthleteLog:
    if log.effort_for(activity_id) is None:
        raise AthleteLogError(f"run {activity_id} has no effort logged")
    return log.model_copy(
        update={"efforts": [e for e in log.efforts if e.activity_id != activity_id]}
    )
