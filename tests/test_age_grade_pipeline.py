"""Age grades and VO2max percentiles through recompute and the API, on the real fixtures."""

from __future__ import annotations

import os
import time
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from activity_analysis import settings
from activity_analysis.analysis.age_grade import bundled_table
from activity_analysis.analysis.pipeline import derived_is_behind, recompute
from activity_analysis.api.main import create_app
from activity_analysis.config import Paths
from activity_analysis.plan.snapshot import write_snapshot
from activity_analysis.store.writer import (
    read_age_grades,
    read_athlete,
    read_best_efforts,
    read_device_vo2max_percentiles,
    upsert_device_vo2max,
)
from tests.test_plan_snapshot import TEMPLATE, _data, _propose_e2e_plan

#: Synthetic: a man born on 1 January 1990 is 36 on every fixture run.
BORN = date(1990, 1, 1)


def test_fit_alone_gives_the_sex_but_no_age_so_nothing_is_graded(ingested_store: Paths):
    athlete = read_athlete(ingested_store).iloc[0]
    assert (athlete["sex"], athlete["sex_source"]) == ("male", "fit")
    assert not athlete["has_birth_date"]
    assert read_age_grades(ingested_store).empty


@pytest.fixture
def graded_store(ingested_store: Paths) -> Paths:
    settings.write(ingested_store, "default", settings.AthleteSettings(birth_date=BORN))
    result = recompute(ingested_store)
    assert result.errors == []
    return ingested_store


def test_each_eligible_effort_at_a_covered_distance_is_graded(graded_store: Paths):
    grades = read_age_grades(graded_store)
    assert not grades.empty
    efforts = read_best_efforts(graded_store).set_index(["activity_id", "distance_key"])
    table = bundled_table()
    for row in grades.to_dict("records"):
        effort = efforts.loc[(row["activity_id"], row["distance_key"])]
        assert bool(effort["distance_trusted"])
        assert row["sex"] == "male" and row["age_years"] == 36
        factor, open_standard = table.standard("male", float(effort["distance_m"]), 36) or (0, 0)
        assert row["age_grade"] == pytest.approx(open_standard / factor / effort["elapsed_time_s"])
    assert set(grades["distance_key"]) <= {"1mi", "5k", "6k", "8k", "5mi", "10k", "15k", "10mi"}
    assert "5k" in set(grades["distance_key"])


def test_the_records_and_progression_carry_the_stored_grade(graded_store: Paths):
    with TestClient(create_app(graded_store), base_url="http://localhost") as client:
        records = {
            item["distance_key"]: item for item in client.get("/api/records").json()["items"]
        }
        five = records["5k"]["age_grade"]
        assert five["sex"] == "male"
        assert five["grade"] == pytest.approx(five["standard_s"] / records["5k"]["elapsed_time_s"])
        # No table column at 400 m, so no grade there.
        assert records["400m"]["age_grade"] is None

        progression = client.get("/api/progression/5k").json()["items"]
        graded = [item for item in progression if item["age_grade"] is not None]
        assert graded and all(item["is_eligible"] for item in graded)

        assert client.get("/api/athlete").json() == {
            "sex": "male",
            "sex_source": "fit",
            "has_birth_date": True,
            "birth_date_source": "setting",
        }


def _garmin_vo2max(paths: Paths, readings: dict[date, float]) -> None:
    upsert_device_vo2max(
        paths,
        pd.DataFrame(
            [
                {
                    "athlete_id": "default",
                    "calendar_date": day,
                    "vo2max": vo2max,
                    "vo2max_reported": round(vo2max),
                    "device_id": "d",
                    "updated_at": pd.Timestamp(day) + pd.Timedelta(hours=10),
                    "source_file_sha256": "h",
                    "source": "garmin_export",
                }
                for day, vo2max in readings.items()
            ]
        ),
    )
    assert recompute(paths).errors == []


def test_garmins_vo2max_is_placed_in_every_covering_population(graded_store: Paths):
    _garmin_vo2max(graded_store, {date(2026, 8, 28): 49.1})
    stored = read_device_vo2max_percentiles(graded_store)
    assert sorted(stored["population_id"]) == [
        "hpi_astrand_cycle",
        "hpi_ekblom_bak_cycle",
        "hunt3_treadmill",
        "nhanes_treadmill_estimated",
    ]
    with TestClient(create_app(graded_store), base_url="http://localhost") as client:
        fitness = client.get("/api/fitness").json()
        latest = fitness["latest_device_percentiles"]
        assert (latest["calendar_date"], latest["sex"], latest["age_years"]) == (
            "2026-08-28",
            "male",
            36,
        )
        hunt = next(r for r in latest["items"] if r["population_id"] == "hunt3_treadmill")
        # HUNT 3's men 30-39 have a mean of 49.1, so the reading is their median.
        assert (hunt["band_from_age"], hunt["band_to_age"]) == (30, 39)
        assert hunt["percentile"] == pytest.approx(50.0)
        assert [p["population_id"] for p in fitness["populations"]] == [
            "hunt3_treadmill",
            "hpi_ekblom_bak_cycle",
            "hpi_astrand_cycle",
            "nhanes_treadmill_estimated",
        ]


