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
from activity_analysis.analysis.ceiling_pace import CeilingRun, ceiling_paces, ceiling_run
from activity_analysis.analysis.efficiency import (
    ActivitySample,
    efficiency_rows,
    smooth_efficiency,
)
from activity_analysis.analysis.fitness import fitness_rows, race_scorecard, with_race_day_range
from activity_analysis.analysis.fitness import local_date as _local_date
from activity_analysis.analysis.hr_misreading import (
    Misreading,
    at_speeds_of,
    estimated_heart_rate,
    find_misreading,
    kept_mean,
    lap_heart_rates,
    leave_out,
    misread_seconds,
)
from activity_analysis.analysis.load import (
    daily_series,
    hr_histogram,
    weekly_estimated,
    weekly_series,
)
from activity_analysis.analysis.metrics import activity_metrics, lap_moving_times
from activity_analysis.analysis.official_distance import (
    Correction,
    correct_activities,
    correct_activity,
    correction_for,
    grid_distance,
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
from activity_analysis.analysis.track_lanes import (
    Stretch,
    correct_grid,
    lane_effect,
    lane_totals,
    lap_scales,
    step_factors,
)
from activity_analysis.analysis.track_runs import (
    SURFACE_TRACK,
    TrackInput,
    surface_of,
    track_tables,
)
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
from activity_analysis.corrections import CorrectionsError, Lanes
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
    CEILING_PACE_SCHEMA,
    DISTANCE_CORRECTION_SCHEMA,
    FITNESS_SERIES_SCHEMA,
    HR_HISTOGRAM_SCHEMA,
    HR_MISREADING_SCHEMA,
    LAP_CORRECTION_SCHEMA,
    LAP_HEART_RATE_SCHEMA,
    LAP_MOVING_TIME_SCHEMA,
    PREDICTION_ERROR_SCHEMA,
    RACE_SCORECARD_SCHEMA,
    ROUTE_RUN_SCHEMA,
    ROUTE_SCHEMA,
    RUN_LOAD_SCHEMA,
    SPORT_RECLASSIFICATION_SCHEMA,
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
    empty_frame,
)
from activity_analysis.progress import SILENT, Progress
from activity_analysis.settings import read_all as read_athlete_settings
from activity_analysis.store.generations import building_generation, generation_started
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
    write_ceiling_paces,
    write_derived_stream,
    write_device_vo2max_percentiles,
    write_distance_corrections,
    write_fitness_series,
    write_hr_histogram,
    write_hr_misreadings,
    write_lap_corrections,
    write_lap_heart_rates,
    write_lap_moving_times,
    write_prediction_errors,
    write_race_scorecard,
    write_route_runs,
    write_routes,
    write_run_load,
    write_sport_reclassifications,
    write_territory_claims,
    write_territory_parts,
    write_territory_regions,
    write_threshold_readings,
    write_track_runs,
    write_tracks,
    write_training_load,
    write_training_load_weekly,
    write_zone_time,
    write_zone_time_estimated,
)

#: The derived layer is a running application. Other sports stay canonical.
RUNNING_SPORT = "running"

#: Sports whose sessions count towards the training load and nothing else:
#: cardio, whose cost the heart rate measures. Each is a FIT ``sport`` and the
#: ``sub_sport`` it counts under, None for any. Left out: the rest of
#: ``training``, the gym, whose load is on the muscles, and a ``training``
#: session of no or an unknown ``sub_sport``, which may be the gym;
#: ``walking``, ``hiking`` and ``golf``, hours of low heart rate that would
#: weigh as much as a run; ``alpine_skiing`` and ``rock_climbing``, where
#: lifts, height and grip move the heart rate as much as work does. A sport
#: named in neither place adds nothing, and a run counted as a walk stays out
#: too. See "Load from other cardio" in
#: docs/reference/math/threshold-and-load.md.
LOAD_ONLY_SPORTS: frozenset[tuple[str, str | None]] = frozenset(
    {
        ("hiit", None),  # conditioning work, and how the watch records a Hyrox race
        ("tennis", None),  # an hour or more of repeated sprints
        ("racket", None),  # padel and pickleball, played as tennis is
        ("cycling", None),  # endurance work, outdoors and on a trainer
        ("rowing", None),  # endurance work, on water and on a machine
        ("swimming", None),  # endurance work, in a pool and in open water
        ("cross_country_skiing", None),  # endurance work of the whole body
        ("fitness_equipment", None),  # the cardio machines: stair climber, elliptical
        ("training", "cardio_training"),  # Garmin's Cardio mode, conditioning by its name
    }
)


