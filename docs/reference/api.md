# The API

The HTTP read layer over the canonical and derived stores.
Phase 3a. FastAPI, bound to localhost, and read-only but for four routes, which set and remove a run's perceived effort ("Run efforts" below) and a track run's lanes ("Track lanes" below), unless started with `serve --planner`, "The planner" below.

Start it with:

```bash
uv run activity-analysis serve            # http://127.0.0.1:8000
uv run activity-analysis serve --port 9000
```

There is no authentication, so the default bind is loopback and that is the premise the rest of this file rests on.
`--host` can override it, and `serve` echoes a warning when the resolved host is not a loopback address: the store is one athlete's real GPS traces, and anyone who can reach the port can read all of them.

## Which hosts are served

`create_app` refuses with 400, `Invalid host header`, every request whose `Host` header names neither the address `serve` binds nor `localhost`, `127.0.0.1` or `::1`, whatever the port, before any route runs.
A page on another domain that rebinds its name to 127.0.0.1 is same-origin with the server, so the browser lets it read every answer and send the effort writes with no preflight, but its requests carry its own domain as `Host`.
`--host 192.168.1.5` adds that address; a wildcard bind, `0.0.0.0` or `::`, is reached by whatever address the network gives the machine, so it accepts any name, as it accepts any client.
`tests/test_api_hosts.py` sends both kinds of request.
The Vite dev server's proxy, a string target in `web/vite.config.ts`, sets `changeOrigin`, so it sends its target's `127.0.0.1` as `Host` and `npm run dev` and the Playwright suite pass the check.

Interactive documentation is at `/docs` and the OpenAPI schema at `/openapi.json`.
When a frontend build exists, `serve` also mounts it at `/` after every API route, so it never shadows one; see "Develop it with" in `docs/reference/frontend.md`.
The mount is not part of the OpenAPI schema.

The store is the one `--root` names, else `ACTIVITY_ANALYSIS_HOME`, else the platform's user data directory (`config.default_paths`); `/api/health` reports it as `root`.
Phase 3b generates its TypeScript client from that schema, which is why `tests/test_api_health.py` pins the field names.

This file is the API's reference: what the endpoints are, what they return, why they are shaped that way, and what is easy to get wrong.

It is also where this layer's measured figures live.
The docstrings and comments in `src/activity_analysis/api/`, and `store.db.read_grid` which the stream route calls, state why the code is shaped the way it is and cite this file for the numbers, rather than restating values that would drift from it silently.
So a remeasurement lands here.

## The contract

**Everything is SI, with the unit in the field name.**
`distance_m`, `avg_hr_bpm`, `avg_cadence_spm`, `speed_mps`, `seconds_s`.
Pace, kilometres, minutes per kilometre and local formatting are the frontend's job.
There is no `pace` field anywhere and there will not be one.

**Time crosses the boundary as an instant plus an offset.**

```
start_time_utc  the instant, always serialised as UTC with a trailing Z
utc_offset_s    the offset the watch was set to; null for GPX
```

Local wall clock is `start_time_utc + utc_offset_s`, computed by the frontend.
A GPX-sourced activity records no offset, so the frontend renders those as UTC and marks them as such rather than guessing.

**`moving_time_s` is always the derived layer's, wherever it appears.**
It is `elapsed - paused` from the 1 Hz grid, where a stop is 15 s or more under 0.5 m/s, recorded or in a gap.
`ActivitySummary` - the browser row, and the summary block of the detail response - carries it via a `LEFT JOIN` onto `activity_metrics.moving_time_s`, the same source `derived.metrics.moving_time_s` reads and the overview's buckets sum, so a summary and a derived block for the same activity never disagree under this name.
Null for every activity the derived layer does not cover, which is every sport but running, and for a running one ingested but not yet recomputed.
`ActivitySummary` also carries `timer_time_s`, the device's own timer, which stops under the device's auto-pause setting rather than this project's rule; the two can differ by close to 44 minutes on the longest real run, so a client after moving time should read `moving_time_s`, not `timer_time_s`.
Beside it `ActivitySummary` carries `session_time_s`, `activity_metrics.session_time_s`: moving time with the standstill the watch recorded counted, null where `moving_time_s` is.
A planned session's duration includes its standing rests, so that is the time to compare it with and to show for the session's run; every other display of a run's time reads `moving_time_s`.
The canonical layer separately stores a same-named `activities.moving_time_s` column that is a byte-identical duplicate of `timer_time_s`; nothing in the API reads it, and dropping the duplicate is not done yet.

**`avg_speed_mps` is the derived layer's**, from `ANALYSIS_VERSION` 7, read from `activity_metrics` and not computed here.
`analysis/metrics.py` stores it as the activity's canonical distance over this project's moving time, so **a row served that value multiplies out**: the numerator is the same `distance_m` this response carries and the denominator the same `moving_time_s` beside it, and a client rendering all three shows one distance rather than two.
The numerator is the canonical distance rather than the 1 Hz grid's odometer because the two are not the same number indoors, where there is no satellite fix and the stream's distance is a footpod estimate; `docs/reference/math/units.md` has the measurement and the argument.

The canonical `activities.avg_speed_mps` is the device's average over its own auto-paused timer rather than this project's moving time, and was null on most real runs before `INGEST_VERSION` 3; since the forced re-ingest of 2026-10-16 it is set on all 335 runs.
`docs/reference/math/units.md`, "Coverage", has the counts and the cause.
It survives only as the fallback in `coalesce(activity_metrics.avg_speed_mps, activities.avg_speed_mps)`, which fires where the derived column has no value: every sport but running, since the derived layer covers running alone, and the degenerate running rows whose distance or moving time is not positive.
**A client cannot tell from the row which of the two it received**, and the response carries no flag that would say.
That is accepted rather than overlooked.
How far apart the two can be is measured in `docs/reference/math/units.md`, and that table rather than any summary of it is the answer: they differ on treadmill runs, on non-running activities, on rows whose distance or moving time is not positive, and on the outdoor rows where the device's auto-paused timer parts company with this project's moving time.
A consumer that genuinely needed to distinguish them would need the API to serve a flag, and it does not.
The `sort=avg_speed_mps` ordering evaluates the identical coalesce, so the browser never sorts by one number and shows another.

**The API computes nothing that `analysis/` owns.**
Every number is read from a Parquet column or produced by an aggregate DuckDB evaluates in the query.
There are three exceptions.
The streak, which is new, lives in `analysis/consistency.py` with synthetic-fixture tests and a derivation under `docs/reference/math/`.
The training load decayed to today, the next paragraph, comes from `analysis.load.decay_to`.
A goal's odds, "`GET /api/plans/{goal_id}/odds`" below, come from `plan/odds.py` and `analysis/goal_odds.py`.

**The training load decayed to today is arithmetic on a stored value, and that is its limit.**
`training_load` ends on the day of the last loaded run or other cardio, so that two recomputes of one canonical store write one table.
`GET /api/training-load` and the training plan's context append the days from then to today as the closed form of the last stored row, `ctl` times $e^{-n/42}$ and `atl` times $e^{-n/7}$ (`analysis.load.decay_to`, through `api/load_series.py`), and the weekly means over the weeks holding them.
That is accepted because it reads no canonical data and recomputes no metric: it is the recursion `recompute` runs, fed zeros, and `tests/test_load.py` pins it to that recursion, so it cannot disagree with the stored layer.
Under this exception the API may also take the 7-day distance over the stored tail and the decayed days, and replace the stored weekly row of the last loaded session's week with its means re-taken over its stored and decayed days.
Nothing else may be appended or recomputed on read: a value that needs canonical data, or any other stored metric, belongs in `recompute`.
Every decayed value is flagged and carries the warning that it assumes no training, so fatigue is understated if a session since the last loaded one has not been loaded.

**Plain `serve` writes nothing in `data/` but a run's perceived effort and a track run's lanes.**
`PUT` and `DELETE /api/activities/{id}/effort` write only that run's effort in `data/athlete_log.json`, and `PUT` and `DELETE /api/activities/{id}/track-lanes` only that run's lanes in `data/corrections.json`; every other route is a `GET`, which `tests/test_api_efforts.py` checks against the OpenAPI document.
Ingestion, `recompute` and the log's body entries stay in the CLI.
`serve --planner` adds the planning chat, and with it the other routes that write: the chat's tools, which write plans and the athlete log and run `pull` and `correct race` as commands, and the Accept and Reject buttons' two routes.
"The planner" below has them.

## Endpoints

| endpoint | serves |
| --- | --- |
| `GET /api/health` | store paths, row counts per table, stored versus expected schema versions, `stale` |
| `GET /api/sports` | sport values with counts, for the filter |
| `GET /api/activities` | one page of the browser, with the total beyond it |
| `GET /api/activities/{id}` | summary, laps, and the derived blocks |
| `GET /api/activities/{id}/laps` | the laps alone, as the detail serves them |
| `GET /api/activities/{id}/streams` | the 1 Hz grid, column-major |
| `GET /api/activities/{id}/heart-rate` | the heart rate as the device recorded it, for any sport, column-major |
| `GET /api/overview` | weekly and monthly volume, the last four weeks against the four before, time in zone per week, month and year, streak, consistency, and the current week's biggest single-run step |
| `GET /api/records` | the best eligible effort at each extracted distance, with its age grade |
| `GET /api/records/seasons` | the best eligible effort at each extracted distance in each local calendar year, and whether it is also the all-time record |
| `GET /api/athlete` | the sex the derived layer graded by, whether a birth date is known, and where each came from |
| `GET /api/trends` | heart rate and cadence at each of three reference paces raw and smoothed, the shrunk slope and its weight, decoupling raw and smoothed, per activity |
| `GET /api/distributions` | every running activity, one row each, with every value the Distributions view buckets |
| `GET /api/fitness` | the smoothed VO2max series, both methods, with the raw per-activity points, Garmin's own VO2max by day, and where the latest day sits in the bundled populations |
| `GET /api/fitness/populations` | the band of each bundled population the latest Garmin day was read in |
| `GET /api/threshold` | the estimated lactate threshold heart rate now, with its zone edges |
| `GET /api/ceiling-paces` | for each heart rate ceiling recent easy runs cover, the speed likely to keep heart rate under it |
| `GET /api/training-load` | the daily and weekly TRIMP with fitness (`ctl`), fatigue (`atl`) and form, the runs' part of the TRIMP, each week's minutes in the estimated zones, and each run's and other cardio session's TRIMP, the rest and maximum heart rate it used, estimated zone seconds and heart rate histogram, within local dates |
| `GET /api/predictions` | today's predicted time at each distance from the best-efforts series and from the ordinary-runs series, each with its band, or an explicit insufficient-data state, and what a race would take today |
| `GET /api/predictions/races` | the time predicted the day before each race, against its result, newest first |
| `GET /api/predictions/history` | both predicted times and both bands at one distance after every run, oldest first, and what a race at it would take today |
| `GET /api/progression/{distance_key}` | every effort at one distance with its eligibility and record status; 404 for a key the extractor does not know and for a distance with no efforts |
| `GET /api/routes` | every recurring route: name, run count, median distance, first and last run, and its current record |
| `GET /api/routes/{route_id}` | one route's runs in time order, each with speed, direction, eligibility, rank and record flag; 404 for an unknown id |
| `GET /api/territory` | all the ground outdoor loop runs have claimed: the total, the counts, the union as GeoJSON, the regions with their boxes, and the growth series |
| `GET /api/basemap` | the fetched basemap areas, each with its id and box, the attribution text every served map must carry, and the sprite sheets the store has |
| `GET /api/basemap/areas/{area_id}.pmtiles` | one area's `.pmtiles` archive, whole or by byte range |
| `GET /api/basemap/assets/{path}` | one glyph range or sprite file the map style needs |
| `GET /api/plans` | every training plan goal, newest first: its status, distance, target time and race date, and its accepted and pending version numbers |
| `GET /api/plans/rules` | the training rules every plan is checked against and their sources |
| `GET /api/plans/{goal_id}` | one goal with every version, oldest first, each with its status and the whole plan; 404 for an unknown goal |
| `GET /api/plans/{goal_id}/odds` | the chance of the goal's target on each day up to `version`'s last |
| `GET /api/athlete-log` | the athlete's logged niggles, injuries and resolved sites, oldest first, within local dates |
| `GET /api/efforts` | every run's logged perceived effort, RPE 1 to 10 with its note |
| `PUT /api/activities/{id}/effort` | sets how hard a run felt, replacing any effort it had; writes |
| `DELETE /api/activities/{id}/effort` | removes a run's effort; writes |
| `GET /api/activities/{id}/track-lanes` | a track run's lanes, what they do to its distance and whether the stored numbers use them |
| `GET /api/activities/{id}/track-lanes/records` | the records that saving, or removing, lanes would touch |
| `PUT /api/activities/{id}/track-lanes` | sets the average lane of a track run's reps and of its rest; writes |
| `DELETE /api/activities/{id}/track-lanes` | removes a run's lanes; writes |

