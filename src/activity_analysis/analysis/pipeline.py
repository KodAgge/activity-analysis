"""Rebuild the derived layer from the canonical store.

Always a full rebuild. Measured on 2026-08-29, reading and resampling the
whole running history takes 1.3 seconds, so an incremental path would be more
code than the thing it accelerates, and a stale derived row is a silent bug
rather than a loud one.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date
from typing import Any

import pandas as pd

from activity_analysis.analysis.age_grade import age_grade_rows, bundled_table
from activity_analysis.analysis.athlete import athlete_table, resolve_athletes
from activity_analysis.analysis.best_efforts import (
    best_efforts,
    grid_jump_reason,
    speed_is_measured,
)
from activity_analysis.analysis.efficiency import (
    ActivitySample,
    efficiency_rows,
    smooth_efficiency,
)
from activity_analysis.analysis.fitness import fitness_rows
from activity_analysis.analysis.fitness import local_date as _local_date
from activity_analysis.analysis.load import daily_series, hr_histogram, weekly_series
from activity_analysis.analysis.metrics import activity_metrics
from activity_analysis.analysis.official_distance import (
    Correction,
    correct_activities,
    correct_activity,
    correction_for,
    scale_grid,
    scale_laps,
)
from activity_analysis.analysis.profile import (
    observations_for_sport,
    profile_at,
    version_profile,
)
from activity_analysis.analysis.reclassification import (
    WALK_SPORT,
    WALK_THRESHOLD_MPS,
    is_walk,
)
from activity_analysis.analysis.resample import resample_heart_rate, resample_to_1hz
from activity_analysis.analysis.rest_days import days_since_previous_run
from activity_analysis.analysis.routes import (
    RunInput,
    group_routes,
    resample_trace,
    route_tables,
)
from activity_analysis.analysis.run_spike import longest_prior_runs
from activity_analysis.analysis.tags import TagHistory, classify_effort
from activity_analysis.analysis.territory import Track, claim_territory, territory_tables
from activity_analysis.analysis.threshold import estimate_at, run_readings, zone_boundaries
from activity_analysis.analysis.tracks import simplify_track
from activity_analysis.analysis.trimp import max_at, peak_hr, rest_at, run_trimp, trimp_by_zone
from activity_analysis.analysis.vo2max_norms import vo2max_percentile_rows
from activity_analysis.analysis.zones import zone_time
from activity_analysis.config import (
    ANALYSIS_VERSION,
    LEGACY_GENERATION,
    CorruptGenerationPointer,
    Paths,
)
from activity_analysis.corrections import CorrectionsError
from activity_analysis.corrections import read as read_corrections
from activity_analysis.models import (
    ACTIVITY_EFFICIENCY_SCHEMA,
    ACTIVITY_METRICS_SCHEMA,
    ACTIVITY_TAG_SCHEMA,
    ACTIVITY_TRACK_SCHEMA,
    AGE_GRADE_SCHEMA,
    ATHLETE_FIT_SCHEMA,
    ATHLETE_SCHEMA,
    BEST_EFFORT_SCHEMA,
    DISTANCE_CORRECTION_SCHEMA,
    FITNESS_SERIES_SCHEMA,
    HR_HISTOGRAM_SCHEMA,
    ROUTE_RUN_SCHEMA,
    ROUTE_SCHEMA,
    RUN_LOAD_SCHEMA,
    SPORT_RECLASSIFICATION_SCHEMA,
    TERRITORY_CLAIM_SCHEMA,
    TERRITORY_PART_SCHEMA,
    TERRITORY_REGION_SCHEMA,
    THRESHOLD_READING_SCHEMA,
    TRAINING_LOAD_WEEKLY_SCHEMA,
    TRAINING_SERIES_SCHEMA,
    VO2MAX_PERCENTILE_SCHEMA,
    ZONE_TIME_ESTIMATED_SCHEMA,
    ZONE_TIME_SCHEMA,
    empty_frame,
)
from activity_analysis.progress import SILENT, Progress
from activity_analysis.settings import read_all as read_athlete_settings
from activity_analysis.store.generations import building_generation
from activity_analysis.store.writer import (
    read_activities,
    read_athlete_details,
    read_derived_stream,
    read_device_vo2max,
    read_laps,
    read_profile_observations,
    read_resting_hr,
    read_stream_positions,
    read_streams,
    write_activity_efficiency,
    write_activity_metrics,
    write_activity_tags,
    write_activity_tracks,
    write_age_grades,
    write_athlete,
    write_athlete_fit,
    write_athlete_profile,
    write_best_efforts,
    write_derived_stream,
    write_device_vo2max_percentiles,
    write_distance_corrections,
    write_fitness_series,
    write_hr_histogram,
    write_route_runs,
    write_routes,
    write_run_load,
    write_sport_reclassifications,
    write_territory_claims,
    write_territory_parts,
    write_territory_regions,
    write_threshold_readings,
    write_training_load,
    write_training_load_weekly,
    write_zone_time,
    write_zone_time_estimated,
)

#: The derived layer is a running application. Other sports stay canonical.
RUNNING_SPORT = "running"

#: Sports whose sessions count towards the training load and nothing else.
#: HIIT is conditioning work by design, and it is how the watch records a
#: Hyrox race, which is mostly running. The other sports stay out: TRIMP
#: would count a round of golf or a walk as load a running plan never plans.
#: See "Load from HIIT" in docs/reference/math/threshold-and-load.md.
LOAD_ONLY_SPORTS = frozenset({"hiit"})


@dataclass
class RecomputeResult:
    activities: int = 0
    best_efforts: int = 0
    zone_rows: int = 0
    profile_intervals: int = 0
    tag_rows: int = 0
    efficiency_rows: int = 0
    fitness_rows: int = 0
    #: Runs with an LTHR reading, runs with a load row, and days in the
    #: daily training load series.
    threshold_readings: int = 0
    run_load_rows: int = 0
    training_load_days: int = 0
    routes: int = 0
    #: Activities of any sport with a track for the browser's thumbnails.
    tracks: int = 0
    #: Runs that claimed ground, and the ground claimed, in m^2.
    territory_claims: int = 0
    territory_area_m2: float = 0.0
    #: Runs counted as walks, which got nothing else from the rebuild.
    reclassified: int = 0
    #: Runs scaled to the official distance the athlete gave.
    distance_corrections: int = 0
    #: Efforts given an age grade, and Garmin VO2max readings placed in a
    #: population, one count per population.
    age_grades: int = 0
    vo2max_percentiles: int = 0
    skipped_no_streams: int = 0
    errors: list[tuple[str, str]] = field(default_factory=list)


def _start_instants(runs: pd.DataFrame) -> dict[str, pd.Timestamp]:
    """When each run started, by activity id.

    The efficiency tables deliberately carry no instant of their own, so both
    the time term in the shared fit and the trailing windows over the fitted
    rows have to take it from the canonical activities.
    """
    when = pd.to_datetime(runs["start_time_utc"], utc=True)
    return dict(zip(runs["activity_id"].astype(str), when, strict=True))


def _smoothed_in_time_order(rows: pd.DataFrame, runs: pd.DataFrame) -> pd.DataFrame:
    """Put the fitted rows in time order and add their smoothed series.

    ``efficiency_rows`` returns rows in the order the derived grids were
    walked in, which is not the order the runs were run in, and a trailing
    window over the wrong order would average over the future. Both the order
    and the instants are therefore established here rather than assumed.
    """
    instants = pd.to_datetime(rows["activity_id"].map(_start_instants(runs)), utc=True)
    order = instants.sort_values(kind="stable").index
    return smooth_efficiency(
        rows.loc[order].reset_index(drop=True),
        instants.loc[order].reset_index(drop=True),
    )


def _samples_with_years(samples: list[ActivitySample], runs: pd.DataFrame) -> list[ActivitySample]:
    """Fill each sample's ``years`` from the start of the history.

    The shared fit carries a time term so that the athlete getting fitter is
    not absorbed into the speed coefficient, and the origin has to be the
    same for every sample for that term to mean anything.
    """
    if not samples:
        return []
    by_id = _start_instants(runs)
    if not by_id:
        return []
    earliest = min(by_id.values())
    return [
        ActivitySample(
            activity_id=sample.activity_id,
            effort_tag=sample.effort_tag,
            speed=sample.speed,
            hr=sample.hr,
            cadence=sample.cadence,
            years=float((by_id[sample.activity_id] - earliest).days) / 365.25,
            moving_speed_mps=sample.moving_speed_mps,
        )
        for sample in samples
        if sample.activity_id in by_id
    ]


@dataclass
class ThresholdTables:
    """The six tables the threshold and load pass writes."""

    readings: pd.DataFrame
    run_load: pd.DataFrame
    zones: pd.DataFrame
    histogram: pd.DataFrame
    daily: pd.DataFrame
    weekly: pd.DataFrame

    @classmethod
    def empty(cls) -> ThresholdTables:
        return cls(
            empty_frame(THRESHOLD_READING_SCHEMA),
            empty_frame(RUN_LOAD_SCHEMA),
            empty_frame(ZONE_TIME_ESTIMATED_SCHEMA),
            empty_frame(HR_HISTOGRAM_SCHEMA),
            empty_frame(TRAINING_SERIES_SCHEMA),
            empty_frame(TRAINING_LOAD_WEEKLY_SCHEMA),
        )


def _max_hr_by_activity(
    runs: pd.DataFrame, written: set[str], profile: pd.DataFrame
) -> dict[str, float]:
    """Each written run's maximum heart rate in force at its start, NaN without one."""
    out: dict[str, float] = {}
    for _, activity in runs.iterrows():
        activity_id = str(activity["activity_id"])
        if activity_id not in written:
            continue
        settings = profile_at(
            profile, str(activity["athlete_id"]), pd.Timestamp(activity["start_time_utc"])
        )
        max_hr = None if settings is None else settings.get("max_hr_bpm")
        out[activity_id] = float("nan") if max_hr is None or pd.isna(max_hr) else float(max_hr)
    return out


