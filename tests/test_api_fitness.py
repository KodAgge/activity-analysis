"""The fitness endpoint: a projection of `fitness_series`, oldest first."""

from __future__ import annotations

import datetime as dt

import duckdb
import pytest
from fastapi.testclient import TestClient

from activity_analysis.api import queries


@pytest.fixture
def store() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute(
        """
        CREATE TABLE fitness_series (
            activity_id VARCHAR,
            start_time_utc TIMESTAMPTZ,
            hr_vo2max DOUBLE,
            hr_vo2max_smoothed DOUBLE,
            vdot DOUBLE,
            vdot_distance_key VARCHAR,
            vdot_smoothed DOUBLE,
            qualifying_segments INTEGER,
            analysis_version INTEGER
        );
        INSERT INTO fitness_series VALUES
            ('later', '2026-02-01 10:00:00+00', 52.0, 51.0, NULL, NULL, 40.0, 30, 6),
            ('earlier', '2026-01-01 10:00:00+00', 50.0, 50.0, 40.0, '5k', 40.0, 25, 6);
        """
    )
    return con


def test_fitness_is_served_oldest_first(store: duckdb.DuckDBPyConnection) -> None:
    rows = queries.fitness(store.cursor())
    assert [row["activity_id"] for row in rows] == ["earlier", "later"]


def test_fitness_projects_every_column_the_model_reads(store: duckdb.DuckDBPyConnection) -> None:
    (row, _) = queries.fitness(store.cursor())
    assert row == {
        "activity_id": "earlier",
        "start_time_utc": row["start_time_utc"],
        "hr_vo2max": 50.0,
        "hr_vo2max_smoothed": 50.0,
        "vdot": 40.0,
        "vdot_distance_key": "5k",
        "vdot_smoothed": 40.0,
        "qualifying_segments": 25,
    }


def test_a_missing_estimate_is_null_not_zero(store: duckdb.DuckDBPyConnection) -> None:
    (_, later) = queries.fitness(store.cursor())
    assert later["vdot"] is None
    assert later["vdot_distance_key"] is None


def test_the_endpoint_serves_the_ingested_store(api_client: TestClient) -> None:
    body = api_client.get("/api/fitness").json()
    assert body["items"], "the five outdoor fixture runs must contribute at least a VDOT"
    instants = [item["start_time_utc"] for item in body["items"]]
    assert instants == sorted(instants)
    for item in body["items"]:
        assert item["start_time_utc"].endswith("Z")
        assert item["hr_vo2max"] is not None or item["vdot"] is not None
        if item["vdot"] is not None:
            assert isinstance(item["vdot_distance_key"], str)


def test_the_endpoint_is_empty_on_an_empty_store(empty_api_client: TestClient) -> None:
    payload = empty_api_client.get("/api/fitness").json()
    assert {key: payload[key] for key in ("items", "device", "latest_device_percentiles")} == {
        "items": [],
        "device": [],
        "latest_device_percentiles": None,
    }
    # The populations are the bundled catalogue, named whether or not a
    # reading is placed in them.
    assert [p["population_id"] for p in payload["populations"]] == [
        "hunt3_treadmill",
        "hpi_ekblom_bak_cycle",
        "hpi_astrand_cycle",
        "nhanes_treadmill_estimated",
    ]


@pytest.fixture
def device_store() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute(
        """
        CREATE TABLE device_vo2max (
            athlete_id VARCHAR, calendar_date DATE, vo2max DOUBLE, vo2max_reported BIGINT,
            device_id VARCHAR, updated_at TIMESTAMP, source_file_sha256 VARCHAR
        );
        INSERT INTO device_vo2max VALUES
            ('a', '2026-02-01', 50.38, 50, 'd', '2026-02-01 10:00:00', 'h'),
            ('a', '2023-09-10', 49.02, 49, 'd', '2023-09-10 10:00:00', 'h');
        """
    )
    return con


def test_the_device_series_is_served_oldest_first(device_store: duckdb.DuckDBPyConnection) -> None:
    rows = queries.device_vo2max(device_store.cursor())
    assert rows == [
        {"calendar_date": dt.date(2023, 9, 10), "vo2max": 49.02, "vo2max_reported": 49},
        {"calendar_date": dt.date(2026, 2, 1), "vo2max": 50.38, "vo2max_reported": 50},
    ]