def test_every_reading_is_served_over_time_with_the_latest_readings_bands(graded_store: Paths):
    # 34 then 35: the Swedish tables' five-year band steps, HUNT 3's decade does not.
    _garmin_vo2max(graded_store, {date(2024, 12, 31): 49.1, date(2025, 1, 1): 49.1})
    with TestClient(create_app(graded_store), base_url="http://localhost") as client:
        body = client.get("/api/fitness/populations").json()
    days = body["days"]
    assert [day["calendar_date"] for day in days] == ["2024-12-31", "2025-01-01"]
    bands_by_day = [
        {row["population_id"]: row["band_from_age"] for row in day["items"]} for day in days
    ]
    assert bands_by_day == [
        {
            "hpi_astrand_cycle": 30,
            "hpi_ekblom_bak_cycle": 30,
            "hunt3_treadmill": 30,
            "nhanes_treadmill_estimated": 30,
        },
        {
            "hpi_astrand_cycle": 35,
            "hpi_ekblom_bak_cycle": 35,
            "hunt3_treadmill": 30,
            "nhanes_treadmill_estimated": 30,
        },
    ]
    # No age on any day: only the band each was read in.
    assert all("age_years" not in row for day in days for row in day["items"])

    bands = {band["population_id"]: band for band in body["bands"]}
    assert [band["population_id"] for band in body["bands"]] == [
        "hunt3_treadmill",
        "hpi_ekblom_bak_cycle",
        "hpi_astrand_cycle",
        "nhanes_treadmill_estimated",
    ]
    hunt = bands["hunt3_treadmill"]
    assert (hunt["sex"], hunt["from_age"], hunt["to_age"], hunt["n"]) == ("male", 30, 39, 324)
    assert (hunt["mean"], hunt["sd"], hunt["anchors"]) == (49.1, 7.5, [])
    assert (hunt["lowest_percentile"], hunt["highest_percentile"]) == (1.0, 99.0)
    astrand = bands["hpi_astrand_cycle"]
    assert (astrand["from_age"], astrand["to_age"], astrand["mean"]) == (35, 39, None)
    assert [anchor["percentile"] for anchor in astrand["anchors"]] == [10, 25, 40, 60, 75, 90]
    # Table 2's men 35-39: "Average" up to 40.4, "Somewhat high" from 40.5.
    assert astrand["anchors"][3]["vo2max"] == pytest.approx(40.45)
    assert (astrand["lowest_percentile"], astrand["highest_percentile"]) == (10.0, 90.0)
    nhanes = bands["nhanes_treadmill_estimated"]
    assert (nhanes["from_age"], nhanes["to_age"], nhanes["n"]) == (30, 39, 578)
    assert len(nhanes["anchors"]) == 21
    assert (nhanes["lowest_percentile"], nhanes["highest_percentile"]) == (2.5, 97.5)


def test_the_populations_carry_no_bands_without_a_placed_latest_reading(ingested_store: Paths):
    _garmin_vo2max(ingested_store, {date(2026, 8, 28): 49.1})
    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        assert client.get("/api/fitness/populations").json() == {"bands": [], "days": []}


#: Keys that carry an age, or a grade or standard that implies one.
AGE_KEYS = {"age", "age_years", "age_grade", "standard_s"}


def _age_paths(value: Any, path: tuple[str | int, ...] = ()) -> Iterator[tuple[str | int, ...]]:
    """Where in ``value`` a key in ``AGE_KEYS`` sits, as the keys and indices leading to it."""
    if isinstance(value, dict):
        for key, inner in value.items():
            if key in AGE_KEYS:
                yield (*path, key)
            yield from _age_paths(inner, (*path, key))
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            yield from _age_paths(inner, (*path, index))


def test_the_plan_snapshot_carries_one_age_and_no_birth_date(graded_store: Paths, tmp_path: Path):
    """The snapshot is written into a folder that may sync off the machine. The
    local server's dated grades imply each effort's age, so the snapshot
    embeds none of them, and of the VO2max placements only the latest
    reading's one age."""
    # Readings on each side of the 36th birthday: the stored table steps there.
    _garmin_vo2max(
        graded_store, {date(2025, 12, 31): 48.0, date(2026, 1, 1): 48.2, date(2026, 8, 28): 49.1}
    )
    assert set(read_device_vo2max_percentiles(graded_store)["age_years"]) == {35, 36}
    assert not read_age_grades(graded_store).empty
    _propose_e2e_plan(graded_store)
    template = tmp_path / "template.html"
    template.write_text(TEMPLATE, encoding="utf-8")

    page = write_snapshot(graded_store, tmp_path / "plan.html", template).read_text()

    assert BORN.isoformat() not in page
    responses = _data(page)["responses"]
    assert list(_age_paths(responses)) == [
        ("/api/fitness", "body", "latest_device_percentiles", "age_years")
    ]
    assert responses["/api/fitness"]["body"]["latest_device_percentiles"]["age_years"] == 36
    # Every day's band would date the birthday's steps; the snapshot asks for none.
    assert not any(key.startswith("/api/fitness/populations") for key in responses)


def test_the_setting_wins_and_regrades(graded_store: Paths):
    settings.write(graded_store, "default", settings.AthleteSettings(sex="female", birth_date=BORN))
    recompute(graded_store)
    assert set(read_age_grades(graded_store)["sex"]) == {"female"}
    assert read_athlete(graded_store).iloc[0]["sex_source"] == "setting"


def test_an_unreadable_settings_file_is_reported_and_leaves_the_tables_empty(ingested_store: Paths):
    ingested_store.athlete_settings.write_text('{"default": {"sex": "x"}}')
    result = recompute(ingested_store)
    assert [where for where, _ in result.errors] == ["athlete"]
    assert read_athlete(ingested_store).empty
    assert read_age_grades(ingested_store).empty
    assert not read_best_efforts(ingested_store).empty


def test_a_changed_setting_marks_the_derived_layer_behind(ingested_store: Paths):
    assert not derived_is_behind(ingested_store)
    settings.write(ingested_store, "default", settings.AthleteSettings(sex="female"))
    later = time.time() + 5
    os.utime(ingested_store.athlete_settings, (later, later))
    assert derived_is_behind(ingested_store)