With `serve --planner` only:

| endpoint | does |
| --- | --- |
| `GET /api/planner` | whether the chat can run, the model and the round cap; never the key |
| `POST /api/planner/sessions` | starts a conversation, from the body `{}`; 503 naming where the key goes when there is none |
| `GET /api/planner/sessions/{session_id}` | a conversation's events, cost and state, for the panel to restore |
| `POST /api/planner/sessions/{session_id}/messages` | sends the athlete's message and streams the turn's events as NDJSON |
| `GET /api/planner/sessions/{session_id}/events` | the events from `after` on, following a running turn to its end |
| `POST /api/plans/{goal_id}/accept` | accepts the version the body names while it is still pending, and rewrites the phone snapshot |
| `POST /api/plans/{goal_id}/reject` | rejects the version the body names while it is still pending |

### `GET /api/activities`

| parameter | default | notes |
| --- | --- | --- |
| `sport` | `running` | A value from `/api/sports`. `all` turns the filter off; `unknown` selects the activities whose sport is null, which is what a GPX track naming no `type` records and what `/api/sports` reports as a null bucket. The browser covers every sport; the default is running because that is the training this application is about. |
| `from`, `to` | none | Compared against the activity's **local calendar date**, `start_time_utc` shifted by `utc_offset_s`, so a run belongs to the day the athlete ran it and the filter agrees with the overview's weekly buckets. `from` is inclusive and `to` is exclusive; to cover through the 31st, send the 1st of the next month. Both bounds carry that in their OpenAPI `description`, since a client author cannot infer it from `string($date)`. |
| `source` | none | `garmin_fit`, `fit`, `strava_fit` or `gpx`, closed as an enum in the schema; `fit` is a FIT file ingested on its own, outside any export. Anything else is a 422 rather than an empty page, which would be indistinguishable from no matching data. |
| `has_hr` | none | True selects activities with a recorded heart rate: an average, or a row in `hr_misreadings`, since a run read wrong for most of its length has no average. |
| `has_pr` | none | True selects the activities that set a personal record at some distance, false those that set none. The two partition the list. The analysis layer decides what a record is - see `GET /api/records`. |
| `min_distance_m`, `max_distance_m` | none | Inclusive bounds on the activity's own distance, **in metres**. SI at this boundary like every other quantity, so a client that renders kilometres converts on the way in and out. |
| `min_moving_time_s`, `max_moving_time_s` | none | Inclusive bounds **in seconds** on `activity_metrics.moving_time_s` - the same derived value the response shows under that name, never the canonical column of the same name. An activity with no derived layer has no moving time to compare and falls out of the filter rather than being coerced into passing it: that is 1637 of 1944 rows in the real store. |
| `q` | none | Substring of the activity name. A convenience only: names are Strava's Swedish defaults and collide freely, so `q` narrows a list and never identifies an activity. |
| `sort` | `start_time_utc` | Also `distance_m`, `elapsed_time_s`, `moving_time_s`, `avg_speed_mps` or `avg_hr_bpm`. `avg_speed_mps` is how a **pace** sort is expressed: no pace is stored anywhere (see CLAUDE.md, "Never store pace"), so a pace ordering is a speed ordering and the direction inverts - descending speed is ascending pace, which is why a client asking for "fastest first" sends `order=desc`. Naming a virtual `pace` key here would put a unit conversion in the query layer for the one column that has one. Anything else is a 422. `moving_time_s` sorts by `activity_metrics.moving_time_s`, the same derived value the response itself shows under that name (see "The contract" above) - never the canonical `activities` column of the same name, which is a byte-identical duplicate of `timer_time_s`. It is null for every activity the derived layer does not cover, which is 1637 of 1944 rows in the real store, and `NULLS LAST` applies regardless of `order` so those rows sort to the bottom rather than scattering through the page. |
| `order` | `desc` | |
| `limit` | 50 | Capped at 200. |
| `offset` | 0 | |
| `tracks` | `false` | True serves each row's `track`; false serves every `track` as null. See below. |

**With `tracks=true`, each row carries its `track`, `{lat_deg, lon_deg}` or null**, the activity's `activity_tracks` row as `recompute` stored it: at most 200 recorded positions, simplified for a 60 px thumbnail (`docs/reference/math/tracks.md`).
Null for an activity with no track, every treadmill run among them, and for every row on a store not recomputed since `ANALYSIS_VERSION` 29.
**The track is opt-in, and only the Activities browser asks for it.**
`plan snapshot` stores the `/api/activities` pages it reads unchanged in a file that `ingest` and `plan accept` rewrite into a cloud-synced folder, and that file must not carry positions; a track starts where the run started, which is usually the athlete's home.
The Plan view, which pages the same endpoint across a plan's span, draws no map either, so neither asks and neither downloads the tracks.
The browser's URL never holds `tracks`: `queries.activities` sets it on the request, not the user.
It is drawing data, never a measurement: distances come from the row's own `distance_m`.
Only the list carries it; `GET /api/activities/{id}`'s `summary` does not, since the detail view draws from the whole grid.
Measured 2026-12-19 on the real store, a page of 50 running rows is 21.4 kB gzipped with tracks against 4.2 kB without, 94 kB against 27 kB raw.

**`total` counts the same rows the page returns.**
It is taken over the same joined FROM clause, not over `activities` alone.
The moving-time and personal-record filters live on joined tables, so a total from the canonical table would have left the pager promising more results than the list could reach.

**The list is ordered by instant, not by local wall clock**, which are not the same order across an offset change.
Ordering by the instant keeps the list in the order the runs happened, at the cost that two adjacent rows can show times that look out of sequence when the athlete travelled.
`activity_id` breaks ties, so paging cannot show one activity twice while dropping another.

### `GET /api/activities/{id}`

`summary` and `laps` are present for any activity.
`laps` is served in `lap_index` order - `queries.laps` sorts with `ORDER BY lap_index` rather than leaving it to whatever order the store happens to hold, and `test_laps_are_served_in_lap_index_order_even_when_stored_out_of_order` pins it against a store with one activity's laps deliberately stored reversed, not just against the fixture store's own on-disk order, which already happens to agree and would not catch the `ORDER BY` being dropped.
This is a guarantee, not an incidental property, because the analysis layer's per-lap `rep_pattern` (see `ActivityTag`, below) is positional: one pattern character per lap in recorded order, so a client lining the two up needs to know which order it is holding.
The one known consumer does not take the guarantee on trust - `web/src/components/splitsMath.ts`'s `rolesFromPattern` sorts a defensive copy by `lap_index` before indexing the pattern against it - so nothing downstream would fail loudly if the `ORDER BY` were dropped, which is why the guarantee is pinned by a test of its own here rather than left to a consumer to notice.
`derived` is `null` when the activity has no derived layer, paired with `derived_absent_reason` saying **which** absence it is, decided from `sport` and `recorded_sport` rather than assumed:

| sport | recorded_sport | reason |
| --- | --- | --- |
| not `running` | not `running` | the derived layer covers running only, which is why this activity has none. The normal case: 335 grids against 2903 activities on 2026-10-06. |
| not `running` | `running` | recorded as a run but counted as a walk, its moving pace being slower than 9:00/km. 10 of 345 recorded runs on 2026-10-06. |
| `running` | `running` | this run has none, so `recompute` has not been run since it was ingested, or the rebuild skipped or failed on it. |

`reclassification` is null except in the second case, where it carries `recorded_sport`, `sport`, the `avg_speed_mps` the run was judged on and the `threshold_mps` it fell below, both in m/s; the frontend formats them as pace.
The stream endpoint's 404 for such an activity carries the same reason.
The reason of a session of other cardio, tennis or a ride, says that it counts towards the training load and has nothing else.
`trimp` carries that load, a run's as well; it is null for a sport the load does not count, which has no `run_load` row, and without heart rate.

The second case is real. `recompute` skips a run whose canonical stream is empty and records a per-activity failure without aborting, and both leave a running activity with no metrics row; a run ingested but not yet recomputed is the third path to the same state.
The message stops there rather than guessing between them, because the store does not record which one happened.

The block is explicitly null rather than omitted so the frontend can say what is missing instead of rendering a page of empty panels.

`summary.sport` is the sport the activity is counted as, which every list, filter and count in the API uses, and `summary.recorded_sport` is what the device wrote.
They differ only for a run `recompute` counted as a walk; see `docs/reference/derived-layer.md`, "Sport reclassification".

`summary.distance_m` is the official distance the athlete gave a run with `activity-analysis correct distance`, or a track run's distance along the lanes they gave, and `summary.recorded_distance_m` what its device recorded; `recorded_distance_m` is null on every run not corrected, which is how a client tells a corrected run.
`summary.rep_lane` and `summary.rest_lane` are the lanes `distance_m` was corrected from, null on every other run, one at an official distance included.
`avg_speed_mps`, `max_speed_mps`, the laps, the streams and every derived block are the corrected run's too, since `recompute` corrected the run before computing any of them and the `activities` and `laps` views serve the factors it stored; see `docs/reference/derived-layer.md`, "Distance corrections".

`summary.pr_distance_keys` names the distances this activity holds a record at, ordered by the distance itself rather than by the key's spelling - `10k` sorts before `1k` alphabetically and after it in metres, and a badge built from it reads wrong either way round if the order is a coincidence.
It is an empty list, never null, for the 275 of 307 real runs that hold none: "this run set no records" is a fact, and a null would make the client guess.
Read from the `pr` tags rather than re-derived, for the reasons under `GET /api/records`.

`summary.effort_tags` lists the analysis layer's tags on the activity, each name once: the effort classification first, one of `easy`, `steady`, `intervals` or `all_out`, then the flags by name, such as `long_run`.
`pr` is left out, since `pr_distance_keys` carries it with its distances, and the list is empty, never null, for an activity with no tags, which every non-running one is.
It is joined from `activity_tags` in the same query as `pr_distance_keys`, so a client that colours a list of runs by effort, as the training plan's lead-in does, reads it from the list rather than asking for each run's detail; `derived.tags` on the detail still carries each tag's reasoning.

`derived.metrics` carries `longest_prior_30d_m` and `longest_prior_30d_ratio`, the run against the longest run of the 30 days before it, read from `activity_metrics` as `docs/reference/derived-layer.md` defines them: 0.0 and null when those days held no run.
`longest_prior_30d_m` is null when not known: the store's history starts less than 30 days before the run, or the file was written before `ANALYSIS_VERSION` 17.

`derived.metrics` also carries where the activity started: `locality`, `country_code`, `country` and `locality_distance_m`, all four null together for an activity with no position at all - every treadmill run among them, 86 of the 307 real ones.
Resolved offline at recompute time, and `locality_distance_m` is served rather than hidden because a nearest-place match is not always close: the worst on the real history is a start abroad whose nearest place in the table is 27.9 km away.
A client that wants to show only the country for a distant match needs that number to decide, and deciding it in the derived layer would throw away the evidence.
See `docs/reference/derived-layer.md`, "Where an activity happened".

`summary.surface` is what a run was run on, `road`, `track` or `treadmill`, read from `activity_metrics` on the list and the detail alike.
Null for every other sport, for a run with no derived row, and for every run when the store was not recomputed since `ANALYSIS_VERSION` 30 or its track pass failed, where it means not known rather than road.
Of the tables behind it, `tracks` is not served, since it holds a position, and `track_runs` is read by "Track lanes" below.
See `docs/reference/derived-layer.md`, "Track runs".

The derived layer's flags are nullable, like the measurements beside them: `is_indoor`, `has_hr`, `has_gps` and `is_gpx_sourced` on the metrics, `contains_pause`, `contains_outage`, `contains_jump` and `distance_trusted` on a best effort, and `is_aerobic_long_run` on a trend point.

Each best effort also carries `speed_distance_m`, the metres the measured speed accounts for over its window, and the progression chart's own `is_eligible` and `ineligible_reason` for that effort, from the same SQL fragments, so an activity and the chart say one thing about it.
`is_eligible` is never null: an effort nobody could verify is not eligible, and `ineligible_reason` says which fact was missing.
The activity view turns those two into a sentence under the header naming the distances that do not count and why, or that some count only because the measured speed confirmed a jump.
A derived file written before a column existed carries no value for it, which is what an `ANALYSIS_VERSION` bump leaves behind until `recompute` rewrites the store, and `store/db.py` projects that as a typed null rather than raising.
A null flag therefore means not known, and it is never coalesced to false, which would assert a fact about an activity nobody looked at.

