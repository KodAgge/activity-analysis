# The derived layer

Reference for `data/derived/<generation>/`, produced by `activity-analysis recompute` from the canonical store.
Read this before changing anything under `src/activity_analysis/analysis/`.

This document is the derived layer's reference: what the columns mean and which conventions are load-bearing.

## Rebuilding

```bash
uv run activity-analysis recompute
```

Always a full rebuild, never incremental.
Over the real history, 307 runs, this takes roughly 14 seconds in process, about 3 of them the efficiency pass's bootstrap and most of the rest writing 307 Parquet files.
Incremental logic would be more code than the thing it accelerates, and a stale derived row is a silent bug rather than a loud one.

Every derived row carries `analysis_version`, from `config.ANALYSIS_VERSION`.
Bump it when a metric definition changes, so an old file is identifiable rather than silently mixed with a new one.

An activity that fails is reported in `RecomputeResult.errors` and contributes nothing to any derived table.

### Generations

Each rebuild writes a whole new generation, `data/derived/<generation>/`, beside the one being read, and never writes into a generation a reader can see.
A generation's name is the UTC time it was started and a random suffix, such as `20261117T193512Z-3fa2c1d9`.
Only once every table and grid of it is on disk does `recompute` publish it, by replacing `data/derived/CURRENT`, which names the generation readers are served.
The replacement is one rename, so a reader sees the previous generation or the next one, whole, and never a rebuild half written.
A rebuild that raises, or is interrupted, publishes nothing and removes what it wrote.

Writing in place was what this replaced, and it tore.
Polling seven endpoints of a running server through three recomputes, 2 of about 820 requests answered 503, reading a file mid-write, and any request could pair a new table with an old one.

Publishing keeps the previous generation, because a server request that started on it a moment earlier may still be reading it, and prunes every older one.
A delete that fails, as on Windows for a file another process holds open, is left for the next `recompute` to retry.
A derived layer therefore takes twice its size on disk at rest, and up to three times its size during a recompute, which builds the next generation beside the two it keeps.
Two `recompute` runs at once on one store are not supported: the one that finishes first prunes the other's half-built generation, which the other then recreates and publishes without the grids it had written before the prune.

Because each generation starts empty, an activity present in `streams_1hz` is present in `activity_metrics` too, whether an earlier activity left the canonical store, had no streams, or failed.

`config.Paths` resolves every derived path through the pointer: unpinned, on every access, and pinned with `Paths.pinned()` to one generation, which the server does per request.
`store/generations.py` owns building, publishing and pruning.

A store written before generations holds its derived files directly in `data/derived/`, with no pointer, and is read as the legacy generation.
Its first `recompute` keeps it as the previous generation, and the one after prunes it.
`derived_is_behind`, which `ingest` reads to finish a recompute an earlier run left undone, compares the pointer's modification time with the canonical inputs', and a legacy store's `territory_parts.parquet`, which the old rebuild wrote last.

Only running activities are processed: 307 of the 1944 ingested.
Best efforts and the efficiency fits that come later are running metrics, so other sports stay canonical-only until there is a reason.
The one exception is other cardio, tennis, cycling and the rest of `LOAD_ONLY_SPORTS`, which gets the training load's rows and nothing else; see `run_load.parquet` below.
A run slower than 9:00/km is counted as a walk and gets nothing past its own judgement; see "Sport reclassification" below.

## The gap rule: stops and outages

Five constants, all in `analysis/resample.py`, all fixed by measurement over the real history.
Do not scatter copies of them.

| Constant | Value | Why |
| --- | --- | --- |
| `STOP_MIN_S` | 15 s | The device's smart recording reaches 9 s during ordinary running, and 99% of all 171146 measured gaps fall at or below that |
| `STOP_MAX_SPEED_MPS` | 0.5 m/s | At 20 to 30 seconds the median implied speed across a gap is 0.11 m/s, so the athlete had stopped |
| `PAUSE_UNCONDITIONAL_GAP_S` | 120 s | Nothing plausible keeps a running watch silent for two minutes mid-effort |
| `MOVING_MIN_CADENCE_SPM`, `MOVING_MIN_S` | 100 spm, 10 s | A recorded speed of 0 is not believed where cadence and the odometer both say the athlete ran for this long |

A stop is `STOP_MIN_S` or more under `STOP_MAX_SPEED_MPS`, recorded or silent, and `paused` marks both (`ANALYSIS_VERSION` 34).
A recorded one keeps its heart rate, speed and cadence, so it leaves moving time and stays in time in zone, the load and the heart rate averages.
`docs/reference/math/resampling.md`, "Standing still while the watch records", has the rule and its measurements.

`find_gaps` classifies every unrecorded stretch as one of two things, and the difference is load-bearing.

| Kind | When | Flag | Counts as moving time |
| --- | --- | --- | --- |
| **Silent stop** | Gap over 15 s **and** the distance advanced across it implies under 0.5 m/s | `paused` | No |
| **Outage** | Gap over 120 s that is not a stop, so the odometer did advance | `outage` | Yes |

**Distance is never held, across either kind.**
`distance_m` and the positional channels interpolate linearly across every gap without exception, including one whose distance channel is simply null; `speed_mps`, `hr_bpm` and `cadence_spm` are null across silent stops and outages, because nothing measured them there.

A gap of 15 to 120 s across which the athlete kept moving is neither a stop nor an outage.
It is ordinary smart recording, so every channel interpolates across it and its seconds count as measured.
That band is what `PAUSE_UNCONDITIONAL_GAP_S` exists to bound, and it is deliberate.

Holding distance was tried and it was a mistake.
A genuine stop advances the odometer by approximately nothing, so interpolating across it adds approximately nothing and a coffee stop still does not become a slow kilometre, which was the entire purpose of holding.
When the odometer does advance across a gap, holding compresses the whole advance into the single second the recording resumed, and `best_effort` then interpolates a window start inside that jump.
Measured against the two cases that were caught: a 150 s outage advancing 450 m produced a 400 m effort of 0.89 s, and a 300 s stop advancing 140 m of GPS drift produced 400 m in 88 s at 4.5 m/s, at least half as fast again as the athlete ever ran, both with `contains_pause` false so no consumer could filter them.
Spreading the advance over the seconds it actually occupied is what happened: 140 m over a 300 s stop is 0.47 m/s, which cannot trouble a best effort.

**What the classification is still for.**
A stop is time the athlete was not training, so those seconds leave `moving_time_s`.
An outage is time they were running unobserved, so those seconds stay in it.
Neither kind reaches time in zone: heart rate is null across both, and a second with no heart rate cannot be attributed to a zone.
So `sum(zone_time.seconds_s)` is not `moving_time_s`: it lacks every outage and has the recorded standstill.

**Duration alone is not enough to find a stop, and this is the part that is easy to get wrong.**
In the 10 to 14 second band, 1433 gaps across 131 runs, the median implied speed is 1.60 m/s: the athlete was still running, and nulling those samples would tear holes in over 40% of the history.
The 15 to 19 second band is genuinely mixed, 31 of its 62 gaps stopped when re-measured on 2026-09-05, and only the distance separates the two cases.

## The 1 Hz grid, `streams_1hz/<activity_id>.parquet`

One row per second of elapsed time, including seconds spent standing still.

| Column | Meaning |
| --- | --- |
| `t_s` | Seconds since the first record. Always integral, always contiguous |
| `timestamp_utc` | Wall clock, advancing exactly one second per row |
| `distance_m` | Cumulative, monotone non-decreasing |
| `speed_mps`, `hr_bpm`, `cadence_spm`, `altitude_m`, `lat_deg`, `lon_deg` | Linearly interpolated between recorded samples |
| `hr_recorded_bpm` | What the watch wrote, which differs from `hr_bpm` only at the start of a run where the watch had not found the pulse: `hr_bpm` is null there. The heart rate chart draws it; everything else that reads it does so only to tell which seconds were left out. Null on a grid written before `ANALYSIS_VERSION` 33 |
| `paused` | True for seconds inside a stop, silent or recorded. Excluded from moving time. The measured channels are null only in the silent ones |
| `outage` | True for seconds inside a recording outage. Counted as moving time, but nothing there was measured |

**Across a gap of either kind, `distance_m` interpolates and the row is still emitted.**
The row is emitted rather than skipped because the clock has to keep running for best efforts to span the stop.
Distance interpolates because the odometer is the only record of what happened, and spreading its advance over the seconds it occupied is the honest reading.
`speed_mps`, `hr_bpm` and `cadence_spm` are null across a silent stop or an outage, so no measurement is invented there; `lat_deg`, `lon_deg` and `altitude_m` interpolate along with distance, since they come from the same track.

**A channel is never extrapolated beyond where it was recorded.**
If the heart rate monitor connected four seconds into the run, those four seconds are null rather than backfilled with the first reading.

## Sport reclassification, `sport_reclassifications.parquet`

One row per activity recorded as `running` whose average moving pace is slower than 9:00/km, `ANALYSIS_VERSION` 13.
`recompute` judges every run right after resampling it, on `activity_metrics.avg_speed_mps` as it would be: the canonical distance over the grid's moving time.
An activity that fails gets this row and nothing else: no grid, no row in any other derived table, and no place in a population a run is judged against, so it is not the previous run of the next one and not one of the runs a long run is measured against.
A run with no streams, or one whose rebuild failed, was never judged and stays a run.
On the store of 2026-10-06 that is 10 of 345 runs, eight of them treadmill sessions.
`docs/reference/math/reclassification.md` has the rule, the measurements and what it leaves out.

| Column | Meaning |
| --- | --- |
| `recorded_sport` | What the device wrote, `running` |
| `sport` | What the activity is counted as, `walking` |
| `avg_speed_mps` | The pace it was judged on |
| `threshold_mps` | The speed it fell below, 1000/540 m/s |

