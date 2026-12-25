# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

**Phases 1 through 3 are implemented as of 2026-09-01**: ingestion, the canonical Parquet store, the derived layer, DuckDB views, the CLI, the read-only HTTP API and the React frontend.
**Phase 4 is complete as of 2026-09-11**: the efficiency fits, cadence and heart rate at three reference paces plus aerobic decoupling, are computed as of 2026-09-05.
The fitness series, the race predictions and the four phase 4 endpoints are computed and served as of 2026-09-06, and the views that read them are built as of 2026-09-11.
The Distributions view, a histogram of any of fifteen per-run variables with period, weekday, surface and year comparisons, is built and served by `GET /api/distributions` as of 2026-09-28.
The territory backend is built as of 2026-10-02: `recompute` writes the ground every outdoor loop run encloses, computed with `shapely`, and `GET /api/territory` serves it; the `/territory` view that maps it is built as of 2026-10-03.
The activity page's aerobic decoupling section, the percentage with each half's pace and heart rate, is built as of 2026-10-03, at `ANALYSIS_VERSION` 12.
A run slower than 9:00/km is counted as a walk as of 2026-10-06, at `ANALYSIS_VERSION` 13: `recompute` records it in `sport_reclassifications` and gives it nothing else, and the `activities` view serves it as `walking`.
The training plan is built as of 2026-11-14: the `/training-plan` skill writes and revises a plan through `activity-analysis plan`, stored under `data/plans/`, served by `GET /api/plans` and drawn at `/plan`.
Plans steer by heart rate and plan in TRIMP as of 2026-11-15, at `ANALYSIS_VERSION` 15: `ingest` reads the daily resting heart rate from a Garmin export, `recompute` estimates the threshold heart rate from all-out efforts and weighs every run in Banister's TRIMP, and every plan week not yet ended carries planned zone minutes and an expected VO2max; the Trends view draws the weekly training load with fitness, fatigue and form.
Plans carry the fitness, fatigue and form their planned load is expected to reach as of 2026-11-16: `plan propose` stamps them, `plan check` prints them for a draft without storing it, and the Plan view draws them against the measured weekly means.
Predicted race times are drawn over time as of 2026-11-16, at `ANALYSIS_VERSION` 16: `recompute` stores a best-efforts and an ordinary-runs prediction VDOT on each `fitness_series` row, smoothed over 42 days, which replace the Riegel and Cameron models; `GET /api/predictions/history` serves them as times, and Trends, Records and the Plan trajectory draw them.
Tennis and the other racket sports, cycling, rowing, swimming, cross-country skiing, the cardio machines, Garmin's Cardio mode and HIIT, which is how the watch records a Hyrox race, count towards the training load as of 2026-12-25, at `ANALYSIS_VERSION` 37: a session gets a `run_load` row and adds TRIMP but no distance, `trimp_running` holds the runs' part, which is what a plan is compared with, and the gym, walks, hikes, golf, alpine skiing, climbing and any sport not named here add nothing.
Heart rate the watch read wrong at the start of a run, before it found the pulse, is left out of every figure as of 2026-12-22, at `ANALYSIS_VERSION` 33, and only the training load estimates it: `recompute` records the stretch and its evidence in `hr_misreadings`, and the run's page says why.
Measurements these documents attribute to "the real store" were taken on the maintainer's own Strava and Garmin Connect exports, ingested as of 2026-10-06: 2903 activities, 2901 of them from the Garmin files.
345 are recorded as runs and 335 count as runs, resampled to 871939 rows at 1 Hz.

## Commands