`derived.tags` is the automatic tags computed by `analysis/tags.py`, one row per tag.
Each has a `kind`, `effort` or `flag`.
`effort` is the exclusive session classification, and at most one row carries it.
`flag` is an additive fact, such as a personal record, and an activity can carry any number of them.
`distance_key` is the best-effort distance a `pr` row fired at, and null on every tag that is not about one distance.
It exists because one run records at several distances at once: a breakthrough 5 km sets records at every extracted distance it covers, eight of them since 2026-09-12, so eight rows arrive with the same `tag`, and telling them apart must not require parsing `reason`.
`rep_count` is the number of reps an `intervals` row fired at, and null on every tag that is not `intervals`, for the same reason: a client that wants the count is not meant to parse it out of `reason`.
`rep_pattern` (added `ANALYSIS_VERSION` 4) is the raw per-lap `R`/`W`/`-` string the classifier produced for an `intervals` row, one character per recorded lap in recorded order, and null on every tag that is not `intervals`.
It exists so a client can tell a recovery lap from a rep without recomputing `analysis.tags`'s own cadence-and-pace rule: a client-side rule built from lap speed or cadence mismatched the analysis layer's own count on the real interval sessions; `docs/reference/math/tags.md` has the measurement.
Null on a row written before this column existed, the same as the other nullable derived flags.
Tags arrive with the `effort` row first, then the flags by `tag`, and `pr` rows within a tag by distance ascending rather than by the text of the key, so "400m" comes before "3k".
Every tag's `reason` is always populated: the numbers that fired it, not just its name.
`reason` is prose meant for display, and it is the one place in this API where a formatted unit appears: a personal record reads its time as minutes and seconds, and a long run reads its distance in kilometres, rather than the raw seconds and metres every other field in this document holds.
Structured data belongs in the other fields.
`reason` exists to show a reader why the tag fired, not to be parsed.
A run that could not be classified serves `tags` as an empty list, never null.
Null stays reserved for the whole `derived` block being absent, which already has its own meaning and its own `derived_absent_reason`.
See `docs/reference/math/tags.md` for the rules themselves.
Measured over the real store on 2026-08-30: 9 of 307 runs classified as Intervals, and 86 carried no effort tag.
84 of those had no recorded heart rate at all, and two more had heart rate and a complete zone distribution but no maximum HR in the athlete profile interval covering them.
Since `ANALYSIS_VERSION` 22 such an interval takes its maximum from its top zone boundary when a recorded maximum confirms its zone set, as "The two profile tables" in `docs/reference/derived-layer.md` describes.

`derived.decoupling` is the run's aerobic decoupling, `decoupling_pct`, with the mean speed and heart rate of each of the two halves it compares, `first_half_speed_mps`, `second_half_speed_mps`, `first_half_hr_bpm` and `second_half_hr_bpm`, which reproduce the percentage.
`compared_from_t_s` is the elapsed second the comparison starts at, after ten minutes of moving time or at the end of a wrong start when that is later, null on a store written before the column.
It also carries `is_aerobic_long_run` and `outside_population_reason`, which is null on a run in the population the 5% line is read over and otherwise says why this run's number is not a durability reading, halves that differ by more than 15 m/km in slope included.
When the run has no value, `derived.decoupling` is null.
`outside_population_reason` is prose for display, chosen in `api/routers/activities.py` from stored columns.
A stored value that is not finite serves no value rather than a NaN.
A store written before the half columns existed, `ANALYSIS_VERSION` 11 or older, stores the percentage without its halves; such a run serves no value until `recompute` rewrites the store.

`derived.hr_misreading` is the wrong heart rate the run starts with, null when nothing shows any.
It carries the evidence, so a client can say why: `end_t_s`, the step's `step_t_s`, `rise_s`, `hr_before_bpm` and `hr_after_bpm`, at least 20 bpm in at most 30 seconds, the speed and cadence of the minute before and after it, and the run's `trimp` with `trimp_estimated`, the part of it estimated for those seconds.
Every other figure served leaves the seconds out, averages of the run, its laps and its best efforts included, and is null where under half of the recorded heart rate is left; `math/hr-misreadings.md` lists them.

### `GET /api/activities/{id}/laps`

`activity_id` and `laps`, the detail's `laps` exactly, in `lap_index` order by the same query; 404 for an unknown id, with the detail's message.
Each lap carries `elapsed_time_s`, the device's, and `moving_time_s`, that less the lap's stopped seconds.
The laps of a run sum to its moving time as displayed, to within a few seconds, and not exactly, since a lap keeps the device's milliseconds.
`distance_m` is the lap's whole distance and `moving_distance_m` leaves out what the odometer advanced in the stopped seconds.
`avg_speed_mps` is `moving_distance_m` over `moving_time_s`, null when that is 0, so a lap without a stop has the device's exact pace.
On an activity without a 1 Hz grid the two are null and the speed is the device's own average.
It exists for the Plan view, which lines a done session's run up against its steps from its laps alone, and for the phone's snapshot, which embeds every response the view reads: the detail would carry the run's place name and its derived blocks into the snapshot for its laps.

### `GET /api/activities/{id}/streams`

Column-major, eleven named channels, full 1 Hz resolution:

```
t_s  distance_m  speed_mps  hr_bpm  hr_recorded_bpm  cadence_spm
altitude_m  lat_deg  lon_deg  paused  outage
```

`hr_bpm` is null where the watch read the start of the run wrong, and `hr_recorded_bpm` holds what it wrote there; everywhere else the two are the same.
Only a chart of the recording should draw the second; the splits compare the two to count the seconds left out.
On a grid from before `ANALYSIS_VERSION` 33, which has no recorded column, it is served equal to `hr_bpm`.

Column-major because it is what uPlot consumes, and because a row-major array of objects repeats each field name once per sample.

404 when there is no grid to serve, with a body naming which absence it is: an id the canonical layer does not know at all, or a known activity, which then carries the same checked `derived_absent_reason` wording the detail view uses.
Raw `records` are deliberately not served in its place: the grid is where pauses and outages are flagged and where distance is guaranteed monotonic.
The one exception is `GET /api/activities/{id}/heart-rate`, `t_s` and `hr_bpm` as the device recorded them, irregular and unflagged, so that another sport's page can draw its heart rate.
For a run it therefore holds the wrong start that `streams` leaves out of `hr_bpm`, and no view asks for it there.
It answers empty lists when none was recorded and 404 for an id the store does not know.

A grid file written before a channel was added reads as nulls in that channel rather than raising, which is the tolerance the `streams_1hz` view gets from `union_by_name`.
Recompute rewrites the grid one activity at a time, so a partly rebuilt directory is the normal intermediate state of an `ANALYSIS_VERSION` bump, and reading one file directly must not answer differently from reading the view.
Every sensor and position channel degrades this way, `paused` and `outage` included: not paused and not known are different facts, and neither is ever coalesced into the other on the way out.
`t_s` is the exception and is not nullable. It is the grid's index, generated by the resampler rather than read from a device, so a file lacking it is not a grid at all; typing it `float | None` would buy nothing and put a null check on the frontend's x axis.

Measured over the running server against the real store:

| activity | JSON | gzipped |
| --- | --- | --- |
| median run | 267 KiB | 67 KiB |
| 12 hours, scaled from the median run's bytes per row | about 4.8 MiB | about 1.2 MiB |

The grid has no length cap; the second row scales the measured one to a 12 hour ultra.

Responses over 4 KiB are gzipped by Starlette's middleware, which is what makes full resolution defensible.

The route reads the activity's own Parquet file through `store.db.read_grid` rather than filtering the `streams_1hz` glob.
Filtering the glob by `activity_id` costs 18.6 ms, because the column lives inside the files and every file's footer is opened to answer it; the file read costs 2.7 ms.
It is a lookup by primary key, where the primary key is the filename, and it stays in `store/db.py` so the router still does not know where the data directory is.

### `GET /api/overview`

Weekly and monthly buckets key on the **local date**, not the instant: a run belongs to the week the athlete ran it in.
Weeks are ISO weeks, Monday to Sunday, and `date_trunc('week', ...)` in DuckDB agrees with `analysis.consistency.week_start`.

**The weekly and monthly series are dense.**
One bucket per period from the first run's period through the period holding today's date, zeros included, so a consumer can treat the array as a series and index it by position.
`runs` is 0 and both totals are 0.0 in a period with no run: a real period with no training, not a placeholder.

**The series ends at the current period, which is not the same date as the window's end.**
The window ends on the current week's Sunday, and for up to six days at the end of most months that Sunday falls in the next calendar month: on 2026-08-31 it is 2026-09-06.
Bounding the monthly series on it emitted a `months` bucket for a month that had not started, with `runs` 0 and both totals 0.0, which a bar chart draws as "no training in September" during August and a client reading the last element as "this month" reads as 0.
The weekly series is identical either way, because the current week's Sunday and today truncate to the same Monday.

The series does still run to the last period a counted run falls in, when that is later.
A device clock can be wrong, so a run can be stamped later in the current week than today is, and such a run is inside the window: densifying may add empty periods, but it must never drop a run.

Before 2026-08-30 the weekly series held only weeks containing a run, which was 132 buckets across a 147-week span, and a client drawing them index by index closed the 15 missing weeks and showed a training history with no weeks off in it.
The monthly series had no gaps in the real store, so the same fault was invisible there.

`moving_time_s` is summed from the **derived** layer, `activity_metrics.moving_time_s`, so it is the same definition `/api/activities/{id}` reports and the two endpoints cannot disagree under one field name.
The canonical column of that name is the device's timer time, which counts the device's own auto-pause rather than this project's stop rule; renaming or recomputing it is not done yet.
The join is a LEFT JOIN, so a run that has been ingested but not yet recomputed still contributes its distance and its count instead of vanishing from the chart.

`zone_periods` holds time in zone as three dense series, `weeks`, `months` and `years`, from `queries.zone_time_by_period`.
Each entry is a `period_start`, the period's `runs`, `runs_with_zone_time`, and `zones`: one `zone_index` and `seconds_s` per zone, ascending, with the same indices in every entry and zeros included.
The weekly and monthly series start and end on the same periods as `weeks` and `months`, and a year starts on 1 January.
**Every period is read on the boundaries configured today**, those `zone_boundaries_bpm` carries, by adding up each run's stored `hr_histogram` seconds between them.
Summing `zone_time` instead mixed the boundaries each run was recorded with, so a change of the setting read as a change in the running.
The histogram rounds each second's heart rate to a whole bpm, while `zone_time` compares the 1 Hz grid's interpolated value.
A second up to half a beat below a boundary therefore counts in the zone above it here and in the zone below it in `zone_time`, even with unchanged settings.
A run's own `derived.zones` keep the boundaries it was recorded with.
`runs_with_zone_time` counts the runs with at least one second in a served zone; fewer than `runs` means some runs had no heart rate, so a period of zeros can be told from a period off.
The series are empty when no boundaries are known or no run in the window has a heart rate.

**The band above the last configured boundary is not served.**
It is the one zone with no upper edge, and with the device's boundaries ending at the configured maximum it is time above the athlete's own maximum heart rate.
The Overview's chart leaves it out by the maintainer's choice of 2026-12-09; the seconds stay in `hr_histogram`, and a run's own top band in `zone_time` and in each activity's own `derived.zones`.
Zone 0, open-ended at the bottom, has an upper edge and is served.

The series carry no boundaries of their own: `zone_boundaries_bpm`, the currently configured ones, are the boundaries of every period.

Before 2026-12-09 the overview served `zones`, one total per zone over the whole window, which the Overview drew as a single bar; `zone_periods` replaced it.

Streak and consistency are derived in `analysis/consistency.py`.
See `docs/reference/math/consistency.md` for why the unit is the week, why an unfinished week cannot count against a streak, and why the most recent of several tying longest streaks is the one named.
`longest_ended_week` is the Monday of that streak's last week, as every week is named here; the day the streak ended is the Sunday after it.

`last_four_weeks` is the distance of the current week and the three before it, `distance_m`, the sum of the last four `weeks`, with its `change` against the same days four weeks earlier: `earlier_distance_m`, `change_m` and `change_ratio`.
The change compares both spans up to the latest activity of any sport, never later than today, so each holds the same number of days.
`change_ratio` is null when the earlier days hold under 10 km, and `change` is null when the history does not cover both spans.
Computed in `analysis/volume_change.py`; see `docs/reference/math/volume-change.md`.