def _setting(settings: pd.Series | None, column: str) -> float | None:
    """One device setting from a ``profile_at`` row, None when absent."""
    value = None if settings is None else settings.get(column)
    return None if value is None or pd.isna(value) else float(value)


def _session_grids(
    paths: Paths, sessions: pd.DataFrame, result: RecomputeResult
) -> dict[str, pd.DataFrame]:
    """The heart-rate grid of every load-only session that has a stream.

    Held in memory rather than written to ``streams_1hz``, which holds runs
    alone: an activity there is an activity in ``activity_metrics``. One
    session that cannot be read is reported and left out, as a run is.
    """
    grids: dict[str, pd.DataFrame] = {}
    for activity_id in sessions["activity_id"].astype(str):
        try:
            streams = read_streams(paths, activity_id)
            if not streams.empty:
                grids[activity_id] = resample_heart_rate(streams)
        except Exception as exc:  # noqa: BLE001 - one bad session must not abort the rebuild
            result.errors.append((activity_id, f"{type(exc).__name__}: {exc}"))
    return grids


def _threshold_tables(
    paths: Paths,
    runs: pd.DataFrame,
    written: set[str],
    efforts: pd.DataFrame,
    excluded: set[str],
    all_out: set[str],
    profile: pd.DataFrame,
    resting: pd.DataFrame,
    sessions: pd.DataFrame,
    session_grids: dict[str, pd.DataFrame],
) -> ThresholdTables:
    """Readings over the whole history, then each run's estimate, zones and TRIMP.

    ``sessions`` are the load-only sessions, HIIT, with their heart-rate grids
    in ``session_grids``. Each is weighed as a run is, on the estimate, rest
    and max in force at its start, and adds its TRIMP but no distance to the
    daily series. It gives no reading and its peak sets no maximum, both of
    which are read from runs alone.

    Each run is judged against the estimate, the resting heart rate and the
    maximum in force at its own start, so a run from three years ago is
    zoned and weighed on the heart of three years ago. Rest is the measured
    28 day median on the run's local date and max the median of the three
    highest peaks in 540 days, each falling back to the device setting with
    a flag (see ``analysis.trimp``). A run with no heart rate gets a
    ``run_load`` row with a null TRIMP and nothing in the zone table: a zero
    would say the run was effortless. So does a run whose rest is at or above
    its max, which only a bad setting can give, since there is no reserve to
    divide by. Zones need an estimate; TRIMP and the histogram do not.
    """
    ordered = runs[runs["activity_id"].astype(str).isin(written)].sort_values(
        "start_time_utc", kind="stable"
    )
    # Only the columns the readings, the zones, the peaks and the histogram
    # read: the whole history's grids are held at once.
    grids = {
        str(activity_id): read_derived_stream(paths, str(activity_id))[["t_s", "hr_bpm", "paused"]]
        for activity_id in ordered["activity_id"]
    }
    readings = run_readings(
        efforts, grids, ordered, excluded, all_out, _max_hr_by_activity(runs, written, profile)
    )
    readings["analysis_version"] = ANALYSIS_VERSION

    # Every run's peak first, since a run's max is read from the peaks of the
    # 540 days up to and including it.
    peaks = pd.DataFrame(
        {
            "athlete_id": ordered["athlete_id"].astype(str).to_numpy(),
            "start_time_utc": ordered["start_time_utc"].to_numpy(),
            "peak_hr_10s_bpm": [
                peak_hr(grids[str(activity_id)]) for activity_id in ordered["activity_id"]
            ],
        }
    ).astype({"peak_hr_10s_bpm": "float64"})
    peaks["start_time_utc"] = pd.to_datetime(peaks["start_time_utc"], utc=True)
    peaks_by_athlete = dict(tuple(peaks.groupby("athlete_id")))
    resting_by_athlete = dict(tuple(resting.groupby(resting["athlete_id"].astype(str))))
    peak_by_run = dict(
        zip(ordered["activity_id"].astype(str), peaks["peak_hr_10s_bpm"], strict=True)
    )

    loaded = ordered
    with_grid = sessions[sessions["activity_id"].astype(str).isin(session_grids)]
    if not with_grid.empty:
        loaded = pd.concat([ordered, with_grid], ignore_index=True).sort_values(
            "start_time_utc", kind="stable"
        )
        grids.update(session_grids)

    load_rows: list[dict[str, Any]] = []
    zone_frames: list[pd.DataFrame] = []
    histogram_frames: list[pd.DataFrame] = []
    for _, activity in loaded.iterrows():
        activity_id = str(activity["activity_id"])
        athlete_id = str(activity["athlete_id"])
        grid = grids[activity_id]
        is_run = activity_id in peak_by_run
        peak = peak_by_run[activity_id] if is_run else peak_hr(grid)
        start = pd.Timestamp(activity["start_time_utc"])
        local_date = _local_date(start, activity["utc_offset_s"])
        settings = profile_at(profile, athlete_id, start)

        rest_measured = rest_at(resting_by_athlete.get(athlete_id, resting.iloc[:0]), local_date)
        rest = (
            rest_measured.bpm if rest_measured is not None else _setting(settings, "resting_hr_bpm")
        )
        max_measured = max_at(peaks_by_athlete.get(athlete_id, peaks.iloc[:0]), start)
        max_bpm = max_measured if max_measured is not None else _setting(settings, "max_hr_bpm")
        # No reserve to divide by when rest is not below max.
        reserve = (
            (rest, max_bpm) if rest is not None and max_bpm is not None and rest < max_bpm else None
        )

        lthr, reading_ids = estimate_at(readings, start)
        histogram = hr_histogram(grid)
        trimp: float | None = None
        if not histogram.empty:
            histogram.insert(0, "activity_id", activity_id)
            histogram_frames.append(histogram)
            if reserve is not None:
                trimp = run_trimp(grid, *reserve)
            if lthr is not None:
                boundaries = zone_boundaries(lthr)
                zones = zone_time(grid, boundaries)
                zones["trimp"] = (
                    float("nan") if reserve is None else trimp_by_zone(grid, boundaries, *reserve)
                )
                zones.insert(0, "activity_id", activity_id)
                zone_frames.append(zones)
        load_rows.append(
            {
                "activity_id": activity_id,
                "start_time_utc": start,
                "local_date": local_date,
                # The daily distance is running distance, there for the legs.
                "distance_m": activity["distance_m"] if is_run else 0.0,
                "lthr_bpm": lthr,
                "reading_ids": reading_ids,
                "trimp": trimp,
                "peak_hr_10s_bpm": peak,
                "rest_bpm": rest,
                "max_bpm": max_bpm,
                "rest_from_setting": rest_measured is None and rest is not None,
                "rest_measured_through": (
                    None if rest_measured is None else rest_measured.measured_through
                ),
                "max_from_setting": max_measured is None and max_bpm is not None,
            }
        )

    tables = ThresholdTables.empty()
    tables.readings = readings
    if load_rows:
        loads = pd.DataFrame(load_rows).astype(
            {
                column: "float64"
                for column in (
                    "distance_m",
                    "lthr_bpm",
                    "trimp",
                    "peak_hr_10s_bpm",
                    "rest_bpm",
                    "max_bpm",
                )
            }
        )
        # Every run counts towards the daily series, one without heart rate
        # too: it adds no TRIMP but its distance, which is there for the legs.
        tables.daily = daily_series(loads[["local_date", "trimp", "distance_m"]])
        tables.weekly = weekly_series(tables.daily)
        tables.run_load = loads.drop(columns=["local_date", "distance_m"])
    if zone_frames:
        tables.zones = pd.concat(zone_frames, ignore_index=True)
    if histogram_frames:
        tables.histogram = pd.concat(histogram_frames, ignore_index=True)
    for frame in (tables.run_load, tables.zones, tables.histogram, tables.daily, tables.weekly):
        frame["analysis_version"] = ANALYSIS_VERSION
    return tables