def is_load_only(sport: str | None, sub_sport: str | None) -> bool:
    """Whether a session of another sport counts towards the training load."""
    return (sport, None) in LOAD_ONLY_SPORTS or (sport, sub_sport) in LOAD_ONLY_SPORTS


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
    #: Runs told from the trace to have been run on a 400 m track.
    track_runs: int = 0
    #: Runs whose first minutes of heart rate were wrong and are left out.
    hr_misreadings: int = 0
    #: Runs that claimed ground, and the ground claimed, in m^2.
    territory_claims: int = 0
    territory_area_m2: float = 0.0
    #: Runs counted as walks, which got nothing else from the rebuild.
    reclassified: int = 0
    #: Runs scaled to the official distance the athlete gave.
    distance_corrections: int = 0
    #: Track runs measured along the lanes the athlete gave.
    lane_corrections: int = 0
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
            climb=sample.climb,
            advance=sample.advance,
            t_s=sample.t_s,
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
    misreadings: dict[str, Misreading],
) -> ThresholdTables:
    """Readings over the whole history, then each run's estimate, zones and TRIMP.

    ``sessions`` are the load-only sessions, other cardio, with their
    heart-rate grids in ``session_grids``. Each is weighed as a run is, on the
    estimate, rest and max in force at its start, and adds its TRIMP but no
    distance to the daily series, which keeps the runs' part of the TRIMP
    apart. It gives no reading and its peak sets no maximum, both of which are
    read from runs alone.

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

    A run in ``misreadings`` starts with heart rate the watch read wrong. The
    readings, peaks, zones and histogram leave those seconds out, and the
    zones' TRIMP with them. The run's own TRIMP cannot, since a run without
    its first minutes would weigh too little, so they count at an estimate,
    which ``trimp_estimated`` says the size of.
    """
    ordered = runs[runs["activity_id"].astype(str).isin(written)].sort_values(
        "start_time_utc", kind="stable"
    )
    # Only the columns the readings, the zones, the load, the peaks and the
    # histogram read: the whole history's grids are held at once.
    grids = {
        str(activity_id): read_derived_stream(
            paths, str(activity_id), ["t_s", "hr_bpm", "hr_recorded_bpm", "paused"]
        )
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
        trimp_estimated: float | None = None
        if not histogram.empty:
            histogram.insert(0, "activity_id", activity_id)
            histogram_frames.append(histogram)
            if reserve is not None:
                measured = run_trimp(grid, *reserve)
                misreading = misreadings.get(activity_id)
                trimp = (
                    measured
                    if misreading is None
                    else run_trimp(estimated_heart_rate(grid, misreading), *reserve)
                )
                if trimp is not None:
                    trimp_estimated = trimp - (measured or 0.0)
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
                # A plan plans running, so it is compared with the runs alone.
                "trimp_running": trimp if is_run else 0.0,
                "trimp_estimated": trimp_estimated,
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
                    "trimp_running",
                    "trimp_estimated",
                    "peak_hr_10s_bpm",
                    "rest_bpm",
                    "max_bpm",
                )
            }
        )
        # Every run counts towards the daily series, one without heart rate
        # too: it adds no TRIMP but its distance, which is there for the legs.
        tables.daily = daily_series(loads[["local_date", "trimp", "trimp_running", "distance_m"]])
        tables.weekly = weekly_series(tables.daily)
        tables.weekly["trimp_estimated"] = (
            tables.weekly["week_start"].map(weekly_estimated(loads)).fillna(0.0)
        )
        tables.run_load = loads.drop(columns=["local_date", "trimp_running", "distance_m"])
    if zone_frames:
        tables.zones = pd.concat(zone_frames, ignore_index=True)
    if histogram_frames:
        tables.histogram = pd.concat(histogram_frames, ignore_index=True)
    for frame in (tables.run_load, tables.zones, tables.histogram, tables.daily, tables.weekly):
        frame["analysis_version"] = ANALYSIS_VERSION
    return tables