`last_activity_local_date` is the local date of the latest activity of **any sport**, where `first_run_local_date` and `last_run_local_date` count runs alone.
It says where the store's history ends: a week after it is one the store knows nothing about, because the export it was built from ends there, rather than a week off.
The trend line of the Overview's chart of every week stops there; see "The weekly distance trend" in `docs/reference/math/consistency.md`.
It obeys the same window as every other field.

**Every field of this response describes one window: runs up to the end of the current week.**
A device clock can be wrong, so a store can hold an activity stamped in the future.
Dropping those weeks from the streak but not from the buckets would put a distance in a week nobody has run beside a streak that ignores it, under one roof.
The bound is one `through` date computed from `analysis.consistency.week_end` and passed into every overview query, so it cannot drift from what the streak uses.
`hr_histogram` carries no date of its own, so the zone series reach the bound, and their periods, by joining the activity their rows belong to.

`this_week_longest_run` is the longest run of the current week, local Monday through the window's Sunday, with the longest run of the 30 days before it, read from `activity_metrics`'s two spike columns by `queries.longest_run_between`: `activity_id`, the canonical `distance_m`, `longest_prior_30d_m` and `longest_prior_30d_ratio`.
A run with no distance ranks last, and the latest start breaks a tie.
Null when the week holds no run yet.
The Overview draws it beside the week's distance; see `docs/reference/math/single-run-spike.md` for the quantity.

### `GET /api/records`

One row per extracted distance, ordered by distance ascending so the list reads as a ladder.
A distance with no eligible effort is **absent** rather than present and null: there is nothing to say about it, and a null row would look like a record of unknown value.
The ladder therefore holds a distance only once an activity has covered one.
Measured on the real store that is nineteen of the twenty-two extracted distances; 30 km, 35 km and the marathon are absent because the athlete has never run 30 km, and each will appear the day something longer is run.

`elapsed_time_s` is elapsed and spans its pauses, per CLAUDE.md's "Best efforts are elapsed time and span pauses".

**Eligibility is the analysis layer's rule, restated here rather than invented.**
`docs/reference/derived-layer.md` states it: a treadmill effort's distance comes from an uncalibrated footpod, and an effort whose `distance_trusted` is not true holds a jump in the recorded distance that the measured speed does not confirm.
Both are excluded on *both* sides of the comparison, so an ineligible effort neither sets a record nor becomes a baseline - excluding only the candidate side leaves an uncalibrated effort standing as the time to beat, suppressing a genuine record for as long as nobody beats a number that was never real.
`is_indoor` must be explicitly false and `distance_trusted` explicitly true: a null means "not known", and a record is the one consumer for which an unverified effort is worse than no effort.
`api/queries.py`'s `_EFFORT_ELIGIBLE_SQL` is that rule, and the records, progression, predictions and activity queries all read it rather than restating it.

That rule is not decoration.
Measured on the real store, the five fastest 400 m efforts all carry `contains_jump`, the quickest 29.7 s - an implied 13.45 m/s, faster than the peak of the 100 m world record - and their recorded distance runs 56% to 447% ahead of the measured speed, so none is trusted.
The fastest trusted 400 m takes three times as long.
A records endpoint that ignored the flag would lead with the jump.
The flag alone was too blunt the other way: a half marathon was kept out by one second in which the odometer alone gained 15.16 m, although over the whole effort it agrees with the measured speed to 0.20%, and it is now the record.

The result agrees with the `pr` tags at every distance: the activity holding the minimum eligible time is the activity carrying the most recent `pr` tag for that distance.
These are two independent paths to one fact - the query against the derived tables, and `analysis/tags.py`'s `TagHistory` against the efforts in time order - and a disagreement would mean one of them is wrong.
`tests/test_api_records.py` asserts the identity on a synthetic store, running the real tagger over efforts that include a faster jump and a faster treadmill time carrying no tag, so a records query that dropped its eligibility filter would disagree with the tags and fail.

That includes a distance with exactly one eligible effort.
Until 2026-09-05 that was the documented exception: a `pr` tag meant "beat a previous best" and the tagger tagged nothing for an effort that beat nothing, while this list meant "your best", which exists as soon as there is one effort.
The progression chart forced the question, because a first point must either be marked or not, and the decision is that the first eligible effort at a distance is a record.
The tagger now fires on it, with a reason that says it was the first rather than that it beat anything, so a sole effort is served here, carries a `pr` tag, shows a badge in the list and matches `?has_pr=true`.
The identity test covers that case with a distance that has one eligible effort beside a faster treadmill one, since a test that still exempted it would pass whether or not the rule had changed.

`age_grade` is the record's row of the derived `age_grades` table, nested: `grade`, a fraction, `sex` and `standard_s`, the time that grades 100% at the athlete's age on the effort's local day.
No age is served beside it, but the grade implies one: `standard_s`, or `grade` times `elapsed_time_s`, is the public table's standard for one age, so it steps at the first graded effort after a birthday.
It is null at a distance the bundled 2025 road table does not cover, nine of the twenty-two, and for every record while the athlete's sex or birth date is unknown.
`docs/reference/math/age-grading.md` derives it.

`is_uncorrected_track` is true when the run was on a track and its distance is still the watch's own, corrected by no lane and no official distance, which usually reads long on a track, so the time may be too fast.
It stays true after a lane is saved until a `recompute` applies it.
`GET /api/records/seasons` carries it too.

### `GET /api/records/seasons`

The ladder of `GET /api/records`, taken once per calendar year: one row per year and distance that holds an eligible effort, ordered by distance ascending and then by year, most recent first.
All-time records thin out as the athlete improves, while a year's best still moves; on the real store the runs carrying a record tag fell from 20 in one year to 8 two years later.
A year or a distance with no eligible effort is absent, as on `/api/records`.

Every column means what it means on `/api/records`, and the query, `queries.season_bests`, is that query partitioned by year as well as by distance: the same `_EFFORT_ELIGIBLE_SQL`, the same tie-break on `activity_id` and the same nested `age_grade`.

`year` is the run's local calendar year, from `queries.LOCAL_DATE_SQL`: a run at 00:30 on 1 January at UTC+1 started on 31 December in UTC and is filed under the new year.
A GPX-sourced run records no offset and falls back to UTC, as every local date in this API does.

`is_record` is true on the one row per distance that is also the all-time record.
It ranks the same eligible set over all years with the same order as `/api/records`, so the two name the same effort; `tests/test_api_records.py` asserts it, ties included.

### `GET /api/athlete`

The derived `athlete` row: `sex`, `sex_source`, `has_birth_date` and `birth_date_source`, the sources being `setting`, `garmin_export` or `fit`.
Records and Trends read it to say what a grade or a percentile was read against, or which value is missing.
All null and `has_birth_date` false before the first recompute that knew either.
**The birth date itself is never served**: no view exposes the canonical table that holds it.
The dated age grades of `/api/records` and `/api/progression` imply the age on each effort's day, so on this local server the birthday can be narrowed to between two runs.
The plan snapshot, the file `ingest` and `plan accept` write into a folder that may sync off the machine, embeds neither endpoint, and of `/api/fitness` it carries one age, the latest Garmin reading's.

### `GET /api/trends`

One `TrendPoint` per activity the efficiency pass fitted, oldest first, with the shared fit beside them.
A projection of `activity_efficiency` joined to `activities` for the instant and the offset, and of the single `athlete_fit` row; see `docs/reference/math/efficiency.md` for what the columns mean and `docs/reference/derived-layer.md` for the tables.

`references` are the three reference paces as speeds in m/s, because pace is a presentation of speed and everything at this boundary is SI.
`hr_slope_shared_bpm_per_mps` and `cadence_slope_shared_spm_per_mps` are the whole-history slopes the per-activity ones are shrunk toward; they drift as history grows, so a chart can state which fit its points were measured against.

Each channel is nullable on its own.
A run with too little heart rate that read right to fit, whether it recorded none or most of it was left out as wrong, still has its cadence values.
On 2026-09-12 that was 84 runs of the real history; on the 2026-10-16 store all 335 runs carry heart rate.
`effort_tag` is the session classification the row was fitted under, so a client can narrow the trend to easy runs without a second request.

**The six `*_smoothed_*` fields are what a trend chart plots**, and they are computed in the analysis layer rather than by the client.
They are trailing 42-day means of the six raw reference values beside them.
The raw ones are not readable as three series: measured on 2026-10-16, the median gap between the fast and slow heart rate lines is 0.30 times the median difference between one run and the next, so the three plotted raw are one jagged band.
Smoothed, the same gap is 3.44 times the run-to-run step.
Both forms are served because the raw value is the one the activity view shows for that activity, and the smoothed value is not a property of that activity at all.

**`decoupling_pct` needs `is_aerobic_long_run` to be read honestly.**
Across every session type decoupling measures the shape of the session rather than the athlete: measured over the real history on 2026-12-22, all-out sessions read a median 0.86%, lower than steady ones at 1.43% and easy ones at 2.82%.
`is_aerobic_long_run` marks the 59 of 248 rows the metric is interpretable over, an `easy` or `steady` run of at least 40 fitted minutes that `decoupling_left_out` does not take out, and `decoupling_smoothed_pct` is a trailing 90-day mean over exactly those rows, null on all the others.
A client plotting `decoupling_pct` over every point is plotting the training calendar.
`decoupling_left_out` is `slope` on a run that is long and easy or steady but outside the population because its halves differ in slope, null on every other, so a client can say how many runs the mean leaves out and why.

On a store where the efficiency pass produced nothing, both tables are written empty and the response is an empty list with every reference and shared slope null.
That is a real state rather than an error.

### `GET /api/distributions`

Every running activity, one `DistributionRun` each, oldest first, with every value the Distributions view buckets or groups by: identity and timing, `is_indoor` and `surface`, the canonical distance, the derived layer's moving and elapsed time and average speed, heart rate and cadence, climb per kilometre, the two reference-pace efficiency values, decoupling, and `days_since_previous_run`.

**No query parameters, unlike every other list endpoint in this API.**
The view needs every run at once: to fix the axis over the whole history before any variable is drawn, to switch which variable is plotted without a round trip, and to list the runs behind a clicked bucket.
A `from`/`to` or a `limit` here would just move that aggregation into a second request per interaction.
Measured on 2026-09-28 at 324 runs and 17 fields, the response is 151 KB of JSON and 26 KB as served, through the app's gzip middleware, which is what makes serving the whole table defensible.

**The query is a join over `activity_metrics`, `activities` and `activity_efficiency`, and adds no aggregation of its own** - the same rule every other endpoint in this file keeps.
`activity_metrics` is joined to `activities` with an inner join: a run with no derived layer, which is every non-running activity and a running one `recompute` has not reached yet, has none of the values this view buckets and is therefore not a run to distribute.
`activity_efficiency` is joined with a `LEFT JOIN`, so a run the efficiency pass has not fitted still appears with every field but `hr_at_median_bpm`, `cadence_at_median_spm`, `decoupling_pct` and `is_aerobic_long_run` null, rather than vanishing from every distribution but the two efficiency ones.