Canonical keeps the recorded sport.
The DuckDB `activities` view serves the counted one as `sport`, with the recorded one as `recorded_sport`; see "DuckDB" below.
`athlete_profile` is still versioned from the recorded sport, since an activity started on the running profile carries that profile's settings.

## Distance corrections, `distance_corrections.parquet`

`data/corrections.json` holds the official distances the athlete gave with `activity-analysis correct distance RUN --km K`, `ANALYSIS_VERSION` 23, since `ANALYSIS_VERSION` 27 the runs they marked races with `activity-analysis correct race RUN`, and since `ANALYSIS_VERSION` 31 the lanes of a track run, set with `activity-analysis correct lanes RUN --reps L --rest L` or on its page in the app:

```json
{"official_distances": {"<activity_id>": {"distance_m": 10000.0, "recorded_at": "2026-12-05T10:12:00Z"}},
 "races": {"<activity_id>": {"recorded_at": "2026-12-09T21:40:00Z"}},
 "track_lanes": {"<activity_id>": {"rep_lane": 1.5, "rest_lane": 7.5, "recorded_at": "2026-12-22T18:00:00Z"}}}
```

A race scores the best-efforts band around it, beside the runs that gave a threshold reading, and gets a row in `race_scorecard.parquet`; a run with an official distance is a race without a mark.
`math/predictions.md`, "Which days are scored", has why the band is scored so and what it changed.

Keyed by activity id alone, since a content-derived id already names one athlete's run; the pydantic models in `src/activity_analysis/corrections.py` are its one definition.
**It sits beside the canonical layer, not in it**, by the decision the athlete log made for athlete-entered data on 2026-12-04 ("The athlete log" below): `data/raw/` cannot rebuild it, so a reset of `data/canonical/` must not take it.
Unlike the log it changes what `recompute` computes, so `recompute` reads it and `derived_is_behind` lists it.
Clearing the last correction keeps the file, holding `{"official_distances": {}, "races": {}, "track_lanes": {}}`, so its time still moves.
The app can save lanes while a `recompute` runs, after it read the file, so `derived_is_behind` holds this file against when the recompute started, which is in the generation's name, and the other inputs against when it finished.
`ingest`, `ingest --force` and `pull` never write it, and reconciliation keeps a run's id across them, so a correction stays attached; `correct list` flags one naming a run no longer stored.

`recompute` scales a run with an official distance right after resampling it, before anything reads it: the grid's `distance_m`, measured from its first reading, and `speed_mps` by `scale`, its last odometer value set to the official distance exactly, the activity's distance to the official one, and its device speeds and laps by `scale`.
Every derived table then holds the course's numbers: best efforts, metrics, tags, efficiency, fitness, load, routes, territory and age grades.
`docs/reference/math/best-efforts.md`, "Correcting a run to its official distance", derives what that does to an effort and why the factor is taken on the grid.
A correction more than 20% from the grid's distance, or on a run with no distance or no stream data, is not applied; the run is computed as recorded and reported in `RecomputeResult.errors`.
A file that does not validate is reported the same way and corrects nothing.

A run with lanes and no official distance is computed twice.
The first pass computes it as recorded, `analysis.track_runs` finds it on its track, and `analysis.track_lanes` then corrects the grid's seconds on the track, leaves the rest of it as recorded, and has the run computed again from that grid.
`docs/reference/math/track-runs.md`, "Correcting the distance from the lane", derives the distance and the rule that tells reps from rest.
Lanes on a run that is not on a track, that the trace cannot measure, that change the distance on the track by more than 15%, or that would make the run slow enough to count as a walk, are not applied; the run stays as recorded and is reported in `RecomputeResult.errors`.
An official distance wins over lanes on the same run.

One row per run a correction was applied to:

| Column | Meaning |
| --- | --- |
| `official_distance_m` | The distance the athlete gave, which the run now measures. Null for a run corrected from its lanes |
| `recorded_distance_m` | The canonical session distance, what the device reported |
| `grid_distance_m` | The distance the grid's odometer covers, its end less its start, before the correction |
| `scale` | The corrected distance over `grid_distance_m`, one factor for the whole run's average speeds |
| `lane_distance_m` | The run's distance with the time on the track measured along the lanes. Null for an official distance |
| `rep_lane`, `rest_lane` | The lanes it was measured along. Null for an official distance |

Canonical keeps what the device recorded.
`lap_corrections.parquet` holds a run corrected from its lanes once more, one row per lap: `activity_id`, `lap_index` and `scale`, the corrected over the recorded distance of the grid between the lap's ends, 1 for a lap off the track.

The DuckDB `activities` view serves the official distance, or the lanes', as `distance_m`, the device's average and maximum speeds multiplied by `scale`, and the device's distance as `recorded_distance_m`, the grid's when the session carries none, so it is null exactly on a run not corrected; it serves `rep_lane` and `rest_lane` too. The `laps` view multiplies each lap's distance and average speed by the lap's own `scale`, or by the run's when it has none; see "DuckDB" below.

## Wrong heart rate at the start, `hr_misreadings.parquet` and `lap_heart_rates.parquet`

A watch can take minutes to find the pulse and read tens of beats too low until it does (`ANALYSIS_VERSION` 33).
`hr_misreadings.parquet` holds one row per run where the recording shows that, and no row means nothing shows it, not that the heart rate is known to be right.

| Column | Meaning |
| --- | --- |
| `end_t_s` | The wrong seconds are those of the grid before this one, from the run's first |
| `step_t_s`, `rise_s`, `hr_before_bpm`, `hr_after_bpm` | The step that shows it, the whole rise the rule judged: when it starts, how long it takes and what heart rate goes from and to, at least 20 bpm in at most 30 seconds. `end_t_s` is where nine tenths of it is done |
| `speed_before_mps`, `speed_after_mps`, `cadence_before_spm`, `cadence_after_spm` | Means over the minute before the step and the minute after it, on the run at its corrected distance. Cadence is null on a run without one |
| `level_bpm`, `level_from_t_s`, `level_to_t_s` | The mean heart rate after the step and the seconds it was read over, which the load of the stretch is estimated from |
| `avg_hr_bpm` | The run's average heart rate without the stretch, null when under half of the recorded seconds are left |

`lap_heart_rates.parquet` holds one row per lap with wrong seconds in it: its average and highest heart rate over the seconds left, both null when under half are.

The `activities` and `laps` views serve these averages in place of the device's, so a consumer reads the corrected figure without knowing the rule.
A run's highest heart rate stays the device's, since the wrong readings are the low ones.
`math/hr-misreadings.md` has the rule, how sure it is, and what every figure does without the stretch.

## Best efforts, `best_efforts.parquet`

One row per activity per standard distance the run actually covered.
Twenty-two distances, in ascending order: 400 m, 1 km, 1 mile, 2 km, 3 km, 4 km, 3 miles, 5 km, 6 km, 8 km, 5 miles, 10 km, 8 miles, 15 km, 10 miles, 20 km, half marathon, 15 miles, 25 km, 30 km, 35 km, marathon.
The order is part of the contract: the records ladder and the activity badges both sort by position in it, because `'10k'` sorts before `'1k'` alphabetically and after it in metres.

A distance appears only where an activity reached it, so the table has 2680 rows over the 307 real runs and holds nothing at 30 km, 35 km or the marathon, the athlete never having run 30 km.
8 km and 5 miles are 46.7 m apart and both are kept deliberately; `docs/reference/math/best-efforts.md` has the measurement and the cost.

**Efforts are measured in elapsed time and windows span pauses.**
A run of 5 km in 30:00, five minutes standing still, then 5 km in 30:00 yields a 10 km effort of **65:00**.

Two alternatives were considered and rejected.
Restricting windows to contiguous moving segments reports no 10 km effort at all for that run, discarding a distance the athlete genuinely covered.
Measuring in moving time reports 60:00, which is the one rule under which resting is free.
Under elapsed time a pause can only ever make an effort slower, so the longest recorded stop, 43.7 minutes, simply produces a very slow effort that never troubles a record.
That invariant is why the grid never holds distance: holding was the one thing that could make a stop produce a faster effort.

The window start is interpolated between the two samples straddling the target distance, so the answer does not depend on where the second boundaries happen to fall.
A synthetic 5 km at exactly 5:00/km returns exactly 1500.0 s whether or not the run starts on a second boundary.

Three flags say what an effort's window crossed.
`contains_pause` marks a stop, `contains_outage` a recording outage where every metre is interpolated and nothing was measured, and `contains_jump` an advance in the recorded distance faster than a human can move, which credits metres nobody ran whatever produced it.
They are the same shape as `is_indoor` and `is_gpx_sourced`.
The consumer decides what to exclude, but it cannot decide what it cannot see.

The first two are not corrections: under elapsed time both make an effort slower rather than faster, and an outage window reports the outage's own average speed, which understates any real surge.
`contains_jump` is different, because a jump does inflate the effort, and the decision was to flag now and correct later: the trace stays exactly as the device wrote it, and nothing is clamped, redistributed or dropped.

**`distance_trusted` is the column a consumer excludes on, not `contains_jump`** (`ANALYSIS_VERSION` 10, decided 2026-09-27).
It is true when the window holds no jump, or when the recorded distance is within `SPEED_AGREEMENT_TOLERANCE`, 1%, of `speed_distance_m`, the distance the device's measured speed accounts for over the same window.
One half marathon is the case it exists for: one second of its odometer gains 15.16 m, nearly five times what the speed channel reads in that second, and over the whole effort the two agree to 0.20%, so it is now the half marathon record.
The check only readmits: an effort with no jump is trusted whatever its speed channel says.
`speed_distance_m` is null when the speed channel was derived from the distance itself, which GPX always is, because it then confirms nothing, and such an effort cannot be readmitted.
`best_efforts.distance_trusted` is the one in-memory reading of the rule, `best_efforts.jump_reasons` says which of three reasons applies when it fails, and `docs/reference/math/best-efforts.md`, "The speed-agreement check", derives the integral and measures the tolerance.

