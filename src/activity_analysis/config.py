"""Path layout and project-wide constants."""

from __future__ import annotations

import os
import re
import sys
from dataclasses import dataclass, replace
from pathlib import Path

DEFAULT_ATHLETE_ID = "default"

#: Names the root when ``--root`` is not given. A checkout's ``.envrc`` can
#: point it at the checkout, which is where the store lived before there was
#: an installed package to keep it out of.
HOME_ENV_VAR = "ACTIVITY_ANALYSIS_HOME"

APP_DIR_NAME = "activity-analysis"

#: Names the folder ``ingest`` and ``plan accept`` rewrite the plan snapshot
#: into, one that Google Drive for desktop syncs to the phone. Unset, they
#: write none. See ``plan/snapshot.py``.
PLAN_SNAPSHOT_DIR_ENV_VAR = "ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR"

#: Stamped into every canonical activity row. Bump when the canonical row
#: shape or a normalisation rule changes, so a row written under the older
#: shape is identifiable rather than indistinguishable from a current one.
#: 2 added ``utc_offset_s``.
#: 3 stops an empty duplicated FIT field erasing its value, which emptied the
#: lap and session speeds of every Garmin-original file.
#: Reading a GPX track's ``type`` as its sport changed a normalisation rule
#: without a bump, by decision: no stored activity row changes on the stores
#: known, whose GPX files are all saved routes, and a bump would have marked
#: every store stale until each export was re-read. A GPX run ingested before
#: that change keeps a null sport until it is re-ingested with ``--force``.
INGEST_VERSION = 3

