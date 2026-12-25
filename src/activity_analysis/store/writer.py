"""Parquet reads and writes with schema enforcement."""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import pyarrow as pa

from activity_analysis.config import Paths
from activity_analysis.models import (
    ACTIVITY_EFFICIENCY_SCHEMA,
    ACTIVITY_METRICS_SCHEMA,
    ACTIVITY_SCHEMA,
    ACTIVITY_TAG_SCHEMA,
    ACTIVITY_TRACK_SCHEMA,
    AGE_GRADE_SCHEMA,
    ATHLETE_DETAILS_SCHEMA,
    ATHLETE_FIT_SCHEMA,
    ATHLETE_PROFILE_SCHEMA,
    ATHLETE_SCHEMA,
    BEST_EFFORT_SCHEMA,
    CEILING_PACE_SCHEMA,
    DEVICE_VO2MAX_SCHEMA,
    DISTANCE_CORRECTION_SCHEMA,
    FITNESS_SERIES_SCHEMA,
    GRID_SCHEMA,
    HR_HISTOGRAM_SCHEMA,
    HR_MISREADING_SCHEMA,
    LAP_CORRECTION_SCHEMA,
    LAP_HEART_RATE_SCHEMA,
    LAP_MOVING_TIME_SCHEMA,
    LAP_SCHEMA,
    PREDICTION_ERROR_SCHEMA,
    PROFILE_OBSERVATION_SCHEMA,
    RACE_SCORECARD_SCHEMA,
    RESTING_HR_SCHEMA,
    ROUTE_RUN_SCHEMA,
    ROUTE_SCHEMA,
    RUN_LOAD_SCHEMA,
    SPORT_RECLASSIFICATION_SCHEMA,
    STREAM_SCHEMA,
    TERRITORY_CLAIM_SCHEMA,
    TERRITORY_PART_SCHEMA,
    TERRITORY_REGION_SCHEMA,
    THRESHOLD_READING_SCHEMA,
    TRACK_RUN_SCHEMA,
    TRACK_SCHEMA,
    TRAINING_LOAD_WEEKLY_SCHEMA,
    TRAINING_SERIES_SCHEMA,
    VO2MAX_PERCENTILE_SCHEMA,
    VO2MAX_SOURCE_EXPORT,
    ZONE_TIME_ESTIMATED_SCHEMA,
    ZONE_TIME_SCHEMA,
    empty_frame,
)


def _read(path: Path, schema: pa.Schema, columns: list[str] | None = None) -> pd.DataFrame:
    if not path.exists():
        return empty_frame(schema) if columns is None else empty_frame(schema)[columns]
    frame: pd.DataFrame = pd.read_parquet(path, columns=columns)
    return frame