| Column | Meaning |
| --- | --- |
| `speed_distance_m` | Metres the measured speed accounts for over the window, the trapezoid of each grid interval clipped to it. An interval with a null speed contributes nothing. Null when the stream's speed channel is the odometer's own derivative |
| `distance_trusted` | `not contains_jump or abs(distance_m / speed_distance_m - 1) <= 0.01`. Null on a file written before `ANALYSIS_VERSION` 10 |

`IMPLAUSIBLE_SPEED_MPS`, 12.5 m/s, sits just above the peak speed of the 100 m world record, roughly 12.4 m/s, so no human locomotion can exceed it and the flag cannot false-positive for any athlete.
Measured over the real history on 2026-08-30, sample-to-sample implied speed has p99.9 of 7.35 m/s and p99.99 of 20.76 m/s, so the threshold sits inside that knee: 50 samples across 31 of 307 runs exceed it.

**It deliberately under-detects, and that is the known limitation.**
460 samples across 124 of 307 runs exceed this athlete's own demonstrated best speed, so most of those are very likely spurious advances too.
Separating them from real running needs an athlete-relative or trajectory-based model rather than a universal physical bound, which is not built yet.

**Treadmill efforts are computed but must not become records.**
Their distance comes from an uncalibrated footpod.
Join to `activity_metrics.is_indoor` and exclude, as personal records, best-effort trends and race prediction all must.

## Time in zone, `zone_time.parquet`

Long rather than wide: one row per activity per zone.
A week's zone distribution is then a `GROUP BY` rather than an unnest, and the number of zones is a device setting rather than a constant.

`n` boundaries define `n + 1` zones.
The device supplies six, 104 / 124 / 145 / 166 / 186 / 207 bpm, so there are seven zones.
Zone 0 is everything below the first boundary and zone 6 everything at or above the last.
**A sample sitting exactly on a boundary belongs to the zone that boundary opens**, so 104 bpm is zone 1, not zone 0.

Seconds with no heart rate are excluded: an unrecorded second is not a measurement.
Seconds stood still with the watch recording are counted, as the device's own totals count them.

**The device's own totals are the test oracle.**
Every FIT carries `time_in_zone` messages, per lap and per session, holding the device's own answer.
This is the rare case where a derived metric has real ground truth on real data, and `tests/test_zones.py` asserts against it.

The two do not agree exactly and should not be expected to.
The device works from its internal one-second sampling while this works from the smart recorded samples the file actually contains, so interpolation moves some seconds across a boundary.
On the reference activity the totals agree to within 2 s and the largest per-zone difference is 46 s out of 2931.

Note when reading these messages: a file also holds a `split`-referenced `time_in_zone` whose boundary tuple is all nulls.
It is not a settings record and must be skipped, which is why `fit_reader` checks the tuple's contents rather than only its presence.

## The two profile tables

`profile_observations.parquet` is **canonical**: one row per activity that carried `user_profile` or `zones_target`, recording what the device was configured with at that moment.
Its `sex` column is `user_profile.gender`, `male` or `female`, null for any other value; a file written before the column existed reads it as null, and `ingest --force` fills it.
`athlete_profile.parquet` is **derived**: consecutive identical observations collapsed into intervals, with `effective_to` null for the interval still in force.

Splitting them this way is what makes the rebuild possible.
Collapsing needs every observation at once, so the raw observations have to survive as facts and the intervals have to be recomputed rather than merged into.

**Zone settings are per sport, and mixing them produces nonsense.**
`zones_target` carries the maximum heart rate configured for the sport of that activity: 207 bpm for running, 205 bpm for walking and training.
Observations are stored for every sport, because they are facts about the file, but `athlete_profile` is built from running observations alone via `observations_for_sport`.
Scoped that way the real history collapses to six intervals as of 2026-10-05; unscoped, when it held five, it produced 297, every one of them recording which sport happened next rather than anything the athlete edited.

The versioning captures configuration changes, not physiology.
A profile that has stood for a year means nobody touched the setting, not that body mass held steady.

**Nothing is extrapolated backwards.**
On the real store as measured in 2026-08, the 84 earliest runs carried no profile messages, so `profile_at` returned None for them and they got no zone rows.
They also carried no heart rate at all, so there was nothing to attribute to a maximum and nothing to backfill.
The store measured on 2026-12-05 has runs with heart rate in profile intervals that recorded no maximum, which the fill below covers where a recorded maximum confirms the zone set.

**A missing maximum is taken from the top zone boundary** (`ANALYSIS_VERSION` 22).
The maximum is read from FIT `zones_target`, the boundaries from the `time_in_zone` messages, and a file can carry the boundaries while its `zones_target` has no `max_heart_rate`.
When an interval's `max_hr_bpm` is null, its `hr_zone_boundaries` are usable and confirmed, and its `hr_calc_type` is `percent_max_hr`, `version_profile` sets `max_hr_bpm` to the top boundary; `analysis.profile.infer_missing_max_hr` holds the rule.
The interval's other values, and where it starts and ends, are what the device recorded, since the intervals are cut before the fill.
Usable means every boundary present, finite, positive and strictly increasing.
Confirmed means another running interval of the same athlete carries exactly the same boundaries under `percent_max_hr` with a recorded maximum equal to the top one.
An athlete none of whose running observations records a maximum at all has nothing to confirm from, so for that athlete alone an observation of any other sport confirms by the same rule (`ANALYSIS_VERSION` 26).

The inference is valid because of how that calculation type builds its zones.
Under `percent_max_hr` the boundaries are percentages of the maximum, the top one 100%, as `docs/reference/math/zones.md` shows for the fixtures, so the top boundary is the maximum the device applied rather than an estimate of it.
On the real store, measured on 2026-12-04, the top boundary equals the recorded maximum in every one of the 269 running observations that carry both, and the Garmin export's `heartRateZones.json` gives today's setting the same top boundary as its `maxHeartRateUsed`.
It is not valid for `percent_lthr` or `custom` zones, or an unnamed type, where the top boundary is wherever the athlete or a threshold put it, so those intervals keep their null.
`percent_hrr` zones would also end at 100% of the maximum, but no fixture or real file carries them, so they keep their null until a real file shows them.
A recorded maximum is never replaced, even where the top boundary disagrees with it.

The confirmation is needed because a zone set can be a stale default rather than a maximum the athlete set.
The real store's six oldest running intervals carry a zone set whose top is below the later recorded maximum, no running interval with a recorded maximum carries that set, and half their runs, 4 of 8, reached a 10 s peak above its top.
That top sat below the athlete's maximum of the time, and taking it would have read those runs as harder than they were, so those six intervals stay unfilled.
Walking and training files of the same period do record that set with a maximum equal to its top, which is why another sport confirms only for an athlete whose running files never record a maximum: this athlete's later running files do, so the running-only confirmation stands and the store is unchanged by `ANALYSIS_VERSION` 26.

**Another sport confirms for a watch that never writes the maximum into a running file** (`ANALYSIS_VERSION` 26).
One athlete's export, measured on 2026-12-06, came from two watches that wrote no maximum into any of their running files, while every walking, training, HIIT and gym file recorded one over exactly the running zone set, equal to its top.
With nothing in the running files to confirm from, none of that athlete's running intervals had a maximum, so no run had an effort tag and the store had no threshold estimate.
The other sports' observations confirm a zone set and nothing else: they cut no interval and lend no value, since the zone settings are per sport, and a set they confirm must match the running set boundary for boundary.
`version_profile` takes them as `confirming`, and `pipeline` passes every sport's observations.

What the fill recovers is the setting, not the athlete's true maximum, which is the same caveat every recorded maximum carries.
On the real store, measured on 2026-12-05, 11 of 18 running intervals had no recorded maximum.
The fill takes it for the 5 whose zone set a recorded maximum confirms, covering 83 of 359 runs, and 6 of 18 intervals have no maximum after it.

The boundaries the device supplies are a default rather than the law.
Athlete-configurable zones and maximum heart rate are not built yet.

## Garmin's own VO2max, `device_vo2max.parquet`