def _percentiles(con: duckdb.DuckDBPyConnection, rows: str) -> None:
    con.execute(
        "CREATE TABLE device_vo2max_percentiles (athlete_id VARCHAR, calendar_date DATE, "
        "population_id VARCHAR, sex VARCHAR, age_years SMALLINT, band_from_age SMALLINT, "
        "band_to_age SMALLINT, percentile DOUBLE, beyond VARCHAR)"
    )
    if rows:
        con.execute(f"INSERT INTO device_vo2max_percentiles VALUES {rows}")


def test_only_the_latest_readings_percentiles_are_served_with_one_age(
    device_store: duckdb.DuckDBPyConnection,
) -> None:
    _percentiles(
        device_store,
        "('a', '2023-09-10', 'hunt3_treadmill', 'male', 28, 20, 29, 41.0, NULL), "
        "('a', '2026-02-01', 'hunt3_treadmill', 'male', 30, 30, 39, 55.0, NULL), "
        "('a', '2026-02-01', 'hpi_astrand_cycle', 'male', 30, 30, 39, 99.0, 'above')",
    )
    assert queries.latest_device_percentiles(device_store.cursor()) == {
        "calendar_date": dt.date(2026, 2, 1),
        "sex": "male",
        "age_years": 30,
        "items": [
            {
                "population_id": "hpi_astrand_cycle",
                "band_from_age": 30,
                "band_to_age": 39,
                "percentile": 99.0,
                "beyond": "above",
            },
            {
                "population_id": "hunt3_treadmill",
                "band_from_age": 30,
                "band_to_age": 39,
                "percentile": 55.0,
                "beyond": None,
            },
        ],
    }


def test_an_older_placement_does_not_stand_in_for_an_unplaced_latest_reading(
    device_store: duckdb.DuckDBPyConnection,
) -> None:
    _percentiles(
        device_store, "('a', '2023-09-10', 'hunt3_treadmill', 'male', 28, 20, 29, 41.0, NULL)"
    )
    assert queries.latest_device_percentiles(device_store.cursor()) is None


def test_the_endpoint_serves_an_empty_device_list_when_no_garmin_export_was_ingested(
    api_client: TestClient,
) -> None:
    assert api_client.get("/api/fitness").json()["device"] == []


def test_fitness_on_gives_garmins_unrounded_vo2max(device_store: duckdb.DuckDBPyConnection) -> None:
    # The plan's VO2max outlook is drawn to a decimal, so the value it starts
    # from is maxMet x 3.5 as stored, not the whole number the watch shows.
    device_store.execute(
        "CREATE TABLE fitness_series (activity_id VARCHAR, start_time_utc TIMESTAMPTZ, "
        "hr_vo2max_smoothed DOUBLE, best_efforts_vdot DOUBLE, vdot DOUBLE); "
        "CREATE TABLE activities (activity_id VARCHAR, utc_offset_s INTEGER)"
    )
    on = queries.fitness_on(device_store.cursor(), on=dt.date(2026, 3, 1))
    assert on["garmin_vo2max"] == 50.38


def test_every_days_placements_are_served_oldest_first_without_an_age(
    device_store: duckdb.DuckDBPyConnection,
) -> None:
    _percentiles(
        device_store,
        "('a', '2026-02-01', 'hunt3_treadmill', 'male', 30, 30, 39, 55.0, NULL), "
        "('a', '2023-09-10', 'hunt3_treadmill', 'male', 28, 20, 29, 41.0, NULL), "
        "('a', '2026-02-01', 'hpi_astrand_cycle', 'male', 30, 30, 34, 90.0, 'above')",
    )
    assert queries.device_percentile_days(device_store.cursor()) == [
        {
            "calendar_date": dt.date(2023, 9, 10),
            "items": [
                {
                    "population_id": "hunt3_treadmill",
                    "band_from_age": 20,
                    "band_to_age": 29,
                    "percentile": 41.0,
                    "beyond": None,
                }
            ],
        },
        {
            "calendar_date": dt.date(2026, 2, 1),
            "items": [
                {
                    "population_id": "hpi_astrand_cycle",
                    "band_from_age": 30,
                    "band_to_age": 34,
                    "percentile": 90.0,
                    "beyond": "above",
                },
                {
                    "population_id": "hunt3_treadmill",
                    "band_from_age": 30,
                    "band_to_age": 39,
                    "percentile": 55.0,
                    "beyond": None,
                },
            ],
        },
    ]


def test_the_populations_endpoint_is_empty_on_an_empty_store(
    empty_api_client: TestClient,
) -> None:
    assert empty_api_client.get("/api/fitness/populations").json() == {"bands": [], "days": []}