```bash
uv sync                                  # create .venv and install
uv run pytest                            # whole suite
uv run pytest tests/test_x.py::test_y -v # one test
uv run ruff check .                      # lint
uv run ruff format .                     # format
uv run mypy                              # types, strict

uv run activity-analysis ingest <export or single runs>  # Strava or Garmin export by layout, else single runs; recomputes after
uv run activity-analysis pull             # new Garmin activities and VO2max via the Personal API (key in $GARMIN_PERSONAL_API_KEY or ~/garmin/key.txt); recomputes after
uv run activity-analysis recompute        # rebuild data/derived from data/canonical
# Both exit 1 if any file or activity failed, while still doing the rest of the work.
uv run activity-analysis activities
uv run activity-analysis info
uv run activity-analysis serve          # HTTP API on 127.0.0.1:8000, read-only but for run efforts and track lanes, plus web/dist at / when built
uv run activity-analysis serve --planner # also the in-app planning chat and the Accept and Reject routes, which write (key in $ANTHROPIC_API_KEY or ~/anthropic/key.txt)
uv run activity-analysis openapi        # dump the OpenAPI document; web/scripts/generate-api.sh's source
uv run activity-analysis tiles           # fetch the basemap areas the stored runs need (sends each area's box to Protomaps)
uv run activity-analysis athlete [--sex male|female] [--birth-date YYYY-MM-DD]  # show or set what age grades and VO2max norms read; recomputes after a change
uv run activity-analysis plan context|schema|check|propose|accept|reject|list|show  # the training plan; /training-plan drives it
uv run activity-analysis plan snapshot   # the Plan view as one offline HTML file; ingest and accept rewrite it into $ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR

cd web && npm run dev                   # frontend dev server on :5173, proxying /api to :8000 above
cd web && npm run check                 # lint + tsc -b + schema-drift check + vitest
```

Every command reads the store under `--root`, else `$ACTIVITY_ANALYSIS_HOME`, else the platform's user data directory.
This checkout's `.envrc` exports `ACTIVITY_ANALYSIS_HOME` as the checkout, so the store is `./data`; without direnv, pass `--root .`.

## What this is

A local training analysis application for running.
The differentiator over Strava and Garmin is not the overview or the activity browser, which both do well.
It is the trend analysis: normalising metrics so that genuine fitness change is separable from variation in pace and terrain.

Concretely, the metrics that justify the project are cadence at a fixed reference pace, heart rate at a fixed reference pace, aerobic decoupling, and race predictions from extracted best efforts.
Plotting raw cadence or raw average heart rate over time is what the incumbents already do, and it mostly measures how fast the athlete happened to run that day.

## Stack

Python 3.12 managed with `uv`.
FastAPI, pandas, DuckDB querying canonical Parquet, `fitdecode` for FIT parsing, `typer` for the CLI, `shapely` for the territory geometry, `anthropic` for the planning chat's calls to Claude.
React and TypeScript via Vite for the frontend, with uPlot for the time-series charts and plain SVG where a chart needs per-point hit testing, TanStack Query and Router, and API types generated by `openapi-typescript`.
MapLibre GL, `pmtiles` and `@protomaps/basemaps` render the route hero's basemap; `docs/reference/frontend.md` has how it is fetched, served and drawn.
The `pmtiles` CLI, 1.31.2, is an external binary `activity-analysis tiles` needs on `PATH`, installed outside `uv` and `npm`.
`ruff` for lint and format, `mypy` for types, `pytest` for tests.

Two binary data files are committed: `src/activity_analysis/data/places.parquet`, a 3.5 MB GeoNames extract that resolves an activity's start position to a place name entirely offline, and `src/activity_analysis/data/age_grade_road_2025.parquet`, the 2025 road age-grade standards.
`scripts/build_places.py` and `scripts/build_age_grades.py` record their provenance, their licences, CC BY 4.0 and CC0 1.0, and the measurements behind them.

The maintainer is strongest in Python.
**Any tech stack addition or change must be raised with the maintainer before adopting it.**
This is a standing instruction from them, not a formality.

## Architecture

Layered pipeline, each layer independently testable and rebuildable:

```
data/raw/          unpacked export archives, single_runs/, garmin_api/ (what pull downloaded) (gitignored)
   -> ingest/      discover -> fit_reader | gpx_reader -> normalize -> dedupe
data/canonical/    activities.parquet, laps.parquet, streams/<activity_id>.parquet,
                   profile_observations.parquet, device_vo2max.parquet, resting_hr.parquet,
                   athlete_details.parquet
   -> analysis/    resample(1 Hz) -> leave out wrong heart rate -> best_efforts -> efficiency fits -> predictions
data/derived/      CURRENT, naming the published <generation>/, which holds
                   streams_1hz/, activity_metrics.parquet, best_efforts.parquet,
                   activity_tags.parquet, zone_time.parquet, athlete_profile.parquet,
                   activity_efficiency.parquet, athlete_fit.parquet, fitness_series.parquet,
                   race_scorecard.parquet, prediction_errors.parquet,
                   routes.parquet, route_runs.parquet, territory_claims.parquet,
                   territory_regions.parquet, territory_parts.parquet, activity_tracks.parquet,
                   tracks.parquet, track_runs.parquet,
                   sport_reclassifications.parquet, distance_corrections.parquet,
                   lap_corrections.parquet, hr_misreadings.parquet, lap_heart_rates.parquet,
                   lap_moving_times.parquet,
                   threshold_readings.parquet, run_load.parquet, zone_time_estimated.parquet,
                   hr_histogram.parquet, training_load.parquet, training_load_weekly.parquet,
                   ceiling_paces.parquet,
                   athlete.parquet, age_grades.parquet, device_vo2max_percentiles.parquet
   -> store/db.py  DuckDB views over both layers
   -> api/         FastAPI, JSON
   -> web/         React + TypeScript

data/basemap/      manifest.json, areas/<id>.pmtiles, assets/ (fetched by tiles, gitignored)
   -> api/         read as files, not through DuckDB

data/athlete.json  the athlete's sex and birth date setting (written by athlete, read by recompute)

data/plans/        <goal_id>/index.json, v<NNN>.json, v<NNN>.context.json (written by plan and serve --planner, gitignored)
   -> api/         read as files, not through DuckDB
```

The point of the split is that a metric bugfix means rerunning `recompute`, not reparsing several thousand FIT files.
Do not collapse these layers or add compute-on-read shortcuts in the API.
That was considered and rejected: a metric computed on read is computed again on every request and can disagree with the same metric in the stored layer.
One exception is a goal's odds, a plan's gap counted in the stored prediction errors, since `recompute` never reads a plan.
The other is the training load decayed from the last loaded session to today: the closed form of the last stored row, the rolling 7-day distance over the stored tail and the decayed days, and the last loaded session's week's means re-taken over its stored and decayed days, which read no canonical data and recompute no metric; `docs/reference/api.md` states its limit.

## Domain constraints that are easy to get wrong

These cost real debugging time if violated, and several are not discoverable from the code alone.

**There is no Strava API.**
The endpoints needed for stream data require a paid subscription the maintainer does not have.
Strava data arrives only as bulk export archives.
Garmin's Personal API is read by `pull` with a key Garmin issues to the athlete: its FIT files are byte-identical to the export's and stored as `garmin_fit`, and its daily resting heart rate disagreed with the export on most days measured, so resting heart rate still comes from exports only.

**FIT is the primary format, GPX is a degraded fallback.**
This was decided from measurement, not preference.
For the same activity, GPX carries 10.2x the sample-to-sample speed noise, because speed must be derived from GPS coordinates rather than read from the device.
GPX also has no laps, no HR zones and no athlete profile.
Both headline metrics divide by speed, so that noise propagates straight into them.
Activities ingested via GPX are flagged so trend analyses can exclude them.

**All canonical data is SI.**
Metres, seconds, m/s, bpm, spm.
Pace in min/km, local timezones and any imperial display are presentation concerns handled at the API boundary or in the frontend.
Never store pace.

