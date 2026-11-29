"""Ingesting ``data/raw/garmin_api/``, which ``pull`` fills from the Personal API.

The API's FIT is byte-identical to the export's copy, so a pulled file takes
the export's source, ``garmin_fit``. Its VO2max responses go into
``device_vo2max`` beside the export's, which win on a day both hold.
"""

from __future__ import annotations

import json
import os
import shutil
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd
import pytest

from activity_analysis.config import Paths
from activity_analysis.ingest.archive import GARMIN, GARMIN_API
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.store.writer import read_activities, read_device_vo2max


def _api_vo2max(day: str, precise: float, *, sport: str = "RUNNING") -> dict[str, object]:
    return {
        "generic": {
            "calendarDate": day,
            "vo2MaxPreciseValue": precise,
            "vo2MaxValue": float(round(precise)),
            "sport": sport,
            "subSport": "GENERIC",
        },
        "cycling": None,
    }


@pytest.fixture
def pulled(tmp_path: Path, reference_fit: Path) -> Paths:
    paths = Paths(root=tmp_path)
    paths.garmin_api.mkdir(parents=True)
    shutil.copy(reference_fit, paths.garmin_api / "123.fit")
    vo2max = paths.garmin_api / "vo2max"
    vo2max.mkdir()
    (vo2max / "2026-08-01_2026-08-31.json").write_text(
        json.dumps([_api_vo2max("2026-08-28", 50.1)])
    )
    return paths


def test_pulled_fit_is_garmin_fit(pulled: Paths) -> None:
    result = ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    assert result.ingested == 1
    assert read_activities(pulled)["source"].tolist() == ["garmin_fit"]


def test_pulled_vo2max_is_merged(pulled: Paths) -> None:
    result = ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    assert result.vo2max_files == 1
    (row,) = read_device_vo2max(pulled).to_dict("records")
    assert row["vo2max"] == 50.1
    assert row["vo2max_reported"] == 50
    assert row["source"] == "garmin_api"
    assert pd.isna(row["device_id"])


def test_non_running_vo2max_rows_are_dropped(pulled: Paths) -> None:
    (pulled.garmin_api / "vo2max" / "2026-08-01_2026-08-31.json").write_text(
        json.dumps(
            [_api_vo2max("2026-08-27", 40.0, sport="CYCLING"), _api_vo2max("2026-08-28", 50.1)]
        )
    )
    ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    assert read_device_vo2max(pulled)["vo2max"].tolist() == [50.1]


def test_empty_vo2max_file_merges_nothing(pulled: Paths) -> None:
    (pulled.garmin_api / "vo2max" / "2026-08-01_2026-08-31.json").write_text("[]")
    result = ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    assert result.vo2max_files == 1
    assert result.errors == []
    assert read_device_vo2max(pulled).empty


def test_second_ingest_reads_nothing(pulled: Paths) -> None:
    ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    again = ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    assert again.ingested == 0
    assert again.vo2max_files == 0
    assert again.skipped_already_processed == 2


def test_export_copy_after_pull_is_already_processed(
    pulled: Paths, tmp_path: Path, reference_fit: Path
) -> None:
    ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    export = tmp_path / "export"
    uploads = export / "DI_CONNECT" / "DI-Connect-Uploaded-Files"
    uploads.mkdir(parents=True)
    shutil.copy(reference_fit, uploads / "someone@example.com_1.fit")
    result = ingest(pulled, export, archive_kind=GARMIN)
    assert result.skipped_already_processed == 1
    assert len(read_activities(pulled)) == 1


def test_a_forced_reingest_keeps_the_later_pulls_value(pulled: Paths) -> None:
    vo2max = pulled.garmin_api / "vo2max"
    (vo2max / "2026-08-01_2026-08-31.json").unlink()
    early = vo2max / "2026-11-17_2026-11-20.json"
    early.write_text(json.dumps([_api_vo2max("2026-11-20", 49.0)]))
    final = vo2max / "2026-01-01_2026-11-29.json"
    final.write_text(json.dumps([_api_vo2max("2026-11-20", 50.1)]))
    pulled_on_20th = datetime(2026, 11, 20, 18, tzinfo=UTC).timestamp()
    pulled_on_29th = datetime(2026, 11, 29, 8, tzinfo=UTC).timestamp()
    os.utime(early, (pulled_on_20th, pulled_on_20th))
    os.utime(final, (pulled_on_29th, pulled_on_29th))

    ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API)
    ingest(pulled, pulled.garmin_api, archive_kind=GARMIN_API, force=True)
    (row,) = read_device_vo2max(pulled).to_dict("records")
    assert row["vo2max"] == 50.1
    assert row["updated_at"] == pd.Timestamp("2026-11-29 08:00")
