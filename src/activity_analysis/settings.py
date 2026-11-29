"""The athlete's own settings: sex and birth date, which win over the files.

Written by ``activity-analysis athlete`` into ``data/athlete.json`` and read
by ``recompute``. It exists because the files are not always right or not
always there: a GPX or Strava export carries no birth date, a FIT file's
``user_profile`` can be absent, and an athlete may want the age-grade tables
of a sex other than the one an account was set up with.

One JSON object keyed by athlete id, each value holding whichever of ``sex``
and ``birth_date`` the athlete set:

    {"default": {"sex": "female", "birth_date": "1990-05-01"}}

The file is the store's own, like ``data/plans/``: no ingest writes it and
none overwrites it. The birth date is personal data and stays in it; the API
never serves the date, though the local server's dated age grades imply the
age on each effort's day, and the plan snapshot carries one age, the latest
Garmin VO2max reading's. See docs/reference/math/age-grading.md.
"""

from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from activity_analysis.config import Paths

#: The sexes the age-grade tables and the VO2max populations are published for.
SEXES = ("male", "female")

#: The earliest birth date accepted. A typo such as 1097 for 1997 is refused
#: rather than graded as a man of 929.
EARLIEST_BIRTH_DATE = date(1900, 1, 1)


class SettingsError(ValueError):
    """A setting that cannot be stored, or a settings file that cannot be read."""


@dataclass(frozen=True)
class AthleteSettings:
    """What the athlete set. A None is a value not set, which the files then supply."""

    sex: str | None = None
    birth_date: date | None = None


def validate_sex(value: str) -> str:
    sex = value.strip().lower()
    if sex not in SEXES:
        raise SettingsError(f"sex must be one of {', '.join(SEXES)}, not {value!r}")
    return sex


def validate_birth_date(value: str | date, *, today: date) -> date:
    if isinstance(value, date):
        birth_date = value
    else:
        try:
            birth_date = date.fromisoformat(value.strip())
        except ValueError as exc:
            raise SettingsError(f"birth date must be YYYY-MM-DD, not {value!r}") from exc
    if not EARLIEST_BIRTH_DATE <= birth_date <= today:
        raise SettingsError(
            f"birth date must fall between {EARLIEST_BIRTH_DATE.isoformat()} and today, "
            f"not {birth_date.isoformat()}"
        )
    return birth_date


def _load(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        content = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise SettingsError(f"{path} is not valid JSON: {exc}") from exc
    if not isinstance(content, dict):
        raise SettingsError(f"{path} must hold a JSON object keyed by athlete id")
    return content


def read_all(paths: Paths, *, today: date) -> dict[str, AthleteSettings]:
    """Every athlete's settings, validated as ``write`` would have.

    A file edited by hand into something ``write`` would refuse is an
    error rather than a value quietly dropped: the setting exists to win,
    and losing it silently would grade against the files instead.
    """
    settings: dict[str, AthleteSettings] = {}
    for athlete_id, raw in _load(paths.athlete_settings).items():
        if not isinstance(raw, dict):
            raise SettingsError(f"{paths.athlete_settings}: {athlete_id!r} must hold an object")
        unknown = set(raw) - {"sex", "birth_date"}
        if unknown:
            raise SettingsError(
                f"{paths.athlete_settings}: unknown setting(s) {', '.join(sorted(unknown))}"
            )
        sex = raw.get("sex")
        birth = raw.get("birth_date")
        settings[str(athlete_id)] = AthleteSettings(
            sex=None if sex is None else validate_sex(str(sex)),
            birth_date=None if birth is None else validate_birth_date(str(birth), today=today),
        )
    return settings


def read(paths: Paths, athlete_id: str, *, today: date) -> AthleteSettings:
    return read_all(paths, today=today).get(athlete_id, AthleteSettings())


def write(paths: Paths, athlete_id: str, settings: AthleteSettings) -> None:
    """Store ``settings`` for one athlete, replacing what was set before.

    Written to a temporary file and renamed into place, so a reader never
    sees half a file. An athlete with nothing set is removed rather than
    stored empty.
    """
    content = _load(paths.athlete_settings)
    entry: dict[str, str] = {}
    if settings.sex is not None:
        entry["sex"] = settings.sex
    if settings.birth_date is not None:
        entry["birth_date"] = settings.birth_date.isoformat()
    if entry:
        content[athlete_id] = entry
    else:
        content.pop(athlete_id, None)
    path = paths.athlete_settings
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".athlete.", suffix=".json")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            json.dump(content, stream, indent=2, sort_keys=True)
            stream.write("\n")
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
