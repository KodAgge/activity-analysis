"""The athlete's sex and birth date, from a Garmin Connect export.

The export keeps the account's profile in
``DI_CONNECT/DI-Connect-User/user_profile.json``, one JSON object. Only
``gender`` and ``birthDate`` are read: the same object carries the account's
name and e-mail address, which nothing here needs and nothing stores.
``gender`` is ``MALE`` or ``FEMALE`` and ``birthDate`` an ISO date, as the
2026-10-04 and 2026-11-14 exports write them.
"""

from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path

import pandas as pd

from activity_analysis.models import ATHLETE_DETAILS_SCHEMA

#: Where a Garmin export keeps the account's own files.
USER_DIR = Path("DI_CONNECT") / "DI-Connect-User"

_SEXES = {"MALE": "male", "FEMALE": "female"}


def find_user_profile(root: Path) -> Path | None:
    """The user profile of the Garmin export unpacked at ``root``, if it has one."""
    path = root / USER_DIR / "user_profile.json"
    return path if path.is_file() else None


def read_user_profile(
    path: Path, *, athlete_id: str, source_file_sha256: str, ingested_at: datetime
) -> pd.DataFrame:
    """One row in ``ATHLETE_DETAILS_SCHEMA``, either value null when the file lacks it.

    A ``gender`` other than the two the age-grade tables are published for
    is stored as unknown, as is a ``birthDate`` that is not a date.
    """
    profile = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(profile, dict):
        raise ValueError(f"{path.name}: expected a JSON object, got {type(profile).__name__}")
    sex = _SEXES.get(str(profile.get("gender", "")).upper())
    birth_date: date | None = None
    raw_birth = profile.get("birthDate")
    if isinstance(raw_birth, str):
        try:
            birth_date = date.fromisoformat(raw_birth[:10])
        except ValueError:
            birth_date = None
    frame = pd.DataFrame(
        [
            {
                "athlete_id": athlete_id,
                "sex": sex,
                "birth_date": birth_date,
                "source_file_sha256": source_file_sha256,
                "ingested_at": pd.Timestamp(ingested_at),
            }
        ],
        columns=ATHLETE_DETAILS_SCHEMA.names,
    )
    return frame
