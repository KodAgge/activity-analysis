"""Canonical data model.

Everything here is SI. Pace, formatted local times and imperial units are
presentation concerns handled at the API boundary or in the frontend.

``utc_offset_s`` is the exception that proves the rule: it is not a rendering
of anything, it is a fact the device recorded and the only evidence of what
time of day a run happened. Storing it is what lets the boundary format a
local time instead of guessing one from the reader's own clock.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

import pandas as pd
import pyarrow as pa

from activity_analysis.config import INGEST_VERSION

SOURCE_GARMIN_FIT = "garmin_fit"
#: A FIT file loaded on its own, outside any export, whose origin it cannot
#: tell: the watch's own file, Garmin Connect's "Export Original", or
#: Strava's, which is either the same bytes or a copy with fields removed.
SOURCE_FIT = "fit"
SOURCE_STRAVA_FIT = "strava_fit"
SOURCE_GPX = "gpx"

#: Higher wins when two source files resolve to the same activity identity.
#: ``fit`` sits between the two exports' FIT files because it is at worst
#: Strava's copy and at best Garmin's: ranked so, a Garmin export arriving
#: later replaces it and a Strava export does not, whichever it was.
#: ``docs/reference/math/identity.md`` has every arrival order.
SOURCE_PRIORITY: dict[str, int] = {
    SOURCE_GARMIN_FIT: 4,
    SOURCE_FIT: 3,
    SOURCE_STRAVA_FIT: 2,
    SOURCE_GPX: 1,
}

_TS = pa.timestamp("us", tz="UTC")


@dataclass
class Activity:
    """One recorded session. Field order matches ACTIVITY_SCHEMA."""

    activity_id: str
    athlete_id: str
    source: str
    source_file: str
    source_file_sha256: str
    start_time_utc: datetime
    utc_offset_s: int | None = None
    sport: str | None = None
    sub_sport: str | None = None
    name: str | None = None
    elapsed_time_s: float | None = None
    timer_time_s: float | None = None
    moving_time_s: float | None = None
    distance_m: float | None = None
    ascent_m: float | None = None
    descent_m: float | None = None
    avg_speed_mps: float | None = None
    max_speed_mps: float | None = None
    avg_hr_bpm: float | None = None
    max_hr_bpm: float | None = None
    avg_cadence_spm: float | None = None
    calories: float | None = None
    device_manufacturer: str | None = None
    device_product: str | None = None
    ingested_at: datetime | None = None
    ingest_version: int = INGEST_VERSION


ACTIVITY_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("athlete_id", pa.string()),
        ("source", pa.string()),
        ("source_file", pa.string()),
        ("source_file_sha256", pa.string()),
        ("start_time_utc", _TS),
        ("utc_offset_s", pa.int32()),
        ("sport", pa.string()),
        ("sub_sport", pa.string()),
        ("name", pa.string()),
        ("elapsed_time_s", pa.float64()),
        ("timer_time_s", pa.float64()),
        ("moving_time_s", pa.float64()),
        ("distance_m", pa.float64()),
        ("ascent_m", pa.float64()),
        ("descent_m", pa.float64()),
        ("avg_speed_mps", pa.float64()),
        ("max_speed_mps", pa.float64()),
        ("avg_hr_bpm", pa.float64()),
        ("max_hr_bpm", pa.float64()),
        ("avg_cadence_spm", pa.float64()),
        ("calories", pa.float64()),
        ("device_manufacturer", pa.string()),
        ("device_product", pa.string()),
        ("ingested_at", _TS),
        ("ingest_version", pa.int32()),
    ]
)

LAP_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("lap_index", pa.int32()),
        ("start_time_utc", _TS),
        ("trigger", pa.string()),
        ("elapsed_time_s", pa.float64()),
        ("distance_m", pa.float64()),
        ("avg_speed_mps", pa.float64()),
        ("avg_hr_bpm", pa.float64()),
        ("max_hr_bpm", pa.float64()),
        ("avg_cadence_spm", pa.float64()),
        ("ascent_m", pa.float64()),
        ("descent_m", pa.float64()),
        ("calories", pa.float64()),
    ]
)

STREAM_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("t_s", pa.float64()),
        ("timestamp_utc", _TS),
        ("lat_deg", pa.float64()),
        ("lon_deg", pa.float64()),
        ("altitude_m", pa.float64()),
        ("distance_m", pa.float64()),
        ("speed_mps", pa.float64()),
        ("hr_bpm", pa.float64()),
        ("cadence_spm", pa.float64()),
        ("power_w", pa.float64()),
        ("temperature_c", pa.float64()),
        ("moving", pa.bool_()),
    ]
)

#: The 1 Hz derived grid. One row per second of elapsed time, including
#: seconds spent standing still: the clock never stops, so best-effort
#: windows can span a stop. Across a gap `distance_m` interpolates and the
#: measured channels are null. `paused` marks the stops, gaps and recorded
#: standstill alike, and `outage` the gaps the athlete moved across.
GRID_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("t_s", pa.float64()),
        ("timestamp_utc", _TS),
        ("lat_deg", pa.float64()),
        ("lon_deg", pa.float64()),
        ("altitude_m", pa.float64()),
        ("distance_m", pa.float64()),
        ("speed_mps", pa.float64()),
        #: Null where the watch had not found the pulse, so every reader leaves
        #: those seconds out.
        ("hr_bpm", pa.float64()),
        #: What the watch wrote there too, for the heart rate chart.
        ("hr_recorded_bpm", pa.float64()),
        ("cadence_spm", pa.float64()),
        ("paused", pa.bool_()),
        ("outage", pa.bool_()),
    ]
)

BEST_EFFORT_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("distance_key", pa.string()),
        ("distance_m", pa.float64()),
        ("elapsed_time_s", pa.float64()),
        ("start_t_s", pa.float64()),
        ("end_t_s", pa.float64()),
        ("avg_hr_bpm", pa.float64()),
        ("contains_pause", pa.bool_()),
        ("contains_outage", pa.bool_()),
        ("contains_jump", pa.bool_()),
        ("speed_distance_m", pa.float64()),
        ("distance_trusted", pa.bool_()),
        ("analysis_version", pa.int32()),
    ]
)

#: Long rather than wide: a week's zone distribution is a GROUP BY, and the
#: number of zones is a device setting rather than a constant.
ZONE_TIME_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("zone_index", pa.int32()),
        ("low_bpm", pa.float64()),
        ("high_bpm", pa.float64()),
        ("seconds_s", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per tag, so an activity can carry an exclusive effort
#: classification and any number of additive flags without parallel list
#: columns that can fall out of step with each other.
ACTIVITY_TAG_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        #: "effort" for the exclusive classification, "flag" for an additive fact.
        ("kind", pa.string()),
        ("tag", pa.string()),
        #: The best-effort distance a "pr" row fired at, so a run that records
        #: at five distances carries five distinguishable rows. Null on every
        #: tag that is not about one distance.
        ("distance_key", pa.string()),
        #: The rep count an "intervals" effort row fired at, so a client does
        #: not have to parse it out of "reason". Null on every tag that is
        #: not an "intervals" effort.
        ("rep_count", pa.int32()),
        #: The raw per-lap "R"/"W"/"-" pattern `interval_reps` found, in
        #: recorded order, one character per lap - added ANALYSIS_VERSION 4.
        #: Lets a client colour individual recorded laps without recomputing
        #: analysis.tags's own cadence-and-pace classification. Null on
        #: every tag that is not an "intervals" effort, and on every row
        #: written before this column existed.
        ("rep_pattern", pa.string()),
        #: The numbers that fired it. A classifier whose reasoning is hidden
        #: stops being trusted the first time it is wrong.
        ("reason", pa.string()),
        ("analysis_version", pa.int32()),
    ]
)

ACTIVITY_METRICS_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("elapsed_time_s", pa.float64()),
        ("moving_time_s", pa.float64()),
        ("paused_time_s", pa.float64()),
        #: Elapsed time less only the stops the watch fell silent through:
        #: ``moving_time_s`` with recorded standstill counted. A planned
        #: session's duration includes its standing rests, so this is what it
        #: is compared with, and what the interval rule's average pace is over.
        ("session_time_s", pa.float64()),
        ("distance_m", pa.float64()),
        #: The canonical ``activities.distance_m`` over the
        #: ``moving_time_s`` above, null rather than zero unless both are
        #: strictly positive.
        #:
        #: **Not this table's own ``distance_m``**, which sits one line up and
        #: is the grid's odometer. On a treadmill run the stream's distance is
        #: a footpod estimate and the session total is the authoritative
        #: figure, the maintainer's ruling of 2026-09-12, so the two are
        #: deliberately not a matched pair and dividing one by the other does
        #: not give this column back. See docs/reference/math/units.md.
        #:
        #: This project's own rather than the device's: the canonical
        #: ``activities.avg_speed_mps`` is null on 224 of the 307 real runs
        #: because the device began writing it only in late January 2026, and
        #: where it exists it is an average over the device's own auto-paused
        #: timer rather than over this project's moving time.
        ("avg_speed_mps", pa.float64()),
        ("ascent_per_km_m", pa.float64()),
        ("is_indoor", pa.bool_()),
        #: What the run was run on: "treadmill" where ``is_indoor``, "track"
        #: on a 400 m track, "road" for every other outdoor run. Null when the
        #: track pass failed, so an outdoor run is never called road unchecked.
        #: See ``analysis.track_runs``.
        ("surface", pa.string()),
        ("has_hr", pa.bool_()),
        ("has_gps", pa.bool_()),
        ("is_gpx_sourced", pa.bool_()),
        #: Where the activity started, resolved offline from its first fixed
        #: position against the bundled GeoNames extract - see
        #: ``analysis/places.py``. All four are null together for an activity
        #: with no position at all: every indoor run, and any other whose grid
        #: has no coordinates - 86 of the 307 real ones together.
        ("locality", pa.string()),
        ("country_code", pa.string()),
        ("country", pa.string()),
        #: How far the start was from the place named above. Kept because a
        #: match is not always close - the worst on the real history is
        #: 27.9 km, a remote start with nothing closer in the table - so a
        #: consumer can name the place, name only the country, or say
        #: nothing, rather than having that choice made silently in the
        #: derived layer.
        ("locality_distance_m", pa.float64()),
        #: Local calendar days from the previous running activity's start to
        #: this one's, null for the first run in the history. Whole-history
        #: and instant-ordered, so a filtered read must not recompute it -
        #: see ``analysis/rest_days.py`` and
        #: ``docs/reference/math/rest-days.md``.
        ("days_since_previous_run", pa.int32()),
        #: The longest canonical run distance in the 30 days before this
        #: run's start, 0.0 when that window holds no run, null when the
        #: history does not reach 30 days back. Whole-history like the gap
        #: above - see ``analysis/run_spike.py`` and
        #: ``docs/reference/math/single-run-spike.md``.
        ("longest_prior_30d_m", pa.float64()),
        #: This run's canonical distance over ``longest_prior_30d_m``, null
        #: when that is null or 0.0.
        ("longest_prior_30d_ratio", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Canonical. What the device was configured with when one activity was
#: recorded. These are settings the athlete entered, not measurements.
PROFILE_OBSERVATION_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("athlete_id", pa.string()),
        ("observed_at", _TS),
        ("weight_kg", pa.float64()),
        ("height_m", pa.float64()),
        ("resting_hr_bpm", pa.float64()),
        ("max_hr_bpm", pa.float64()),
        ("hr_zone_boundaries", pa.list_(pa.float64())),
        ("hr_calc_type", pa.string()),
        #: FIT ``user_profile.gender`` as the file names it, ``male`` or
        #: ``female``. Null in a file with no ``user_profile``, and in every
        #: row a store wrote before the column existed, until that file is
        #: ingested again with ``--force``.
        ("sex", pa.string()),
    ]
)

#: Canonical. What a Garmin export's ``user_profile.json`` says about the
#: athlete: sex and birth date. One row per athlete, the export read last
#: winning. The birth date stays in the store: nothing serves it, see
#: docs/reference/math/age-grading.md, "Where sex and age come from".
ATHLETE_DETAILS_SCHEMA = pa.schema(
    [
        ("athlete_id", pa.string()),
        #: ``male`` or ``female``, lower-cased from Garmin's ``MALE``.
        ("sex", pa.string()),
        ("birth_date", pa.date32()),
        ("source_file_sha256", pa.string()),
        ("ingested_at", _TS),
    ]
)

#: Canonical. Garmin's own running VO2max, one row per athlete and calendar
#: day, from a Garmin export's MaxMet files or the Personal API. ``updated_at``
#: is Garmin's ``updateTimestamp``, which states no zone, so it carries none;
#: an API row has none and carries the time of the pull. ``source`` is one of
#: the two constants below. A file written before it existed reads as the
#: export's through ``read_device_vo2max``, which every such row is; the DuckDB
#: view shows it null until the next upsert rewrites the file.
DEVICE_VO2MAX_SCHEMA = pa.schema(
    [
        ("athlete_id", pa.string()),
        ("calendar_date", pa.date32()),
        ("vo2max", pa.float64()),
        ("vo2max_reported", pa.int64()),
        ("device_id", pa.string()),
        ("updated_at", pa.timestamp("us")),
        ("source_file_sha256", pa.string()),
        ("source", pa.string()),
    ]
)

#: ``device_vo2max.source``: a Garmin export's MaxMet file, or the Personal
#: API's daily VO2max. An export row beats an API row for the same day.
VO2MAX_SOURCE_EXPORT = "garmin_export"
VO2MAX_SOURCE_API = "garmin_api"

#: Canonical. The daily resting heart rate, one row per athlete and calendar
#: day, from a Garmin export's UDS files. ``record_version`` is Garmin's
#: ``version`` of that day's record; the higher one wins on a re-export.
RESTING_HR_SCHEMA = pa.schema(
    [
        ("athlete_id", pa.string()),
        ("calendar_date", pa.date32()),
        ("resting_hr_bpm", pa.float64()),
        ("record_version", pa.int64()),
        ("source_file_sha256", pa.string()),
    ]
)

#: Derived. Consecutive identical observations collapsed into one interval.
#: `effective_to` is null for the interval still in force.
ATHLETE_PROFILE_SCHEMA = pa.schema(
    [
        ("athlete_id", pa.string()),
        ("effective_from", _TS),
        ("effective_to", _TS),
        ("weight_kg", pa.float64()),
        ("height_m", pa.float64()),
        ("resting_hr_bpm", pa.float64()),
        ("max_hr_bpm", pa.float64()),
        ("hr_zone_boundaries", pa.list_(pa.float64())),
        ("hr_calc_type", pa.string()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per activity that carried enough signal to fit.
#:
#: Three reference paces rather than one because a single shared slope makes
#: more than one reference redundant: the values would differ by a constant
#: identical for every activity. Each activity's own slope is kept, shrunk
#: toward the shared one by its own precision, so the gap between the slow
#: and fast columns varies run to run and is a real measurement.
ACTIVITY_EFFICIENCY_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        #: The session classification this row was fitted under, copied from
        #: activity_tags so a consumer can narrow the trend without a join.
        ("effort_tag", pa.string()),
        #: The activity's own OLS slope, before shrinkage. Kept so a reader
        #: can see how far shrinkage moved it.
        ("hr_slope_own_bpm_per_mps", pa.float64()),
        #: Moving-block bootstrap, NOT ordinary least squares. Consecutive
        #: grid seconds are autocorrelated and the OLS error is about eight
        #: times too small, which would drive every weight to 1.
        ("hr_slope_se_bpm_per_mps", pa.float64()),
        #: tau^2 / (tau^2 + se^2). Zero means the activity took the shared
        #: slope entirely, which is what a run held at one pace should do.
        ("hr_slope_weight", pa.float64()),
        ("hr_slope_shrunk_bpm_per_mps", pa.float64()),
        ("hr_at_slow_bpm", pa.float64()),
        ("hr_at_median_bpm", pa.float64()),
        ("hr_at_fast_bpm", pa.float64()),
        #: Trailing 42-day means of the three columns above. The raw values
        #: are 3.4 times noisier than the gap between the three references, so
        #: only the smoothed form is readable as three separate series.
        #: See docs/reference/math/efficiency.md.
        ("hr_at_slow_smoothed_bpm", pa.float64()),
        ("hr_at_median_smoothed_bpm", pa.float64()),
        ("hr_at_fast_smoothed_bpm", pa.float64()),
        ("cadence_slope_own_spm_per_mps", pa.float64()),
        ("cadence_slope_se_spm_per_mps", pa.float64()),
        ("cadence_slope_weight", pa.float64()),
        ("cadence_slope_shrunk_spm_per_mps", pa.float64()),
        ("cadence_at_slow_spm", pa.float64()),
        ("cadence_at_median_spm", pa.float64()),
        ("cadence_at_fast_spm", pa.float64()),
        #: Trailing 42-day means of the three columns above, for the same
        #: reason the heart rate ones have them.
        ("cadence_at_slow_smoothed_spm", pa.float64()),
        ("cadence_at_median_smoothed_spm", pa.float64()),
        ("cadence_at_fast_smoothed_spm", pa.float64()),
        #: First-half efficiency against second-half, as a percentage change.
        #: Positive means the second half cost more heart rate per unit
        #: speed, which is the usual direction.
        ("decoupling_pct", pa.float64()),
        #: The mean speed and mean heart rate of each half of the seconds
        #: decoupling_pct compares, so a reader can see which of the two
        #: moved: the percentage rises when heart rate climbs and also when
        #: pace drops. Null together with decoupling_pct.
        ("decoupling_first_speed_mps", pa.float64()),
        ("decoupling_second_speed_mps", pa.float64()),
        ("decoupling_first_hr_bpm", pa.float64()),
        ("decoupling_second_hr_bpm", pa.float64()),
        #: The net climb of each half over its distance, null without altitude.
        ("decoupling_first_slope_m_per_km", pa.float64()),
        ("decoupling_second_slope_m_per_km", pa.float64()),
        #: When the first compared second was, in elapsed seconds from the
        #: run's start: after ten minutes of moving time, or later when the
        #: watch had not found the pulse by then. Null with decoupling_pct.
        ("decoupling_from_t_s", pa.float64()),
        #: Whether this run is in the population decoupling is interpretable
        #: over: an easy or steady run of at least 40 fitted minutes that
        #: ``decoupling_left_out`` does not take out of it.
        ("is_aerobic_long_run", pa.bool_()),
        #: Why a run that is long and easy or steady is still outside it:
        #: ``slope`` when its halves differ too much in slope. Null on every
        #: other run.
        ("decoupling_left_out", pa.string()),
        #: Trailing 90-day mean of decoupling over that population only, so
        #: null on every run outside it.
        ("decoupling_smoothed_pct", pa.float64()),
        #: Seconds that survived every filter and entered the fit, so a
        #: consumer can tell a fit over 40 minutes from one over 6.
        ("fit_seconds", pa.int32()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived, and whole-history: one row, rewritten on every recompute.
#:
#: These are properties of the athlete rather than of any activity, and they
#: are stored rather than recomputed at read time so that every stored
#: efficiency row says which fit it was measured against. They drift as
#: history grows, which is why the analysis version travels with them.
ATHLETE_FIT_SCHEMA = pa.schema(
    [
        ("ref_slow_mps", pa.float64()),
        ("ref_median_mps", pa.float64()),
        ("ref_fast_mps", pa.float64()),
        ("hr_slope_shared_bpm_per_mps", pa.float64()),
        #: Between-activity standard deviation of true slopes, the numerator
        #: of the shrinkage weight. Floored at zero.
        ("hr_slope_tau", pa.float64()),
        ("cadence_slope_shared_spm_per_mps", pa.float64()),
        ("cadence_slope_tau", pa.float64()),
        ("activities_in_fit", pa.int32()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per activity that produced at least one VO2max estimate.
#:
#: Both methods live in one table rather than two because they are indexed
#: identically and are read together on one chart. A run may carry one, the
#: other or both: the heart rate estimate needs a qualifying intensity and a
#: known maximum heart rate, while VDOT needs an eligible best effort, and
#: those are different sets. 84 early runs have no heart rate at all.
FITNESS_SERIES_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        #: Garmin's method. Null when the run did not qualify.
        ("hr_vo2max", pa.float64()),
        #: Trailing 42-day mean of hr_vo2max. This is the reported number;
        #: the raw column above is what a chart draws faintly underneath.
        ("hr_vo2max_smoothed", pa.float64()),
        #: The best VDOT among this activity's eligible best efforts.
        ("vdot", pa.float64()),
        #: The distance key that VDOT came from, so a reader can see whether
        #: a peak came from a 400 m or a half marathon.
        ("vdot_distance_key", pa.string()),
        ("vdot_smoothed", pa.float64()),
        #: The prediction series on this run's local day, in VDOT: the 42-day
        #: mean of each day's mean of the three best runs in the 90 days, and
        #: of the calibrated heart-rate estimate. Null where no day in the 42
        #: has a value. Times are inverted from these on read.
        ("best_efforts_vdot", pa.float64()),
        #: The best-efforts value plus each edge of its measured band, the 16th
        #: and 84th percentiles of where the best run of the next four weeks
        #: fell against the series, scored only on days whose four weeks held a
        #: run that gave a threshold reading or a race, marked with ``correct
        #: race`` or given an official distance. Null on every row when the
        #: history scores fewer than a year of such days, so also when it has
        #: neither threshold readings nor races.
        ("best_efforts_low_vdot", pa.float64()),
        ("best_efforts_high_vdot", pa.float64()),
        ("ordinary_runs_vdot", pa.float64()),
        #: The race-day number: this run's own VDOT and the effort it is, and
        #: the first and last local day on which it is the best run of the 90
        #: days ending that day. It predicts up to 10 km. No two runs share a
        #: day, and the days run on past the newest run. Null on a run that is
        #: never the best.
        ("race_day_vdot", pa.float64()),
        ("race_day_distance_key", pa.string()),
        ("race_day_from", pa.date32()),
        ("race_day_until", pa.date32()),
        #: ``race_day_vdot`` plus the 16th and 84th percentiles of where past
        #: races of up to 10 km fell against it. Null where it is, and on
        #: every row below 10 such races.
        ("race_day_low_vdot", pa.float64()),
        ("race_day_high_vdot", pa.float64()),
        #: Qualifying 30 s segments behind hr_vo2max, so a consumer can tell
        #: an estimate from 10 minutes of data from one from an hour.
        ("qualifying_segments", pa.int32()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per run marked a race or given an official distance: what
#: the race-day number was the day before, against the result. Both as VDOTs,
#: inverted to times on read; the result's own time is measured, so stored.
RACE_SCORECARD_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        #: The race's distance and time, ``fitness.race_result``. Null when no
        #: trusted effort of 1 km or more says what they were, and then so is
        #: every column to ``from_best_run``.
        ("distance_m", pa.float64()),
        ("elapsed_time_s", pa.float64()),
        ("result_vdot", pa.float64()),
        #: Null when nothing predicted the race the day before.
        ("predicted_vdot", pa.float64()),
        #: True up to 10 km, where the best run predicts; false above it,
        #: where the smoothed series does.
        ("from_best_run", pa.bool_()),
        #: The best-efforts series the day before, at every distance: what a
        #: plan's ``expected_vdot`` forecasts. Null before its first value.
        ("trend_vdot", pa.float64()),
        #: True when the run is as long as a standard distance and a shorter
        #: effort in it is much faster than the whole: a warm-up recorded with
        #: a shorter race, or a fade. No result until an official distance.
        ("has_much_faster_part", pa.bool_()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. How far the best-efforts series was from the best run of the 28 days
#: after each day it is scored on, ``fitness.best_efforts_errors``. The band is
#: two quantiles of these, and a goal's odds are the share of them that reach
#: the gap to its target. The error of a day is not known until those 28 days
#: are over.
PREDICTION_ERROR_SCHEMA = pa.schema(
    [
        ("local_date", pa.date32()),
        ("error_vdot", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per recurring route, grouped by ``analysis.routes.group_routes``.
ROUTE_SCHEMA = pa.schema(
    [
        #: The earliest run's activity_id, so the id holds as later runs join.
        ("route_id", pa.string()),
        #: Place and median distance, "Jönköping 7.4 km", with " A"/" B" on a collision.
        ("name", pa.string()),
        ("locality", pa.string()),
        ("run_count", pa.int32()),
        #: The medoid run, drawn on the map. Direction is against the earliest run.
        ("reference_activity_id", pa.string()),
        ("median_distance_m", pa.float64()),
        ("first_run_utc", _TS),
        ("last_run_utc", _TS),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per run that belongs to a route.
ROUTE_RUN_SCHEMA = pa.schema(
    [
        ("route_id", pa.string()),
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        ("distance_m", pa.float64()),
        ("elapsed_time_s", pa.float64()),
        #: distance over elapsed time, spanning pauses. Pace is never stored.
        ("speed_mps", pa.float64()),
        #: "forward" or "reverse" against the earliest run, the route_id run.
        ("direction", pa.string()),
        ("eligible", pa.bool_()),
        ("ineligible_reason", pa.string()),
        #: 1 for the fastest eligible run; null when ineligible.
        ("rank", pa.int32()),
        #: The fastest eligible run so far when it was run, the first included.
        ("is_record", pa.bool_()),
        ("mean_distance_m", pa.float64()),
        ("worst_distance_m", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per outdoor GPS running activity, in start-time order:
#: whether it closed a loop and, if so, the ground it claimed. Areas are
#: ellipsoidal square metres; km^2 is presentation.
TERRITORY_CLAIM_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        #: Metres from the last finite position to the first. Null without a track.
        ("closure_m", pa.float64()),
        #: closure_m at most CLOSURE_MAX_M, 200 m.
        ("closes_loop", pa.bool_()),
        #: The region the run claimed ground in; null when it claimed none.
        ("region_id", pa.string()),
        #: The ground the closed track encloses, slivers removed. Null when no loop.
        ("enclosed_m2", pa.float64()),
        #: The sliver area the opening removed from the enclosed faces.
        ("sliver_m2", pa.float64()),
        #: Of enclosed_m2, the part no earlier run had claimed.
        ("new_m2", pa.float64()),
        #: All ground claimed so far, this run included. Null when no loop.
        ("cumulative_m2", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per region: claimed ground whose runs' boxes lie within
#: REGION_GAP_M, 50 km, of each other, linked run to run.
TERRITORY_REGION_SCHEMA = pa.schema(
    [
        #: The earliest claiming run's activity_id.
        ("region_id", pa.string()),
        #: The locality most of its runs started in, " A"/" B" on a collision.
        ("name", pa.string()),
        ("locality", pa.string()),
        ("country", pa.string()),
        ("area_m2", pa.float64()),
        ("part_count", pa.int32()),
        ("claim_count", pa.int32()),
        ("first_claim_utc", _TS),
        ("last_claim_utc", _TS),
        #: The box of its parts' display outlines, in degrees.
        ("min_lat", pa.float64()),
        ("min_lon", pa.float64()),
        ("max_lat", pa.float64()),
        ("max_lon", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per connected part of the claimed ground.
TERRITORY_PART_SCHEMA = pa.schema(
    [
        ("region_id", pa.string()),
        #: 0 for the region's largest part.
        ("part_index", pa.int32()),
        #: The part's true area, before the display simplification.
        ("area_m2", pa.float64()),
        #: Vertices in the display outline, holes included.
        ("vertex_count", pa.int32()),
        ("min_lat", pa.float64()),
        ("min_lon", pa.float64()),
        ("max_lat", pa.float64()),
        ("max_lon", pa.float64()),
        #: A valid GeoJSON Polygon, or MultiPolygon where the grid cuts a neck, in
        #: degrees: simplified at DISPLAY_TOLERANCE_M, 1 m, then snapped to the
        #: COORDINATE_DECIMALS grid.
        ("geometry_geojson", pa.string()),
        ("analysis_version", pa.int32()),
    ]
)


#: Derived. One row per activity, of any sport, whose canonical stream holds
#: a track: at least two finite fixes that move. Simplified for the activity
#: browser's thumbnails by ``analysis.tracks``; an activity with no row has no
#: track to draw.
ACTIVITY_TRACK_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        #: The kept positions in recorded order, in degrees, rounded to
        #: ``analysis.tracks.COORDINATE_DECIMALS`` places. The two lists are
        #: the same length.
        ("lat_deg", pa.list_(pa.float64())),
        ("lon_deg", pa.list_(pa.float64())),
        #: The finite fixes the simplification read.
        ("recorded_points", pa.int32()),
        #: The tolerance the kept positions are within, in metres.
        ("tolerance_m", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)


#: Derived. One row per 400 m track found by ``analysis.track_runs`` from the
#: runs that circled it.
TRACK_SCHEMA = pa.schema(
    [
        #: The activity_id of the earliest run that found it, so the id holds
        #: as later runs join.
        ("track_id", pa.string()),
        #: The middle of the infield, in degrees.
        ("centre_lat_deg", pa.float64()),
        ("centre_lon_deg", pa.float64()),
        #: The long axis, in degrees clockwise from north, in [0, 180).
        ("bearing_deg", pa.float64()),
        #: The median ``TRACK_RUN_SCHEMA.ring_radius_m`` over the laps it was found by.
        ("ring_radius_m", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per run with at least a lap's distance on a found track.
#: Describes; corrects nothing. The distances are the device's own, before
#: any official distance or lane the athlete gave.
TRACK_RUN_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        ("track_id", pa.string()),
        #: Whole laps of the track's size. The first turn of each unbroken
        #: stretch at the track is not one of them, nor is any part lap.
        ("oval_laps", pa.int32()),
        #: Moving distance the device recorded while on the track.
        ("on_track_recorded_m", pa.float64()),
        #: The same over the run's whole moving distance, 0 to 1.
        ("on_track_share", pa.float64()),
        #: Bend radius of the ring the median lap enclosed; 36.8 m is lane 1's
        #: running line. Null, with the next, on a run with no whole lap.
        ("ring_radius_m", pa.float64()),
        #: Recorded lap distance over that lap's own ring, the median lap:
        #: 1.02 is a watch reading 2% long.
        ("watch_over_ring", pa.float64()),
        #: ``on_track_recorded_m`` split into reps and the rest between them,
        #: and what each covered of the oval: metres of straight, and radians
        #: of bend. The straight plus a lane's bend radius times the turn is
        #: its distance in that lane; see ``analysis.track_lanes.LaneTotals``.
        #: A turn of 0 means the trace could not measure it.
        ("rep_recorded_m", pa.float64()),
        ("rep_straight_m", pa.float64()),
        ("rep_turned_rad", pa.float64()),
        ("rest_recorded_m", pa.float64()),
        ("rest_straight_m", pa.float64()),
        ("rest_turned_rad", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)


#: One row per run whose distance ``recompute`` corrected, to the official
#: distance the athlete gave (``analysis.official_distance``) or on a track
#: from the lanes they gave (``analysis.track_lanes``). Every distance and
#: speed stored for the run is the corrected one, and this row keeps what the
#: device recorded.
DISTANCE_CORRECTION_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        #: The athlete's official distance, which the run now measures. Null
        #: on a run corrected from its lanes.
        ("official_distance_m", pa.float64()),
        #: The run's distance with its time on the track measured along the
        #: lanes given. Null on a run with an official distance, as are the
        #: lanes.
        ("lane_distance_m", pa.float64()),
        ("rep_lane", pa.float64()),
        ("rest_lane", pa.float64()),
        #: The canonical session distance, what the device reported.
        ("recorded_distance_m", pa.float64()),
        #: The distance the 1 Hz grid's odometer covers, its end less its
        #: start, before the correction.
        ("grid_distance_m", pa.float64()),
        #: The corrected distance over ``grid_distance_m``. An official
        #: distance multiplies every distance and speed of the run by it;
        #: lanes multiply each second by its own factor, and this is what they
        #: come to over the run.
        ("scale", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per lap of a run corrected from its lanes. A lap can be
#: a rep, a rest, or partly on the road, so no single factor of the run's
#: describes it.
LAP_CORRECTION_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("lap_index", pa.int32()),
        #: The lap's distance and speed are multiplied by it; 1 off the track.
        ("scale", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)


#: One row per activity recorded as a run and counted as a walk; see
#: ``analysis.reclassification``. Such an activity has no row in any other
#: derived table.
SPORT_RECLASSIFICATION_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        #: What the device wrote, ``running``.
        ("recorded_sport", pa.string()),
        #: What the activity is counted as, ``walking``.
        ("sport", pa.string()),
        #: ``activity_metrics.avg_speed_mps`` as it would have been: the
        #: canonical distance over the grid's moving time.
        ("avg_speed_mps", pa.float64()),
        #: The threshold it was judged against, so a row says what rule made it.
        ("threshold_mps", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per run that starts with wrong heart rate, from its first
#: second to ``end_t_s``, with the step that shows it; see
#: ``analysis.hr_misreading``. Every figure but the training load leaves those
#: seconds out.
HR_MISREADING_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("end_t_s", pa.float64()),
        #: The whole rise the rule judged: it starts at ``step_t_s``, takes
        #: ``rise_s`` and goes from ``hr_before_bpm`` to ``hr_after_bpm``.
        #: ``end_t_s`` is where nine tenths of it was done.
        ("step_t_s", pa.float64()),
        ("rise_s", pa.float64()),
        ("hr_before_bpm", pa.float64()),
        ("hr_after_bpm", pa.float64()),
        #: Means over the minute before the step and the minute after it.
        #: Cadence is null on a run without one.
        ("speed_before_mps", pa.float64()),
        ("speed_after_mps", pa.float64()),
        ("cadence_before_spm", pa.float64()),
        ("cadence_after_spm", pa.float64()),
        #: The mean heart rate between ``level_from_t_s`` and
        #: ``level_to_t_s``, which the load of the stretch is estimated from.
        ("level_bpm", pa.float64()),
        ("level_from_t_s", pa.float64()),
        ("level_to_t_s", pa.float64()),
        #: The run's average heart rate without the stretch, null when under
        #: half of the recorded seconds are left. The ``activities`` view serves it.
        ("avg_hr_bpm", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per lap that holds wrong heart rate, with its figures over
#: the seconds that are left. The ``laps`` view serves them.
LAP_HEART_RATE_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("lap_index", pa.int32()),
        ("avg_hr_bpm", pa.float64()),
        ("max_hr_bpm", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per lap of a run: its elapsed time less its stopped
#: seconds, and its distance less what the odometer advanced in them, both as
#: the watch recorded the lap. The ``laps`` view serves them, the distance
#: corrected as the lap's own is, and the pace they give.
LAP_MOVING_TIME_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("lap_index", pa.int32()),
        ("moving_time_s", pa.float64()),
        ("moving_distance_m", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: One run's best near-threshold effort and the heart rate it ended at.
THRESHOLD_READING_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        ("distance_key", pa.string()),
        ("elapsed_time_s", pa.float64()),
        ("vdot", pa.float64()),
        ("final_hr_bpm", pa.float64()),
        ("hr_coverage", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: The threshold estimate in force at a run, and its TRIMP with the measured
#: rest and max it was computed from. See docs/reference/math/threshold-and-load.md.
RUN_LOAD_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("start_time_utc", _TS),
        #: Null before the first estimate.
        ("lthr_bpm", pa.float64()),
        ("reading_ids", pa.list_(pa.string())),
        #: Null for a run with no heart rate, or with no rest and max to weigh
        #: it by, or a rest at or above the max.
        ("trimp", pa.float64()),
        #: The part of ``trimp`` estimated for the seconds the watch had not
        #: found the pulse, 0 when it had throughout.
        ("trimp_estimated", pa.float64()),
        #: The run's highest 10 s mean heart rate, null without heart rate.
        ("peak_hr_10s_bpm", pa.float64()),
        ("rest_bpm", pa.float64()),
        ("max_bpm", pa.float64()),
        #: True when the measured value was missing and the device setting in
        #: ``athlete_profile`` stood in for it.
        ("rest_from_setting", pa.bool_()),
        ("max_from_setting", pa.bool_()),
        #: The newest measured resting day ``rest_bpm`` rests on: inside the
        #: run's 28 days, or up to 90 days before it when carried forward.
        #: Null when the rest is the device setting or there is none.
        ("rest_measured_through", pa.date32()),
        ("analysis_version", pa.int32()),
    ]
)

#: A run's seconds at each whole heart rate, which is how the zone boundaries
#: can be changed later without reading the 1 Hz grids again.
HR_HISTOGRAM_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("hr_bpm", pa.int16()),
        ("seconds_s", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: ``ZONE_TIME_SCHEMA`` plus the zone's TRIMP.
ZONE_TIME_ESTIMATED_SCHEMA = pa.schema(
    [
        *[f for f in ZONE_TIME_SCHEMA if f.name != "analysis_version"],
        ("trimp", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: One row per local calendar day from the first run or other cardio session
#: to the last: the day's TRIMP, the runs' part of it (``trimp_running``), its
#: 42 day (``ctl``) and 7 day (``atl``) averages, ``form`` as
#: ``ctl - atl``, and the running distance on the day and over the 7 days
#: ending it. Distances are metres.
TRAINING_SERIES_SCHEMA = pa.schema(
    [
        ("local_date", pa.date32()),
        ("trimp", pa.float64()),
        ("trimp_running", pa.float64()),
        ("ctl", pa.float64()),
        ("atl", pa.float64()),
        ("form", pa.float64()),
        ("distance_m", pa.float64()),
        ("distance_7d_m", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: One row per Monday-started week of the daily series: how many of its days
#: the series holds, the TRIMP and distance summed and the daily averages
#: meaned over them. ``trimp_running`` is the runs' part of the week's TRIMP
#: and ``trimp_estimated`` the part ``run_load`` says was estimated.
TRAINING_LOAD_WEEKLY_SCHEMA = pa.schema(
    [
        ("week_start", pa.date32()),
        ("days", pa.int32()),
        ("trimp", pa.float64()),
        ("trimp_running", pa.float64()),
        ("trimp_estimated", pa.float64()),
        ("ctl_mean", pa.float64()),
        ("atl_mean", pa.float64()),
        ("form_mean", pa.float64()),
        ("distance_m", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. The speed likely to keep heart rate under each whole bpm the
#: recent easy and steady outdoor runs cover, and the slower one for a run of
#: over an hour, null where too few such runs cover it. ``runs``,
#: ``long_runs`` and ``newest_run_date`` are the same on every row: how many
#: runs each speed was read from, and the newest of them. No rows with too few
#: runs. See ``analysis.ceiling_pace``.
CEILING_PACE_SCHEMA = pa.schema(
    [
        ("ceiling_bpm", pa.int32()),
        ("speed_mps", pa.float64()),
        ("long_speed_mps", pa.float64()),
        ("runs", pa.int32()),
        ("long_runs", pa.int32()),
        ("newest_run_date", pa.date32()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. The sex and birth date the derived layer used for one athlete,
#: and where each came from: ``setting``, ``garmin_export`` or ``fit``. The
#: birth date itself is not here; ``has_birth_date`` says whether one was
#: known. See ``analysis.athlete``.
ATHLETE_SCHEMA = pa.schema(
    [
        ("athlete_id", pa.string()),
        ("sex", pa.string()),
        ("sex_source", pa.string()),
        ("has_birth_date", pa.bool_()),
        ("birth_date_source", pa.string()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. One row per eligible best effort at a distance the bundled
#: age-grade tables cover, when the athlete's sex and age on the effort's
#: day are known. ``age_grade`` is a fraction, ``age_standard_s /
#: elapsed_time_s``. See docs/reference/math/age-grading.md.
AGE_GRADE_SCHEMA = pa.schema(
    [
        ("activity_id", pa.string()),
        ("distance_key", pa.string()),
        ("sex", pa.string()),
        #: Whole years on the effort's local calendar day.
        ("age_years", pa.int16()),
        #: The table's factor for that age and distance, 1 at the open ages.
        ("age_factor", pa.float64()),
        #: The open standard at the distance, the same at every age.
        ("open_standard_s", pa.float64()),
        #: ``open_standard_s / age_factor``: the standard for this age.
        ("age_standard_s", pa.float64()),
        ("age_grade", pa.float64()),
        ("analysis_version", pa.int32()),
    ]
)

#: Derived. Where each of Garmin's daily VO2max readings sits in each bundled
#: population, for the athlete's sex and age on that day. A day whose age no
#: band of a population covers has no row for it. See
#: docs/reference/math/vo2max-percentiles.md.
VO2MAX_PERCENTILE_SCHEMA = pa.schema(
    [
        ("athlete_id", pa.string()),
        ("calendar_date", pa.date32()),
        ("population_id", pa.string()),
        ("sex", pa.string()),
        ("age_years", pa.int16()),
        #: The population's age band the reading is compared within. The
        #: upper bound is null for an open band, such as HUNT's 70 and over.
        ("band_from_age", pa.int16()),
        ("band_to_age", pa.int16()),
        #: The percentile, 0 to 100. When ``beyond`` is set it is the last
        #: anchor of the table the reading is past, not an estimate.
        ("percentile", pa.float64()),
        #: ``below`` or ``above`` when the reading is outside the range the
        #: population's table resolves, else null.
        ("beyond", pa.string()),
        ("analysis_version", pa.int32()),
    ]
)

LEDGER_SCHEMA = pa.schema(
    [
        ("source_file_sha256", pa.string()),
        ("source_file", pa.string()),
        ("activity_id", pa.string()),
        ("source", pa.string()),
        ("status", pa.string()),
        ("ingested_at", _TS),
    ]
)


def empty_frame(schema: pa.Schema) -> pd.DataFrame:
    """An empty DataFrame with the columns and dtypes of ``schema``."""
    frame: pd.DataFrame = schema.empty_table().to_pandas()
    return frame
