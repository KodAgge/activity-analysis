"""DuckDB views over the canonical and derived Parquet layers.

Views are always created, even when no data has been ingested, so callers can
query unconditionally instead of branching on whether files exist.

Tolerance for a file written before a column was added is deliberately not
uniform, because a null does not mean the same thing in each case.

A single-file view reads the absent column as null: with one file, absent
really is absent for every row, so the null is the truth. The derived
``streams_1hz`` glob reads it as null too, through ``union_by_name``, which
unions the per-file schemas so the null lands only on the files that lack the
column. The canonical ``streams`` glob does neither, because a plain glob binds
to one file's schema and a null there would be indistinguishable from a value
quietly discarded from every other file. It projects an error in that column's
place instead, so the failure lands on the query that reads the column rather
than on ``connect``: counting rows, listing activities and inspecting the store
all keep working while the operator sorts the staleness out. See ``connect``
for why the two globs differ.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

from activity_analysis.config import Paths
from activity_analysis.models import (
    ACTIVITY_EFFICIENCY_SCHEMA,
    ACTIVITY_METRICS_SCHEMA,
    ACTIVITY_SCHEMA,
    ACTIVITY_TAG_SCHEMA,
    ACTIVITY_TRACK_SCHEMA,
    AGE_GRADE_SCHEMA,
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
    ZONE_TIME_ESTIMATED_SCHEMA,
    ZONE_TIME_SCHEMA,
)

#: An activity id is a hex digest produced by ``identity``. Anything else
#: reaching a lookup came from a URL, not from the store.
_ACTIVITY_ID = re.compile(r"\A[0-9a-f]{1,64}\Z")


def read_grid(paths: Paths, activity_id: str) -> pa.Table | None:
    """One activity's 1 Hz grid, read from its own file.

    Filtering the ``streams_1hz`` view by ``activity_id`` is several times
    slower against the real store, because the column lives inside the files
    and the glob reads every file's footer to answer it. This is a lookup by
    primary key, and the primary key is the filename. See the stream endpoint
    in ``docs/reference/api.md`` for the measurements.

    ``None`` when the activity has no grid, which is every sport but running:
    ``streams_1hz`` holds runs alone.

    Projected through ``GRID_SCHEMA`` so that reading one file keeps the
    tolerance the ``streams_1hz`` view gets from ``union_by_name``: a grid
    written before a channel existed reads as nulls in that channel rather
    than raising. A store written before generations can still hold grids of
    more than one ANALYSIS_VERSION, and it must not turn the fast path into a
    different answer from the slow one.
    """
    if not _ACTIVITY_ID.match(activity_id):
        raise ValueError(f"not an activity id: {activity_id!r}")
    path = paths.derived_stream_path(activity_id)
    if not path.exists():
        return None
    return _project(pq.read_table(path), GRID_SCHEMA)


def read_heart_rate(paths: Paths, activity_id: str) -> dict[str, list[Any]]:
    """One activity's recorded ``t_s`` and ``hr_bpm``, from its canonical stream's own file.

    Both empty when the activity has no stream or no heart rate in it.
    """
    if not _ACTIVITY_ID.match(activity_id):
        raise ValueError(f"not an activity id: {activity_id!r}")
    path = paths.stream_path(activity_id)
    columns = ["t_s", "hr_bpm"]
    if path.exists():
        table = pq.read_table(path, columns=columns)
        if table.column("hr_bpm").null_count < table.num_rows:
            return {name: table.column(name).to_pylist() for name in columns}
    return {name: [] for name in columns}


def _project(table: pa.Table, schema: pa.Schema) -> pa.Table:
    """``table`` under ``schema``, with a typed null column for what it lacks.

    The single-file counterpart of ``_parquet_view``'s NULL substitution, and
    honest for the same reason: with one file, a column absent from it is
    absent from every row it can return.
    """
    if table.schema.names == list(schema.names):
        return table
    present = set(table.column_names)
    columns = [
        table.column(field.name).cast(field.type)
        if field.name in present
        else pa.nulls(table.num_rows, field.type)
        for field in schema
    ]
    return pa.Table.from_arrays(columns, schema=schema)


def _stale_store_message(view: str, location: Path, missing: list[str]) -> str:
    """What a query naming a column the stored files do not have gets told."""
    return (
        f"{view}: {location} holds Parquet written before the current schema, "
        f"missing {', '.join(missing)}. Reading across the directory cannot tell "
        f"that from a column absent everywhere, so it could return null where "
        f"other files hold real values. Run "
        f"'activity-analysis ingest <export> --force' to rewrite every stored "
        f"file under the current schema."
    )


def _sql_string(value: str | Path) -> str:
    """A single-quoted SQL literal.

    DuckDB rejects prepared parameters inside CREATE VIEW, so paths have to be
    inlined and therefore quoted properly.
    """
    return "'" + str(value).replace("'", "''") + "'"


def _register_schema(
    con: duckdb.DuckDBPyConnection, name: str, schema: pa.Schema
) -> dict[str, str]:
    """Register an empty table for ``schema`` and return DuckDB's column types.

    Asking DuckDB to describe its own conversion of the Arrow schema avoids
    maintaining a second Arrow-to-DuckDB type table that could drift from it.

    Unregistered again immediately. The relation exists only for the DESCRIBE,
    and a registered relation is exactly the thing a cursor cannot see, so
    leaving it in the catalog would leave a shape for a later view to bind to
    and reintroduce the bug ``_empty_view`` documents.
    """
    registered = f"_empty_{name}"
    con.register(registered, schema.empty_table())
    try:
        described = con.execute(f"DESCRIBE SELECT * FROM {registered}").fetchall()
    finally:
        con.unregister(registered)
    return {column: column_type for column, column_type, *_ in described}


def _empty_view(con: duckdb.DuckDBPyConnection, name: str, types: dict[str, str]) -> None:
    """A correctly typed view over no rows.

    Built from typed NULL literals rather than from the registered Arrow table
    that ``_register_schema`` describes. A relation registered with
    ``con.register`` lives in the registering connection's own temporary
    catalog, and ``con.cursor()`` does not inherit it, so a view referring to
    one binds but raises ``Table with name _empty_activities does not exist``
    when a cursor reads it. The API takes a cursor per request, and an empty
    store is the state a new user is in.
    """
    projection = ", ".join(
        f'CAST(NULL AS {column_type}) AS "{column}"' for column, column_type in types.items()
    )
    con.execute(f"CREATE OR REPLACE VIEW {name} AS SELECT {projection} WHERE false")


def _parquet_view(
    con: duckdb.DuckDBPyConnection,
    name: str,
    source: str,
    types: dict[str, str],
    location: Path,
    *,
    absent_is_null: bool,
) -> None:
    """A view over stored Parquet, projected through the current schema.

    A file written before a column was added does not contain it, and a bare
    ``SELECT *`` would then fail every query that names it with a binder error
    rather than a null. Selecting the schema's columns explicitly, substituting
    a correctly typed NULL for any the file lacks, lets a stale store degrade to
    nulls until the next ingest or recompute rewrites it.

    That substitution is only honest when a column absent from what the scan
    binds is absent from every row it will return, which is what
    ``absent_is_null`` asserts. It holds for a single file, and for a glob read
    with ``union_by_name``, which unions the per-file schemas before binding.
    It does not hold for a plain glob: DuckDB binds to whichever file the
    pattern happens to expand to first, so a column missing from that one file
    would be projected as NULL across the whole directory, discarding the values
    the remaining files really do carry, with no error.

    Where the substitution would be a lie, the column is projected as
    ``error(...)`` rather than as NULL. The view still binds, so opening a
    connection never fails and every query that does not name the column - row
    counts, the activity listing, any other view - keeps working. Only a query
    that actually reads the column fails, and it fails with the remedy.
    """
    present = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM {source}").fetchall()}
    missing = [column for column in types if column not in present]
    if missing and not absent_is_null:
        stale = _sql_string(_stale_store_message(name, location, missing))
        absent = f"error({stale})"
    else:
        absent = "NULL"
    projection = ", ".join(
        f'"{column}"' if column in present else f'CAST({absent} AS {column_type}) AS "{column}"'
        for column, column_type in types.items()
    )
    con.execute(f"CREATE OR REPLACE VIEW {name} AS SELECT {projection} FROM {source}")


def connect(paths: Paths) -> duckdb.DuckDBPyConnection:
    """An in-memory DuckDB connection with a view over every stored table.

    Every table but one: the canonical ``athlete_details`` holds the
    athlete's birth date, which the API must never serve, so no view exposes
    it and no query can reach it by accident. The derived ``athlete`` view
    says whether a birth date is known and where it came from, without it.

    Every derived view reads one generation: unpinned ``paths`` are pinned to
    the current one first, so a recompute publishing while the views are
    built cannot split them across two.
    """
    if paths.generation is None:
        paths = paths.pinned()
    con = duckdb.connect()

    for name, path, schema in (
        ("canonical_activities", paths.activities_parquet, ACTIVITY_SCHEMA),
        ("canonical_laps", paths.laps_parquet, LAP_SCHEMA),
        ("device_vo2max", paths.device_vo2max_parquet, DEVICE_VO2MAX_SCHEMA),
        ("resting_hr", paths.resting_hr_parquet, RESTING_HR_SCHEMA),
        ("best_efforts", paths.best_efforts_parquet, BEST_EFFORT_SCHEMA),
        ("zone_time", paths.zone_time_parquet, ZONE_TIME_SCHEMA),
        ("activity_metrics", paths.activity_metrics_parquet, ACTIVITY_METRICS_SCHEMA),
        ("athlete_profile", paths.athlete_profile_parquet, ATHLETE_PROFILE_SCHEMA),
        ("activity_tags", paths.activity_tags_parquet, ACTIVITY_TAG_SCHEMA),
        ("activity_efficiency", paths.activity_efficiency_parquet, ACTIVITY_EFFICIENCY_SCHEMA),
        ("athlete_fit", paths.athlete_fit_parquet, ATHLETE_FIT_SCHEMA),
        ("fitness_series", paths.fitness_series_parquet, FITNESS_SERIES_SCHEMA),
        ("race_scorecard", paths.race_scorecard_parquet, RACE_SCORECARD_SCHEMA),
        ("prediction_errors", paths.prediction_errors_parquet, PREDICTION_ERROR_SCHEMA),
        ("routes", paths.routes_parquet, ROUTE_SCHEMA),
        ("route_runs", paths.route_runs_parquet, ROUTE_RUN_SCHEMA),
        ("territory_claims", paths.territory_claims_parquet, TERRITORY_CLAIM_SCHEMA),
        ("territory_regions", paths.territory_regions_parquet, TERRITORY_REGION_SCHEMA),
        ("territory_parts", paths.territory_parts_parquet, TERRITORY_PART_SCHEMA),
        ("activity_tracks", paths.activity_tracks_parquet, ACTIVITY_TRACK_SCHEMA),
        ("tracks", paths.tracks_parquet, TRACK_SCHEMA),
        ("track_runs", paths.track_runs_parquet, TRACK_RUN_SCHEMA),
        (
            "sport_reclassifications",
            paths.sport_reclassifications_parquet,
            SPORT_RECLASSIFICATION_SCHEMA,
        ),
        (
            "distance_corrections",
            paths.distance_corrections_parquet,
            DISTANCE_CORRECTION_SCHEMA,
        ),
        ("lap_corrections", paths.lap_corrections_parquet, LAP_CORRECTION_SCHEMA),
        ("hr_misreadings", paths.hr_misreadings_parquet, HR_MISREADING_SCHEMA),
        ("lap_heart_rates", paths.lap_heart_rates_parquet, LAP_HEART_RATE_SCHEMA),
        ("lap_moving_times", paths.lap_moving_times_parquet, LAP_MOVING_TIME_SCHEMA),
        ("threshold_readings", paths.threshold_readings_parquet, THRESHOLD_READING_SCHEMA),
        ("run_load", paths.run_load_parquet, RUN_LOAD_SCHEMA),
        (
            "zone_time_estimated",
            paths.zone_time_estimated_parquet,
            ZONE_TIME_ESTIMATED_SCHEMA,
        ),
        ("hr_histogram", paths.hr_histogram_parquet, HR_HISTOGRAM_SCHEMA),
        ("training_load", paths.training_load_parquet, TRAINING_SERIES_SCHEMA),
        ("ceiling_paces", paths.ceiling_paces_parquet, CEILING_PACE_SCHEMA),
        ("athlete", paths.athlete_parquet, ATHLETE_SCHEMA),
        ("age_grades", paths.age_grades_parquet, AGE_GRADE_SCHEMA),
        (
            "device_vo2max_percentiles",
            paths.device_vo2max_percentiles_parquet,
            VO2MAX_PERCENTILE_SCHEMA,
        ),
        (
            "training_load_weekly",
            paths.training_load_weekly_parquet,
            TRAINING_LOAD_WEEKLY_SCHEMA,
        ),
    ):
        types = _register_schema(con, name, schema)
        if path.exists():
            _parquet_view(
                con,
                name,
                f"read_parquet({_sql_string(path)})",
                types,
                path,
                absent_is_null=True,
            )
        else:
            _empty_view(con, name, types)

    # Every consumer reads the sport an activity is counted as, so that a walk
    # recorded on the running profile drops out of each running query, the
    # sport filter and /api/sports without any of them knowing the rule.
    # `recorded_sport` keeps what the device wrote. `canonical_activities` is
    # the stored table unadjusted; nothing in the code reads it, and it is
    # there for ad hoc queries such as the reproduction SQL in
    # docs/reference/math/reclassification.md.
    #
    # The same holds for a run the athlete gave an official distance: every
    # consumer reads the course's distance and the device's speeds scaled by
    # the factor `recompute` stored, as every derived table already does, and
    # `recorded_distance_m` keeps the device's distance, its odometer's when
    # the session carries none, so it is null exactly on a run that was not
    # corrected. See docs/reference/math/best-efforts.md, "Correcting
    # a run to its official distance". `canonical_laps` is the laps likewise.
    #
    # A track run the athlete gave lanes is served the same way, at the
    # distance those lanes measure, with `rep_lane` and `rest_lane` saying
    # which they were. Its laps each have a factor of their own.
    #
    # A run whose first minutes were read wrong is served the average heart
    # rate of the rest, null when that is under half of the recorded seconds,
    # and so are its laps. The highest heart rate stays the device's on the run, since the
    # wrong readings are the low ones. See docs/reference/math/hr-misreadings.md.
    #
    # A run's lap is served the pace of its moving seconds, the metres the
    # odometer added in its stopped ones left out, and none when the athlete
    # stood through all of it. Its distance stays the recorded one. A lap of an
    # activity without a grid keeps the device's speed.
    con.execute(
        "CREATE OR REPLACE VIEW activities AS "
        "SELECT a.* REPLACE ("
        "coalesce(r.sport, a.sport) AS sport, "
        "coalesce(c.official_distance_m, c.lane_distance_m, a.distance_m) AS distance_m, "
        "CASE WHEN h.activity_id IS NULL THEN a.avg_hr_bpm ELSE h.avg_hr_bpm END AS avg_hr_bpm, "
        "a.avg_speed_mps * coalesce(c.scale, 1.0) AS avg_speed_mps, "
        "a.max_speed_mps * coalesce(c.scale, 1.0) AS max_speed_mps), "
        "a.sport AS recorded_sport, "
        "coalesce(c.recorded_distance_m, c.grid_distance_m) AS recorded_distance_m, "
        "c.rep_lane, c.rest_lane "
        "FROM canonical_activities a "
        "LEFT JOIN sport_reclassifications r USING (activity_id) "
        "LEFT JOIN distance_corrections c USING (activity_id) "
        "LEFT JOIN hr_misreadings h USING (activity_id)"
    )
    con.execute(
        "CREATE OR REPLACE VIEW laps AS "
        "SELECT l.* REPLACE ("
        "l.distance_m * coalesce(k.scale, c.scale, 1.0) AS distance_m, "
        "CASE WHEN t.moving_distance_m IS NULL THEN l.avg_speed_mps "
        "WHEN t.moving_time_s > 0 THEN t.moving_distance_m / t.moving_time_s END "
        "* coalesce(k.scale, c.scale, 1.0) AS avg_speed_mps, "
        "CASE WHEN h.lap_index IS NULL THEN l.avg_hr_bpm ELSE h.avg_hr_bpm END AS avg_hr_bpm, "
        "CASE WHEN h.lap_index IS NULL THEN l.max_hr_bpm ELSE h.max_hr_bpm END AS max_hr_bpm), "
        "t.moving_time_s, "
        "t.moving_distance_m * coalesce(k.scale, c.scale, 1.0) AS moving_distance_m "
        "FROM canonical_laps l "
        "LEFT JOIN distance_corrections c USING (activity_id) "
        "LEFT JOIN lap_corrections k USING (activity_id, lap_index) "
        "LEFT JOIN lap_moving_times t ON t.activity_id = l.activity_id "
        "AND t.lap_index = l.lap_index "
        "LEFT JOIN lap_heart_rates h ON h.activity_id = l.activity_id "
        "AND h.lap_index = l.lap_index"
    )

    # One Parquet file per activity, so the view is a glob rather than a list.
    # A full export is thousands of files and listing them all would make the
    # view definition grow without bound.
    #
    # union_by_name lets a glob read a column that only some files carry, but
    # it has to open every file's footer to do it, and the view binds when the
    # connection opens rather than at first query. Measured over the real store
    # as the DESCRIBE that binds the view:
    #
    #   canonical streams, 1944 files:    6.8 ms plain, 137.2 ms unioned
    #   derived streams_1hz, 307 files:   1.5 ms plain,   9.0 ms unioned
    #
    # The cost is linear in file count, so it grows with the athlete's history.
    # Only the derived grid pays it. Each generation's grid is written whole
    # by one code version before any reader sees it, but a store written
    # before generations rewrote its grid in place, one activity at a time,
    # and can still hold grids of more than one ANALYSIS_VERSION until its
    # first recompute under generations. The canonical stream schema changes
    # far more rarely, so paying 137 ms on every connection to anticipate it is
    # the wrong trade. The API opens one connection per derived generation and
    # takes a cursor per request, so this cost is paid once per recompute
    # rather than once per request, but it is still the cost of anticipating a
    # change that the canonical layer rarely makes.
    #
    # The canonical glob therefore cannot tell an absent column from a
    # discarded one, and says so rather than guessing. It says so at the point
    # the column is read, not when the connection opens, so a stale stream
    # directory never makes the rest of the store unreachable. A partial
    # re-ingest is not enough to recover; only --force rewrites every file.
    for name, directory, schema, union in (
        ("streams", paths.streams_dir, STREAM_SCHEMA, False),
        ("streams_1hz", paths.derived_streams_dir, GRID_SCHEMA, True),
    ):
        types = _register_schema(con, name, schema)
        if any(directory.glob("*.parquet")):
            pattern = _sql_string(directory / "*.parquet")
            options = ", union_by_name=true" if union else ""
            _parquet_view(
                con,
                name,
                f"read_parquet({pattern}{options})",
                types,
                directory,
                absent_is_null=union,
            )
        else:
            _empty_view(con, name, types)

    return con