def _upsert(path: Path, schema: pa.Schema, incoming: pd.DataFrame) -> None:
    """Replace rows sharing an activity_id with ``incoming``, then write."""
    if incoming.empty:
        return
    existing = _read(path, schema)
    replaced_ids = set(incoming["activity_id"].unique())
    kept = existing[~existing["activity_id"].isin(replaced_ids)]
    combined = pd.concat([kept, incoming[schema.names]], ignore_index=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(path, index=False, schema=schema)


def read_activities(paths: Paths) -> pd.DataFrame:
    return _read(paths.activities_parquet, ACTIVITY_SCHEMA)


def read_laps(paths: Paths) -> pd.DataFrame:
    return _read(paths.laps_parquet, LAP_SCHEMA)


def upsert_activities(paths: Paths, frame: pd.DataFrame) -> None:
    _upsert(paths.activities_parquet, ACTIVITY_SCHEMA, frame)


def upsert_laps(paths: Paths, frame: pd.DataFrame) -> None:
    _upsert(paths.laps_parquet, LAP_SCHEMA, frame)


def read_profile_observations(paths: Paths) -> pd.DataFrame:
    """The stored observations, with ``sex`` null on a file written before it existed.

    One file, so absent really is absent for every row it holds: the
    tolerance ``store.db`` gives a single-file view. Filled here rather than
    left to the caller because ``_upsert`` concatenates the stored rows with
    new ones, and a store that predates the column must take new rows that
    carry it without a ``--force`` of everything first.
    """
    frame = _read(paths.profile_observations_parquet, PROFILE_OBSERVATION_SCHEMA)
    for name in PROFILE_OBSERVATION_SCHEMA.names:
        if name not in frame.columns:
            frame[name] = None
    ordered: pd.DataFrame = frame[PROFILE_OBSERVATION_SCHEMA.names]
    return ordered


def upsert_profile_observations(paths: Paths, frame: pd.DataFrame) -> None:
    if frame.empty:
        return
    existing = read_profile_observations(paths)
    replaced_ids = set(frame["activity_id"].unique())
    kept = existing[~existing["activity_id"].isin(replaced_ids)]
    combined = pd.concat(
        [part for part in (kept, frame[PROFILE_OBSERVATION_SCHEMA.names]) if not part.empty],
        ignore_index=True,
    )
    paths.profile_observations_parquet.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(
        paths.profile_observations_parquet, index=False, schema=PROFILE_OBSERVATION_SCHEMA
    )


def read_athlete_details(paths: Paths) -> pd.DataFrame:
    return _read(paths.athlete_details_parquet, ATHLETE_DETAILS_SCHEMA)


def upsert_athlete_details(paths: Paths, frame: pd.DataFrame) -> None:
    """Merge ``frame`` in, one row per athlete, the row read last winning.

    Keyed on the athlete: an export's profile is the account as it was when
    the export was made, so the one read most recently is the one in force.
    A value the newer file lacks is kept from the older row rather than
    erased, since an absent field says nothing about the athlete.
    """
    if frame.empty:
        return
    existing = _read(paths.athlete_details_parquet, ATHLETE_DETAILS_SCHEMA)
    rows = {str(row["athlete_id"]): dict(row) for _, row in existing.iterrows()}
    for _, row in frame.iterrows():
        athlete_id = str(row["athlete_id"])
        merged = dict(row)
        previous = rows.get(athlete_id)
        if previous is not None:
            for column in ("sex", "birth_date"):
                if merged[column] is None or pd.isna(merged[column]):
                    merged[column] = previous[column]
        rows[athlete_id] = merged
    combined = pd.DataFrame(list(rows.values()), columns=ATHLETE_DETAILS_SCHEMA.names)
    combined = combined.sort_values("athlete_id").reset_index(drop=True)
    paths.athlete_details_parquet.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(paths.athlete_details_parquet, index=False, schema=ATHLETE_DETAILS_SCHEMA)


def read_device_vo2max(paths: Paths) -> pd.DataFrame:
    frame = _read(paths.device_vo2max_parquet, DEVICE_VO2MAX_SCHEMA)
    if "source" not in frame.columns:
        frame["source"] = VO2MAX_SOURCE_EXPORT
    return frame


def upsert_device_vo2max(paths: Paths, frame: pd.DataFrame) -> None:
    """Merge ``frame`` in, one row per athlete and day.

    Keyed on the day rather than on ``activity_id`` like ``_upsert``: these
    rows belong to no activity. An export's row beats an API row for the same
    day whatever their update times, since the export's ``maxMet`` is
    unrounded where the API rounds to 0.1. Between rows of one source the
    later update wins: a newer export overlapping an older one replaces the
    days they share, and an older file ingested after a newer one cannot roll
    a day back.
    """
    if frame.empty:
        return
    existing = read_device_vo2max(paths)
    combined = pd.concat([existing, frame[DEVICE_VO2MAX_SCHEMA.names]], ignore_index=True)
    combined["_export"] = combined["source"] == VO2MAX_SOURCE_EXPORT
    combined = combined.sort_values(["_export", "updated_at"], kind="stable")
    combined = combined.drop_duplicates(["athlete_id", "calendar_date"], keep="last")
    combined = combined.drop(columns="_export")
    combined = combined.sort_values(["athlete_id", "calendar_date"]).reset_index(drop=True)
    paths.device_vo2max_parquet.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(paths.device_vo2max_parquet, index=False, schema=DEVICE_VO2MAX_SCHEMA)


def read_resting_hr(paths: Paths) -> pd.DataFrame:
    return _read(paths.resting_hr_parquet, RESTING_HR_SCHEMA)


def upsert_resting_hr(paths: Paths, frame: pd.DataFrame) -> None:
    """Merge ``frame`` in, one row per athlete and day, the higher version winning.

    On a tie the row already stored stays, so re-reading an older or equal
    file cannot change a day.
    """
    if frame.empty:
        return
    existing = _read(paths.resting_hr_parquet, RESTING_HR_SCHEMA)
    # Incoming rows first: the stable sort and keep="last" then leave the
    # stored row standing on an equal version.
    combined = pd.concat([frame[RESTING_HR_SCHEMA.names], existing], ignore_index=True)
    combined = combined.sort_values("record_version", kind="stable")
    combined = combined.drop_duplicates(["athlete_id", "calendar_date"], keep="last")
    combined = combined.sort_values(["athlete_id", "calendar_date"]).reset_index(drop=True)
    paths.resting_hr_parquet.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(paths.resting_hr_parquet, index=False, schema=RESTING_HR_SCHEMA)


def write_streams(paths: Paths, activity_id: str, frame: pd.DataFrame) -> None:
    """Write one activity's stream, replacing any previous file."""
    paths.streams_dir.mkdir(parents=True, exist_ok=True)
    frame[STREAM_SCHEMA.names].to_parquet(
        paths.stream_path(activity_id), index=False, schema=STREAM_SCHEMA
    )


def read_streams(paths: Paths, activity_id: str) -> pd.DataFrame:
    return _read(paths.stream_path(activity_id), STREAM_SCHEMA)


def read_stream_positions(paths: Paths, activity_id: str) -> pd.DataFrame:
    """One activity's recorded ``lat_deg`` and ``lon_deg`` alone.

    Two columns rather than the whole stream, because the one caller reads
    every activity's, thousands of files, and wants nothing else from them.
    """
    path = paths.stream_path(activity_id)
    if not path.exists():
        return empty_frame(STREAM_SCHEMA)[["lat_deg", "lon_deg"]]
    frame: pd.DataFrame = pd.read_parquet(path, columns=["lat_deg", "lon_deg"])
    return frame


def write_derived_stream(paths: Paths, activity_id: str, frame: pd.DataFrame) -> None:
    paths.derived_streams_dir.mkdir(parents=True, exist_ok=True)
    frame[GRID_SCHEMA.names].to_parquet(
        paths.derived_stream_path(activity_id), index=False, schema=GRID_SCHEMA
    )


def read_derived_stream(
    paths: Paths, activity_id: str, columns: list[str] | None = None
) -> pd.DataFrame:
    """One run's 1 Hz grid, or only the ``columns`` named, which reads faster."""
    return _read(paths.derived_stream_path(activity_id), GRID_SCHEMA, columns)


def _write_table(path: Path, schema: pa.Schema, frame: pd.DataFrame) -> None:
    """Replace a derived table wholesale. Recompute is always a full rebuild."""
    path.parent.mkdir(parents=True, exist_ok=True)
    ordered = frame[schema.names] if not frame.empty else empty_frame(schema)
    ordered.to_parquet(path, index=False, schema=schema)


def write_best_efforts(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.best_efforts_parquet, BEST_EFFORT_SCHEMA, frame)


def read_best_efforts(paths: Paths) -> pd.DataFrame:
    return _read(paths.best_efforts_parquet, BEST_EFFORT_SCHEMA)


def write_zone_time(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.zone_time_parquet, ZONE_TIME_SCHEMA, frame)


def read_zone_time(paths: Paths) -> pd.DataFrame:
    return _read(paths.zone_time_parquet, ZONE_TIME_SCHEMA)


def write_activity_metrics(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.activity_metrics_parquet, ACTIVITY_METRICS_SCHEMA, frame)


def read_activity_metrics(paths: Paths) -> pd.DataFrame:
    return _read(paths.activity_metrics_parquet, ACTIVITY_METRICS_SCHEMA)


def write_athlete_profile(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.athlete_profile_parquet, ATHLETE_PROFILE_SCHEMA, frame)


def read_athlete_profile(paths: Paths) -> pd.DataFrame:
    return _read(paths.athlete_profile_parquet, ATHLETE_PROFILE_SCHEMA)


def write_activity_tags(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.activity_tags_parquet, ACTIVITY_TAG_SCHEMA, frame)


def read_activity_tags(paths: Paths) -> pd.DataFrame:
    """The stored tag rows, with ``rep_count`` as ``float64``, not an integer.

    Parquet stores the column as a nullable ``int32``, and pandas reads a
    nullable integer column holding any null as ``float64``, so a five-rep
    session reads ``5.0``. Every reader in the store shares that one
    ``_read`` and every nullable integer column, ``utc_offset_s`` among them,
    reads the same way; giving this one column ``Int64`` alone would make it
    the only exception. The API reads the column through DuckDB, which keeps
    the integer.
    """
    return _read(paths.activity_tags_parquet, ACTIVITY_TAG_SCHEMA)


def write_activity_efficiency(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.activity_efficiency_parquet, ACTIVITY_EFFICIENCY_SCHEMA, frame)


def read_activity_efficiency(paths: Paths) -> pd.DataFrame:
    return _read(paths.activity_efficiency_parquet, ACTIVITY_EFFICIENCY_SCHEMA)


def write_athlete_fit(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.athlete_fit_parquet, ATHLETE_FIT_SCHEMA, frame)


def read_athlete_fit(paths: Paths) -> pd.DataFrame:
    return _read(paths.athlete_fit_parquet, ATHLETE_FIT_SCHEMA)


def write_fitness_series(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.fitness_series_parquet, FITNESS_SERIES_SCHEMA, frame)


def read_fitness_series(paths: Paths) -> pd.DataFrame:
    return _read(paths.fitness_series_parquet, FITNESS_SERIES_SCHEMA)


def write_race_scorecard(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.race_scorecard_parquet, RACE_SCORECARD_SCHEMA, frame)


def read_race_scorecard(paths: Paths) -> pd.DataFrame:
    return _read(paths.race_scorecard_parquet, RACE_SCORECARD_SCHEMA)


def write_prediction_errors(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.prediction_errors_parquet, PREDICTION_ERROR_SCHEMA, frame)


def read_prediction_errors(paths: Paths) -> pd.DataFrame:
    return _read(paths.prediction_errors_parquet, PREDICTION_ERROR_SCHEMA)


def write_routes(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.routes_parquet, ROUTE_SCHEMA, frame)


def read_routes(paths: Paths) -> pd.DataFrame:
    return _read(paths.routes_parquet, ROUTE_SCHEMA)


def write_route_runs(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.route_runs_parquet, ROUTE_RUN_SCHEMA, frame)


def read_route_runs(paths: Paths) -> pd.DataFrame:
    return _read(paths.route_runs_parquet, ROUTE_RUN_SCHEMA)


def write_territory_claims(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.territory_claims_parquet, TERRITORY_CLAIM_SCHEMA, frame)


def read_territory_claims(paths: Paths) -> pd.DataFrame:
    return _read(paths.territory_claims_parquet, TERRITORY_CLAIM_SCHEMA)


def write_territory_regions(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.territory_regions_parquet, TERRITORY_REGION_SCHEMA, frame)


def read_territory_regions(paths: Paths) -> pd.DataFrame:
    return _read(paths.territory_regions_parquet, TERRITORY_REGION_SCHEMA)


def write_activity_tracks(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.activity_tracks_parquet, ACTIVITY_TRACK_SCHEMA, frame)


def read_activity_tracks(paths: Paths) -> pd.DataFrame:
    return _read(paths.activity_tracks_parquet, ACTIVITY_TRACK_SCHEMA)


def write_tracks(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.tracks_parquet, TRACK_SCHEMA, frame)


def read_tracks(paths: Paths) -> pd.DataFrame:
    return _read(paths.tracks_parquet, TRACK_SCHEMA)


def write_track_runs(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.track_runs_parquet, TRACK_RUN_SCHEMA, frame)


def read_track_runs(paths: Paths) -> pd.DataFrame:
    return _read(paths.track_runs_parquet, TRACK_RUN_SCHEMA)


def write_territory_parts(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.territory_parts_parquet, TERRITORY_PART_SCHEMA, frame)


def read_territory_parts(paths: Paths) -> pd.DataFrame:
    return _read(paths.territory_parts_parquet, TERRITORY_PART_SCHEMA)


def write_sport_reclassifications(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.sport_reclassifications_parquet, SPORT_RECLASSIFICATION_SCHEMA, frame)


def read_sport_reclassifications(paths: Paths) -> pd.DataFrame:
    return _read(paths.sport_reclassifications_parquet, SPORT_RECLASSIFICATION_SCHEMA)


def write_distance_corrections(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.distance_corrections_parquet, DISTANCE_CORRECTION_SCHEMA, frame)


def read_distance_corrections(paths: Paths) -> pd.DataFrame:
    return _read(paths.distance_corrections_parquet, DISTANCE_CORRECTION_SCHEMA)


def write_lap_corrections(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.lap_corrections_parquet, LAP_CORRECTION_SCHEMA, frame)


def read_lap_corrections(paths: Paths) -> pd.DataFrame:
    return _read(paths.lap_corrections_parquet, LAP_CORRECTION_SCHEMA)


def write_hr_misreadings(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.hr_misreadings_parquet, HR_MISREADING_SCHEMA, frame)


def read_hr_misreadings(paths: Paths) -> pd.DataFrame:
    return _read(paths.hr_misreadings_parquet, HR_MISREADING_SCHEMA)


def write_lap_heart_rates(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.lap_heart_rates_parquet, LAP_HEART_RATE_SCHEMA, frame)


def read_lap_heart_rates(paths: Paths) -> pd.DataFrame:
    return _read(paths.lap_heart_rates_parquet, LAP_HEART_RATE_SCHEMA)


def write_lap_moving_times(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.lap_moving_times_parquet, LAP_MOVING_TIME_SCHEMA, frame)


def write_threshold_readings(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.threshold_readings_parquet, THRESHOLD_READING_SCHEMA, frame)


def read_threshold_readings(paths: Paths) -> pd.DataFrame:
    return _read(paths.threshold_readings_parquet, THRESHOLD_READING_SCHEMA)


def write_run_load(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.run_load_parquet, RUN_LOAD_SCHEMA, frame)


def read_run_load(paths: Paths) -> pd.DataFrame:
    return _read(paths.run_load_parquet, RUN_LOAD_SCHEMA)


def write_zone_time_estimated(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.zone_time_estimated_parquet, ZONE_TIME_ESTIMATED_SCHEMA, frame)


def read_zone_time_estimated(paths: Paths) -> pd.DataFrame:
    return _read(paths.zone_time_estimated_parquet, ZONE_TIME_ESTIMATED_SCHEMA)


def write_hr_histogram(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.hr_histogram_parquet, HR_HISTOGRAM_SCHEMA, frame)


def read_hr_histogram(paths: Paths) -> pd.DataFrame:
    return _read(paths.hr_histogram_parquet, HR_HISTOGRAM_SCHEMA)


def write_training_load(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.training_load_parquet, TRAINING_SERIES_SCHEMA, frame)


def read_training_load(paths: Paths) -> pd.DataFrame:
    return _read(paths.training_load_parquet, TRAINING_SERIES_SCHEMA)


def write_training_load_weekly(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.training_load_weekly_parquet, TRAINING_LOAD_WEEKLY_SCHEMA, frame)


def read_training_load_weekly(paths: Paths) -> pd.DataFrame:
    return _read(paths.training_load_weekly_parquet, TRAINING_LOAD_WEEKLY_SCHEMA)


def write_ceiling_paces(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.ceiling_paces_parquet, CEILING_PACE_SCHEMA, frame)


def write_athlete(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.athlete_parquet, ATHLETE_SCHEMA, frame)


def read_athlete(paths: Paths) -> pd.DataFrame:
    return _read(paths.athlete_parquet, ATHLETE_SCHEMA)


def write_age_grades(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.age_grades_parquet, AGE_GRADE_SCHEMA, frame)


def read_age_grades(paths: Paths) -> pd.DataFrame:
    return _read(paths.age_grades_parquet, AGE_GRADE_SCHEMA)


def write_device_vo2max_percentiles(paths: Paths, frame: pd.DataFrame) -> None:
    _write_table(paths.device_vo2max_percentiles_parquet, VO2MAX_PERCENTILE_SCHEMA, frame)


def read_device_vo2max_percentiles(paths: Paths) -> pd.DataFrame:
    return _read(paths.device_vo2max_percentiles_parquet, VO2MAX_PERCENTILE_SCHEMA)
