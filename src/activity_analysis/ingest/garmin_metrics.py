"""Garmin's own VO2max history, from a Garmin Connect export.

The export keeps it in ``DI_CONNECT/DI-Connect-Metrics/MetricsMaxMetData_*.json``,
one file per roughly 100-day range, each a JSON array with one row per update.
Only running rows are kept. ``vo2MaxValue`` is the whole number the watch
shows; ``maxMet`` is the same estimate in METs, unrounded, and times 3.5 it
rounds to ``vo2MaxValue`` on every running row of the 2026-10-04 export. See
``docs/reference/math/vo2max.md``, "Against Garmin's own".
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd

from activity_analysis.models import VO2MAX_SOURCE_API, VO2MAX_SOURCE_EXPORT

#: Where a Garmin export keeps its metric histories.
METRICS_DIR = Path("DI_CONNECT") / "DI-Connect-Metrics"

#: Where ``pull`` keeps the Personal API's VO2max responses, under the store's
#: ``raw/garmin_api/``.
API_VO2MAX_DIR = Path("vo2max")

#: Oxygen uptake of one MET, ml/kg/min.
ML_PER_KG_MIN_PER_MET = 3.5

_RUNNING = "RUNNING"
_COLUMNS = [
    "athlete_id",
    "calendar_date",
    "vo2max",
    "vo2max_reported",
    "device_id",
    "updated_at",
    "source_file_sha256",
    "source",
]


def find_max_met_files(root: Path) -> list[Path]:
    """Every VO2max history file of the Garmin export unpacked at ``root``."""
    return sorted((root / METRICS_DIR).glob("MetricsMaxMetData_*.json"))


def read_max_met(path: Path, *, athlete_id: str, source_file_sha256: str) -> pd.DataFrame:
    """One row per running day, the day's last update, VO2max in ml/kg/min.

    A running row with no ``maxMet`` has no value to store and is dropped.
    ``updateTimestamp`` states no zone, so it is kept naive and used only to
    order one day's updates.
    """
    rows = json.loads(path.read_text())
    if not isinstance(rows, list):
        raise ValueError(f"{path.name}: expected a JSON array of rows, got {type(rows).__name__}")
    kept = [
        {
            "athlete_id": athlete_id,
            "calendar_date": pd.Timestamp(row["calendarDate"]).date(),
            "vo2max": float(row["maxMet"]) * ML_PER_KG_MIN_PER_MET,
            "vo2max_reported": int(row["vo2MaxValue"]),
            "device_id": str(row["deviceId"]),
            "updated_at": pd.Timestamp(row["updateTimestamp"]),
            "source_file_sha256": source_file_sha256,
            "source": VO2MAX_SOURCE_EXPORT,
        }
        for row in rows
        if row.get("sport") == _RUNNING and row.get("maxMet") is not None
    ]
    frame = pd.DataFrame(kept, columns=_COLUMNS)
    if frame.empty:
        return frame
    frame = frame.sort_values("updated_at", kind="stable")
    frame = frame.drop_duplicates("calendar_date", keep="last")
    return frame.sort_values("calendar_date").reset_index(drop=True)


def find_api_max_met_files(root: Path) -> list[Path]:
    """Every VO2max response ``pull`` kept under ``root``, the store's ``raw/garmin_api/``."""
    return sorted((root / API_VO2MAX_DIR).glob("*.json"))


def read_api_max_met(
    path: Path, *, athlete_id: str, source_file_sha256: str, pulled_at: datetime
) -> pd.DataFrame:
    """One row per running day of a Personal API VO2max response.

    The API answers ``/metrics-service/metrics/maxmet/daily/<from>/<to>`` with
    a JSON array whose rows hold a ``generic`` object: ``vo2MaxPreciseValue``
    rounded to 0.1, and the whole ``vo2MaxValue`` the watch shows. It names no
    device and no update time, so ``device_id`` is null and ``updated_at`` is
    ``pulled_at``, as a naive UTC time like the export's.
    """
    rows = json.loads(path.read_bytes() or b"[]")
    if not isinstance(rows, list):
        raise ValueError(f"{path.name}: expected a JSON array of rows, got {type(rows).__name__}")
    updated_at = pd.Timestamp(pulled_at.astimezone(UTC).replace(tzinfo=None))
    kept = [
        {
            "athlete_id": athlete_id,
            "calendar_date": pd.Timestamp(generic["calendarDate"]).date(),
            "vo2max": float(generic["vo2MaxPreciseValue"]),
            "vo2max_reported": int(generic["vo2MaxValue"]),
            "device_id": None,
            "updated_at": updated_at,
            "source_file_sha256": source_file_sha256,
            "source": VO2MAX_SOURCE_API,
        }
        for row in rows
        if isinstance(generic := (row or {}).get("generic"), dict)
        and generic.get("sport") == _RUNNING
        and generic.get("vo2MaxPreciseValue") is not None
    ]
    frame = pd.DataFrame(kept, columns=_COLUMNS)
    if frame.empty:
        return frame
    frame = frame.drop_duplicates("calendar_date", keep="last")
    return frame.sort_values("calendar_date").reset_index(drop=True)