**`distance_m` is the canonical `activities.distance_m`, never `activity_metrics`'s own column of the same name.**
The derived layer's `distance_m` is the 1 Hz grid's odometer, and on an indoor run that is a footpod estimate rather than a measurement; the session total on `activities` is authoritative there (the maintainer's ruling of 2026-09-12, restated from `docs/reference/math/units.md`).
A distributions view built on the grid's figure would show a different treadmill distance than the activity view built on the canonical one.

`references.median_mps` is the latest `athlete_fit` row's `ref_median_mps`, the same number and the same table `ReferencePacesOut.median_mps` on `/api/trends` reads, and named to match it.
It is null when `athlete_fit` is empty, which is the state before the efficiency pass has run, and the two pace-at-reference variables in the frontend then show their own absence state rather than a wrong pace.

On an empty store the response is `{"references": {"median_mps": null}, "runs": []}`, a real state rather than an error, the same as `/api/trends`.

### `GET /api/fitness`

One `FitnessPoint` per activity that produced at least one VO2max estimate, oldest first.
A projection of `fitness_series`, written by `analysis/fitness.py`; the two estimators, every constant behind them and the smoothing are derived in `docs/reference/math/vo2max.md`.

`hr_vo2max_smoothed` is the reported number, a trailing 42-day mean of `hr_vo2max`, and the raw column is what a chart draws faintly underneath it.
`vdot` is the best Daniels VDOT among the activity's **eligible** best efforts at one of `VDOT_DISTANCES_M`, the nine of `analysis/best_efforts.py`'s twenty-two targets the project started with, and `vdot_distance_key` says which distance it came from so a peak from a kilometre can be told from one from a half marathon.
Eligibility is the same rule as `/api/records`, but the candidate set is deliberately narrower than that ladder's: a maximum moves when the set it is taken over moves, so sharing one set would let adding a rung to the ladder change every stored `vdot`.
`docs/reference/math/vo2max.md` argues it.
Either estimate may be null on its own: the heart rate method needs a qualifying intensity and a known maximum heart rate, VDOT needs an eligible best effort, and those are different sets of runs.
A null is a run that did not qualify for that method, never a zero.
`qualifying_segments` is the number of 30 s segments behind `hr_vo2max`, so an estimate from 10 minutes of data can be told from one from an hour.

**The level is a model output and only the trend is defensible.**
The heart rate series sits about 60% above VDOT on the real history and scales directly with a configured maximum heart rate that is a device setting.
A client showing the number must say so; the derivation document has the measurements.

`device` is Garmin's own running VO2max, one entry per calendar day, oldest first, projected from the canonical `device_vo2max` table that `ingest` writes from a Garmin export's MaxMet files and `pull` from the Personal API.
Each entry carries `calendar_date`, the day as the device recorded it, `vo2max`, which is `maxMet` × 3.5 unrounded from an export and rounded to 0.1 on a day only `pull` has fetched, and `vo2max_reported`, the whole number the watch shows.
It is an empty list, never absent, when neither a Garmin export nor `pull` has stored a VO2max day.
It is a reference beside the two estimates, not a third estimate: Garmin's number is a model of the same family as the heart rate method, and `docs/reference/math/vo2max.md`, "Against Garmin's own", compares the three.
The field is `calendar_date` rather than `date` because a pydantic field named after its own type does not resolve.

`latest_device_percentiles` reads the derived `device_vo2max_percentiles` table for the latest `device` day alone, `queries.latest_device_percentiles`: that day's `calendar_date`, the `sex` and `age_years` the populations were read at, and `items`, one per population whose bands cover that age, each with its `percentile`, `beyond` (`below` or `above` past what the population's table resolves, else null), `band_from_age` and `band_to_age`.
It is null with no Garmin reading, while the athlete's sex or birth date is unknown, and when no population covers the age on the latest day; an older day's placement does not stand in.
Only the latest day is served because an age on every dated reading would show the day it steps, which is the birthday, and the plan snapshot embeds this response.
`populations` names every population in the order to show them, each with `name`, `population`, `test`, `citation`, `licence` and `url`, from `analysis/vo2max_norms.py`.
`docs/reference/math/vo2max-percentiles.md` derives both readings and why the populations disagree.

### `GET /api/fitness/populations`

The bands the Trends view draws its population curves from.
`bands` is the bundled band each population of `latest_device_percentiles` was read in, in `populations` order, looked up in `analysis/vo2max_norms.py` at that placement's `sex` and `age_years`: `population_id`, `sex`, `from_age`, `to_age` (null for an open band), `n`, `mean` and `sd` for a normal band or the ascending `anchors` (`vo2max`, `percentile`) for an anchored one, and `lowest_percentile` and `highest_percentile`, the range a reading is read within before `beyond` is set.
It is empty when `latest_device_percentiles` is null.
Projecting the bundled table is the whole of the route's work, so a curve drawn from a band passes through the stored percentile without the browser computing one.

**It is a separate route because the plan snapshot embeds `/api/fitness`** and draws no curve.
The readings before the latest are not served: a dated band shows the day it steps, which is the birthday, and no view draws them.
On an empty store it is `{"bands": []}`.

### `GET /api/threshold`

`current` is the `run_load` row of the newest run, read as `queries.fitness_on` reads the newest `fitness_series` row: `lthr_bpm` as stored, null (so `current` is null) until three readings exist or when the store holds no run.
`boundaries_bpm` is four numbers, the upper edges of zones 1 to 4 in bpm, computed on read as `analysis.threshold.zone_boundaries(lthr_bpm)`; zone 5 has no upper edge.
Applying the fixed zone fractions to a stored number is the one computation this route does, so the fractions stay in one module.
An empty store returns `{"current": null}` with status 200.
The estimate and its readings are derived in `docs/reference/math/threshold-and-load.md`.

### `GET /api/ceiling-paces`

`items` is the `ceiling_paces` table as stored, lowest `ceiling_bpm` first, one per whole bpm: `speed_mps`, and `long_speed_mps` for a run of over an hour, null where too few such runs cover the ceiling.
`runs` and `long_runs` are how many runs the two rest on, and `newest_run_date` the local day of the newest.
A store with too few easy runs returns no items, zero runs and a null date, with status 200.
The caller decides how old the newest run may be; the Plan view stops at 28 days.
The estimate is derived in `docs/reference/math/ceiling-pace.md`.

### `GET /api/training-load`

`from` and `to` are both optional and inclusive local calendar dates, unlike `/api/activities`, whose `to` is exclusive.
`days` is the stored `training_load` series, one row per local day from the first run's or other cardio session's day to the last's, rest days as zero: `trimp`, `trimp_running`, `ctl`, `atl`, `form` (`ctl - atl`), `distance_m` and `decayed`, false on every stored day.
`weeks` is the stored `training_load_weekly` series, one row per Monday-started week whose `week_start` is within the same inclusive dates: `week_start`, `days`, `trimp`, `trimp_running`, `trimp_estimated`, `ctl_mean`, `atl_mean`, `form_mean`, `distance_m` and `decayed_days`, 0 on every stored week.
A week's `trimp_estimated` is the part of its `trimp` counted at an estimated heart rate, stored so that a client asking for `runs=false` can say so; null on a store written before the column.
`trimp` counts the runs and the other cardio, and `trimp_running` is the runs' part of it, on a day and a week alike: what a plan's running is compared with, since fitness, fatigue and form read the whole.
It is null on a store written before `ANALYSIS_VERSION` 37.
A range that starts after a week's Monday therefore drops that week though some of its days are in range.
`runs` holds every `run_load` row in range, the other cardio's too, and each row's `sport` tells them apart: `running`, else `tennis`, `racket`, `cycling`, `rowing`, `swimming`, `cross_country_skiing`, `hiit`, `fitness_equipment` or, for Garmin's Cardio mode, `training`.
A sport not among these adds nothing and has no row.
Each week also carries `zone_minutes`, the minutes of the runs and other cardio dated in it in the five estimated zones, zone 1 first, summed from the stored `zone_time_estimated` by `queries.weekly_load`, the sum the training plan's context reads (`api/load_series.py`).
It is five zeros for a week without any, a decayed week included, and null for a week whose sessions all lack estimated zones, because none recorded heart rate or all came before the first threshold estimate: unknown, not a rest week.
Like the week's other columns it sums the whole week, not only the days inside the range.

`measured_through` is the stored series' last day, the last loaded run's or other cardio session's, null on an empty store.
With `decay`, true by default, the days after it through the server's local today are appended with `decayed` true, under the exception "The training load decayed to today" above states: no TRIMP or distance, and `ctl` and `atl` decayed from the last stored day.
The week holding the first decayed day and every week after it are served in place of their stored rows, means over their stored and decayed days together, with `decayed_days` counting the decayed ones; a series ending on a Sunday leaves its week whole.
The decay always runs through today and is then cut to `from` and `to`, so a week's means do not depend on the range.
`decay_warning` is null unless a decayed day or week is served; then it is a sentence to pass on, naming `measured_through` and saying that the decayed days assume no training, so fatigue is understated if a session since then has not been loaded.
`decay=false` serves the stored series alone, for the Plan view, which sets measured weeks against expected ones and must not count a decayed day as measured; the plan snapshot asks the same.
A `to` before the Monday of the week holding the first decayed day serves no decayed day or week and no warning, and a stored day after today, from a wrong device clock, suppresses the decay.
`runs` is oldest first: `activity_id`, `local_date`, `sport`, `lthr_bpm` (the estimate in force at the run, null before the first), `trimp`, `trimp_estimated`, `hr_left_out_s`, `rest_bpm`, `max_bpm`, `rest_from_setting`, `max_from_setting`, `zone_seconds`, `hr_bpm` and `hr_seconds`.
`rest_bpm` and `max_bpm` are what the TRIMP used, and the flags say whether each is the device setting rather than a measurement; the flags are never null, and false when there is no value.
`runs=false` leaves `runs` empty and the two series as they are, for a client that draws only the series: the Trends view asks for it, since the runs' histograms are most of the body.
`trimp_estimated` is the part of `trimp` counted at an estimated heart rate because the watch read the run's start wrong, 0 on a run it read right, and `hr_left_out_s` how long that start is, null without one; `zone_seconds` and the histogram leave it out.
A run with no heart rate keeps its `lthr_bpm` but has null `trimp`, an empty `zone_seconds` and empty histogram lists.
`zone_seconds` is five numbers, estimated zones 1 to 5, and is a different thing from the device zones in `/api/activities/{id}`.
`hr_bpm` and `hr_seconds` are parallel lists, whole bpm ascending and the seconds spent at each, so a client can redraw the zones if the edges change.
Filtering reads the local date through `LOCAL_DATE_SQL`, so a run belongs to the day the athlete ran it.

### `GET /api/predictions`

Each prediction series' newest value as a time at each of the `VDOT_DISTANCES_M` from a kilometre up - the same nine `vdot` reads, not all twenty-two the extractor knows - or an explicit statement of why there are none.

**The series are stored; the times are not.**
`fitness_series` carries `best_efforts_vdot`, its band edges `best_efforts_low_vdot` and `best_efforts_high_vdot`, and `ordinary_runs_vdot` on every run's row, written by `recompute` (`docs/reference/derived-layer.md`), and the endpoint reads the newest row with either series, `queries.latest_prediction_vdots`.
`analysis.fitness.race_predictions` inverts each VDOT to a time with `time_for_vdot`; the router only validates what it returns.
The inversion is a closed form with no input of its own, so it cannot disagree with the stored layer, and a time per distance stored at recompute could not serve a plan's goal at an arbitrary distance.
`/api/threshold`, `/api/training-load`, `/api/plans/{goal_id}` and `/api/plans/{goal_id}/odds` are the only other routes that compute on read: the first applies the fixed zone fractions to the stored threshold, the second decays the last stored load day to today, the third works out a version's two expected times from the stored plan, and the fourth counts stored errors against a plan's gap.

The series' 90-day windows end on each run's own day, so the newest row's end at **the most recent run in the store**, not today: the two models are a function of the store alone, and an athlete who stopped running still sees the prediction their last block of training supports.

Each `Prediction` carries a list of `RaceModel`, each named by `model`, with `source` the same name:

| model | how |
| --- | --- |
| `best_efforts` | `best_efforts_vdot`: the mean VDOT of the three best runs in the 90 days up to each day, averaged over 42 days, with `low_s` and `high_s` once a year of days has been scored around race-like efforts |
| `ordinary_runs` | `ordinary_runs_vdot`: the calibrated smoothed heart-rate VO2max, averaged over 42 days, with `low_s` and `high_s` |

`best_efforts` carries its measured band: the times at the stored band edges, where the best run of the following four weeks fell against the series on two days in three, over the four-week stretches that held a race-like effort.
Both are null until a year of days has been scored around race-like efforts, runs that gave a threshold reading and races, so a history without such efforts never has them, and the response model accepts a best-efforts prediction without them.
**The ordinary-run prediction always carries `low_s` and `high_s`**; the response model refuses one without them, because a prediction from runs that were never races is about 5% wide on a 5 km and is misleading without its band.
Where a recent eligible best effort exists, the best-efforts prediction is the better one; the ordinary-runs one reads what typical training supports, so after a breakthrough effort it sits slower by design.

`insufficient_data` is true whenever either series has no value on the newest row, and `reason` says which and why, so an absence in `models` is never silent.
A model present at one distance is present at all of them.
There is no Riegel, Cameron or critical-speed model: the first two were removed on 2026-11-16 and the third on 2026-10-06, and `predictions.md` records why.
On a store with neither value, `items` is empty and `reason` says so.
Efforts under a kilometre are neither a source nor a target: the Daniels curve was fitted to race distances, and a 400 m window is short enough that one bad second dominates it.
`docs/reference/math/predictions.md` derives the two series, measures their lag and the ordinary-run prediction's gap after a breakthrough effort, and records the removed models.