`device_vo2max.parquet` is **canonical**: one row per athlete and calendar day, Garmin's own running VO2max, written by `ingest` from a Garmin export's `DI_CONNECT/DI-Connect-Metrics/MetricsMaxMetData_*.json` files, and by `pull` from the Personal API's daily VO2max, kept under `data/raw/garmin_api/vo2max/`.
The columns are `athlete_id`, `calendar_date`, `vo2max` (`maxMet` × 3.5, ml/kg/min, converted once at ingestion; the API's `vo2MaxPreciseValue`, rounded to 0.1), `vo2max_reported` (the whole number the watch shows), `device_id`, `updated_at`, `source_file_sha256` and `source`, `garmin_export` or `garmin_api`.
`updated_at` is Garmin's `updateTimestamp`, which states no zone, so it is stored without one and used only to order one day's updates; the API gives none, so an API row carries the time of the pull, read from the response file's modification time so that `ingest --force` keeps the later pull's value, and a null `device_id`.
Writing upserts on athlete and day.
An export row beats an API row for the same day whatever their update times, since the export's value is unrounded; between rows of one source the later `updated_at` wins, so a newer export overlapping an older one replaces the days they share and an older file cannot roll a day back.
A file written before `source` existed reads as `garmin_export` through `read_device_vo2max`, which every such row is, while the DuckDB view shows it null until the next VO2max upsert rewrites the file; `INGEST_VERSION` was not bumped for the column, since no activity row changed.
Each MaxMet file is ledgered by content hash like a FIT file, with `source` `garmin_export` and `status` `vo2max`, and each API response with `source` `garmin_api`.
`GET /api/fitness` projects it as `device`, and `recompute` places each day in the bundled populations, under "The athlete, age grades and VO2max percentiles" below.

## Daily resting heart rate, `resting_hr.parquet`

`resting_hr.parquet` is **canonical**: one row per athlete and calendar day, the watch's resting heart rate, written by `ingest` from a Garmin export's `DI_CONNECT/DI-Connect-Aggregator/UDSFile_*.json` files.
The columns are `athlete_id`, `calendar_date`, `resting_hr_bpm` (float64), `record_version` and `source_file_sha256`.
A UDS file is a JSON array of daily summary records, and only a record with a non-null `restingHeartRate` becomes a row.
Nearly every day of the real export has one, 1611 of 1612 records.
`record_version` is Garmin's `version` of that day's record.
Writing upserts on athlete and day, keeps the higher `record_version` and on a tie keeps the row already stored, so a newer export overlapping an older one cannot be rolled back by re-reading the older file.
Each UDS file is ledgered by content hash like a FIT file, with `source` `garmin_export` and `status` `resting_hr`.
The `resting_hr` view reads it, empty and typed when the file is absent.
`recompute` reads it for the resting heart rate TRIMP is weighed on, under "Threshold heart rate and load" below.
A Strava export carries no such files, so it writes nothing here.

## The athlete, age grades and VO2max percentiles

`athlete_details.parquet` is **canonical**: one row per athlete, the `sex` and `birth_date` of a Garmin export's `DI_CONNECT/DI-Connect-User/user_profile.json`, with `source_file_sha256` and `ingested_at`.
`ingest` reads only `gender` and `birthDate` from that file, which also carries the account's name and e-mail address.
Writing replaces the athlete's row with the file read last, keeping a value the newer file lacks.
The file is ledgered by content hash with `source` `garmin_export` and `status` `user_profile`.
**No view exposes it**, because it holds the birth date and the API must never serve one.

`data/athlete.json` is the athlete's own setting, written by `activity-analysis athlete`: a JSON object keyed by athlete id holding `sex` and `birth_date` where set.
It sits beside the canonical layer rather than in it, since nothing ingested writes it.

### The athlete log

`data/athlete_log.json` is what the athlete reported, written by `activity-analysis log`, usually from the training plan's weekly check-in (`docs/reference/plans.md`, "The athlete log"), a run's effort also by the app's effort routes (`docs/reference/api.md`, "Run efforts"), and both kinds by the planning chat's log tools under `serve --planner` (`docs/reference/plans.md`, "The planning chat").
All three write through `athlete_log.update`, so a change from any of them is stored the same way.
It is a JSON object keyed by athlete id, as `athlete.json` is, each value holding two lists, with `src/activity_analysis/athlete_log.py`'s pydantic models as their one definition:

- `entries`: one observation of one body site on one local date: `id`, `<date>-<n>`; `date`; `site`, trimmed and lowercased so one site keeps one name; `status`, `niggle`, `injury` or `resolved`; `severity`, a whole number from 0 to 10, 0 on a `resolved` entry; `note`; and `recorded_at` in UTC. An episode is a site's entries up to its `resolved` one; nothing groups them.
- `efforts`: one per activity at most: `activity_id`, `rpe`, how hard the run felt from 1 to 10, `note`, at most 500 characters when set, and `recorded_at`. Logging a run again replaces its effort.

**It sits beside the canonical layer, not in it**, decided by the maintainer on 2026-12-04.
Every canonical table can be read again from the files under `data/raw/`, which `ingest --force` does after an upgrade, and an athlete's report cannot, so a reset of `data/canonical/` must not take it.
No `ingest`, `pull` or `recompute` writes it, and `recompute` does not read it, so it needs no `ANALYSIS_VERSION` or `INGEST_VERSION` bump, `derived_is_behind` does not list it, and an entry shows in the plan context and on Trends without a rebuild.
`plan context` and `GET /api/athlete-log` read the file directly, as the plan files are read.
A run's id is content-derived and reconciliation keeps it across `ingest --force` and a later export of the same run, so an effort stays attached; should one ever name a run no longer stored, `log list` flags it.

No device or export supplies perceived effort to merge with it, measured on the real store on 2026-12-04: none of the FIT `session` messages, across every year of the export and the Personal API pulls, define the `workout_rpe` or `workout_feel` field, and Strava's `activities.csv` has its Perceived Exertion column empty on every row.

`recompute` resolves each athlete's sex and birth date, the setting first, then the export's profile, then, for sex only, the latest FIT observation naming one, and writes three tables:

- `athlete.parquet`: `athlete_id`, `sex`, `sex_source`, `has_birth_date` and `birth_date_source`, the sources being `setting`, `garmin_export` or `fit`. The birth date itself is not here.
- `age_grades.parquet`: one row per eligible best effort at a distance the bundled 2025 road table covers, while sex and birth date are known: `activity_id`, `distance_key`, `sex`, `age_years` on the effort's local day, `age_factor`, `open_standard_s`, `age_standard_s` and `age_grade`, a fraction. Eligibility is the records rule under "Best efforts" above.
- `device_vo2max_percentiles.parquet`: one row per `device_vo2max` day and bundled population whose bands cover the athlete's age that day: `athlete_id`, `calendar_date`, `population_id`, `sex`, `age_years`, `band_from_age`, `band_to_age` (null for an open band), `percentile` and `beyond`, `below` or `above` when the reading is past what the population's table resolves. `/api/fitness` serves the latest day's rows alone, with its one `age_years`, since the day `age_years` steps is the birthday and the plan snapshot embeds that response; no route serves the older days.

All three are written empty when the settings file cannot be read, with the error reported.
`docs/reference/math/age-grading.md` and `docs/reference/math/vo2max-percentiles.md` derive them.

## Lap moving times, `lap_moving_times.parquet`

One row per lap of a run: `activity_id`, `lap_index`, `moving_time_s` and `moving_distance_m` (`ANALYSIS_VERSION` 34).
`moving_time_s` is the lap's `elapsed_time_s` less its stopped seconds, so a lap without a stop keeps the watch's time to the millisecond and its exact pace.
A run's laps therefore sum to its `moving_time_s` as displayed, to within a few seconds, and not exactly: the run's is counted on whole grid seconds, and a lap's start is recorded in whole seconds.
`moving_distance_m` is the lap's distance less what the odometer advanced in those stopped seconds, where it catches up after a halt and drifts while the athlete stands.
It is at most the lap's fastest moving second over its moving time, because the rounding of a lap's start can leave a second of running in a lap that was otherwise stood through.
Both are as the watch recorded the lap; the `laps` view scales the distance as it scales the lap's own.
The view serves both, and as `avg_speed_mps` the one over the other, null for a lap stood through whole; `distance_m` stays the lap's whole distance.
A lap of an activity without a grid keeps the device's average speed and a null in both.

## Per-activity metrics, `activity_metrics.parquet`

One row per running activity.

| Column | Meaning |
| --- | --- |
| `elapsed_time_s` | The span the grid covers, last second minus first, so total seconds including stops. Not the canonical `activities.elapsed_time_s`, which for a FIT with a session is the device's own `total_elapsed_time` |
| `moving_time_s`, `paused_time_s` | Elapsed split by the `paused` flag |
| `session_time_s` | `moving_time_s` with recorded standstill counted: elapsed less only the silent stops (`ANALYSIS_VERSION` 34). A planned session's duration includes its standing rests, so the Plan view, the phone's snapshot and the plan context's `recent_runs` give this to compare it with, and the Intervals rule's average pace is over it. See `docs/reference/math/tags.md` |
| `distance_m` | Last value on the grid |
| `avg_speed_mps` | The **canonical** `activities.distance_m` over the `moving_time_s` in this table, null rather than zero unless both are positive. **Not `distance_m` over `moving_time_s` from this same row**: the grid's odometer is a footpod estimate indoors, where there is no satellite fix, and the two differ by up to 17.6% on the real treadmill runs. Mixing the two sources is the same shape as `ascent_per_km_m` below and has the same justification, that the device's number is the better one for that term. Served unchanged by the API, and read by the efficiency fit to tell a walk from a run. See `docs/reference/math/units.md` |
| `ascent_per_km_m` | From the device's barometric total, not from summing per-second altitude differences, which inflates badly |
| `is_indoor` | `sub_sport == "treadmill"`, 81 of 335 runs. Not the same set as `has_gps` false, which is 86: five Garmin FIT runs with `sub_sport` `generic` recorded no position either |
| `surface` | What the run was run on: `treadmill` where `is_indoor`, `track` for a run on a 400 m track, `road` for every other outdoor run, trails and runs with no GPS included. Null on every run when the track pass failed, since nobody then looked (`ANALYSIS_VERSION` 30). See "Track runs" below |
| `has_hr`, `has_gps` | Whether the channel exists at all, so consumers can say what they excluded |
| `is_gpx_sourced` | GPX carries 10.2 times the sample-to-sample speed noise of FIT |
| `locality`, `country_code`, `country`, `locality_distance_m` | Where the activity started, resolved offline; see "Where an activity happened" below |
| `days_since_previous_run` | Local calendar days since the previous running activity's start, over the whole history rather than any filtered view. Null on the first run, and 0 rather than negative when travel west puts a later run on an earlier local date. See `docs/reference/math/rest-days.md` |
| `longest_prior_30d_m` | The longest canonical `activities.distance_m` among the runs that started in the 30 x 24 hours before this one, over the whole history like `days_since_previous_run`, treadmill runs included at their session total. 0.0 when those days hold no run; null when they reach back before the first run in the store, which may not hold every run of them (`ANALYSIS_VERSION` 17). See `docs/reference/math/single-run-spike.md` |
| `longest_prior_30d_ratio` | This run's canonical distance over `longest_prior_30d_m`: 1.14 is a run 14% longer than any in the previous 30 days. Null when `longest_prior_30d_m` is null or 0.0. No threshold is applied to it here |

The flags matter as much as the numbers.
Treadmill runs count towards distance, time and zone totals, because those kilometres were run, and are excluded from records and predictions.
Every consumer should state which side of `is_indoor` it is on.

## Activity tags, `activity_tags.parquet`

Long, one row per tag, not one row per activity.
An activity can carry two kinds of tag, distinguished by the `kind` column.

`effort` is the exclusive classification of the session: at most one row per activity.
`flag` is an additive fact about the session: an activity can carry zero, one or several.
Every row's `reason` states the numbers that produced it, because a classifier whose reasoning is hidden stops being trusted the first time it is wrong.

`distance_key` is populated on a `pr` row and null everywhere else.
One run records at several distances at once, so several `pr` rows share an `activity_id` and a `tag`, and the distance has to be a column rather than something a consumer digs out of the prose in `reason`.

`rep_count` is populated on an `intervals` effort row and null everywhere else, for the same reason: the rep count is otherwise only readable inside `reason`'s prose.

`rep_pattern` (added `ANALYSIS_VERSION` 4) is populated on an `intervals` effort row and null everywhere else: the raw per-lap `R`/`W`/`-` string `interval_reps` produced, one character per recorded lap in recorded order.
It lets a consumer colour individual recorded laps as a rep or a recovery without recomputing `analysis.tags`'s own cadence-and-pace classification.
Null on a row written before this column existed, the same as every other flag in this file.

**Records exclude the efforts the best-efforts invariant above says they must**, on both sides of the comparison: an ineligible effort neither sets a record nor becomes the baseline a later record has to beat.
That is treadmill activities via `activity_metrics.is_indoor`, plus efforts whose `distance_trusted` is not true.
`docs/reference/math/tags.md` has the measured effect, which is that eleven genuine records were hidden behind uncalibrated ones.

**The first eligible effort at a distance is a record** (`ANALYSIS_VERSION` 6, decided 2026-09-05).
Its `reason` says it was the first eligible effort at the distance rather than that it beat anything.
The earlier rule tagged nothing for a first effort, which made the tags disagree with `/api/records` for exactly one case, a distance with a sole eligible effort; the progression chart forced the question because a first point must either be marked or not.
On the real history this is one extra `pr` row per distance key, eight in all.

A run with no `effort` row was not classified, and the `reason` on the classifier's null result says which absence stopped it: no recorded reps and no heart rate, heart rate on under half of the run, a wrong start left out included, or heart rate present but no maximum heart rate in the athlete profile for that activity.
Measured over the real history on 2026-08-30, 86 of 307 running activities carry no `effort` tag: 84 of them have no heart rate at all, the same 84 that carry no zone rows, and two more fall in the few days after the athlete profile's first observation, where a `user_profile` message exists but its own `max_hr_bpm` is null.
Since `ANALYSIS_VERSION` 22 a missing maximum is taken from the top zone boundary when a recorded maximum confirms the zone set, as "The two profile tables" above describes.
On the real store, measured on 2026-12-05, 351 of its 359 runs then carry an `effort` tag; the 8 without are the runs of the six intervals the fill leaves null, which have heart rate but no maximum.

The rules themselves, the reasoning behind each threshold, and the rejected alternatives are in `docs/reference/math/tags.md`.
This file only describes the table's shape.

## Efficiency, `activity_efficiency.parquet`

One row per running activity that entered the efficiency fit.
On the real history that is 227 of 335 on 2026-10-16.

An activity gets a row when it is outdoors, is not tagged `intervals`, is not a walk, and has at least 600 seconds that are unpaused, outside an outage and faster than 1 m/s.
Treadmill runs are excluded because a footpod's distance is uncalibrated, so its speed cannot be compared across runs, which is the one thing this table exists to do.
Intervals are excluded because heart rate lags speed sharply through repetitions, so the relation being fitted does not hold inside one.
A walk is excluded as a whole activity, by its own moving speed being under 2.0833 m/s (8:00/km), because the per-second speed filter cannot see one: a walk with brisk stretches has plenty of seconds above 1 m/s. It excludes no activity today: the one it did exclude, a run 40% slower than 9:00/km, is counted as a walk since `ANALYSIS_VERSION` 13 and never reaches the fit. It stays because it guards the reference pace between 8:00 and 9:00/km, a band the reclassification leaves to running.
`easy`, `steady`, `all_out` and unclassified runs all take part, and `effort_tag` carries which, copied from `activity_tags` so a consumer can narrow the trend without a join; it was null for the 53 of 208 rows whose run was never classified on 2026-09-12.

| Column | Meaning |
| --- | --- |
| `hr_slope_own_bpm_per_mps`, `cadence_slope_own_spm_per_mps` | The activity's own least-squares slope of the channel against speed, before shrinkage. Kept so a reader can see how far shrinkage moved it |
| `hr_slope_se_bpm_per_mps`, `cadence_slope_se_spm_per_mps` | The standard error of that slope from a moving-block bootstrap with 120 s blocks. **Not an ordinary least-squares error**, which is about nine times smaller on these grids because consecutive seconds are autocorrelated. Null when the channel had fewer than 600 finite usable seconds, or when the run's speed did not vary and so no slope exists |
| `hr_slope_weight`, `cadence_slope_weight` | `tau^2 / (tau^2 + se^2)`, the share of the activity's own slope that survived. Zero means it took the shared slope entirely |
| `hr_slope_shrunk_bpm_per_mps`, `cadence_slope_shrunk_spm_per_mps` | `weight * own + (1 - weight) * shared` |
| `hr_at_{slow,median,fast}_bpm`, `cadence_at_{slow,median,fast}_spm` | The activity's level, refitted at its shrunk slope, evaluated at the three reference paces in `athlete_fit`. `(fast - slow) / (ref_fast_mps - ref_slow_mps)` recovers the shrunk slope |
| `decoupling_pct` | Percentage loss of speed per heartbeat from the first half of the usable seconds after the first ten minutes of moving time to the second. Positive means the second half cost more heart rate at the same speed |
| `decoupling_{first,second}_speed_mps`, `decoupling_{first,second}_hr_bpm` | The mean speed and mean heart rate of each half of the seconds `decoupling_pct` compares, which reproduce it exactly. Null together with it. Halves of the seconds carrying both channels after the warm-up, not of elapsed time |
| `decoupling_{first,second}_slope_m_per_km` | Each half's net climb over its distance. Null without altitude |
| `decoupling_from_t_s` | Elapsed seconds from the run's start to the first compared second: ten minutes of moving time and any stop in them, or later when the watch had not found the pulse by then. Null together with `decoupling_pct` |
| `decoupling_left_out` | Why a run that is long and easy or steady is outside the population: `slope` when its halves differ by more than 15 m/km. Null on every other run |
| `hr_at_{slow,median,fast}_smoothed_bpm`, `cadence_at_{slow,median,fast}_smoothed_spm` | Trailing 42-day means of the six columns above, which is the form a trend is readable in. Raw, the gap between the fast and slow heart rate series is a fifth of the step from one run to the next; smoothed, it is nearly three times it |
| `is_aerobic_long_run` | Whether the run is in the population decoupling is interpretable over: `effort_tag` is `easy` or `steady`, `fit_seconds` is at least 2400 and `decoupling_left_out` is null. 59 of the 248 rows on 2026-12-22. An unclassified run is outside it rather than assumed aerobic |
| `decoupling_smoothed_pct` | Trailing 90-day mean of `decoupling_pct` over that population, and null on every row outside it, which is 189 of the 248 on 2026-12-22. A wider window than the reference paces use because the population is a quarter the size |
| `fit_seconds` | Usable seconds that entered the fit, so a consumer can tell a fit over 40 minutes from one over 6 |

Every heart rate column, the weight and the shrunk slope included, is null on a run whose heart rate channel has fewer than 600 finite usable seconds, while its cadence columns are filled: 51 of the 208 on 2026-09-12, none of the 227 on 2026-10-16, and 3 of the 248 on 2026-12-22, whose wrong starts leave too little.
That is a different case from a run whose speed did not vary: that run has no slope of its own, so it takes the shared slope at weight 0, and its level is the channel mean minus the shared slope times mean speed, which leaves its `*_at_*` columns defined.
`decoupling_pct` needs 600 seconds carrying both speed and heart rate after the first ten minutes of moving time.

**A consumer must not substitute an ordinary least-squares error for `*_slope_se_*`.**
The two differ by a factor of about nine on this data, and feeding the smaller one into the weight formula sends every weight to 1 and undoes the shrinkage.
`docs/reference/math/efficiency.md` derives the estimator, the reference paces and the bootstrap, and holds every measured figure; this section only describes the table's shape.

## The athlete fit, `athlete_fit.parquet`

One row, rewritten on every recompute.
These are whole-history quantities: properties of the athlete rather than of any activity, computed in a pass over every eligible activity before any activity's own slope can be shrunk.

| Column | Meaning |
| --- | --- |
| `ref_slow_mps`, `ref_median_mps`, `ref_fast_mps` | The 25th, 50th and 75th percentile of per-activity median usable speed over the activities that entered the fit. The paces every `*_at_*` column is evaluated at |
| `hr_slope_shared_bpm_per_mps`, `cadence_slope_shared_spm_per_mps` | The slope fitted between activities, one point each at its median speed and median channel value, with a time term so a fitness trend is not absorbed into it |
| `hr_slope_tau`, `cadence_slope_tau` | The standard deviation of true between-activity slopes, `sqrt(var(own) - mean(se^2))`, floored at zero. The numerator of every shrinkage weight |
| `activities_in_fit` | How many activities the row above was fitted over, 227 on the real history on 2026-10-16 |

Every one of these drifts as history grows, because a new activity moves the quartiles and the fit.
A consumer that displays a value at a reference pace should read the pace from this table rather than quote a constant, and the two tables carry the same `analysis_version` so a mismatch is detectable.
Whether the reference should be frozen once it stabilises is an open question.

## Fitness series, `fitness_series.parquet`

One row per running activity that produced at least one VO2max estimate, written by the fitness pass after the per-activity loop, since the smoothing needs the whole history in time order.
`hr_vo2max` is the heart-rate estimate, null when the run did not qualify: fewer than 20 steady 30 s segments at or above 70% of the maximum heart rate in force, or no maximum in the profile for that activity.
It is also null for a treadmill or not-known-outdoors activity, because the speed the oxygen cost is computed from comes from an uncalibrated footpod, the same reason `is_indoor` excludes an activity from the efficiency fits and its efforts from VDOT; such an activity therefore has no row at all.
`qualifying_segments` is the number of segments that passed, 0 without a maximum and 0 for an excluded activity.
`vdot` is the best Daniels VDOT among the activity's eligible best efforts under the records rule above, and `vdot_distance_key` names the effort it came from.
`hr_vo2max_smoothed` and `vdot_smoothed` are trailing 42-day means over the contributing activities; they are the reported numbers, and the raw columns are kept so a chart can show what was smoothed.
`docs/reference/math/vo2max.md` derives both estimators and the smoothing.
`best_efforts_vdot` and `ordinary_runs_vdot` are the two race prediction series, since `ANALYSIS_VERSION` 16: each run's row holds the series' value on the run's local day.
The first averages over 42 days the daily mean VDOT of the three best runs in the 90 days up to each day, a run's VDOT being its best over eligible efforts of at least 1 km; the second does the same with each day's latest `hr_vo2max_smoothed` in 90 days, calibrated onto the VDOT scale.
Both are computed per calendar day in memory, so a day without a run still counts in the 42-day mean, and no daily table is written.
Either is null where no day of its 42 has a raw value, which for the first means no run with an eligible effort of 1 km or more in the 90 days before any of them.
`best_efforts_low_vdot` and `best_efforts_high_vdot`, since `ANALYSIS_VERSION` 19, are `best_efforts_vdot` plus the 16th and the 84th percentile of its error against the best run of the following 28 days, measured over the whole history, so the two offsets are the same on every row.
Since `ANALYSIS_VERSION` 25 a day is scored only when its 28 days hold a race-like effort, a run that gave a `threshold_readings` row, and since `ANALYSIS_VERSION` 27 also a race, one marked with `correct race` or given an official distance, so a failed threshold pass leaves the band scored around the races alone.
They are null on every row when fewer than 365 days could be scored, and wherever `best_efforts_vdot` is null.
No time is stored: the API inverts them at the distance asked for.
`race_day_vdot`, since `ANALYSIS_VERSION` 35, is the race-day number, on the row of the run it is: the run's own VDOT as above, unsmoothed, with its effort in `race_day_distance_key`.
`race_day_from` and `race_day_until` are the first and last local day on which that run is the best of the 90 days ending that day, so the number on any day is the one row whose days hold it.
The days run on past the newest run, until 90 days hold no eligible effort of 1 km or more, so a rest does not need a `recompute` to move the number to the next best run.
All four are null on a run that is never the best.
`race_day_low_vdot` and `race_day_high_vdot` are the number plus the 16th and 84th percentile of where past races fell against it, null where the number is and on every row below 10 races of up to 10 km.
`docs/reference/math/predictions.md` derives both series, measures their lag, and measures and chooses the band.

## Race scorecard, `race_scorecard.parquet`

One row per run that was a race, marked with `correct race` or given an official distance, since `ANALYSIS_VERSION` 35, written by the fitness pass.
`distance_m` and `elapsed_time_s` are the race's own, which need not be the run's, and `result_vdot` is their VDOT; all are null when no trusted effort says what they were, as for a run that reads a few percent short of a standard distance.
`has_much_faster_part` is true when the run is as long as a standard distance but a shorter effort in it scores more than 5% above the whole: a shorter race recorded with its warm-up, or a race where the runner faded.
It has no result until an official distance says the whole run was the race, and then the column is false.
`predicted_vdot` for a race of up to 10 km, where `from_best_run` is true, is the `race_day_vdot` whose days hold the day before the race's local day.
For a longer one it is `best_efforts_vdot` on the newest `fitness_series` row on a day before the race.
It is null when those 90 days hold no eligible effort, and for a longer race when that row has no value or there is no such row.
`trend_vdot`, since `ANALYSIS_VERSION` 36, is `best_efforts_vdot` on that row at every distance, which the on-track card counts races against.
A mark on a run no longer stored gives no row, and a failed fitness pass leaves the table empty.
`docs/reference/math/predictions.md`, "The race-day number", derives both.

## Prediction errors, `prediction_errors.parquet`

One row per scored day of the best-efforts series, since `ANALYSIS_VERSION` 36, written by the fitness pass.
`local_date` is the day and `error_vdot` the highest run VDOT of the 28 days after it less the series that day, so an error is known only once those days are over.
The best-efforts band is the 16th and 84th percentile of the column, and a goal's odds are the share of it that reaches the goal's gap.
The table has its rows below 365 scored days too, where there is no band and no odds.
`docs/reference/math/predictions.md`, "The band on the best-efforts series", has which days are scored, and `docs/reference/math/goal-odds.md` the odds.

## Threshold heart rate and load

Six tables written by the threshold and load pass, a whole-history pass because a run's estimate and maximum heart rate rest on the runs before it.
It reads nothing the fitness pass writes: its inputs are the whole history's best efforts, the set of runs not known to be outdoors, the runs the per-run loop tagged `all_out`, the running `athlete_profile`, the canonical `resting_hr` and the grids that loop wrote, and it runs before the fitness pass, which scores the best-efforts band around the runs that gave a reading and the races.
`docs/reference/math/threshold-and-load.md` derives the estimate, the zones, TRIMP and the daily and weekly series, and records the measurement behind the constants.
A failure in the pass is reported under `"threshold"` in `RecomputeResult.errors` and leaves all six written with no rows.

`threshold_readings.parquet` holds one row per run with an eligible effort: the effort with the highest VDOT among those of 1800 to 3600 s elapsed time with no unrecorded stop, outage or jump, on a run tagged `all_out` in `activity_tags` and known to be outdoors, with at least 10% of the effort's own heart-rate seconds at or above 90% of the maximum in force for the run, whose final 1200 s give a reading.
They give none when, after the seconds before the watch found the pulse are cut, fewer than 900 s remain, or fewer than 90% of the remaining seconds carry a heart rate within 20 bpm of their median, or, since `ANALYSIS_VERSION` 21, the least-squares line through those seconds falls faster than 0.5 bpm per minute, as a window ending in a cool-down does.
A hard effort whose window falls this way does not fall through to the run's next effort: the run gives no reading, since a slower effort's window can lie wholly in the same cool-down.
`final_hr_bpm` is the mean over the remaining seconds within 20 bpm of the median, and `hr_coverage` the share of the remaining seconds that are.
A run with no effort tag, which before `ANALYSIS_VERSION` 22 was every run from before the device recorded a maximum heart rate, gives no reading.

`run_load.parquet` holds one row per run with a grid, and one per session of other cardio with a stream; `math/threshold-and-load.md` under "Load from other cardio" says which sports, why, and what a session gets.
A session is weighed as a run is, but gives no reading, its peak sets no `max_bpm`, and it has no grid in `streams_1hz`: its heart rate is resampled in memory with its distance dropped, so that no gap reads as a stop.
`lthr_bpm` is the threshold estimate in force at the run's start, the median of the readings in the trailing 365 days, and `reading_ids` the runs that median rests on; both are null and empty before three readings exist.
`trimp` is the run's Banister TRIMP, weighed on `rest_bpm` and `max_bpm`, the resting and maximum heart rate in force on its date.
`trimp_estimated` is the part of it counted at an estimated heart rate, for the seconds before the watch found the pulse: 0 on a run without any, and null with `trimp`.
`rest_bpm` is the median of the canonical `resting_hr` days in the 28 days up to and including the run's local date, and `max_bpm` the median of the three highest `peak_hr_10s_bpm` in the trailing 540 days, the run's own included.
When those 28 days hold no measured day, `rest_bpm` is the median of the 28 days up to the newest measured day before the run, provided that day is at most 90 days before it (`trimp.REST_CARRY_DAYS`), because only a full Garmin export carries the resting series.
`rest_measured_through` is the newest measured day the rest rests on, so its age is visible; null when the rest is the setting or there is none.
`peak_hr_10s_bpm` is the run's highest mean heart rate over 10 consecutive seconds with one, null without heart rate.
No API route, plan context or view reads these two; they are stored as provenance, so a run's rest and max can be traced to the days and peaks behind them.
With no measured value, each falls back to the device setting in force in `athlete_profile`, and `rest_from_setting` or `max_from_setting` is true.
**`trimp` is null, never 0, when the run has no heart rate**, because a zero would say the run was effortless; it is null too when neither a measured value nor a setting gives a rest or a max, or when the rest is at or above the max.
TRIMP needs no threshold estimate, so a run before the first estimate still has one.
A run without heart rate still carries the estimate, rest and max in force on its date.

`zone_time_estimated.parquet` has `zone_time`'s schema and conventions on five zones whose upper edges are 85%, 90%, 95% and 100% of the run's `lthr_bpm`, plus `trimp`, the run's TRIMP from the seconds in that zone.
The five `trimp` values sum to the run's less its `trimp_estimated`, since an estimated second is in no zone, and are null when the run's is null for want of a rest or max, or because the rest is at or above the max.
Only a run with both an estimate and heart rate has rows.
`zone_time.parquet` keeps the device's zones, because the device's own totals are its test oracle.

`hr_histogram.parquet` holds a run's seconds at each whole bpm, heart-rate-less seconds excluded as in `zone_time`, for every run with heart rate whether or not an estimate exists.
A ceiling written under any threshold is answered from it by a sum, without reading the grids again.

`training_load.parquet` holds one row per local calendar day, local as `queries.LOCAL_DATE_SQL` has it, from the first `run_load` row's day to the last's, a run's or other cardio's.
`trimp` is the day's summed run and other cardio TRIMP, 0 on a day without either or whose sessions have none, `trimp_running` the runs' part of it, and `ctl` and `atl` the exponentially weighted means of `trimp` with time constants of 42 and 7 days; `form` is `ctl - atl`.
`distance_m` is the day's summed canonical run distance, a treadmill's session total included and other cardio's never, and `distance_7d_m` its sum over the 7 days ending that day; a run without heart rate counts here though not in `trimp`.
The series ends at the last such day, not today, so that two recomputes of one store write one table; the API and the plan context append the days since, decayed with no training and flagged, as `docs/reference/math/threshold-and-load.md` under "Decayed to today" has it.
The ratio of `atl` to `ctl` is deliberately not stored.

`training_load_weekly.parquet` holds one row per Monday-started week of the daily series.
`days` is how many of the week's days the series holds, under 7 only in its first and last week; `trimp`, `trimp_running` and `distance_m` are sums over them and `ctl_mean`, `atl_mean` and `form_mean` means.
`trimp_estimated` is the part of the week's `trimp` counted at an estimated heart rate, summed from `run_load`.
A weekly mean smooths the sawtooth a few runs a week cut into the daily `atl` and `form`.

## Ceiling paces

`ceiling_paces.parquet` holds one row per whole heart rate the athlete's recent easy and steady outdoor runs cover, with the speed likely to keep heart rate at or under it: `ceiling_bpm`, `speed_mps`, `long_speed_mps` for a run of over an hour, null where too few such runs cover it, and the evidence, the same on every row: `runs`, `long_runs` and `newest_run_date`.
It has no rows when there are too few runs.
The pass reads the moving seconds the efficiency pass collects, each run's `surface` and `is_gpx_sourced`, and `run_load.rest_bpm`, so it runs after the threshold pass, and a failed threshold pass leaves it empty.
It reads no training plan.
A failure in it is reported under `"ceiling_paces"` in `RecomputeResult.errors` and leaves the table with no rows.
`docs/reference/math/ceiling-pace.md` derives it.

## Routes, `routes.parquet` and `route_runs.parquet`

Which runs followed the same path, and how each one compares to the others on it.
Written by `analysis.routes`, run after the tags pass, over every running activity with `has_gps`, not `is_indoor` and not on a track (`surface`), since `ANALYSIS_VERSION` 32.
`docs/reference/math/routes.md` derives the grouping rule, the thresholds and every measurement behind them; this section only describes the tables' shape.

Two runs group into a route when their traces, each resampled to 200 points by distance, stay within 20 m of each other on average and within 150 m at every point once the first and last 5% are trimmed, and a group needs 3 or more runs to become a route.
A route's `route_id` is the `activity_id` of its earliest run, so it holds when a later run joins.

`routes.parquet`, one row per route:

| Column | Meaning |
| --- | --- |
| `route_id` | The earliest run's `activity_id` |
| `name` | Most common locality among the route's runs plus the median distance to 0.1 km, for example `Jönköping 7.5 km`. `Route` in place of the locality when none of the runs has one, for example `Route 7.5 km`. ` A` / ` B` appended when two routes would otherwise share a name |
| `locality` | The locality the name was built from, null when none of the runs has one |
| `run_count` | Runs in the route |
| `reference_activity_id` | The medoid: the run with the smallest summed distance to every other run in the route, drawn on the map |
| `median_distance_m` | Median recorded `distance_m` over the route's runs |
| `first_run_utc`, `last_run_utc` | Earliest and latest `start_time_utc` among the route's runs |
| `analysis_version` | |

`route_runs.parquet`, one row per run that belongs to a route:

| Column | Meaning |
| --- | --- |
| `route_id`, `activity_id` | |
| `start_time_utc` | |
| `distance_m`, `elapsed_time_s` | From `activity_metrics`, the same figures a best effort is measured from |
| `speed_mps` | `distance_m` over `elapsed_time_s`, so it spans any pause the way a best effort does. Pace is never stored |
| `direction` | `forward` or `reverse` against the route's earliest run, the `route_id` run: `reverse` only when the earliest run read backwards is under half as far, point by point, as read forwards, and `forward` on every run of an out-and-back |
| `eligible`, `ineligible_reason` | See "Route eligibility" below |
| `rank` | 1 for the fastest eligible run in the route, null when the run is ineligible |
| `is_record` | The fastest eligible run so far when it was run; the first eligible run in the route always is one |
| `mean_distance_m`, `worst_distance_m` | The two pair measures of this run's link to the reference run, zero on the reference run itself |
| `analysis_version` | |

**Route eligibility follows the records rule**: an ineligible run stays in its route and on its chart, but neither sets the record nor becomes the baseline a later run has to beat.
A run is eligible only when it is explicitly not GPX-sourced, its whole 1 Hz grid is trusted, and every one of its rows in `best_efforts` has `distance_trusted` explicitly true.
The grid is judged by `best_efforts.grid_jump_reason`, the best-effort rule applied to the whole run: trusted when no second advances faster than `IMPLAUSIBLE_SPEED_MPS`, or when the run's covered distance is within 1% of what its measured speed accounts for.
It exists because a jump outside every best-effort window still inflates the run's pace; on the real store the grid scan makes 3 more runs ineligible, and as of 2026-09-27 the speed check readmits none of the 13 route runs ineligible for a jump.
A run with no best-effort rows at all is eligible, since that rule holds with nothing to check it against.
`ineligible_reason` is `"GPX-sourced"` or one of the three jump reasons `best_efforts` defines: `"a jump in the recorded distance that the measured speed does not confirm"`, `"a jump in the recorded distance, with no measured speed to check it against"` or `"not known to be free of distance jumps"`, the grid's own reason ahead of the efforts'.
The jump strings are the ones `api/queries.py`'s `progression` serves for the same causes; `"GPX-sourced"` has no counterpart there, because that endpoint's own rule is about `is_indoor` instead, a check routes do not need since every run they consider is already outdoors.

`store/db.py` gets a view over each, `routes` and `route_runs`.

## Territory, `territory_claims.parquet`, `territory_regions.parquet` and `territory_parts.parquet`

The ground every outdoor loop run has enclosed, and how it accumulated.
Written by `analysis.territory`, run after the routes pass, over every running activity with `has_gps` and explicitly not `is_indoor`.
Track runs take part, though routes leave them out.
GPX-sourced runs take part, because the ground a track encloses does not divide by its speed, which is where GPX's noise does its harm.
`docs/reference/math/territory.md` derives the closure rule, the enclosed ground, the sliver rule, the projection and the regions, with every measurement behind them; this section only describes the tables' shape.

A run closes a loop when its last position is within 200 m of its first.
Its ground is the union of the bounded faces of its track closed by a straight segment back to the start, less every strip narrower than 30 m, which an opening of radius 15 m removes.
Runs are taken in `start_time_utc` order, ties by `activity_id`, and each claiming run's ground is added to the union of its region.
After each union, every hole no 15 m disc fits in is filled, the sliver rule turned on unclaimed ground: such holes are the seams where two claims' tracks drew a shared edge centimetres apart, and the run that closed one off claims it.

**Every area is an ellipsoidal area in square metres**, read on the module's own ellipsoidal Lambert azimuthal equal-area projection, and agrees with the WGS84 geodesic polygon area to better than $10^{-7}$ on the real store.
Square kilometres are presentation.

`territory_claims.parquet`, one row per considered run, in start-time order:

| Column | Meaning |
| --- | --- |
| `activity_id`, `start_time_utc` | |
| `closure_m` | Metres from the last finite position to the first, on the ellipsoid. Null for a grid with fewer than 10 finite positions |
| `closes_loop` | `closure_m` is at most 200 m |
| `region_id` | The region the run claimed ground in. Null for a run that claimed none, whether it closed no loop or enclosed only slivers |
| `enclosed_m2` | The ground the closed track encloses, slivers removed. Null when the run closed no loop; 0 for a loop that enclosed only slivers |
| `sliver_m2` | The area the sliver rule took off the raw faces. Null when the run closed no loop |
| `new_m2` | What the run added to the union: the part of `enclosed_m2` no earlier run had claimed, plus any thin hole its ground closed off. 0 for a loop inside ground already claimed |
| `cumulative_m2` | All ground claimed by this run and every earlier one, over every region. Null when the run closed no loop |
| `analysis_version` | |

The last non-null `cumulative_m2` is the total, the sum of `territory_regions.area_m2`.
It is not the sum of `enclosed_m2`, which counts ground every time a run went round it: nearly four times the union on the real store.

`territory_regions.parquet`, one row per region:

| Column | Meaning |
| --- | --- |
| `region_id` | The earliest claiming run's `activity_id`, so it holds as later runs join |
| `name` | The `locality` most of its runs started in, else the bundled place nearest the centre of its box, else `Region`; ` A` / ` B` appended by area when two regions would share a name |
| `locality`, `country` | What the name was built from, null when nothing was found |
| `area_m2` | The region's union |
| `part_count`, `claim_count` | Connected parts in the union, and runs that claimed ground in it |
| `first_claim_utc`, `last_claim_utc` | Earliest and latest claiming run |
| `min_lat`, `min_lon`, `max_lat`, `max_lon` | The box of its parts' display outlines, in degrees |
| `analysis_version` | |

Two claiming runs are in one region when their tracks' boxes come within 50 km of each other, directly or through other runs.

`territory_parts.parquet`, one row per connected part of each region's union:

| Column | Meaning |
| --- | --- |
| `region_id` | |
| `part_index` | 0 for the region's largest part, then by area |
| `area_m2` | The part's true area, before the outline was simplified |
| `vertex_count` | Vertices in the display outline, every ring counted |
| `min_lat`, `min_lon`, `max_lat`, `max_lon` | The box of the outline |
| `geometry_geojson` | The display outline in `[lon, lat]` degrees, simplified at 1 m and snapped to the 6 decimal grid so that it is valid there: a GeoJSON `Polygon`, or a `MultiPolygon` when a neck of the part is thinner than a grid step. Exteriors anticlockwise, holes clockwise, and a hole is only ever one a 15 m disc fits in |
| `analysis_version` | |

**The outline is for drawing and `area_m2` for counting.**
Simplified at 1 m the outline's area is 0.014% under the true area over the whole union, and up to 2.9% under it, on one small part.
On the real store every outline is a `Polygon` and none has a hole.
The GeoJSON is stored as text so that the API parses and serves it without a geometry library.

`store/db.py` gets a view over each, `territory_claims`, `territory_regions` and `territory_parts`.

## Activity tracks, `activity_tracks.parquet`

Every activity's recorded path, simplified for the activity browser's route thumbnails, from `ANALYSIS_VERSION` 29.
`analysis/tracks.py` builds it and `docs/reference/math/tracks.md` derives the tolerance, the cap and the error left.

**Every sport, from the canonical stream.**
The browser lists every sport, and a ride's or a walk's row needs its route as much as a run's does, so this is the one derived table not scoped to running.
It reads the stream's recorded `lat_deg` and `lon_deg` rather than the 1 Hz grid, which exists for running alone and interpolates across gaps; only those two columns are read.
A null fix is dropped rather than breaking the line.

One row per activity with a track: at least two finite fixes, not all at one point.
An activity with no row has none, which is every treadmill run and every strength session; on the real store 2029 of 3020 activities have a row, 276 of the 375 recorded as runs.

| column | meaning |
| --- | --- |
| `lat_deg`, `lon_deg` | The kept fixes in recorded order, in degrees, rounded to 5 decimals. Lists of one length |
| `recorded_points` | The finite fixes the simplification read |
| `tolerance_m` | The Douglas-Peucker tolerance the kept line is within: 0.5% of the track's larger extent, at least 1 m, doubled until at most 200 points remain |

On the real store the kept tracks hold a median of 31 points, 83 at the 90th percentile and 198 at most.
Reading every activity's positions and simplifying them adds about 6 s to a rebuild of the real store, measured 2026-12-19 on a warm cache.

`store/db.py` gets a view over it, `activity_tracks`.

## Track runs, `tracks.parquet` and `track_runs.parquet`

The 400 m tracks the runs circled, and the runs run on them, from `ANALYSIS_VERSION` 30.
Written by `analysis.track_runs`, run straight after the per-run loop and before every other whole-history pass, over every running activity with `has_gps` and not `is_indoor`, and read by `activity_metrics.surface`.
`docs/reference/math/track-runs.md` derives the rule and measures it; its constants are fitted to one track and one watch.
Not to be confused with `activity_tracks` above, the thumbnails' simplified GPS paths.

**These tables describe and correct nothing.**
Their distances are the device's own, also on a run corrected to an official distance or from its lanes.
`track_runs.activity_id` gives a run its surface, and the six `rep_` and `rest_` columns let the app and the CLI say what any lane does to the run without a `recompute`.

`tracks.parquet`, one row per track:

| Column | Meaning |
| --- | --- |
| `track_id` | The `activity_id` of the earliest run that found it, so it holds as later runs join |
| `centre_lat_deg`, `centre_lon_deg` | The middle of the infield, in degrees |
| `bearing_deg` | The long axis, clockwise from north, in [0, 180) |
| `ring_radius_m` | The median bend radius over the laps it was found by |
| `analysis_version` | |

`track_runs.parquet`, one row per run with at least 400 m of moving distance on a track, in start-time order:

| Column | Meaning |
| --- | --- |
| `activity_id`, `start_time_utc`, `track_id` | A run on two tracks has one row, for the one it covered most of |
| `oval_laps` | Whole laps of the track's size. The first turn of each unbroken stretch is not counted, so this is a lower bound on the laps run |
| `on_track_recorded_m` | Moving distance the device recorded while on the track |
| `on_track_share` | That over the run's whole moving distance, 0 to 1 |
| `ring_radius_m` | Bend radius of the ring the median lap enclosed; lane 1's running line is 36.8 m. Null for a run with no whole lap |
| `rep_recorded_m`, `rest_recorded_m` | `on_track_recorded_m` split into reps and rest, from `ANALYSIS_VERSION` 31 |
| `rep_straight_m`, `rep_turned_rad`, `rest_straight_m`, `rest_turned_rad` | Metres of straight and radians of bend those cover, so `straight + r * turned` is their distance in the lane of bend radius `r`. No turn where the trace measured none of them, whose distance is then the recorded one in every lane |
| `watch_over_ring` | A lap's recorded distance over the perimeter of the ring it enclosed, the median lap: 1.02 is a watch reading 2% long. Null for a run with no whole lap |
| `analysis_version` | |

`store/db.py` gets a view over each, `tracks` and `track_runs`.

## Where an activity happened

`activity_metrics` carries four columns naming the activity's start location: `locality`, `country_code`, `country` and `locality_distance_m`.
All four are null together for an activity with no position at all: 86 of the 307 real runs, the 82 treadmill runs and four more that recorded no GPS fix.

Resolved at recompute from the activity's **first fixed position** on the 1 Hz grid, against a bundled GeoNames extract, with no network access.
That is not a convenience: most of these positions are near the athlete's home, and a reverse-geocoding API would send them to a third party for exactly the reason the route panel carries no basemap tiles.
There is no new runtime dependency either - the search is this project's own haversine, vectorised.

The first position rather than a mean: an average over a route is a point the athlete may never have been, and on an out-and-back it lands in the middle of the trace, halfway along the outbound leg.

**Nearest is not the rule, and the reason is measurable.**
GeoNames' populated places include city districts, so nearest-place alone labels this athlete's three clusters in one city by the names of a district, the same district again and a suburb, never by the city.
The rule is instead: the nearest place, unless something within 15 km is at least ten times more populous, which is the signature of a city against its own district rather than of the next town over.
When the nearest place's population is unknown - GeoNames records 0 for 11 893 of the bundled places - there is nothing to take a ratio against, and the alternative wins only if it is a city outright, 15 000 people or more.
`docs/reference/math/places.md` derives it, including the two real starts an unconditional population preference gets wrong.

**`locality_distance_m` is stored because a match is not always close.**
The worst on the real history is a start abroad whose nearest place in the table is 27.9 km away.
Keeping the distance lets a consumer name the place, name only the country, or say nothing - the same shape as the best-effort flags above, and for the same reason: flag it, and let the reader of the number choose.
On the real history 205 of the 221 placed runs match within 10 km, and 16 do not.
Note that the distance is measured to the named place's own point, not to its boundary, so a big city's outskirts can read as `near`: four of those sixteen are runs in one city 12.8 to 14.9 km from its own centroid, which is a fair description of a run that did not start in the middle of it.

The bundled table is `src/activity_analysis/data/places.parquet`, 170 911 places from GeoNames `cities1000` plus `countryInfo`, licensed **CC BY 4.0**.
`scripts/build_places.py` builds it and is committed so the binary in the tree has a stated provenance and a documented rebuild path.

## DuckDB

`store/db.py` exposes a view over both layers for each table a consumer queries: `activities`, `canonical_activities`, `sport_reclassifications`, `distance_corrections`, `lap_corrections`, `hr_misreadings`, `lap_heart_rates`, `lap_moving_times`, `laps`, `canonical_laps`, `device_vo2max`, `resting_hr`, `streams`, `streams_1hz`, `best_efforts`, `zone_time`, `activity_metrics`, `athlete_profile`, `activity_tags`, `activity_efficiency`, `athlete_fit`, `fitness_series`, `routes`, `route_runs`, `territory_claims`, `territory_regions`, `territory_parts`, `activity_tracks`, `tracks`, `track_runs`, `threshold_readings`, `run_load`, `zone_time_estimated`, `hr_histogram`, `training_load`, `training_load_weekly`, `ceiling_paces`.
`activities` is `canonical_activities` with `sport` replaced by the sport the activity is counted as and the recorded one added as `recorded_sport`, so every query that filters on `sport` leaves a reclassified walk out without knowing the rule.
It also serves a corrected run at its official distance or its lanes', with the device's speeds scaled and the device's distance as `recorded_distance_m`, and `laps` serves that run's laps scaled, so every query reads the corrected run without knowing a correction exists.
Both serve average heart rates without the start a watch read wrong, as "Wrong heart rate at the start" above has it.
`canonical_activities` and `canonical_laps` are the stored tables unadjusted.
`profile_observations` deliberately has none: it is the raw input `athlete_profile` is collapsed from, so it is read by the rebuild rather than queried.
Views exist even when nothing has been computed, so callers query unconditionally rather than branching on whether files exist.
None is that case today: the efficiency pass fills `activity_efficiency` and `athlete_fit`, the fitness pass fills `fitness_series`, `race_scorecard` and `prediction_errors`, and the threshold pass fills its six tables.
Each is still written with its schema and no rows when its pass produced nothing, so the guarantee holds on an empty store and after a failed pass.

Each view is projected through the current schema rather than being a bare `SELECT *`, so a file written before a column existed does not break every query that names it.
A single-file table and the derived `streams_1hz` glob read such a column as null, which is the truth there.
The canonical `streams` glob cannot tell an absent column from one quietly discarded from every file but the first, so it reads as an error carrying the remedy instead, raised by the query that names the column rather than by opening the connection: a stale stream directory leaves row counts, the activity listing and every other view working.
Recovering from it needs `activity-analysis ingest <export> --force`, since a plain re-ingest skips the files already in the ledger and rewrites nothing.
The module docstring of `store/db.py` has the measured reason the two globs are read differently.

```sql
SELECT z.zone_index, sum(z.seconds_s) / 3600 AS hours
FROM zone_time z JOIN activities a USING (activity_id)
WHERE a.start_time_utc >= now() - INTERVAL 30 DAY
GROUP BY 1 ORDER BY 1;
```

## Testing

Correctness is verified against synthetic fixtures with known analytic answers, never against real noisy data, which has no independent ground truth.
Real fixtures are used for two things only: parsing, and the one place real ground truth exists, the device's `time_in_zone` totals.