#: Stamped into every derived row. Bump when a metric definition changes, so
#: an old derived file is identifiable rather than silently mixed with a new one.
#: Bump in the same pull request as each change that alters what a stored
#: column means or holds, not once per phase spread over several pull
#: requests: `/api/health`'s `stale` flag sees only a version mismatch, so a
#: store recomputed partway through a phase sharing one bump reports the
#: current version with a mixed meaning. 6 is the one exception.
#: 2 added the activity tag table. 3 added `rep_count` to it. 4 added
#: `rep_pattern` to it. 5 added the place columns to `activity_metrics`.
#: 6 is phase 4 and covers all three of its tables: `activity_efficiency`,
#: `athlete_fit` and `fitness_series`. One bump for the whole phase, since
#: the plans that fill them fill tables this version already declares.
#: 7 is the trends readability work: the smoothed reference-pace and
#: decoupling columns, the walk exclusion from the efficiency fit, thirteen
#: more best-effort distances and a derived `avg_speed_mps`. One bump again,
#: because every one of those changes what a stored row says.
#: 8 adds the route tables. 9 adds `activity_metrics.days_since_previous_run`.
#: 10 adds `speed_distance_m` and `distance_trusted` to the best efforts, which
#: let a jump the measured speed confirms count towards a record.
#: 11 adds the territory tables.
#: 12 adds the four decoupling half means to activity_efficiency.
#: 13 counts a run slower than 9:00/km as a walk, recorded in the new
#: sport_reclassifications table, and leaves it out of every other one.
#: 15 adds the threshold heart-rate estimate and the load built on it,
#: Banister's TRIMP on the measured resting and maximum heart rate:
#: `threshold_readings`, `run_load` with each run's TRIMP, its rest and max,
#: their fallback flags and the measured day the rest rests on,
#: `zone_time_estimated` with each zone's TRIMP, `hr_histogram`,
#: `training_load` with the daily fitness, fatigue, form and running distance,
#: and `training_load_weekly` with their weekly means. 14 was taken by an
#: earlier draft of the same tables on the branch that built them and never
#: reached a released store.
#: 16 adds `best_efforts_vdot` and `ordinary_runs_vdot` to fitness_series.
#: 17 adds `longest_prior_30d_m` and `longest_prior_30d_ratio` to
#: activity_metrics, the single-run spike.
#: 18 counts a lap jogged between two reps, markedly slower than both, as the
#: recovery an interval rep needs beside it, so a session with jogged
#: recoveries tags Intervals rather than falling to the heart rate rules.
#: 19 adds `best_efforts_low_vdot` and `best_efforts_high_vdot` to
#: fitness_series, the best-efforts prediction's measured band.
#: 20 adds the athlete's resolved sex and where it and the birth date came
#: from (`athlete`), each eligible best effort's age grade (`age_grades`) and
#: where each of Garmin's VO2max readings sits in the bundled populations
#: (`device_vo2max_percentiles`).
#: 21 rejects a threshold reading whose heart rate falls through its window,
#: such as a hard block followed by a cool-down, and with it the run's reading.
#: 22 fills an athlete_profile interval's missing `max_hr_bpm` from the top of
#: its zone boundaries when the zones are percentages of the maximum and a
#: recorded maximum confirms that zone set, so a run in that interval gets an
#: effort tag and everything else that reads the maximum.
#: 23 scales a run the athlete gave an official distance to that distance:
#: its grid's distance and speed, its activity's distance and its laps, so
#: every best effort, metric and record reads the course, and records each
#: correction in `distance_corrections`.
#: 24 counts a HIIT session towards the training load: it gets a `run_load`
#: row, estimated zones and a histogram, and its TRIMP joins the daily series.
#: 25 scores the best-efforts band only on the days whose four weeks held a
#: run that gave a threshold reading, so four weeks of easy running no longer
#: draw out its slow edge.
#: 26 lets a recorded maximum of another sport confirm the running zone set the
#: 22 fill reads, for an athlete none of whose running files records a
#: maximum, as a watch that never writes one into a running file leaves it.
#: 27 scores the best-efforts band around the races the athlete marked with
#: ``correct race`` and the runs with an official distance too, so a race too
#: short to give a threshold reading, such as a 5 km, still counts.
#: 28 adds NHANES 1999-2004 as a fourth population in
#: `device_vo2max_percentiles`, for ages 20 to 49.
#: 29 adds `activity_tracks`, every activity's recorded path simplified for
#: the activity browser's thumbnails, for every sport.
#: 30 adds `surface` to activity_metrics, which tells a run on a 400 m track
#: from a road run, and the `tracks` and `track_runs` it is read from.
#: 31 corrects a track run from the lanes the athlete gave: its seconds on the
#: track, its laps and all that is read from them, with a row in
#: `distance_corrections` and one a lap in `lap_corrections`. `track_runs`
#: gains what its reps and its rest covered of the oval.
#: 32 leaves runs on a track out of `routes` and `route_runs`.
#: 33 leaves out the heart rate of a run's start when the watch had not found
#: the pulse: `hr_misreadings` says why, `lap_heart_rates` has the laps it
#: touches, the grid keeps the recorded values in `hr_recorded_bpm`, and
#: `run_load.trimp_estimated` is the load estimated for those seconds, summed
#: per week in `training_load_weekly`. It also starts decoupling after 10
#: minutes and leaves runs whose halves differ in slope out of its trend, with
#: `decoupling_left_out` saying which.
#: 34 counts 15 s or more of recorded standstill as a stop, as a gap already
#: was, so it leaves moving time and the paces over it, and adds
#: `lap_moving_times`. `session_time_s` counts that standstill, for a planned
#: duration and the interval rule to be compared with. Time in zone, load and
#: heart rate averages still count the heart rate recorded there, and best
#: efforts are elapsed time as before.
#: 35 adds the race-day number to fitness_series, the best run of the last 90
#: days with the days it holds and its range (`race_day_vdot` and its neighbours), and
#: `race_scorecard`, what it said the day before each race.
#: 36 adds `prediction_errors`, the past errors the best-efforts band and a
#: goal's odds are read from, and the trend the day before each race to
#: `race_scorecard`.
#: 37 counts tennis, the other racket sports, cycling, rowing, swimming,
#: cross-country skiing, the cardio machines and Garmin's Cardio mode towards
#: the training load as 24 does HIIT, and adds
#: `trimp_running`, the runs' part, to `training_load` and
#: `training_load_weekly`, since a plan plans running alone.
#: 38 adds `ceiling_paces`, the speed that keeps heart rate under each whole
#: bpm the recent easy and steady runs cover.
ANALYSIS_VERSION = 38