`race_day` is what a race would take today, `RaceDay`, apart from the models because a plan's context carries the models alone:

| field | what |
| --- | --- |
| `run` | the best run of the last 90 days: its id, start and offset, the effort's `distance_m` and `elapsed_time_s`, and `is_uncorrected_track`, as on `/api/records`; null when the 90 days ending today hold no eligible effort |
| `max_distance_m` | 10 000, the longest distance that run predicts |
| `races`, `races_needed` | the past races a range is drawn from, and how many it takes |
| `times` | one `{distance_m, predicted_time_s, low_s, high_s, from_best_run}` per distance that has a value |

Up to `max_distance_m` a time is the stored `race_day_vdot` inverted, above it `best_efforts_vdot`, where `from_best_run` is false and the range is that series' band.
`low_s` and `high_s` are null together.
The number and its run are the `fitness_series` row whose `race_day_from` to `race_day_until` holds today, the server's local date.
`recompute` stores those days past the newest run, so the best run still in the 90 days is served however long ago the last `recompute` was.
When `run` is null there is no time up to `max_distance_m`, and the times above it stay.

### `GET /api/predictions/races`

What the race-day number was the day before each race, against its result: `race_scorecard.parquet`, newest first.
Each has `activity_id`, `start_time_utc`, `utc_offset_s`, `distance_m`, `result_s`, `predicted_time_s`, `from_best_run` and `has_much_faster_part`.
`predicted_time_s` is null when nothing predicted the race, and `distance_m` and the rest when no trusted effort says what it was, as for a run that reads a few percent short of a standard distance.
`has_much_faster_part` is true when that is because a shorter effort is much faster than the whole run, which is a shorter race recorded with its warm-up or a race where the runner faded; if the whole run was the race, its official distance scores it.
`races` is empty until a run is marked with `correct race` or given an official distance.

### `GET /api/predictions/history`

The prediction at one distance after each run, from the same stored columns, so its last point is what `/api/predictions` serves at that distance.

`distance_m` is required and in metres, from 1000 to 100 000 (`MAX_HISTORY_DISTANCE_M`); outside that, `inf` and `nan` included, the request is 422.
It is any distance in that range, not only one of `VDOT_DISTANCES_M`, because a plan's goal can be any distance; Records asks at the progression payload's `distance_m` and Trends at a prediction row's.

The response is `distance_m` and `points`, oldest first, one per `fitness_series` row with either VDOT, `queries.prediction_vdot_history`.
Each point has `activity_id`, `start_time_utc`, `utc_offset_s`, `best_efforts_vdot`, `best_efforts_s`, `best_efforts_low_s`, `best_efforts_high_s`, `ordinary_runs_s`, `ordinary_runs_low_s` and `ordinary_runs_high_s`.
Either model may be null on its own.
The ordinary-runs band is null exactly when `ordinary_runs_s` is; the best-efforts band is null where `best_efforts_s` is, and on every point of a history that has not yet scored a year of days around race-like efforts, runs that gave a threshold reading and races.
`utc_offset_s` is the run's own, joined from `activities`, so a view dates each point on the athlete's local day, as "The contract" above requires.
`race_day` is `/api/predictions`', with its one time at `distance_m`.
`best_efforts_vdot` is the same prediction in VDOT, the unit a plan week's `expected_vdot` is in.

### `GET /api/progression/{distance_key}`

Every effort at one distance, oldest first, with whether it was eligible and whether it set a record when it happened.
`/api/records` names the current holder; this is how the athlete got there.

`distance_key` is one of the analysis layer's keys.
**404 for a key the extractor does not know, and 404 for a distance with no efforts.**
A distance with no effort is absent, never present and empty, matching `/api/records`; on the real store `30k`, `35k` and `marathon` are that case, because the athlete has never run 30 km, and each stays a 404 until something longer is run.

`is_eligible` is the records rule, `_EFFORT_ELIGIBLE_SQL`: `is_indoor` explicitly false and `distance_trusted` explicitly true, with a missing metrics row a null `is_indoor` and therefore not known.
`ineligible_reason` is `treadmill` when `is_indoor` is explicitly true, `not known to be outdoors` when it is null, `not known to be free of distance jumps` when `distance_trusted` is null, `a jump in the recorded distance, with no measured speed to check it against` when it is false and `speed_distance_m` is null, `a jump in the recorded distance that the measured speed does not confirm` when it is false otherwise, and null when eligible, so the chart can say why a faster point did not count rather than leaving it to be read as a bug.
`contains_jump` is served beside them, so an eligible point that holds a jump the measured speed confirmed can say so rather than look like any clean one; the chart's readout adds "Counted: the recorded distance jumped, but the measured speed confirms it".
The jump strings name the distance channel rather than the GPS because that is what the flag measures: it compares the odometer's implied speed against `IMPLAUSIBLE_SPEED_MPS`, and on one half marathon the position advances steadily through the flagged second, about 12% faster than the speed channel, which holds level, while the distance channel alone gains 15.2 m, nearly five times what the speed channel accounts for.
They are prose in a `str` field that nothing parses, so a client must render them and never match on them.
The `is_indoor` cases come first because they are a fact about the whole activity, and each flag's null case is kept separate so the chart never tells the athlete an outdoor run was a treadmill run, or that a jump nobody looked for was detected.
Both null cases are a shape guarantee rather than ones the real store meets once it is recomputed: measured on 2026-09-07 over every activity carrying a best effort, 223 are explicitly outdoor and 80 explicitly indoor, and none is unknown, and `analysis/best_efforts.py` writes `contains_jump` and `distance_trusted` as bools for every effort it extracts.
A store written before `ANALYSIS_VERSION` 10 is the exception: it has no `distance_trusted` column, so every effort reads as not known and `/api/records` is empty until `recompute`, which `/api/health`'s version check names.
Ineligible efforts are served, not hidden: they are real runs and a third of the 5 km efforts on the real history, and dropping them would misrepresent training volume.

**`is_record` is the staircase, computed in the query as a running minimum over eligible efforts in time order, not read from the `pr` tags.**
An effort is a record when it is eligible and strictly faster than every earlier eligible effort, or when it is the first eligible effort at the distance.
Ineligible efforts sit outside the minimum on both sides, so a faster treadmill effort neither sets a record nor becomes the baseline.
The tags and this query are two independent paths to one fact, the same arrangement `/api/records` has, and `tests/test_api_progression.py` runs the real tagger over the same efforts to hold them together.

Each item carries `age_grade` as `/api/records` does, null for an ineligible effort, which is never graded.

`effort_count`, `eligible_count` and `record_count` are sums over `items`, evaluated in the router so they cannot disagree with the list they describe.
Measured on the real store on 2026-09-05, the 5 km has 225 efforts, 155 eligible and 9 records.

### `GET /api/routes` and `GET /api/routes/{route_id}`

A route is a group of runs `analysis.routes` decided followed the same path, computed in `recompute` from the resampled 1 Hz grid: see `docs/reference/math/routes.md` for the grouping rule and `docs/reference/derived-layer.md` for the two tables, `routes` and `route_runs`.
**This router computes nothing.** Every field is a stored column, or the `rank = 1` row of `route_runs` joined in, the same split every other endpoint in this file keeps.

`GET /api/routes` lists every route, most runs first and then by name.
`GET /api/routes/{route_id}` names one route's runs oldest first, which is how the athlete built the route rather than how it stands today, alongside `reference_activity_id`: the medoid run drawn on the map.
404 for an id the store does not know.

**The record is the `rank = 1` run, joined in rather than recomputed**, and it can be absent.
`record_speed_mps`, `record_activity_id`, `record_start_time_utc` and `record_utc_offset_s` are all null together when every run on the route is ineligible: there is no rank 1 row to join, and a route can exist with no record.
Inventing one from an ineligible run would be exactly the mistake `GET /api/records` refuses to make.
`record_utc_offset_s` is the record run's own `activities.utc_offset_s`, for its local wall clock; also null when that run recorded no offset, though a GPX-sourced run - the usual case of one - is never eligible and so never rank 1.

**Eligibility is the records rule, restated for a whole run rather than one effort.**
A GPX-sourced run is ineligible, and so is a run carrying any best effort whose `distance_trusted` is not true, or a jump elsewhere on its 1 Hz grid that the run's measured speed does not confirm, found by the same rule applied to the whole run.
An ineligible run stays on the route and in the response, marked `eligible: false` with `ineligible_reason` set, but it neither sets the record nor becomes the pace a later run has to beat: `rank` is null on it, the same absence `GET /api/progression/{distance_key}` gives an ineligible effort.

`direction` is `forward` or `reverse` against the route's earliest run, the one whose id is `route_id`, never against a compass bearing, so it reads relative to that run's trace; every run of an out-and-back is `forward`.

`GET /api/activities/{id}` gains a `route` field for a running activity `analysis.routes` grouped: `route_id`, `name`, `run_count`, this run's own `rank` (null when ineligible) and `direction`.
Null for a run in no route and for a non-running activity, the same two cases `derived` collapses, and for the same reason: `analysis.routes` only ever considers an outdoor GPS running activity that is not on a track, so neither case has a row to project.
Explicitly null rather than omitted, like `derived`, so the frontend can tell "no route" from a field it forgot to ask for.

### `GET /api/territory`

The ground every outdoor run that closed a loop has claimed, computed in `recompute` by `analysis.territory`: see `docs/reference/math/territory.md` for the rules and `docs/reference/derived-layer.md` for the three tables, `territory_claims`, `territory_regions` and `territory_parts`.
**This router computes nothing.** The total and the counts are aggregates DuckDB evaluates over the stored tables, and each part's outline is the stored GeoJSON text, parsed and served unchanged.

| field | serves |
| --- | --- |
| `total_area_m2` | The area of the union, `sum(territory_regions.area_m2)`. Not the sum of each run's ground, which counts every overlap again |
| `closure_max_m`, `sliver_radius_m` | The two rules the tables were built with, 200 m and 15 m, so a view can state them without restating a constant |
| `counts` | `outdoor_runs` considered, `loop_runs` that closed within `closure_max_m`, `claiming_runs` that enclosed ground once slivers were removed, and the number of `regions` and `parts` |
| `regions` | Largest first: id, name, locality, country, area, part and claim counts, first and last claim, and the box as `west`, `south`, `east`, `north` in degrees, the shape `GET /api/basemap` gives an area |
| `territory` | A GeoJSON `FeatureCollection`, one feature per part, `[lon, lat]` rings with holes after the exterior, and `region_id`, `part_index` and `area_m2` as properties. Ordered by region area, then part. A feature's geometry is a `Polygon`, or a `MultiPolygon` when the 6 decimal grid cuts a neck of the part; every one is valid GeoJSON on the served coordinates |
| `growth` | One point per claiming run, oldest first: `activity_id`, `start_time_utc`, `utc_offset_s`, `name`, `region_id`, `enclosed_m2`, `new_m2` and `cumulative_m2`. A run whose ground was all claimed before has `new_m2` 0 and still a point |

`territory` is ready to hand to a map as a source, and its features carry `region_id` so a view can filter one region without a second request.
The last `growth` point's `cumulative_m2` is `total_area_m2`.
A point's local date is `start_time_utc + utc_offset_s`, as everywhere else in this API.
`area_m2` on a feature is the part's true area; the outline is simplified at 1 m, so an area measured from the served coordinates reads up to 2.9% low, on one small part.

An empty store, or one recomputed before the territory tables existed, serves zeros and empty lists rather than a 404.

Measured over the real store on 2026-10-03: 11 regions, 33 parts, 5,018 outline vertices and 176 growth points make 159,748 B of JSON, 44,495 B gzipped as served, in 15 to 35 ms warm.

### `GET /api/basemap`

The manifest's areas - each an id and its box in degrees - plus the OpenStreetMap attribution text every served map must carry, and `sprites`, the flavours whose sprite sheets the store holds.
A store fetched before the dark theme lists `grayscale` and `light` alone until `activity-analysis tiles` runs again, which then fetches the fonts and sprites and no area.
An empty list, not a 404, when `data/basemap/` or its manifest does not exist: nobody has run `activity-analysis tiles` yet, which is a real state rather than an error.
A manifest that exists but does not parse - corrupt JSON, or an entry missing a field - is refused rather than guessed at: 503, with `detail` naming the manifest's path and saying to delete it and rerun `activity-analysis tiles`.
`tiles` refuses the same manifest with the same message rather than overwrite it, and with the file gone it plans every area afresh and fetches the assets again.

### `GET /api/basemap/areas/{area_id}.pmtiles`