def _ceiling_runs(
    samples: list[ActivitySample],
    runs: pd.DataFrame,
    metrics: pd.DataFrame,
    loads: pd.DataFrame,
) -> list[CeilingRun]:
    """The outdoor runs that say which pace a heart rate ceiling is run at.

    ``samples`` has no indoor run. A GPX-sourced run is left out for its speed,
    and a track run because the watch's distance round an oval is off. An
    unknown surface, a failed track pass, leaves nothing out.
    """
    usable = metrics[metrics["is_gpx_sourced"].eq(False) & metrics["surface"].ne(SURFACE_TRACK)]
    comparable = set(usable["activity_id"].astype(str))
    days = {
        str(activity_id): _local_date(pd.Timestamp(start), offset)
        for activity_id, start, offset in zip(
            runs["activity_id"], runs["start_time_utc"], runs["utc_offset_s"], strict=True
        )
    }
    rests = dict(zip(loads["activity_id"].astype(str), loads["rest_bpm"], strict=True))
    found = [
        ceiling_run(sample, days[sample.activity_id], rests.get(sample.activity_id))
        for sample in samples
        if sample.activity_id in comparable and sample.activity_id in days
    ]
    return [run for run in found if run is not None]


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
    because a run's official distance or lanes scale everything taken from it.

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
    # A correction can be saved in the app while a recompute runs, after it read
    # the file, so this one input is held against when the recompute started.
    # Its name holds that to the second, rounded down.
    if current != LEGACY_GENERATION and paths.corrections.is_file():
        started = generation_started(current).timestamp()
        if paths.corrections.stat().st_mtime >= started + 1.0:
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


@dataclass(frozen=True)
class _LanesOnTrack:
    """The lanes the athlete gave a run, and the run's time on the track."""

    given: Lanes
    on_track: tuple[Stretch, ...]

    def apply(self, activity: pd.Series, grid: pd.DataFrame) -> tuple[Correction, pd.DataFrame]:
        """The correction the lanes make, and the grid with it made.

        Raises ``CorrectionsError`` when they cannot be applied.
        """
        rep_lane, rest_lane = self.given.rep_lane, self.given.rest_lane
        effect = lane_effect(lane_totals(self.on_track), rep_lane, rest_lane)
        recorded_on_grid = grid_distance(grid)
        assert recorded_on_grid is not None  # a track run has covered 400 m
        added = effect.on_track_corrected_m - effect.on_track_recorded_m
        session = activity.get("distance_m")
        recorded = None if session is None or pd.isna(session) else float(session)
        correction = Correction(
            activity_id=str(activity["activity_id"]),
            official_distance_m=None,
            # The device's own distance and what the lanes add to it, so the
            # stretches on the road keep its metres here too.
            lane_distance_m=(recorded_on_grid if recorded is None else recorded) + added,
            rep_lane=rep_lane,
            rest_lane=rest_lane,
            recorded_distance_m=recorded,
            grid_distance_m=recorded_on_grid,
            scale=(recorded_on_grid + added) / recorded_on_grid,
        )
        factors = step_factors(self.on_track, rep_lane, rest_lane, len(grid) - 1)
        return correction, correct_grid(grid, factors)