**Unit conversions applied once, at ingestion:**
- Coordinates are semicircles in FIT: `degrees = semicircles * 180 / 2^31`.
- Cadence is rpm for one foot: `cadence_spm = (cadence + fractional_cadence) * 2`.
- Prefer `enhanced_speed` over `speed` and `enhanced_altitude` over `altitude`; the enhanced fields have greater range at the same resolution, and the Venu 2 Plus writes no legacy `speed` field at all.
- Local time is an offset, not a timestamp: `utc_offset_s = activity.local_timestamp - activity.timestamp`, compared as naive wall clocks because fitdecode mislabels the local one as UTC. Null for GPX, which records no offset. A UTC instant alone cannot say what time of day a run happened: 15 of 324 runs were recorded outside the athlete's usual offsets, and reading them in the home timezone puts all 15 at the wrong hour. See "The contract" in `docs/reference/api.md`.

**`athlete_profile` is time-versioned, and this is not optional.**
Max HR, resting HR and body mass drift over years.
Applying today's max HR to a run from three years ago silently corrupts every zone distribution and every normalised trend.
These are device settings rather than measurements, though: they change only when the athlete edits them, so expect few rows and long static stretches.
A profile that has been constant for a year means nobody touched the setting, not that the athlete did not change.
Version the table, but do not read anything physiological into the shape of its history.

**Records are irregularly sampled at 1 to 9 second intervals.**
All rolling-window analysis runs on the resampled 1 Hz derived grid, never on raw records.
15 s or more under 0.5 m/s, recorded or across a gap, is a stop, and a gap over 120 s that is not a stop is an outage: stopped seconds leave moving time, outage seconds stay in it, heart rate is null across a gap of either kind but kept and counted in time in zone where the watch recorded a standstill, and the grid flags each with `paused` and `outage`.
**The grid never holds distance across either.**
Distance and position interpolate across every gap and only the sensor channels are nulled, because the odometer is the record of what happened.
Holding was tried and it manufactured 400 m best efforts of 0.89 s and of 88 s at 4.5 m/s, unflagged, by dumping a whole gap's advance into the second the recording resumed.

**`zones_target` in FIT is per sport, not per athlete.**
Maximum heart rate is 207 for running and 205 for walking in this export, so the athlete profile is versioned from running observations alone.
Versioning every sport together turned five real intervals into 297 spurious ones.

**Best efforts are elapsed time and span pauses.**
5 km, five minutes standing still, then 5 km is a 65:00 ten kilometre. Moving time would say 60:00, which is the one rule under which resting is free.

`docs/reference/derived-layer.md` has the full derived layer reference: pause constants, column meanings, zone conventions and the profile tables.
Read it before touching `src/activity_analysis/analysis/`.

`docs/reference/api.md` has the API reference: the endpoints, the units and time contract, the connection model and the traps.
Read it before touching `src/activity_analysis/api/`.

`docs/reference/frontend.md` has the frontend reference: the views, where the arithmetic lives, the token and type-generation contracts and the traps.
Read it before touching `web/`.

`docs/reference/plans.md` has the training plan: the skill, the file format, the checks and the CLI.

**Activity identity is content-derived, in two stages**, never a source ID.
Provisional identity is `hash(athlete_id, start time floored to the minute)`.
Before writing, a candidate is reconciled against stored activities for the same athlete: start within 90 s and, when both are known, distance within 2%; a match adopts the stored id.
Source priority Garmin FIT > a FIT ingested on its own > Strava FIT > GPX then decides which copy survives.

Do not go back to hashing measured quantities into the identity.
That was tried and it failed on these very fixtures: the FIT reports 7456.06 m and the same run's GPX yields 7454.85 m, which straddles a 10 m bucket edge and splits one run into two activities.

**Ingestion is idempotent** via a SHA-256 content hash per source file.
Re-dropping an archive must be a no-op.

**`fitdecode` returns the raw integer for an enum value it cannot name.**
`sport`, `sub_sport` and `lap_trigger` therefore arrive as `str` or `int` depending on the activity, and a real export is full of the latter.
`normalize` coerces them to text so the canonical string columns hold the unnamed value rather than dropping it.

**`fitdecode` can yield one field name twice in a message.**
A Garmin-original FIT carries `enhanced_avg_speed` and `enhanced_max_speed` in every lap and session, then an empty copy expanded from the invalid legacy `avg_speed` and `max_speed`.
`fit_reader.field_values` keeps a value over a later empty copy; reading fields last-wins emptied every Garmin lap's speed until `INGEST_VERSION` 3.

