"""Sex and birth date from a Garmin export's profile, and sex from FIT."""

from __future__ import annotations

import json
import shutil
from datetime import UTC, date, datetime
from pathlib import Path

import pandas as pd
import pyarrow as pa

from activity_analysis.config import Paths
from activity_analysis.ingest.garmin_profile import USER_DIR, find_user_profile, read_user_profile
from activity_analysis.ingest.ledger import load_ledger
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.models import PROFILE_OBSERVATION_SCHEMA
from activity_analysis.store.db import connect
from activity_analysis.store.writer import (
    read_athlete_details,
    read_profile_observations,
    upsert_profile_observations,
)

NOW = datetime(2026, 11, 28, tzinfo=UTC)


def _profile(root: Path, content: object) -> Path:
    target = root / USER_DIR / "user_profile.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(content) if not isinstance(content, str) else content)
    return root


#: The shape Garmin writes, with synthetic values. The name and address
#: fields are there to show they are not read.
PROFILE = {
    "userName": "someone",
    "firstName": "Some",
    "lastName": "One",
    "emailAddress": "someone@example.com",
    "gender": "FEMALE",
    "birthDate": "1990-05-01",
}


def test_the_profile_gives_sex_and_birth_date_and_nothing_else(tmp_path: Path):
    path = find_user_profile(_profile(tmp_path, PROFILE))
    assert path is not None
    frame = read_user_profile(path, athlete_id="default", source_file_sha256="h", ingested_at=NOW)
    assert frame.iloc[0]["sex"] == "female"
    assert frame.iloc[0]["birth_date"] == date(1990, 5, 1)
    assert set(frame.columns) == {
        "athlete_id",
        "sex",
        "birth_date",
        "source_file_sha256",
        "ingested_at",
    }


def test_an_unknown_gender_or_a_malformed_date_is_stored_as_unknown(tmp_path: Path):
    path = find_user_profile(_profile(tmp_path, {"gender": "UNSPECIFIED", "birthDate": "soon"}))
    assert path is not None
    frame = read_user_profile(path, athlete_id="default", source_file_sha256="h", ingested_at=NOW)
    assert frame.iloc[0]["sex"] is None
    assert frame.iloc[0]["birth_date"] is None


def test_an_export_without_a_profile_has_none(tmp_path: Path):
    assert find_user_profile(tmp_path) is None


def test_a_garmin_export_stores_the_profile_once(tmp_path: Path):
    export = _profile(tmp_path / "export", PROFILE)
    paths = Paths(root=tmp_path / "store")
    first = ingest(paths, export, archive_kind="garmin")
    assert first.user_profile_files == 1
    details = read_athlete_details(paths)
    assert details[["athlete_id", "sex"]].values.tolist() == [["default", "female"]]
    assert load_ledger(paths)["status"].tolist() == ["user_profile"]
    again = ingest(paths, export, archive_kind="garmin")
    assert again.user_profile_files == 0
    assert again.skipped_already_processed == 1


def test_a_later_profile_replaces_the_earlier_but_keeps_what_it_lacks(tmp_path: Path):
    paths = Paths(root=tmp_path / "store")
    ingest(paths, _profile(tmp_path / "old", PROFILE), archive_kind="garmin")
    ingest(paths, _profile(tmp_path / "new", {"gender": "MALE"}), archive_kind="garmin")
    details = read_athlete_details(paths)
    assert len(details) == 1
    assert details.iloc[0]["sex"] == "male"
    assert pd.Timestamp(details.iloc[0]["birth_date"]).date() == date(1990, 5, 1)


def test_a_strava_export_reads_no_profile(tmp_path: Path):
    paths = Paths(root=tmp_path / "store")
    result = ingest(paths, _profile(tmp_path / "export", PROFILE), archive_kind="strava")
    assert result.user_profile_files == 0
    assert not paths.athlete_details_parquet.exists()


def test_a_broken_profile_is_reported_and_retried(tmp_path: Path):
    export = _profile(tmp_path / "export", '{"gender": ')
    paths = Paths(root=tmp_path / "store")
    first = ingest(paths, export, archive_kind="garmin")
    assert [Path(path).name for path, _ in first.errors] == ["user_profile.json"]
    second = ingest(paths, export, archive_kind="garmin")
    assert [Path(path).name for path, _ in second.errors] == ["user_profile.json"]


def test_no_view_exposes_the_birth_date(tmp_path: Path):
    paths = Paths(root=tmp_path / "store")
    ingest(paths, _profile(tmp_path / "export", PROFILE), archive_kind="garmin")
    con = connect(paths)
    names = {row[0] for row in con.execute("SELECT view_name FROM duckdb_views()").fetchall()}
    assert "athlete_details" not in names
    columns = {
        row[0]
        for row in con.execute(
            "SELECT column_name FROM duckdb_columns() WHERE NOT internal"
        ).fetchall()
    }
    assert "birth_date" not in columns


def test_a_fit_files_user_profile_gives_the_sex(tmp_path: Path, reference_fit: Path):
    dump = tmp_path / "dump"
    dump.mkdir()
    shutil.copy(reference_fit, dump / reference_fit.name)
    paths = Paths(root=tmp_path / "store")
    ingest(paths, dump)
    # The fixture's user_profile names the wearer male.
    assert read_profile_observations(paths)["sex"].tolist() == ["male"]


def test_a_store_written_before_the_sex_column_takes_new_rows_with_it(tmp_path: Path):
    paths = Paths(root=tmp_path / "store")
    older = pa.schema([field for field in PROFILE_OBSERVATION_SCHEMA if field.name != "sex"])
    old_row = {
        "activity_id": "old",
        "athlete_id": "default",
        "observed_at": pd.Timestamp("2025-01-01", tz="UTC"),
        "weight_kg": 70.0,
        "height_m": 1.75,
        "resting_hr_bpm": 50.0,
        "max_hr_bpm": 190.0,
        "hr_zone_boundaries": [100.0, 120.0],
        "hr_calc_type": "percent_max_hr",
    }
    paths.profile_observations_parquet.parent.mkdir(parents=True)
    pd.DataFrame([old_row]).to_parquet(
        paths.profile_observations_parquet, schema=older, index=False
    )

    stored = read_profile_observations(paths)
    assert stored["sex"].isna().all()

    upsert_profile_observations(
        paths,
        pd.DataFrame([{**old_row, "activity_id": "new", "sex": "female"}])[
            PROFILE_OBSERVATION_SCHEMA.names
        ],
    )
    stored = read_profile_observations(paths).set_index("activity_id")
    assert stored.loc["new", "sex"] == "female"
    assert pd.isna(stored.loc["old", "sex"])