@dataclass
class _RunOutcome:
    """What the rebuild takes from one run before any run is compared with another."""

    #: The ``activity_metrics`` row, None on a run counted as a walk, which
    #: has ``reclassification`` and nothing else.
    metrics: dict[str, Any] | None = None
    efforts: pd.DataFrame = field(default_factory=pd.DataFrame)
    zones: pd.DataFrame = field(default_factory=pd.DataFrame)
    tag: dict[str, Any] | None = None
    sample: ActivitySample | None = None
    #: Read here, from the raw stream, because the 1 Hz grid the route pass
    #: reads back has interpolated away the identity that shows a derived
    #: speed channel; see best_efforts.speed_is_measured.
    speed_is_measured: bool = False
    reclassification: dict[str, Any] | None = None
    correction: Correction | None = None
    lap_corrections: pd.DataFrame = field(default_factory=pd.DataFrame)
    #: The wrong heart rate the run starts with, its average without it, and
    #: the laps it touches.
    misreading: Misreading | None = None
    kept_avg_hr_bpm: float = float("nan")
    lap_heart_rates: pd.DataFrame = field(default_factory=pd.DataFrame)
    lap_moving_times: pd.DataFrame = field(default_factory=pd.DataFrame)


def _compute_run(
    paths: Paths,
    activity: pd.Series,
    laps: pd.DataFrame,
    profile: pd.DataFrame,
    official_m: float | None,
    lanes: _LanesOnTrack | None,
    result: RecomputeResult,
) -> _RunOutcome | None:
    """Everything the run gives on its own, its 1 Hz grid written.

    None when it has no stream, or when ``lanes`` cannot be applied, which
    leaves the outcome it had without them. What went wrong is on ``result``.
    """
    activity_id = str(activity["activity_id"])
    streams = read_streams(paths, activity_id)
    if streams.empty:
        result.skipped_no_streams += 1
        if official_m is not None:
            result.errors.append(
                (activity_id, "official distance not applied: the run has no stream data")
            )
        return None

    grid = resample_to_1hz(streams)
    grid.insert(0, "activity_id", activity_id)

    # Judged once, on the run as the watch recorded it, and nulled here, so
    # that everything below reads the same heart rate.
    misreading = find_misreading(grid)
    grid = leave_out(grid, misreading)

    # Before anything reads the grid or the activity, so that every
    # distance and speed below is the course's, or the lanes'. A correction
    # that cannot apply leaves the run as recorded and says why.
    correction: Correction | None = None
    # interval_reps reads adjacency between consecutive rows, so this order is
    # load-bearing rather than cosmetic: a rep is a lap with a recovery lap
    # immediately beside it in recorded order, not in whatever order the laps
    # Parquet happens to store them.
    laps = laps.sort_values("lap_index")
    # Before a correction, since the laps view scales what it serves of them.
    lap_times = lap_moving_times(laps, grid)
    lap_corrections = empty_frame(LAP_CORRECTION_SCHEMA)
    if official_m is not None:
        try:
            correction = correction_for(activity, grid, official_m)
        except CorrectionsError as exc:
            result.errors.append((activity_id, f"official distance not applied: {exc}"))
        else:
            grid = scale_grid(grid, correction)
            activity = correct_activity(activity, correction.distance_m, correction.scale)
            laps = scale_laps(laps, correction.scale)
    elif lanes is not None:
        try:
            correction, corrected = lanes.apply(activity, grid)
        except CorrectionsError as exc:
            result.errors.append((activity_id, f"lanes not applied: {exc}"))
            return None
        scales = lap_scales(laps, grid, corrected)
        lap_corrections = laps[["activity_id", "lap_index"]].assign(
            scale=scales, analysis_version=ANALYSIS_VERSION
        )
        laps = scale_laps(laps, scales)
        grid = corrected
        activity = correct_activity(activity, correction.distance_m, correction.scale)

    if misreading is not None and correction is not None:
        misreading = at_speeds_of(misreading, grid)

    # First, because it decides whether this is a run at all. A walk
    # recorded on the running profile gets its row here and nothing
    # else: no grid, no efforts, no zones, no tags, and below, no
    # place in any population a run is judged against.
    metrics = {**activity_metrics(grid, activity), "analysis_version": ANALYSIS_VERSION}
    if is_walk(metrics["avg_speed_mps"]):
        # A track run without the lanes, so the lanes are the slip: a walk is
        # no track run, and would lose the control that takes them off again.
        if lanes is not None:
            result.errors.append(
                (activity_id, "lanes not applied: they would make the run slow enough for a walk")
            )
            return None
        return _RunOutcome(
            correction=correction,
            reclassification={
                "activity_id": activity_id,
                "recorded_sport": RUNNING_SPORT,
                "sport": WALK_SPORT,
                "avg_speed_mps": metrics["avg_speed_mps"],
                "threshold_mps": WALK_THRESHOLD_MPS,
                "analysis_version": ANALYSIS_VERSION,
            },
        )

    measured = speed_is_measured(streams)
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
    #
    # Over the session time, which counts recorded standstill, because
    # REP_PACE_FRACTION was calibrated on that average: over the moving time,
    # a session with standing rests would have to run its reps faster still.
    avg_moving_pace = (
        metrics["session_time_s"] / (metrics["distance_m"] / 1000.0)
        if metrics["distance_m"] > 0
        else 0.0
    )
    max_hr = None if settings is None else settings.get("max_hr_bpm")
    effort = classify_effort(laps, grid, avg_moving_pace, max_hr)

    # Indoor runs are excluded here rather than inside efficiency.py,
    # because that module reads no store and cannot know. A treadmill
    # distance comes from an uncalibrated footpod, so its speed is not
    # comparable with an outdoor run's, and this fit exists precisely
    # to compare across runs.
    sample: ActivitySample | None = None
    if not bool(metrics.get("is_indoor")):
        moving = ~grid["paused"] & ~grid["outage"]
        window = grid.loc[moving]
        sample = ActivitySample(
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
            climb=grid["altitude_m"].diff()[moving].to_numpy(dtype=float),
            advance=grid["distance_m"].diff()[moving].to_numpy(dtype=float),
            t_s=window["t_s"].to_numpy(dtype=float),
        )

    # Nothing is recorded until every computation for this activity
    # has succeeded, so an activity in streams_1hz is an activity in
    # activity_metrics.
    write_derived_stream(paths, activity_id, grid)
    return _RunOutcome(
        metrics=metrics,
        efforts=efforts,
        zones=zones,
        tag=None
        if effort.tag is None
        else {
            "activity_id": activity_id,
            "kind": "effort",
            "tag": effort.tag,
            "distance_key": None,
            "rep_count": effort.rep_count,
            "rep_pattern": effort.rep_pattern,
            "reason": effort.reason,
            "analysis_version": ANALYSIS_VERSION,
        },
        sample=sample,
        speed_is_measured=measured,
        correction=correction,
        lap_corrections=lap_corrections,
        misreading=misreading,
        kept_avg_hr_bpm=kept_mean(grid["hr_bpm"].to_numpy(dtype=float), misread_seconds(grid)),
        lap_heart_rates=(
            pd.DataFrame() if misreading is None else lap_heart_rates(laps, grid, misreading)
        ),
        lap_moving_times=lap_times,
    )