**`fitdecode` does not decompress `.fit.gz`.**
Passing a gzipped path directly raises `FitHeaderError: not a FIT file @ 0`.
Wrap it in `gzip.open()` and hand `fitdecode.FitReader` the file object.
Strava's bulk export ships gzipped, so this is the normal path, not an edge case.

## Test fixtures

`data/examples/` holds five real Garmin Venu 2 Plus running activities, one of which is also present as a Strava-exported GPX and so serves as the cross-format and deduplication fixture.

**Filenames and activity names are not identifiers.**
Strava names a file downloaded on its own after the activity, and its default Swedish names collide freely.
Never key ingestion logic on filename or activity name.

**Analysis correctness is tested against synthetic fixtures with known analytic answers, not against real data.**
Real noisy data has no independent ground truth, so a test against it proves nothing beyond "the code ran".
Use the real files for ingestion and parsing tests, synthetic data for maths.
The single exception is the device's own `time_in_zone` totals, the one place in this project where a derived metric has real ground truth on real data, so `tests/test_zones.py` asserts against them.

**Add to an existing test where one covers the behaviour.**
Write a new test only if it can fail when no existing test does.

**Test each behaviour in the lowest layer that can show it.**
Browser tests are for layout, navigation and real requests, and check several widths on one page load.

**When a change replaces behaviour, delete its old tests and any code only tests still use**, in the same PR.

`docs/reference/test-fixtures.md` has the fixture inventory, the golden values for the 2026-08-28 reference activity, and the device's field coverage.
Read it before writing ingestion or parsing tests.

`docs/reference/demo-store.md` covers `scripts/build_demo_store.py`, three years of synthetic runs re-timed from the fixtures, which the README screenshots are taken from and which holds a 12 hour run for checking performance at ultra length.

`docs/reference/releasing.md` has how a release is built and published: a GitHub release carrying the wheel, which the setup scripts and the README install from.

## Documentation and planning

- `docs/reference/` - living reference material. Detail needed only for one kind of task, kept out of this file.
- `docs/reference/math/` - the derivations behind every computed metric. Start at its `README.md`, which maps the whole pipeline.

The maintainer's design documents, implementation plans and backlog are kept out of this repository, under the gitignored `docs/specs/`, `docs/plans/` and `docs/BACKLOG.md`; `CLAUDE.local.md` says where they live when this machine has them.
No public file points at them.
What a reader of this repository needs from a decision belongs in a reference document.

**The repository is public, so docs, comments and tests quote real data only in relative terms.**
Figures from the committed fixtures may be quoted freely.
From a real export, quote only sample sizes, proportions and relative errors, such as "15 of 324 runs" or "within 3% of the realised time".
Never quote absolute performances, body metrics, place names, positions, dates of personal events or real activity ids.
`scripts/privacy_scan.py` checks the tree against a denylist kept out of the repository, since the list is itself personal data.

**Any module that computes a metric gets a document under `docs/reference/math/`, and a phase is not complete until it exists.**
What such a document must contain is owned by "Conventions for documents in this directory" in `docs/reference/math/README.md`.
This repo is meant to be readable by someone learning the domain, not only runnable.

**Keep this file short.**
It is read in full at the start of every session.
Anything that only matters for one kind of task belongs in `docs/reference/` behind a one-line pointer, not inline here.

## Git

**Bigger changes go through a pull request**, not straight to `master`: implementing a plan phase, a new subsystem, a refactor, a dependency change.
Small doc touch-ups can land directly. Never merge a PR without being asked.

**CI runs the Python and frontend suites under "Commands", and the Playwright suite, on every pull request that is not a draft, skipping what reads none of the changed files**, from `.github/workflows/ci.yml`.

Machine-local setup, such as accounts, the remote and the review gate, lives in a gitignored `CLAUDE.local.md` beside this file when the machine has one.