def _track_rows(
    paths: Paths, activities: pd.DataFrame, result: RecomputeResult, progress: Progress
) -> pd.DataFrame:
    """One ``activity_tracks`` row per activity whose recorded positions make a track."""
    rows: list[dict[str, Any]] = []
    ids = list(activities["activity_id"].astype(str))
    for activity_id in progress.track(ids, "simplifying every activity's track"):
        try:
            positions = read_stream_positions(paths, activity_id)
            track = simplify_track(
                positions["lat_deg"].to_numpy(dtype=float),
                positions["lon_deg"].to_numpy(dtype=float),
            )
        except Exception as exc:  # noqa: BLE001 - one bad activity must not abort the rebuild
            result.errors.append((activity_id, f"track: {type(exc).__name__}: {exc}"))
            continue
        if track is None:
            continue
        rows.append(
            {
                "activity_id": activity_id,
                "lat_deg": track.lat_deg,
                "lon_deg": track.lon_deg,
                "recorded_points": track.recorded_points,
                "tolerance_m": track.tolerance_m,
                "analysis_version": ANALYSIS_VERSION,
            }
        )
    return pd.DataFrame(rows) if rows else empty_frame(ACTIVITY_TRACK_SCHEMA)


def derived_is_behind(paths: Paths) -> bool:
    """Whether the canonical store holds data no published recompute has seen.

    Read from modification times: a generation is published by replacing the
    pointer, so the pointer's time is when the last finished recompute
    finished, and an interrupted one never moved it. A pointer older than
    ``activities.parquet`` or ``resting_hr.parquet`` means the last ingest has
    not been recomputed. The resting series counts because every run's TRIMP
    is weighed against it. Garmin's VO2max history, the export's athlete
    details and the athlete's own settings count because the age grades and
    the VO2max percentiles are read from them, and the athlete's corrections
    because a run's official distance scales everything taken from it.

    A store written before generations has no pointer, and its
    ``territory_parts``, which that recompute wrote last, stands in for it. A
    corrupt pointer names no published recompute, so it is behind.
    """
    if not paths.activities_parquet.is_file():
        return False
    try:
        current = paths.current_generation()
    except CorruptGenerationPointer:
        return True
    if current == LEGACY_GENERATION:
        finished = paths.generation_path(LEGACY_GENERATION) / paths.territory_parts_parquet.name
    else:
        finished = paths.generation_pointer
    if not finished.is_file():
        return True
    newest_input = max(
        source.stat().st_mtime
        for source in (
            paths.activities_parquet,
            paths.resting_hr_parquet,
            paths.device_vo2max_parquet,
            paths.athlete_details_parquet,
            paths.athlete_settings,
            paths.corrections,
        )
        if source.is_file()
    )
    return finished.stat().st_mtime < newest_input