def _track_inputs(
    paths: Paths, runs: pd.DataFrame, outcomes: dict[str, _RunOutcome]
) -> list[TrackInput]:
    """Every outdoor run with positions, track runs included, at its recorded distance."""
    starts = _start_instants(runs)
    inputs = []
    for activity_id, outcome in outcomes.items():
        metrics, correction = outcome.metrics, outcome.correction
        if metrics is None or not metrics["has_gps"] or metrics["is_indoor"]:
            continue
        grid = read_derived_stream(
            paths,
            activity_id,
            ["lat_deg", "lon_deg", "distance_m", "speed_mps", "paused", "outage"],
        )
        inputs.append(
            TrackInput(
                activity_id,
                starts[activity_id],
                grid["lat_deg"].to_numpy(dtype=float),
                grid["lon_deg"].to_numpy(dtype=float),
                # A run at its official distance has that on its grid; the
                # track tables describe what the device recorded.
                grid["distance_m"].to_numpy(dtype=float)
                / (1.0 if correction is None else correction.scale),
                ~((grid["paused"] | grid["outage"]) & grid["speed_mps"].isna()).to_numpy(
                    dtype=bool
                ),
            )
        )
    return inputs


def _rebuild(paths: Paths, progress: Progress) -> RecomputeResult:
    """Write every derived table into the generation ``paths`` is pinned to."""
    paths.ensure()
    result = RecomputeResult()

    activities = read_activities(paths)
    runs = activities[activities["sport"] == RUNNING_SPORT]
    load_only = [
        is_load_only(sport, sub_sport)
        for sport, sub_sport in zip(activities["sport"], activities["sub_sport"], strict=True)
    ]
    sessions = activities[pd.Series(load_only, index=activities.index, dtype=bool)]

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

    # The official distances and the lanes the athlete gave, by activity id,
    # and the runs that were races. An unreadable file is reported and corrects
    # nothing, rather than failing the rebuild.
    try:
        stored_corrections = read_corrections(paths)
        official = {
            activity_id: entry.distance_m
            for activity_id, entry in stored_corrections.official_distances.items()
        }
        track_lanes = stored_corrections.track_lanes
        races = stored_corrections.race_ids()
    except CorrectionsError as exc:
        result.errors.append(("corrections", str(exc)))
        official = {}
        track_lanes = {}
        races = set()

    outcomes: dict[str, _RunOutcome] = {}

    def compute(activity: pd.Series, lanes: _LanesOnTrack | None = None) -> None:
        """One run into ``outcomes``, in its place there if it was computed before."""
        activity_id = str(activity["activity_id"])
        try:
            outcome = _compute_run(
                paths,
                activity,
                laps_all[laps_all["activity_id"] == activity_id],
                profile,
                official.get(activity_id),
                lanes,
                result,
            )
        except Exception as exc:  # noqa: BLE001 - one bad activity must not abort the rebuild
            result.errors.append((activity_id, f"{type(exc).__name__}: {exc}"))
            return
        if outcome is not None:
            outcomes[activity_id] = outcome

    for _, activity in progress.track(list(runs.iterrows()), "computing each run"):
        compute(activity)

    progress.stage("telling track runs from road runs")
    # Here rather than with the whole-history passes below, because a track run
    # the athlete gave lanes is computed again with them before those passes
    # read it, and only this pass knows where the track is. Contained like
    # them: a failure leaves the tables empty, the surface null and the runs
    # at the distance the watch recorded.
    ovals_frame, track_runs_frame = empty_frame(TRACK_SCHEMA), empty_frame(TRACK_RUN_SCHEMA)
    surfaces: dict[str, str] | None = None
    try:
        found = track_tables(_track_inputs(paths, runs, outcomes))
        recorded = {str(activity["activity_id"]): activity for _, activity in runs.iterrows()}
        for activity_id, given in track_lanes.items():
            # An official distance covers the whole run, so it wins; and lanes
            # can outlive a run no longer in the store.
            if activity_id in official or activity_id not in outcomes:
                continue
            on_track = found.stretches.get(activity_id)
            if on_track is None:
                result.errors.append((activity_id, "lanes not applied: not a track run"))
                continue
            compute(recorded[activity_id], _LanesOnTrack(given, on_track))
        ovals_frame, track_runs_frame = found.tracks, found.runs
        surfaces = {
            activity_id: surface_of(
                bool(outcome.metrics["is_indoor"]), activity_id in found.stretches
            )
            for activity_id, outcome in outcomes.items()
            if outcome.metrics is not None
        }
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("track_runs", f"{type(exc).__name__}: {exc}"))
    ovals_frame["analysis_version"] = ANALYSIS_VERSION
    track_runs_frame["analysis_version"] = ANALYSIS_VERSION

    written = {key for key, outcome in outcomes.items() if outcome.metrics is not None}
    result.activities = len(written)
    computed = [outcomes[key] for key in outcomes if key in written]
    effort_frames = [outcome.efforts for outcome in computed if not outcome.efforts.empty]
    zone_frames = [outcome.zones for outcome in computed if not outcome.zones.empty]
    metric_rows = [outcome.metrics for outcome in computed]
    tag_rows = [outcome.tag for outcome in computed if outcome.tag is not None]
    efficiency_samples = [outcome.sample for outcome in computed if outcome.sample is not None]
    speed_measured = {key for key in written if outcomes[key].speed_is_measured}
    reclassification_rows = [
        outcome.reclassification
        for outcome in outcomes.values()
        if outcome.reclassification is not None
    ]
    corrected = [outcome for outcome in outcomes.values() if outcome.correction is not None]
    correction_rows = [outcome.correction for outcome in corrected if outcome.correction]
    lap_frames = [
        outcome.lap_corrections for outcome in corrected if not outcome.lap_corrections.empty
    ]

    misread = {key: outcomes[key] for key in outcomes if outcomes[key].misreading is not None}
    misreadings = {
        key: outcome.misreading for key, outcome in misread.items() if outcome.misreading
    }
    misreadings_all = (
        pd.DataFrame(
            [
                {
                    "activity_id": key,
                    **asdict(found),
                    "avg_hr_bpm": misread[key].kept_avg_hr_bpm,
                    "analysis_version": ANALYSIS_VERSION,
                }
                for key, found in misreadings.items()
            ]
        )
        if misreadings
        else empty_frame(HR_MISREADING_SCHEMA)
    )
    lap_heart_frames = [
        outcome.lap_heart_rates.assign(activity_id=key, analysis_version=ANALYSIS_VERSION)
        for key, outcome in misread.items()
        if not outcome.lap_heart_rates.empty
    ]
    lap_heart_rates_all = (
        pd.concat(lap_heart_frames, ignore_index=True)
        if lap_heart_frames
        else empty_frame(LAP_HEART_RATE_SCHEMA)
    )
    lap_time_frames = [
        outcomes[key].lap_moving_times.assign(activity_id=key, analysis_version=ANALYSIS_VERSION)
        for key in outcomes
        if not outcomes[key].lap_moving_times.empty
    ]
    lap_moving_times_all = (
        pd.concat(lap_time_frames, ignore_index=True)
        if lap_time_frames
        else empty_frame(LAP_MOVING_TIME_SCHEMA)
    )

    # Every whole-history pass below reads `runs`, so a walk leaves it here:
    # it is not the previous run of the next one, not one of the runs a long
    # run is measured against, and not a start in the efficiency fit's time
    # term. A run with no streams, or one that failed, stays, because it was
    # not judged and so is still a run.
    walks = {str(row["activity_id"]) for row in reclassification_rows}
    runs = runs[~runs["activity_id"].astype(str).isin(walks)]
    # Every whole-history pass below reads a corrected run at its corrected
    # distance, as its own computation did.
    corrections_all = (
        pd.DataFrame([{**asdict(c), "analysis_version": ANALYSIS_VERSION} for c in correction_rows])
        if correction_rows
        else empty_frame(DISTANCE_CORRECTION_SCHEMA)
    )
    runs = correct_activities(runs, corrections_all)
    lap_corrections_all = (
        pd.concat(lap_frames, ignore_index=True)
        if lap_frames
        else empty_frame(LAP_CORRECTION_SCHEMA)
    )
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
    metrics_all["surface"] = (
        None if surfaces is None else metrics_all["activity_id"].astype(str).map(surfaces)
    )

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
            misreadings,
        )
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("threshold", f"{type(exc).__name__}: {exc}"))
        threshold = ThresholdTables.empty()

    # The pace under a heart rate ceiling. After the load pass, whose resting
    # heart rate each run is scaled by, and contained like the passes around it.
    ceiling_frame = empty_frame(CEILING_PACE_SCHEMA)
    try:
        ceiling_frame = ceiling_paces(
            _ceiling_runs(efficiency_samples, runs, metrics_all, threshold.run_load)
        )
        ceiling_frame["analysis_version"] = ANALYSIS_VERSION
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("ceiling_paces", f"{type(exc).__name__}: {exc}"))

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
    scorecard_all = empty_frame(RACE_SCORECARD_SCHEMA)
    errors_all = empty_frame(PREDICTION_ERROR_SCHEMA)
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
        fitness_all, errors_all = fitness_rows(
            runs,
            efforts_all,
            grids,
            max_hr_by_activity,
            not_known_outdoors,
            set(threshold.readings["activity_id"].astype(str)) | races,
        )
        if fitness_all.empty:
            fitness_all = empty_frame(FITNESS_SERIES_SCHEMA)
        # Only a race among the runs computed here: a mark can outlive its run.
        scorecard_all = race_scorecard(
            fitness_all, runs, efforts_all, races & written, set(official), not_known_outdoors
        )
        fitness_all = with_race_day_range(fitness_all, scorecard_all)
        fitness_all["analysis_version"] = ANALYSIS_VERSION
        scorecard_all["analysis_version"] = ANALYSIS_VERSION
        errors_all["analysis_version"] = ANALYSIS_VERSION
    except Exception as exc:  # noqa: BLE001 - the tables still have to be written
        result.errors.append(("fitness", f"{type(exc).__name__}: {exc}"))
        fitness_all = empty_frame(FITNESS_SERIES_SCHEMA)
        scorecard_all = empty_frame(RACE_SCORECARD_SCHEMA)
        errors_all = empty_frame(PREDICTION_ERROR_SCHEMA)

    progress.stage("finding recurring routes")
    # Routes need every run's grid and the whole history's efforts, so they
    # run here, contained like the passes above: a failure still leaves every
    # table rewritten, the route tables empty rather than stale.
    routes_frame, route_runs_frame = empty_frame(ROUTE_SCHEMA), empty_frame(ROUTE_RUN_SCHEMA)
    try:
        route_inputs = []
        jumped: dict[str, str] = {}
        # Not a track run: laps of one oval follow the same path whatever the
        # session, so ranking them compares a race with a set of intervals. An
        # unknown surface, a failed track pass, leaves nothing out.
        outdoor = metrics_all[
            metrics_all["has_gps"].eq(True)
            & metrics_all["is_indoor"].eq(False)
            & metrics_all["surface"].ne(SURFACE_TRACK)
        ]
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
    # tables empty rather than stale. Outdoor is `has_gps` and explicitly not
    # `is_indoor`, track runs included, which routes leave out; GPX-sourced
    # runs count, because the ground a track encloses does not divide by its
    # noisy speed.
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
    write_lap_corrections(paths, lap_corrections_all)
    write_hr_misreadings(paths, misreadings_all)
    write_lap_heart_rates(paths, lap_heart_rates_all)
    write_lap_moving_times(paths, lap_moving_times_all)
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
    write_race_scorecard(paths, scorecard_all)
    write_prediction_errors(paths, errors_all)

    write_threshold_readings(paths, threshold.readings)
    write_run_load(paths, threshold.run_load)
    write_zone_time_estimated(paths, threshold.zones)
    write_hr_histogram(paths, threshold.histogram)
    write_training_load(paths, threshold.daily)
    write_training_load_weekly(paths, threshold.weekly)

    write_ceiling_paces(paths, ceiling_frame)

    write_athlete(paths, athlete_frame)
    write_age_grades(paths, age_grades_all)
    write_device_vo2max_percentiles(paths, percentiles_all)

    write_routes(paths, routes_frame)
    write_route_runs(paths, route_runs_frame)

    write_territory_claims(paths, claims_frame)
    write_territory_regions(paths, regions_frame)
    write_territory_parts(paths, parts_frame)

    write_tracks(paths, ovals_frame)
    write_track_runs(paths, track_runs_frame)

    write_activity_tracks(paths, tracks_frame)

    result.age_grades = len(age_grades_all)
    result.vo2max_percentiles = len(percentiles_all)
    result.reclassified = len(reclassifications_all)
    result.lane_corrections = int(corrections_all["lane_distance_m"].notna().sum())
    result.distance_corrections = len(corrections_all) - result.lane_corrections
    result.best_efforts = len(efforts_all)
    result.efficiency_rows = len(efficiency_frame)
    result.zone_rows = len(zones_all)
    result.tag_rows = len(tags_all)
    result.fitness_rows = len(fitness_all)
    result.routes = len(routes_frame)
    result.track_runs = len(track_runs_frame)
    result.hr_misreadings = len(misreadings_all)
    result.threshold_readings = len(threshold.readings)
    result.run_load_rows = len(threshold.run_load)
    result.training_load_days = len(threshold.daily)
    return result