The area's own `.pmtiles` archive, from `data/basemap/areas/<id>.pmtiles`, served whole or by byte range - which is what lets the frontend's `pmtiles` reader take one tile out of an archive without downloading the rest of it.
Measured against a 16 KiB archive: a `Range: bytes=100-4199` request answers `206 Partial Content`, a `Content-Range` naming the archive's real length, and exactly the requested bytes back.
`GZipMiddleware` skips a response whenever its status is 206, whatever its size or content type, which is why a range request comes back uncompressed; the frontend's `pmtiles` reader only ever sends `Range`, so every response it reads is 206 and never gzipped.
A whole-file request with no `Range` header is not: it is a plain 200 over the 4 KiB `minimum_size`, `application/vnd.pmtiles` is not in `GZipMiddleware`'s excluded content types, and Starlette compresses it like any other large body.
That is harmless, since nothing reads an archive that way today, but it is a trap of its own, below.
404 for an `area_id` the manifest does not list, so a request can never resolve to a file the manifest never named, and 404 again for a listed area whose file is missing.
Excluded from the OpenAPI schema (`include_in_schema=False`), like the assets route below: the frontend's `pmtiles` reader fetches this directly rather than through the generated `openapi-fetch` client, so there is no client type to keep in sync.
A malformed manifest is 503 here too, the same check and the same message as `GET /api/basemap` above.

### `GET /api/basemap/assets/{path}`

One glyph range or sprite file from `data/basemap/assets/`, the directory `activity-analysis tiles` fetches into.
`path` is resolved against that directory and checked with `is_relative_to` before anything is read, which closes both a literal `..` segment and one that only appears after normalisation; `tests/test_api_basemap.py` tries `../../secret.txt`, `..%2F..%2Fsecret.txt` and `fonts/../../../secret.txt`, all 404.
404 too for a path inside the directory that does not exist, since the two failures look identical to a caller: nothing worth serving is at that path.
Excluded from the OpenAPI schema for the same reason as the archive route: MapLibre fetches glyphs and sprites directly, never through the typed client.

### `GET /api/plans`

The training plans `activity-analysis plan` wrote under `data/plans/`; `docs/reference/plans.md` has how a plan is written, checked and stored.
**This router computes nothing but the two expected times and the odds below, and it reads the plans as files, never through DuckDB**, like the basemap.
Proposing happens in the CLI or the planning chat; accepting and rejecting in the CLI or, under `serve --planner`, the two button routes in "The planner".

`items` is one entry per goal, newest first by when its first version was written: `goal_id`, the goal's `status`, `distance_m`, `target_time_s` and `race_date`, and `accepted_version` and `pending_version`, each a version number or null.
The distance, target and race date come from the goal's pending version, else its accepted one, else its newest, since a revision may change the goal and a rejected or withdrawn one never described it.
SI like the rest of this file: the target is a time in seconds, and no field holds a pace.
An empty list, not a 404, when no plan was ever proposed and `data/plans/` does not exist.

**One unreadable file fails the whole list.**
The list reads every goal's index, its first version, for the order, and the version whose figures it shows, pending else accepted else newest, so a file under `data/plans/` that is missing, unreadable or does not validate is 503, with `detail` naming the file and the reason, until the file is fixed or moved out.

### `GET /api/plans/rules`

The training rules every plan is checked against: `version`, `rounding`, `rules` and `sources`, from `rules.json` in the package.
`docs/reference/plans.md`, "The training rules", has the fields.
A plan names rules by id, in `rules` and `rule_exceptions`, and a rule names its sources by id, so a client joins the three.
`text` and `limits` arrive with their numbers filled in.
It reads no store, so it answers without one, and it is declared before the route below, which would read `rules` as a goal id; `propose` refuses a goal of that name.

### `GET /api/plans/{goal_id}`

One goal: `goal_id`, its `status`, and `versions`, oldest first, each a `number`, a `status`, `plan`, the stored version whole, `expected_prediction` and `expected_race_time`.
`expected_prediction` is one `{local_date, time_s}` per week with an `expected_vdot`, dated the week's Sunday or the race date if that comes first, with `time_s` the goal distance's time at that VDOT from `time_for_vdot`, the inverse `/api/predictions` uses; it is `[]` for a version with no `expected_vdot`, and nothing is stored.
`expected_race_time` is what the athlete could race the goal distance in: `points`, two `{local_date, time_s, low_s, high_s}`, the day the version was written in the server's timezone at `assessment.estimate_s` and race day at the `improvement` rule's typical gain, straight between, with `low_s` the fast edge.
Without a line `points` is `[]` and `missing` says why, `written_after_race`, `newcomer` or `no_estimate`, and is null otherwise; `docs/reference/math/predictions.md`, "The expected race time", has the rule.
`plan` is the draft Claude wrote plus the `provenance` `propose` stamped on it, with every field as `src/activity_analysis/plan/models.py` defines it: speeds in m/s, distances in metres, durations in seconds, heart rates in bpm, and dates as the athlete's local calendar dates.
Withdrawn and rejected versions are served too; the view decides which to draw.

**404 for an id that does not match the goal id pattern, checked before any path is built from it, and 404 for a directory without `index.json`.**
A file that is missing, unreadable or does not validate is 503 naming it, as for the list.
The context file each version was written from, `v<NNN>.context.json`, which its citations point into, is not served by either route.

### `GET /api/plans/{goal_id}/odds`

The chance of reaching the target, on each day from the goal's first version to `version`'s last, `docs/reference/math/goal-odds.md`.
`version` is required; an unknown goal or version is 404.

`points` are oldest first, each a `local_date`, the `version` in force that day with its `target_time_s` and `race_date`, and the `probability` from 0 to 1, unrounded.
A day without odds is left out, and `reason` says why the newest day has none; it is null when the last point is that day's.
`races` is `{races, ahead}`, how many past races had a best-efforts value the day before and how many beat it, or null under five such races.

**It joins the plans to the stored series on read**, `plan/odds.py`: a version's gap on a day, counted in `prediction_errors.parquet`.
`recompute` never reads a plan, and a plan is written and accepted between two of them, so stored odds would be missing for the plan just accepted.
It reads no canonical data but run distances and dates, and recomputes no metric.

### `GET /api/athlete-log`

The body entries `activity-analysis log` wrote to `data/athlete_log.json`, which Trends marks on its training load chart; `docs/reference/derived-layer.md`, "The athlete log", has the file.
**This router computes nothing, and it reads the file on every request, never through DuckDB**, like the plans, so an entry shows from the next request after it was logged, with no recompute and no restart.
It is read-only: body entries are written by `log` in the CLI and by the planning chat's tools.

`entries` holds the entries dated from `from` through `to`, both inclusive local dates and both optional, oldest first, each as `src/activity_analysis/athlete_log.py`'s `BodyEntry` stores it: `id`, `date`, `site`, `status` (`niggle`, `injury` or `resolved`), `severity` from 0 to 10, `note` or null, and `recorded_at` in UTC.
The log is `athlete_log.served_athlete`'s, the athlete every `log` command writes by default; `docs/reference/plans.md`, "The athlete log", has the rule.
An empty list when nothing is logged and the file does not exist.
The runs' perceived efforts in the same file are served by `GET /api/efforts`, below, since they are keyed by run rather than dated.
A file that is unreadable or does not validate is 503 naming it, as an unreadable plan is.

### Run efforts

How hard each run felt, RPE 1 (very easy) to 10 (maximal) with an optional note, in the same file as the body entries, `src/activity_analysis/api/routers/efforts.py`.
Claude asks for it at each plan revision and `plan context` carries it as each recent run's `rpe` and `rpe_note`; the activity page and the Plan view set it (`docs/reference/frontend.md`, "Perceived effort").
Read as a file on every request, never through DuckDB, so a value set shows from the next request with no recompute.

`GET /api/efforts` answers `items`, every logged effort in the order logged, each as `athlete_log.py`'s `RunEffort` stores it: `activity_id`, `rpe`, `note` or null, and `recorded_at` in UTC.
An empty list when nothing is logged.

`PUT /api/activities/{id}/effort` takes `{"rpe": 1 to 10, "note": text or null}`, stores it, replacing any effort the run had, and answers the stored `RunEffort`.
`DELETE /api/activities/{id}/effort` removes it and answers 204.
**Both call the functions `activity-analysis log effort` calls**, `athlete_log.log_effort` and `athlete_log.forget_effort`, through `athlete_log.update`, so a value set in the app is stored exactly as one set by the CLI: the note trimmed, a blank note stored as null, at most `MAX_EFFORT_NOTE_LENGTH` (500) characters once trimmed, and at most one effort per run.
`update` holds a lock across its read and write, so two writes from the server's thread pool cannot drop each other's change; a `log` command running in the same instant is a second process the lock does not cover.

| status | when |
| --- | --- |
| 404 | `PUT` for an activity that is not the served athlete's; `DELETE` for a run with no effort. `DELETE` takes the id of a run no longer stored, as `log effort ID --clear` does, so an effort left behind by a re-ingest can be removed. |
| 422 | an `rpe` outside 1 to 10 or not a whole number, a missing `rpe`, a field the body does not define, or a note over the limit once trimmed. Nothing is written. |
| 503 | the log file is unreadable or does not validate; it is left as it is. |

**No route checks who is asking.**
The server binds to loopback by default and has no authentication, as for every read.
A page on another origin cannot send a `PUT` or `DELETE` without a CORS preflight, which the server never answers, but a page that rebinds its own domain to 127.0.0.1 sends them as its own origin, with no preflight.
What stops it is the `Host` check in "Which hosts are served", above: such a request names the page's domain and is refused before any route runs.
Serving beyond loopback with `--host` exposes the writes as it exposes the reads.

### Track lanes

The average lanes a track run was run in, which `recompute` measures its time on the track along, in `src/activity_analysis/api/routers/track_lanes.py`.
`docs/reference/math/track-runs.md`, "Correcting the distance from the lane", has what they change.

`PUT /api/activities/{id}/track-lanes` takes `{"rep_lane": 1 to 8 in halves, "rest_lane": the same, 7.5 when left out}`, stores it and answers as `GET` does.
`DELETE` removes the lanes and answers 204.
Both go through `corrections.update`, which every `activity-analysis correct` command that writes calls too, and which holds a lock across its read and write as `athlete_log.update` does.

**No route recomputes.**
A `recompute` rebuilds the whole derived layer, over a minute on a long history, so the numbers change at the next one: `pull` and `ingest` run it when the corrections changed, as does `activity-analysis recompute`.
Until then `GET` says so:

| field | what it is |
| --- | --- |
| `lanes` | `rep_lane`, `rest_lane` and `recorded_at` as `data/corrections.json` holds them now, or null |
| `state` | `none`; `pending`, saved or removed and waiting for a `recompute`; `applied`; `not_applied`, a `recompute` that started after they were saved could not use them; `overridden`, the run has an official distance, which wins |
| `effect` | the recorded and the corrected distance on the track and of the whole run, with `rep_warning`, a sentence on a rep lane outside the watch's usual error, or null; null with no lanes, or with ones that cannot be applied |
| `official_distance_m` | the run's official distance, or null |
| `reason` | why no lane, or not these, can be applied, or null |

`effect` is read from sums `recompute` stored in `track_runs`, so it is arithmetic on stored values and not a metric computed on read, and `tests/test_track_lanes_pipeline.py` checks that the next `recompute` gives the same distance.
`corrections.json` is read as a file on every request.

`GET /api/activities/{id}/track-lanes/records?rep_lane=&rest_lane=` says what saving those lanes would do to the all-time records, and with no `rep_lane` what removing the stored ones would.
`held` lists the distances whose record this run holds, whose times change, and `may_set` those it does not hold and may take once its distance grows or shrinks; both are empty when the save would change no distance.
`may_set` scales the run's stored efforts by one factor, while `recompute` measures each again along the lanes, so it says may.

| status | when |
| --- | --- |
| 404 | `GET` and `PUT` for an activity that is not a track run; `DELETE` for a run with no lanes. `DELETE` takes the id of a run no longer stored, as `correct lanes ID --clear` does. |
| 422 | a lane outside 1 to 8 or not a whole or half one, a missing `rep_lane`, a field the body does not define, lanes that change the distance on the track by more than 15%, a trace that measured no rep, or a store not recomputed since `ANALYSIS_VERSION` 31. Nothing is written. |
| 503 | the corrections file is unreadable or does not validate; it is left as it is. |

What "Run efforts" says of who is asking holds here too.

## The planner