#: The file under ``data/derived/`` naming the generation readers are served.
#: ``recompute`` replaces it, in one rename, only once a generation is
#: complete. See ``store/generations.py``.
GENERATION_POINTER = "CURRENT"

#: A generation directory's name, as ``store.generations`` makes it: a UTC
#: stamp and a random suffix. The pointer's content becomes a path component,
#: so anything else in it is refused rather than followed.
GENERATION_NAME = re.compile(r"\A\d{8}T\d{6}Z-[0-9a-f]{8}\Z")

#: The generation of a store written before generations existed, whose
#: derived files sit directly in ``data/derived/``. It is what a store with no
#: pointer serves, until its first ``recompute`` publishes a real generation.
LEGACY_GENERATION = ""


class CorruptGenerationPointer(ValueError):
    """The pointer names something that is not a generation."""


@dataclass(frozen=True)
class Paths:
    """Filesystem layout under a root directory, which holds ``data/``.

    The derived layer is generational: every ``recompute`` writes a whole new
    ``data/derived/<generation>/`` and publishes it by replacing the pointer,
    so a reader never sees a rebuild that is half written. ``generation``
    pins the derived paths to one generation. ``None``, the default, follows
    the pointer on every access, which is right for a command that reads the
    store once; a reader that must see one generation throughout, such as the
    server between two requests, pins with ``pinned()``.
    """

    root: Path
    generation: str | None = None

    @property
    def data(self) -> Path:
        return self.root / "data"

    @property
    def raw(self) -> Path:
        return self.data / "raw"

    @property
    def single_runs(self) -> Path:
        """Where ``ingest`` keeps the runs downloaded on their own, see ``ingest.single_runs``."""
        return self.raw / "single_runs"

    @property
    def garmin_api(self) -> Path:
        """Where ``pull`` keeps what it downloads, see ``ingest.garmin_api``."""
        return self.raw / "garmin_api"

    @property
    def canonical(self) -> Path:
        return self.data / "canonical"

    @property
    def derived_root(self) -> Path:
        """The directory holding the pointer and every generation."""
        return self.data / "derived"

    @property
    def generation_pointer(self) -> Path:
        return self.derived_root / GENERATION_POINTER

    def generation_path(self, generation: str) -> Path:
        """Where ``generation``'s derived files live."""
        if generation == LEGACY_GENERATION:
            return self.derived_root
        return self.derived_root / generation

    def current_generation(self) -> str:
        """The generation the pointer names, or the legacy one with no pointer.

        Read from disk on every call. The pointer is replaced by a rename, so
        a read sees either the previous generation or the next one, never a
        partial name.
        """
        try:
            named = self.generation_pointer.read_text(encoding="ascii").strip()
        except FileNotFoundError:
            return LEGACY_GENERATION
        if not GENERATION_NAME.match(named):
            raise CorruptGenerationPointer(
                f"{self.generation_pointer} names {named!r}, which is not a derived "
                "generation. Run 'activity-analysis recompute' to publish a new one."
            )
        return named

    def pinned(self) -> Paths:
        """These paths with the derived layer fixed to the current generation."""
        return replace(self, generation=self.current_generation())

    @property
    def derived(self) -> Path:
        """The derived layer's directory: the pinned generation, else the current one."""
        generation = self.generation if self.generation is not None else self.current_generation()
        return self.generation_path(generation)

    @property
    def plans_dir(self) -> Path:
        return self.data / "plans"

    def plan_dir(self, goal_id: str) -> Path:
        return self.plans_dir / goal_id

    @property
    def streams_dir(self) -> Path:
        return self.canonical / "streams"

    @property
    def activities_parquet(self) -> Path:
        return self.canonical / "activities.parquet"

    @property
    def laps_parquet(self) -> Path:
        return self.canonical / "laps.parquet"

    @property
    def ledger_parquet(self) -> Path:
        return self.canonical / "ingest_ledger.parquet"

    @property
    def profile_observations_parquet(self) -> Path:
        return self.canonical / "profile_observations.parquet"

    @property
    def device_vo2max_parquet(self) -> Path:
        return self.canonical / "device_vo2max.parquet"

    @property
    def resting_hr_parquet(self) -> Path:
        return self.canonical / "resting_hr.parquet"

    @property
    def athlete_details_parquet(self) -> Path:
        return self.canonical / "athlete_details.parquet"

    @property
    def athlete_settings(self) -> Path:
        """The athlete's own settings, written by ``activity-analysis athlete``.

        Beside the canonical layer rather than in it: nothing ingested writes
        it, and no ingest overwrites it. See ``settings.py``.
        """
        return self.data / "athlete.json"

    @property
    def athlete_log(self) -> Path:
        """The athlete's niggles, injuries and run efforts, written by ``activity-analysis log``.

        Beside the canonical layer, as ``athlete_settings`` is: nothing in
        ``data/raw/`` can rebuild it. See ``athlete_log.py``.
        """
        return self.data / "athlete_log.json"

    @property
    def corrections(self) -> Path:
        """The athlete's corrections, such as a race's official distance or a track run's lanes.

        Beside the canonical layer, as ``athlete_settings`` is: nothing in
        ``data/raw/`` can rebuild it. ``correct`` and the app write it, and
        ``recompute`` reads it. See ``corrections.py``.
        """
        return self.data / "corrections.json"

    @property
    def derived_streams_dir(self) -> Path:
        return self.derived / "streams_1hz"

    @property
    def best_efforts_parquet(self) -> Path:
        return self.derived / "best_efforts.parquet"

    @property
    def zone_time_parquet(self) -> Path:
        return self.derived / "zone_time.parquet"

    @property
    def activity_metrics_parquet(self) -> Path:
        return self.derived / "activity_metrics.parquet"

    @property
    def athlete_profile_parquet(self) -> Path:
        return self.derived / "athlete_profile.parquet"

    @property
    def activity_tags_parquet(self) -> Path:
        return self.derived / "activity_tags.parquet"

    @property
    def activity_efficiency_parquet(self) -> Path:
        return self.derived / "activity_efficiency.parquet"

    @property
    def athlete_fit_parquet(self) -> Path:
        return self.derived / "athlete_fit.parquet"

    @property
    def fitness_series_parquet(self) -> Path:
        return self.derived / "fitness_series.parquet"

    @property
    def race_scorecard_parquet(self) -> Path:
        return self.derived / "race_scorecard.parquet"

    @property
    def prediction_errors_parquet(self) -> Path:
        return self.derived / "prediction_errors.parquet"

    @property
    def routes_parquet(self) -> Path:
        return self.derived / "routes.parquet"

    @property
    def route_runs_parquet(self) -> Path:
        return self.derived / "route_runs.parquet"

    @property
    def territory_claims_parquet(self) -> Path:
        return self.derived / "territory_claims.parquet"

    @property
    def territory_regions_parquet(self) -> Path:
        return self.derived / "territory_regions.parquet"

    @property
    def territory_parts_parquet(self) -> Path:
        return self.derived / "territory_parts.parquet"

    @property
    def activity_tracks_parquet(self) -> Path:
        return self.derived / "activity_tracks.parquet"

    @property
    def tracks_parquet(self) -> Path:
        return self.derived / "tracks.parquet"

    @property
    def track_runs_parquet(self) -> Path:
        return self.derived / "track_runs.parquet"

    @property
    def sport_reclassifications_parquet(self) -> Path:
        return self.derived / "sport_reclassifications.parquet"

    @property
    def distance_corrections_parquet(self) -> Path:
        return self.derived / "distance_corrections.parquet"

    @property
    def lap_corrections_parquet(self) -> Path:
        return self.derived / "lap_corrections.parquet"

    @property
    def hr_misreadings_parquet(self) -> Path:
        return self.derived / "hr_misreadings.parquet"

    @property
    def lap_heart_rates_parquet(self) -> Path:
        return self.derived / "lap_heart_rates.parquet"

    @property
    def lap_moving_times_parquet(self) -> Path:
        return self.derived / "lap_moving_times.parquet"

    @property
    def threshold_readings_parquet(self) -> Path:
        return self.derived / "threshold_readings.parquet"

    @property
    def run_load_parquet(self) -> Path:
        return self.derived / "run_load.parquet"

    @property
    def zone_time_estimated_parquet(self) -> Path:
        return self.derived / "zone_time_estimated.parquet"

    @property
    def hr_histogram_parquet(self) -> Path:
        return self.derived / "hr_histogram.parquet"

    @property
    def training_load_parquet(self) -> Path:
        return self.derived / "training_load.parquet"

    @property
    def training_load_weekly_parquet(self) -> Path:
        return self.derived / "training_load_weekly.parquet"

    @property
    def ceiling_paces_parquet(self) -> Path:
        return self.derived / "ceiling_paces.parquet"

    @property
    def athlete_parquet(self) -> Path:
        return self.derived / "athlete.parquet"

    @property
    def age_grades_parquet(self) -> Path:
        return self.derived / "age_grades.parquet"

    @property
    def device_vo2max_percentiles_parquet(self) -> Path:
        return self.derived / "device_vo2max_percentiles.parquet"

    @property
    def basemap_dir(self) -> Path:
        return self.data / "basemap"

    @property
    def basemap_manifest(self) -> Path:
        return self.basemap_dir / "manifest.json"

    @property
    def basemap_areas_dir(self) -> Path:
        return self.basemap_dir / "areas"

    @property
    def basemap_assets_dir(self) -> Path:
        return self.basemap_dir / "assets"

    def basemap_area_path(self, area_id: str) -> Path:
        return self.basemap_areas_dir / f"{area_id}.pmtiles"

    def stream_path(self, activity_id: str) -> Path:
        return self.streams_dir / f"{activity_id}.parquet"

    def derived_stream_path(self, activity_id: str) -> Path:
        return self.derived_streams_dir / f"{activity_id}.parquet"

    def ensure(self) -> None:
        """Create every directory this layout needs.

        Not a generation's: ``store.generations`` makes each one as it is
        written, and making one here would leave an empty legacy grid
        directory in a store that has never had a legacy generation.
        """
        for directory in (
            self.raw,
            self.canonical,
            self.derived_root,
            self.streams_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)


def user_data_root() -> Path:
    """The platform's per-user data directory for this application.

    Written out rather than taken from ``platformdirs``, which would be a
    dependency for three branches: ``%LOCALAPPDATA%`` on Windows,
    ``~/Library/Application Support`` on macOS, and ``$XDG_DATA_HOME`` or
    ``~/.local/share`` everywhere else.
    """
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA")
        base = Path(local) if local else Path.home() / "AppData" / "Local"
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        # The XDG Base Directory spec says a relative value is to be ignored.
        xdg = os.environ.get("XDG_DATA_HOME")
        base = Path(xdg) if xdg and Path(xdg).is_absolute() else Path.home() / ".local" / "share"
    return base / APP_DIR_NAME


def default_paths() -> Paths:
    """Paths rooted where ``ACTIVITY_ANALYSIS_HOME`` says, or the user data directory.

    Never the package's own location: an installed wheel lives in a virtual
    environment, which ``uv`` and ``pipx`` delete and recreate freely, and the
    store would go with it.
    """
    configured = os.environ.get(HOME_ENV_VAR)
    return Paths(root=Path(configured).expanduser() if configured else user_data_root())