def recompute(paths: Paths, progress: Progress = SILENT) -> RecomputeResult:
    """Rebuild every derived table from the canonical layer, as a new generation.

    Written aside and published whole, so a server reading the store goes on
    serving the previous generation until this one is complete. See
    ``store/generations.py``.
    """
    with building_generation(paths) as building:
        return _rebuild(building, progress)


def _rebuild(paths: Paths, progress: Progress) -> RecomputeResult:
    """Write every derived table into the generation ``paths`` is pinned to."""
    paths.ensure()
    result = RecomputeResult()

    activities = read_activities(paths)
    runs = activities[activities["sport"] == RUNNING_SPORT]
    sessions = activities[activities["sport"].isin(LOAD_ONLY_SPORTS)]

    # Scoped to running because zone settings are per sport in FIT. See
    # observations_for_sport for what happens when they are not scoped. Every
    # sport's observations may still confirm the running zone set's maximum,
    # for watches that write none into a running file: infer_missing_max_hr.
    observations = read_profile_observations(paths)
    profile = version_profile(
        observations_for_sport(observations, activities, RUNNING_SPORT), confirming=observations
    )
    profile["analysis_version"] = ANALYSIS_VERSION
    write_athlete_profile(paths, profile)
    result.profile_intervals = len(profile)

    laps_all = read_laps(paths)
    tag_rows: list[dict[str, Any]] = []

    # The official distances the athlete gave, by activity id, and the runs
    # that were races. An unreadable file is reported and corrects nothing,
    # rather than failing the rebuild.
    try:
        stored_corrections = read_corrections(paths)
        official = {
            activity_id: entry.distance_m
            for activity_id, entry in stored_corrections.official_distances.items()
        }
        races = stored_corrections.race_ids()
    except CorrectionsError as exc:
        result.errors.append(("corrections", str(exc)))
        official = {}
        races = set()
    correction_rows: list[Correction] = []

    effort_frames: list[pd.DataFrame] = []
    zone_frames: list[pd.DataFrame] = []
    metric_rows: list[dict[str, Any]] = []
    reclassification_rows: list[dict[str, Any]] = []
    efficiency_samples: list[ActivitySample] = []
    written: set[str] = set()
    # Read here, from the raw stream, because the 1 Hz grid the route pass
    # reads back has interpolated away the identity that shows a derived
    # speed channel; see best_efforts.speed_is_measured.
    speed_measured: set[str] = set()

    for _, activity in progress.track(list(runs.iterrows()), "computing each run"):
        activity_id = str(activity["activity_id"])
        try:
            streams = read_streams(paths, activity_id)
            if streams.empty:
                result.skipped_no_streams += 1
                if activity_id in official:
                    result.errors.append(
                        (activity_id, "official distance not applied: the run has no stream data")
                    )
                continue

            grid = resample_to_1hz(streams)
            grid.insert(0, "activity_id", activity_id)

            # Before anything reads the grid or the activity, so that every
            # distance and speed below is the course's. A correction that
            # cannot apply leaves the run as recorded and says why.
            correction: Correction | None = None
            if activity_id in official:
                try:
                    correction = correction_for(activity, grid, official[activity_id])
                except CorrectionsError as exc:
                    result.errors.append((activity_id, f"official distance not applied: {exc}"))
                else:
                    grid = scale_grid(grid, correction)
                    activity = correct_activity(
                        activity, correction.official_distance_m, correction.scale
                    )

            # First, because it decides whether this is a run at all. A walk
            # recorded on the running profile gets its row here and nothing
            # else: no grid, no efforts, no zones, no tags, and below, no
            # place in any population a run is judged against.
            metrics = {**activity_metrics(grid, activity), "analysis_version": ANALYSIS_VERSION}
            if is_walk(metrics["avg_speed_mps"]):
                reclassification_rows.append(
                    {
                        "activity_id": activity_id,
                        "recorded_sport": RUNNING_SPORT,
                        "sport": WALK_SPORT,
                        "avg_speed_mps": metrics["avg_speed_mps"],
                        "threshold_mps": WALK_THRESHOLD_MPS,
                        "analysis_version": ANALYSIS_VERSION,
                    }
                )
                if correction is not None:
                    correction_rows.append(correction)
                continue

            measured = speed_is_measured(streams)
            if measured:
                speed_measured.add(activity_id)
            efforts = best_efforts(grid, speed_is_measured=measured)
            if not efforts.empty:
                efforts.insert(0, "activity_id", activity_id)
                efforts["analysis_version"] = ANALYSIS_VERSION

            settings = profile_at(
                profile, str(activity["athlete_id"]), pd.Timestamp(activity["start_time_utc"])
            )
            boundaries = (
                []
                if settings is None or settings["hr_zone_boundaries"] is None
                else list(settings["hr_zone_boundaries"])
            )
            zones = zone_time(grid, boundaries)
            if not zones.empty:
                zones.insert(0, "activity_id", activity_id)
                zones["analysis_version"] = ANALYSIS_VERSION

            # The fallback is a threshold input to interval_reps, not a pace: a
            # rep needs lap pace <= avg_moving_pace * REP_PACE_FRACTION, so a
            # high fallback (e.g. infinity) makes that threshold unreachably
            # loose and lets every qualifying-cadence lap score as a rep with
            # no reliable average behind it. 0.0 makes the threshold
            # unreachable in the correct direction instead: no positive lap
            # pace is at or below zero, so a missing or zero distance yields
            # no reps rather than every lap being "fast".
            avg_moving_pace = (
                metrics["moving_time_s"] / (metrics["distance_m"] / 1000.0)
                if metrics["distance_m"] > 0
                else 0.0
            )
            # interval_reps reads adjacency between consecutive rows, so this
            # order is load-bearing rather than cosmetic: a rep is a lap with
            # a recovery lap immediately beside it in recorded order, not in
            # whatever order the laps Parquet happens to store them.
            activity_laps = laps_all[laps_all["activity_id"] == activity_id].sort_values(
                "lap_index"
            )
            if correction is not None:
                activity_laps = scale_laps(activity_laps, correction.scale)
            max_hr = None if settings is None else settings.get("max_hr_bpm")
            effort = classify_effort(activity_laps, grid, avg_moving_pace, max_hr)

            # Nothing is recorded until every computation for this activity
            # has succeeded, so an activity in streams_1hz is an activity in
            # activity_metrics.
            write_derived_stream(paths, activity_id, grid)
            written.add(activity_id)
            result.activities += 1
            if correction is not None:
                correction_rows.append(correction)
            if not efforts.empty:
                effort_frames.append(efforts)
            if not zones.empty:
                zone_frames.append(zones)
            metric_rows.append(metrics)
            if effort.tag is not None:
                tag_rows.append(
                    {
                        "activity_id": activity_id,
                        "kind": "effort",
                        "tag": effort.tag,
                        "distance_key": None,
                        "rep_count": effort.rep_count,
                        "rep_pattern": effort.rep_pattern,
                        "reason": effort.reason,
                        "analysis_version": ANALYSIS_VERSION,
                    }
                )
            # Indoor runs are excluded here rather than inside efficiency.py,
            # because that module reads no store and cannot know. A treadmill
            # distance comes from an uncalibrated footpod, so its speed is not
            # comparable with an outdoor run's, and this fit exists precisely
            # to compare across runs.
            if not bool(metrics.get("is_indoor")):
                window = grid.loc[~grid["paused"] & ~grid["outage"]]
                efficiency_samples.append(
                    ActivitySample(
                        activity_id=activity_id,
                        effort_tag=effort.tag,
                        speed=window["speed_mps"].to_numpy(dtype=float),
                        hr=window["hr_bpm"].to_numpy(dtype=float),
                        cadence=window["cadence_spm"].to_numpy(dtype=float),
                        years=0.0,  # filled in by _samples_with_years below
                        # `activity_metrics` already stores this division, so
                        # it is read rather than repeated: two copies of one
                        # definition would be free to drift, and the fit's
                        # reading of None as "not known" depends on the null
                        # rule being the same one. See `analysis/metrics.py`.
                        moving_speed_mps=metrics.get("avg_speed_mps"),
                    )
                )
        except Exception as exc:  # noqa: BLE001 - one bad activity must not abort the rebuild
            result.errors.append((activity_id, f"{type(exc).__name__}: {exc}"))

    # Every whole-history pass below reads `runs`, so a walk leaves it here:
    # it is not the previous run of the next one, not one of the runs a long
    # run is measured against, and not a start in the efficiency fit's time
    # term. A run with no streams, or one that failed, stays, because it was
    # not judged and so is still a run.
    walks = {str(row["activity_id"]) for row in reclassification_rows}
    runs = runs[~runs["activity_id"].astype(str).isin(walks)]
    # Every whole-history pass below reads a corrected run at its official
    # distance, as the loop above did.
    corrections_all = (
        pd.DataFrame([{**asdict(c), "analysis_version": ANALYSIS_VERSION} for c in correction_rows])
        if correction_rows
        else empty_frame(DISTANCE_CORRECTION_SCHEMA)
    )
    runs = correct_activities(runs, corrections_all)
    reclassifications_all = (
        pd.DataFrame(reclassification_rows)
        if reclassification_rows
        else empty_frame(SPORT_RECLASSIFICATION_SCHEMA)
    )

    efforts_all = (
        pd.concat(effort_frames, ignore_index=True)
        if effort_frames
        else empty_frame(BEST_EFFORT_SCHEMA)
    )
    zones_all = (
        pd.concat(zone_frames, ignore_index=True) if zone_frames else empty_frame(ZONE_TIME_SCHEMA)
    )
    metrics_all = pd.DataFrame(metric_rows) if metric_rows else empty_frame(ACTIVITY_METRICS_SCHEMA)

    # Whole-history, like the tag flags and the phase 4 passes below, and
    # contained the same way: a failure here must still leave every table
    # rewritten, with the column left null rather than guessed. Over every
    # running activity rather than only `written`: a run with no streams, or
    # one whose grid failed, still happened, so it is still the next run's
    # previous run, though it gets no row of its own.
    try:
        gaps = days_since_previous_run(runs)
        metrics_all["days_since_previous_run"] = (
            metrics_all["activity_id"].map(gaps).astype("Int32")
        )
    except Exception as exc:  # noqa: BLE001 - the table still has to be written
        result.errors.append(("rest_days", f"{type(exc).__name__}: {exc}"))
        metrics_all["days_since_previous_run"] = pd.array([pd.NA] * len(metrics_all), dtype="Int32")

    # The single-run spike, over the same whole history and contained the
    # same way: a run with no streams still happened, so it can be the
    # longest run another is measured against.
    try:
        spikes = longest_prior_runs(runs)
        ids = metrics_all["activity_id"].astype(str)
        for column in ("longest_prior_30d_m", "longest_prior_30d_ratio"):
            metrics_all[column] = ids.map(spikes[column]).astype("float64")
    except Exception as exc:  # noqa: BLE001 - the table still has to be written
        result.errors.append(("run_spike", f"{type(exc).__name__}: {exc}"))
        for column in ("longest_prior_30d_m", "longest_prior_30d_ratio"):
            metrics_all[column] = float("nan")

    # A treadmill effort's distance comes from an uncalibrated footpod, so it
    # must not become a personal record, and it must not become the baseline a
    # later outdoor record has to beat either. See the invariant under "Best
    # efforts" in docs/reference/derived-layer.md. A null flag means not known
    # rather than outdoor, so it is excluded on the same side as a treadmill.
    not_known_outdoors = set(
        metrics_all.loc[~metrics_all["is_indoor"].eq(False), "activity_id"].astype(str)
    )

    progress.stage("comparing runs across the history")
    # The history flags run after the per-activity loop because they need the
    # whole history, but they stay inside the same containment: every derived
    # grid is already on disk at this point, so an exception escaping here
    # would leave fresh grids against derived tables that were never
    # rewritten, which is precisely the state the loop above exists to avoid.
    history: TagHistory | None = None
    try:
        history = TagHistory(runs, efforts_all, excluded_activity_ids=not_known_outdoors)
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("activity_tags", f"{type(exc).__name__}: {exc}"))

    if history is not None:
        for activity_id in sorted(written):
            try:
                flags = history.flags(activity_id)
            except Exception as exc:  # noqa: BLE001 - one bad activity must not abort the rebuild
                result.errors.append((activity_id, f"{type(exc).__name__}: {exc}"))
                continue
            for flag in flags:
                tag_rows.append(
                    {
                        "activity_id": activity_id,
                        "kind": "flag",
                        "tag": flag.tag,
                        "distance_key": flag.distance_key,
                        "rep_count": None,
                        "rep_pattern": None,
                        "reason": flag.reason,
                        "analysis_version": ANALYSIS_VERSION,
                    }
                )

    tags_all = pd.DataFrame(tag_rows) if tag_rows else empty_frame(ACTIVITY_TAG_SCHEMA)

    # The efficiency pass needs every activity before any activity's own
    # slope can be shrunk, so it runs here rather than in the loop. Contained
    # the same way the tag history is, and for the same reason: every derived
    # grid is already on disk at this point, so an exception escaping would
    # leave fresh grids against tables that were never rewritten.
    efficiency_frame = empty_frame(ACTIVITY_EFFICIENCY_SCHEMA)
    fit_frame = empty_frame(ATHLETE_FIT_SCHEMA)
    try:
        rows, fit = efficiency_rows(_samples_with_years(efficiency_samples, runs))
        if not rows.empty:
            rows = _smoothed_in_time_order(rows, runs)
            rows["analysis_version"] = ANALYSIS_VERSION
            efficiency_frame = rows
        fit_frame = pd.DataFrame([{**fit, "analysis_version": ANALYSIS_VERSION}]).astype(
            {"activities_in_fit": "int32", "analysis_version": "int32"}
        )
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("efficiency", f"{type(exc).__name__}: {exc}"))

    progress.stage("estimating threshold heart rate and load")
    # The threshold and load pass. Whole-history, since a run's estimate and
    # maximum rest on the runs before it, and contained: a failure leaves all
    # six tables written empty rather than stale. It reads nothing the fitness
    # pass writes, and runs before it because the fitness pass scores the
    # best-efforts band around the runs that gave a threshold reading, beside
    # the races.
    # Outdoor only for the readings, by the rule the records use, because a
    # treadmill's speed would distort which of a run's efforts is its hardest.
    # Only a run the loop above tagged all out gives a reading at all, and
    # only from an effort that was itself hard under the run's maximum.
    try:
        all_out = {
            str(row["activity_id"])
            for row in tag_rows
            if row["kind"] == "effort" and row["tag"] == "all_out"
        }
        threshold = _threshold_tables(
            paths,
            runs,
            written,
            efforts_all,
            not_known_outdoors,
            all_out,
            profile,
            read_resting_hr(paths),
            sessions,
            _session_grids(paths, sessions, result),
        )
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("threshold", f"{type(exc).__name__}: {exc}"))
        threshold = ThresholdTables.empty()

    progress.stage("estimating fitness and race predictions")
    # The fitness pass. Whole-history like the tag flags above, and inside the
    # same containment: every grid is already on disk, so a failure here must
    # still leave every table rewritten, with this one empty rather than
    # stale. The grids are read back from the derived layer rather than kept
    # from the loop, so that this block depends on nothing above it except
    # what the loop wrote, the threshold readings and the races: the runs
    # that gave a reading and the runs the athlete raced are the race-like
    # efforts the best-efforts band is scored around. A failed threshold pass
    # leaves only the races to score it around, and with neither the band
    # goes unmeasured rather than scored on every four weeks.
    fitness_all = empty_frame(FITNESS_SERIES_SCHEMA)
    try:
        grids: dict[str, tuple[Any, Any]] = {}
        for activity_id in runs["activity_id"].astype(str):
            if activity_id not in written:
                continue
            grid = read_derived_stream(paths, activity_id)
            grids[activity_id] = (
                grid["speed_mps"].to_numpy(dtype=float),
                grid["hr_bpm"].to_numpy(dtype=float),
            )
        max_hr_by_activity = _max_hr_by_activity(runs, written, profile)
        fitness_all = fitness_rows(
            runs,
            efforts_all,
            grids,
            max_hr_by_activity,
            not_known_outdoors,
            set(threshold.readings["activity_id"].astype(str)) | races,
        )
        if fitness_all.empty:
            fitness_all = empty_frame(FITNESS_SERIES_SCHEMA)
        else:
            fitness_all["analysis_version"] = ANALYSIS_VERSION
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("fitness", f"{type(exc).__name__}: {exc}"))
        fitness_all = empty_frame(FITNESS_SERIES_SCHEMA)

    progress.stage("finding recurring routes")
    # Routes need every run's grid and the whole history's efforts, so they
    # run here, contained like the passes above: a failure still leaves every
    # table rewritten, the route tables empty rather than stale.
    routes_frame, route_runs_frame = empty_frame(ROUTE_SCHEMA), empty_frame(ROUTE_RUN_SCHEMA)
    try:
        route_inputs = []
        jumped: dict[str, str] = {}
        outdoor = metrics_all[metrics_all["has_gps"].eq(True) & metrics_all["is_indoor"].eq(False)]
        by_id = runs.set_index("activity_id")
        for activity_id in sorted(set(outdoor["activity_id"].astype(str)) & written):
            grid = read_derived_stream(paths, activity_id)
            trace = resample_trace(
                grid["distance_m"].to_numpy(dtype=float),
                grid["lat_deg"].to_numpy(dtype=float),
                grid["lon_deg"].to_numpy(dtype=float),
            )
            if trace is None:
                continue
            reason = grid_jump_reason(grid, speed_is_measured=activity_id in speed_measured)
            if reason is not None:
                jumped[activity_id] = reason
            row = outdoor.loc[outdoor["activity_id"] == activity_id].iloc[0]
            route_inputs.append(
                RunInput(
                    activity_id,
                    pd.Timestamp(by_id["start_time_utc"].loc[activity_id]),
                    float(row["distance_m"]),
                    None if pd.isna(row["locality"]) else str(row["locality"]),
                    trace,
                )
            )
        routes_frame, route_runs_frame = route_tables(
            group_routes(route_inputs), runs, metrics_all, efforts_all, jumped
        )
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("routes", f"{type(exc).__name__}: {exc}"))

    progress.stage("mapping territory")
    # Territory needs every outdoor run's positions in start-time order, so it
    # runs here, contained like the passes above: a failure leaves its three
    # tables empty rather than stale. Outdoor is the routes rule, `has_gps`
    # and explicitly not `is_indoor`; GPX-sourced runs count, because the
    # ground a track encloses does not divide by its noisy speed.
    claims_frame = empty_frame(TERRITORY_CLAIM_SCHEMA)
    regions_frame = empty_frame(TERRITORY_REGION_SCHEMA)
    parts_frame = empty_frame(TERRITORY_PART_SCHEMA)
    try:
        outdoor = metrics_all[metrics_all["has_gps"].eq(True) & metrics_all["is_indoor"].eq(False)]
        starts = runs.set_index("activity_id")["start_time_utc"]
        tracks = []
        for _, row in outdoor.iterrows():
            activity_id = str(row["activity_id"])
            if activity_id not in written:
                continue
            grid = read_derived_stream(paths, activity_id)
            tracks.append(
                Track(
                    activity_id,
                    pd.Timestamp(starts.loc[activity_id]),
                    grid["lat_deg"].to_numpy(dtype=float),
                    grid["lon_deg"].to_numpy(dtype=float),
                    None if pd.isna(row["locality"]) else str(row["locality"]),
                    None if pd.isna(row["country"]) else str(row["country"]),
                )
            )
        territory = claim_territory(tracks)
        claims_frame, regions_frame, parts_frame = territory_tables(territory)
        result.territory_claims = int(claims_frame["region_id"].notna().sum())
        result.territory_area_m2 = float(regions_frame["area_m2"].sum())
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("territory", f"{type(exc).__name__}: {exc}"))
        claims_frame = empty_frame(TERRITORY_CLAIM_SCHEMA)
        regions_frame = empty_frame(TERRITORY_REGION_SCHEMA)
        parts_frame = empty_frame(TERRITORY_PART_SCHEMA)

    # Every activity's track, of every sport, for the activity browser's
    # thumbnails. From the canonical stream rather than the 1 Hz grid, which
    # exists for running alone. Contained per activity like the loop above,
    # and the table is written whole either way.
    tracks_frame = _track_rows(paths, activities, result, progress)
    result.tracks = len(tracks_frame)

    progress.stage("grading against age and sex")
    # The athlete's sex and age, and what they grade. Contained like the
    # passes above: an unreadable settings file or a failure here leaves the
    # three tables written empty rather than stale, and the error reported.
    athlete_frame = empty_frame(ATHLETE_SCHEMA)
    age_grades_all = empty_frame(AGE_GRADE_SCHEMA)
    percentiles_all = empty_frame(VO2MAX_PERCENTILE_SCHEMA)
    try:
        athletes = resolve_athletes(
            activities["athlete_id"].astype(str),
            settings=read_athlete_settings(paths, today=date.today()),
            details=read_athlete_details(paths),
            observations=observations,
        )
        athlete_frame = athlete_table(athletes)
        athlete_frame["analysis_version"] = ANALYSIS_VERSION
        grades = age_grade_rows(
            efforts_all,
            runs,
            excluded_activity_ids=not_known_outdoors,
            athletes=athletes,
            table=bundled_table(),
        )
        if not grades.empty:
            grades["analysis_version"] = ANALYSIS_VERSION
            age_grades_all = grades
        placed = vo2max_percentile_rows(read_device_vo2max(paths), athletes)
        if not placed.empty:
            placed["analysis_version"] = ANALYSIS_VERSION
            percentiles_all = placed
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("athlete", f"{type(exc).__name__}: {exc}"))
        athlete_frame = empty_frame(ATHLETE_SCHEMA)
        age_grades_all = empty_frame(AGE_GRADE_SCHEMA)
        percentiles_all = empty_frame(VO2MAX_PERCENTILE_SCHEMA)

    write_sport_reclassifications(paths, reclassifications_all)
    write_distance_corrections(paths, corrections_all)
    write_best_efforts(paths, efforts_all)
    write_zone_time(paths, zones_all)
    write_activity_metrics(paths, metrics_all)
    write_activity_tags(paths, tags_all)

    # The three phase 4 tables, filled by the efficiency and fitness passes
    # above. Empty rather than absent when a pass produced nothing, so every
    # consumer reads a table with no rows instead of branching on existence.
    write_activity_efficiency(paths, efficiency_frame)
    write_athlete_fit(paths, fit_frame)
    write_fitness_series(paths, fitness_all)

    write_threshold_readings(paths, threshold.readings)
    write_run_load(paths, threshold.run_load)
    write_zone_time_estimated(paths, threshold.zones)
    write_hr_histogram(paths, threshold.histogram)
    write_training_load(paths, threshold.daily)
    write_training_load_weekly(paths, threshold.weekly)

    write_athlete(paths, athlete_frame)
    write_age_grades(paths, age_grades_all)
    write_device_vo2max_percentiles(paths, percentiles_all)

    write_routes(paths, routes_frame)
    write_route_runs(paths, route_runs_frame)

    write_territory_claims(paths, claims_frame)
    write_territory_regions(paths, regions_frame)
    write_territory_parts(paths, parts_frame)

    write_activity_tracks(paths, tracks_frame)

    result.age_grades = len(age_grades_all)
    result.vo2max_percentiles = len(percentiles_all)
    result.reclassified = len(reclassifications_all)
    result.distance_corrections = len(corrections_all)
    result.best_efforts = len(efforts_all)
    result.efficiency_rows = len(efficiency_frame)
    result.zone_rows = len(zones_all)
    result.tag_rows = len(tags_all)
    result.fitness_rows = len(fitness_all)
    result.routes = len(routes_frame)
    result.threshold_readings = len(threshold.readings)
    result.run_load_rows = len(threshold.run_load)
    result.training_load_days = len(threshold.daily)
    return result