`serve --planner` mounts the planning chat, `src/activity_analysis/api/routers/planner.py`: the server runs the planning conversation with Claude through the `anthropic` SDK, and the routes above carry it to the browser.
`docs/reference/plans.md`, "The planning chat", has the agent loop, its tools and its prompt; this section has the HTTP side.
Plain `serve` mounts none of these routes, which `tests/test_api_planner.py` checks, and `tests/test_api_efforts.py` checks that its only routes that write are the run efforts' and the track lanes'.
`activity-analysis openapi` builds the app with the planner, so the generated frontend types cover these routes.

**The key is read on every request and never served.**
`planner/key.py` reads `ANTHROPIC_API_KEY`, else `~/anthropic/key.txt`, as `pull` reads Garmin's key.
`GET /api/planner` answers `available: false` with a `reason` naming both places when neither holds a usable key, so a key added while the server runs works from the next request.
No response, log line or event carries the key, and the error messages from a failed request name the problem without it.

**A conversation is held in memory.**
At most 20 live at once: a new one drops the oldest idle ones, and never one whose turn still runs; a restart drops them all, and the panel then starts a new one.
What a conversation wrote stays: log entries and proposals are in the store.
Each conversation has a cap of 80 requests to Claude, `planner/session.py`'s `ROUND_CAP`; reaching it closes the conversation.

**A turn runs in its own thread, and the response follows it.**
`POST .../messages` starts the turn and streams its events as `application/x-ndjson`, one JSON object per line, until `turn_end`.
The turn runs on whether or not anyone reads the stream, so a closed tab loses nothing: `GET .../events?after=N` sends the events from index `N` on and follows a running turn to its end, and `GET .../sessions/{id}` returns every event but the text deltas, with `next_seq`, the cost so far, the rounds, and whether a turn is running.
A message while a turn runs is 409, as is one to a conversation past its cap; an unknown conversation is 404.
While a slow tool runs the stream sends `{"type": "keepalive"}` every 15 seconds, which carries no `seq`.

The events, each with a `seq` counting from 0 in the conversation: `user`, `thinking` (a request to Claude started), `text_delta` (a piece of Claude's reply as it streams), `assistant` (the reply's whole text), `tool_start` and `tool` (a tool call, then its one-line summary, its output shortened, whether it failed, and `wrote`, whether it changed the store), `proposal` (the goal and version number `propose_draft` stored), `cost` (the running cost in US dollars and the rounds), `error`, and `turn_end` (the cost, the rounds and whether the conversation closed).
The cost is each request's reported token usage at the model's list prices, `planner/session.py`'s `PRICE`, so it estimates what the Console bills.

**Accept and reject are the only plan decisions the app makes, and only by the buttons.**
`POST /api/plans/{goal_id}/accept` and `/reject` take the version the button was on, `{"version": N}`, and call the store as `plan accept` and `plan reject` do, and answer the goal, the version number and its new status; accept also rewrites the plan snapshot into `$ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR` as `plan accept` does, and `snapshot` names where it went or why it was not written.
404 for an id that does not match the goal id pattern or has no `index.json`, and 409 when `N` is no longer the pending version, so a proposal the chat wrote after the page was drawn is never decided unseen, or with the store's reason when the goal has nothing pending.
The chat has no tool that accepts or rejects.

**No route checks who is asking.**
The server binds to loopback by default, and nothing else stands in front of these routes: no authentication, and no `Origin` check.
Every writing route takes a JSON body, `{}` to start a conversation, and refuses any other content type with 422, so a request from a page on another origin needs the browser's CORS preflight, which the server does not answer; `tests/test_api_planner.py` sends the `text/plain` body a cross-site form could.
A page can get around the preflight by DNS rebinding: it points its own hostname at 127.0.0.1, and its requests to the server are then same-origin.
They still carry that hostname in the `Host` header, which the check in "Which hosts are served", above, refuses with 400 before any route runs, so a rebinding page can neither drive the chat nor decide a version; `tests/test_api_planner.py` sends such requests to these routes.
A wildcard bind skips that check.
Serving the planner beyond loopback needs authentication and an `Origin` check first.

## Connection model

One DuckDB connection is held for the current derived generation, and every request takes a `cursor()` from it.

`connect()` costs 46 ms against the real store, because it describes every Parquet schema to build the views, while the queries behind these endpoints cost single-digit milliseconds.
A connection per request would spend nine tenths of every request rebuilding views over files that did not change.
Cursors from one connection share the catalog and run concurrently, which is what FastAPI's threadpool needs for synchronous endpoints.

**Each request first reads `data/derived/CURRENT`, the generation pointer `recompute` replaces when it publishes, and a pointer naming a different generation than the connection's builds a new connection over it.**
`api/live.py` holds it; `store/generations.py` and "Generations" in `derived-layer.md` have the publishing side.
So an `ingest` or a `recompute` is served from the first request after it finishes, with no restart, and the views are rebuilt once per recompute rather than once per request.
A request's cursor and its paths come from one snapshot, so the stream endpoint, which reads a grid by path rather than through a view, reads the same generation as the views.
A connection replaced while a request still reads it is dropped rather than closed, and DuckDB closes it after its last cursor.

Rebuilding is needed rather than merely convenient.
The views are lazy, so a store that already had data shows new rows of a table without one, but each view's shape is fixed when it is built.
A server started on an empty store built every view over no file and went on serving no activities after the first ingest, and a column missing from a stored file at startup went on reading as null after the `recompute` that wrote it.
`tests/test_live_reload.py` reproduces both, and drives the real `serve`, `ingest` and `recompute` as processes.

Measured on 2026-11-17 against the demo store, 572 activities, in process on a loaded machine: reading the pointer costs 25 µs, beside a median 10.5 ms for the cheapest endpoint, `/api/sports`, and 50 ms for `/api/activities?limit=50`, so the check is a quarter of a percent of the cheapest request.
Rebuilding the views after a publish costs one `connect()`, 390 ms there, paid once by the first request after it.

**The canonical layer is not generational.**
`ingest` upserts `activities.parquet`, `laps.parquet` and the stream files in place, so a request that lands during an ingest's own write phase, before its recompute starts, can read a canonical file half written, and answers 503.
The next request reads it whole.

The web app caches every response until the page is reloaded (`staleTime: Infinity` in `web/src/main.tsx`), so a reload is what shows a recompute in an open tab.
Two exceptions: an effort the page sets, where `web/src/api/efforts.ts` sets the efforts query to the server's answer and invalidates it after each write, and the planning chat, where a tool call that wrote and an Accept or Reject mark every cached response stale, and the page refetches what it shows.

Measured against the real store, 1944 activities and 817089 grid rows:

| endpoint | time |
| --- | --- |
| `/api/sports` | 5 ms |
| `/api/activities?limit=50` | 8 ms |
| `/api/activities/{id}` | 12 ms |
| `/api/activities/{id}/streams` | 20 ms uncompressed, 145 ms gzipped |
| `/api/overview` | 15 ms |
| `/api/health` | 136 ms |

`/api/health` is the outlier because it counts the canonical `streams` view, which is 1.46 million rows across 1944 files.
That count is the point of the endpoint, so it stays: health is for diagnosing a store, and it is called once when the page loads.

## Errors

| status | when |
| --- | --- |
| 404 | no such activity, or an activity with no 1 Hz grid. Also an `activity_id` that is not a hex digest, which is refused before it can become a filename. |
| 422 | a parameter the schema rejects: a limit over 200, an unsortable column. |
| 503 | the store raised. The body is DuckDB's own message, which names the `ingest --force` or `recompute` that fixes it, or, when `data/derived/CURRENT` names no generation, a message naming the `recompute` that replaces it. |

**Every error body is `{"detail": ...}`, but `detail` is a different shape depending on the status.**
A 404 or 503 is FastAPI's own `HTTPException` default: `detail` is a single string, the message quoted in the table above.
A 422 is Pydantic's own validation error instead: `detail` is an array, one entry per rejected field, each shaped `{loc, msg, type, input}`, plus `ctx` only on a constraint error that has parameters to report.
A `less_than_equal` entry carries `ctx: {"le": 200}`, and an `int_parsing` entry, such as `limit=abc`, carries no `ctx` at all.
`loc` names the field, for example `["query", "limit"]`; `msg` is the one line meant for display, for example `"Input should be less than or equal to 200"`.
A client rendering an error message reads `detail` as a string in the 404/503 case and joins the `msg` of each entry in the 422 case; treating `detail` as always a string, or always an array, is wrong for the other status.
`web/src/api/errors.ts`'s `describeApiError` is the frontend's one implementation of this, and it is tested against both shapes.

**An empty store is not an error.**
Every list endpoint returns an empty page with a total of zero, and `/api/health` is where the reason appears.
The frontend distinguishes no data from no matching data by the filters it sent, not by a status code.

**A stale store is not the API's decision.**
`store/db.py` already decides, per view, whether a column missing from the stored Parquet reads as null or raises, and it decides that on whether a null there would be honest.
The API's only addition is the status code.

## Traps

These have each cost real time in this project.

**`fetchall()` on a `TIMESTAMPTZ` column makes DuckDB import `pytz`, which is not a dependency here.**
The failure is an unrelated-looking `ModuleNotFoundError`.
Read results with `to_arrow_table()`.

**DuckDB renders a `TIMESTAMPTZ` in the session timezone.**
`AT TIME ZONE 'UTC'` is mandatory wherever one becomes a date or a wall clock in SQL, or the expression is right only on a machine set to UTC.
`queries.LOCAL_DATE_SQL` and `cli.LOCAL_START_SQL` are the two places this matters.

**A `DATE` bound against a `TIMESTAMPTZ` column is cast using the session timezone too.**
A bare `start_time_utc >= ?` with a Python `date` therefore selects a different set depending on where the server runs, silently and with no expression to inspect.
The `from` and `to` filters compare `queries.LOCAL_DATE_SQL` against the bound date instead, so both sides are a `DATE` and no timezone enters.

**The same applies on the way out.**
A `TIMESTAMPTZ` reaches Python already converted to the session timezone, so serialising it verbatim would make the payload depend on where the server is, under a field name that says UTC.
`models.UtcInstant` pins it.
This is invisible on a UTC machine, which is why `test_the_instant_is_serialised_as_utc_whatever_the_server_timezone_is` constructs the model directly rather than going through the API.

**A view built over `con.register`'s Arrow table is unusable from a cursor.**
A registered relation lives in the registering connection's own temporary catalog, and `con.cursor()` does not inherit it.
It bit only on an empty store, which is the state a new user is in.
`store/db.py` builds empty views from typed NULL literals for this reason.

**`GZipMiddleware` skips a 206 response outright, which is the only reason a `.pmtiles` archive survives it uncompressed.**
`starlette.middleware.gzip.IdentityResponder.send_with_compression` sets `self.partial_response = message["status"] == 206` and passes such a response's body through unmodified, whatever its size or content type; `application/vnd.pmtiles` is not on `GZipMiddleware`'s own excluded-content-type list, so nothing about the media type itself keeps it from being gzipped.
The frontend's `pmtiles` reader only ever sends `Range`, so every response it reads is 206 and takes that path.
A whole-file request with no `Range` header is a plain 200 over the 4 KiB `minimum_size` and is compressed like any other large body - harmless today, since nothing requests an archive that way, but a body a future middleware compresses again would double-encode it, and a 206 whose body a future middleware rewrites would falsify its own `Content-Range`.
`tests/test_api_basemap.py`'s range test pins the 206 case: gzip stays off it even when `Accept-Encoding: gzip` is sent.

## Testing

`tests/test_api_*.py`, driven through `TestClient` against the running application rather than by calling router functions directly.
A router function returning the right dictionary proves nothing about the route it is mounted on or the parameters FastAPI parses for it.

Fixtures in `tests/conftest.py` build a store by running the real `ingest` and the real `recompute` over the committed sample activities.
The store is built once per test process, and `ingested_store` gives each test its own copy, which it may change.
Two store states are covered by fixtures, `ingested_store` and an empty one, because each has produced a different class of bug here.
The states the five committed runs do not come in are built by mutating that store rather than by adding fixture files:

| state | built by | pins |
| --- | --- | --- |
| a run with no derived layer | dropping its row from `activity_metrics.parquet` and unlinking its grid | the `recompute` branch of `derived_absent_reason`, on the detail view and the stream 404 |
| an activity that is not a run | rewriting one row's `sport` and re-running `recompute` | the running-only branch of the same |

Both branches of `derived_absent_reason` are asserted in both directions, because each message is wrong for the other's case and a one-sided assertion would not notice the swap.

`TestClient` must be used as a context manager. That is what runs the lifespan, and without it `app.state.con` never exists.
