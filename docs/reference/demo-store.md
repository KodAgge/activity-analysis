# The demo store

A store of about three years of running built from the five committed fixture runs and nothing else, for screenshots, demos and trying the app without an export.
`scripts/build_demo_store.py` builds it.
Read this before changing that script or using its output to argue anything about the analysis.

## Building it

```bash
uv run python scripts/build_demo_store.py <root>                    # 156 weeks ending today
uv run python scripts/build_demo_store.py <root> --end 2026-10-16   # a fixed end date
uv run python scripts/build_demo_store.py <root> --weeks 6          # a short history
uv run activity-analysis serve --root <root>
```

`<root>` is a store root, the same as `--root`: the store lands in `<root>/data`.
The script refuses a root whose `data` directory already exists, so it cannot write into a real store.
`--end` must be on or after 2026-08-28, the last fixture run, and `--weeks` at least 4: the plan's first version reads its easy pace from the runs of the week before the plan starts, two weeks before the week holding `--end`.

The same `--end` and `--weeks` build the same store.
Only the five fixtures' `ingested_at` and the ledger's timestamps differ between two builds, because `ingest` takes them from the clock.
The default `--end` is today, so two builds on different days differ; pass `--end` for anything that has to be rebuilt, such as the README screenshots.
With `--end` today, the last synthetic run can be stamped later in the day than the build ran.

Measured on 2026-12-09 with `--end 2026-10-16`: 159 s wall time and 1.4 GB peak memory, of which `recompute` took 138 s.
Most of that is the project's own territory, best-effort and route passes, which scale with the number of runs and their total length: this store has 582 runs and 670 moving hours, where the real store of 2026-10-06 counts 335 runs.
`tests/test_demo_store.py` builds four weeks twice in about 9 s.

## The README screenshots

`web/scripts/readme-screenshots.mjs` takes them from a running demo store into `docs/images/`; its header has the four commands.
Build with a fixed `--end`, run `tiles` so the maps have a basemap (it sends only the box around the fixtures' area to Protomaps), and look at every image before committing it: they are public, and the privacy scan cannot read pixels.
Build with `--end` the day the screenshots are taken: the Overview counts its weeks, its streak and its last 16 weeks up to the server's today, not the store's last run, so a store ending weeks earlier draws "This week 0.00 km" over a line on zero.
The images of 2026-12-25 were taken from `--end 2026-12-25`.

## How it is built

1. The five fixture FITs and the 2026-08-28 GPX are ingested with `ingest`, so the GPX deduplicates into its FIT as it would in a real export.
   `data/examples/garmin/` is left out: its breathing session is from 2022, outside any demo history.
2. Every other activity is rendered from the fixtures' canonical streams and written through `store/writer.py`: `upsert_activities`, `upsert_laps`, `write_streams` and `upsert_profile_observations`, under the current schemas and `INGEST_VERSION`.
   Each id is `compute_activity_id` of the run's start, so it is what ingesting a FIT starting then would produce.
3. `recompute` builds the derived layer.
4. A Garmin VO2max series is written as a `MetricsMaxMetData` JSON file in the export's own shape, read back with `read_max_met` and stored with `upsert_device_vo2max`, so the Trends VO2max chart has Garmin's line.
5. A training plan is proposed and accepted through `PlanStore`, so the Plan view has one; see "The training plan" below.

**Every activity belongs to the athlete `demo`, the fixtures included.**
An id hashes the athlete with the start minute.
Under the default athlete, a synthetic run starting in the same minute as one of the maintainer's real activities gets that activity's real id, and on the three-year history for `--end 2026-10-16` 7 of 12 seeds tried did.
Under `demo`, no id in the demo store can equal an id from a store built under the default athlete.
Nothing past ingestion reads the athlete id.

## What a synthetic run is

Each synthetic run is one fixture's stream, or several joined end to end, re-timed.
Positions, altitude and the distance channel are the fixture's own, so routes repeat, and every outline on the Territory page is the ground a fixture loop encloses.
Time between two samples is the fixture's divided by a speed scale, and the speed channel is multiplied by the same scale, so the distance and speed channels agree.

| Channel | Change |
| --- | --- |
| Time and speed | Scaled by the session's speed factor times a slow wobble of 1.5% that changes every 10 minutes |
| Heart rate | Shifted by 22 bpm per m/s of speed change, plus a fitness offset falling from 10 bpm to 0, plus 2 bpm of day noise and 1 bpm per sample; drifts 3 bpm per hour past the first, up to 12 bpm; above 188 bpm it rises at 0.4 of the modelled rate. Races and intervals add 9 to 25 bpm, `HARD_HR_BONUS_BPM`, since the slope alone leaves a hard effort too low |
| Cadence | Shifted by 10 spm per m/s of speed change, plus a fitness offset rising from -4 spm to 0, on samples at or above 120 spm only |
| Laps | Interval sessions keep the fixture's own laps, re-timed. Every other run gets 1 km auto laps. Lap speed, heart rate and cadence come from the rendered samples |
| Stops | 30% of easy, medium and long runs get one stop of 30 to 90 s, at a sample whose distance advances under 8 m, so the gap rule classifies it as a stop |

Loops are only joined when they start from the same point: the 2026-08-21, 08-23 and 08-28 runs share a start, and the 08-25 and 08-26 runs share another 2.5 km away.
A join adds the straight-line distance between one loop's last position and the next loop's first to the odometer, at most about 45 m between these fixtures, covered at the run's speed, so no second advances faster than the run.

The speed factor follows a fitness trend over the 156 weeks before `--end`: a saturating rise from 0 to 1, a 3% seasonal swing peaking in summer, and a dip of 0.18 after the injury that recovers with a 50-day time constant.
Easy-run speed is 90% of the fixture's at fitness 0 and 100% at fitness 1, and every ordinary run is kept at or above 2.15 m/s, so it stays a run under the 9:00/km reclassification and passes the efficiency fit's 8:00/km walk filter.
Interval sessions run at 0.85 of that, `INTERVAL_SPEED_FACTOR`, so their repetitions predict about the times the races run.
The constants are at the top of the script.

## The history

| Kind | Built from | Count |
| --- | --- | --- |
| Easy | One of the 08-21, 08-28 or 08-26 loops | 253 |
| Medium | The 08-23 loop, 10.4 km | 112 |
| Intervals | The 08-25 session, with its laps | 73 |
| Long | Two to four joined loops, 13.9 to 30.7 km, lengthening with fitness and in the ten weeks before the ultra | 112 |
| 5 km race | The 08-21 loop at race pace, cut at 5.03 km | 5 |
| 10 km race | The 08-23 loop at race pace, cut at 10.03 km | 18 |
| Half marathon | The 08-23 loop twice, then the 08-21 loop, cut at 21.15 km | 3 |
| Ultra | Eleven joined loops; see below | 1 |

Counts are for `--end 2026-10-16`: 577 synthetic runs plus the five fixtures, 2023-10-24 to 2026-10-13, 5995 km.

Weeks hold 3, 4 or 5 runs, with a long run at the weekend and intervals on a Tuesday or Thursday in most weeks of four or more.
Starts are mornings, lunches and evenings on weekdays and mornings or afternoons at weekends, with `utc_offset_s` from Europe/Stockholm, so it changes with daylight saving time.
The gaps are three random rest weeks of 0 or 1 runs, one run in each Christmas week, and an injury: five weeks with no running 66 to 70 weeks before `--end`, followed by three weeks of 2 or 3 easy runs.
The week holding `--end` has a run done by then when it has any: if all of them would fall later, as Christmas week's one run can, the first moves to that week's Tuesday, or to its Monday when `--end` is one.
The two fixture weeks, starting 2026-08-17 and 2026-08-24, hold the fixtures and nothing else.

The first 18 weeks of a history of a year or more record no heart rate and no profile messages, as on a watch bought partway through, so the Trends page's heart rate chart starts later than its cadence chart.
The resting heart rate setting changes once, from 70 to 67 bpm, 50 weeks before `--end`, so `athlete_profile` has two intervals.

Races fall 3, 30, 61, 96 and 132 weeks before `--end` for the 5 km, 13, 52 and 105 for the half marathon, and for the 10 km every five to thirteen weeks from 137 weeks before, the first week with heart rate, to 6, apart from the 18 between 74 and 56 across the injury, so each kind has an effort inside the 90-day prediction window.
The 10 km races are that frequent because each takes 50 to 60 minutes all out and so gives a threshold reading, and the best-efforts band is scored only over the four weeks before such a run or a race marked in `data/corrections.json`, which the demo store does not write: on the 2026-10-16 build 21 runs give a reading, the 18 10 km races and the three half marathons, and the band is stored.
On that build both its edges lie above the series, by 0.01 and 2.22 VDOT units, so the band sits wholly on the faster side of the prediction.
With the four 10 km races the schedule had before, the history held five readings, far short of the year of scored days the band needs.
A week holding a race has no long run, and the history holds 13 fewer long runs than it did with four 10 km races.
Their heart rate swings 0.6 times the fixture's around its median, because a race sits near threshold from the first kilometre.

## The training plan

`write_demo_plan` writes one goal, `demo-10k`: a 10 km road race on the last day of a ten-week plan, which starts on the Monday two weeks before the week holding `--end`.
Neither version is written by Claude; both are scripted, and both go through `PlanStore.propose`, so every check `plan propose` runs passes on them.
The weeks still to come keep every training rule: a lighter week with a 5 km time trial as the fourth, another as the eighth, and a race week about 70% below the biggest.
The first weeks hold the runs the generator drew, which follow no rule, so each rule they break carries an entry in `rule_exceptions` with a reason from `PLAN_EXCEPTIONS`, and the verdict is the one the rules give.

- **Version 1** is proposed and accepted the day before the plan starts, from the context as of that day.
- **Version 2** is the revision at `--end`: the same sessions, an outcome of `done` for each session up to `--end`, and one change, the long runs still to come 2 km longer.

The weeks up to `--end` hold one session per stored run, so every past session is done and the calendar shows each beside its run.
A run tagged intervals becomes an interval session, one of 14 km or more a long run, and every other an easy run.
The weeks after `--end` hold intervals on Tuesday, easy runs on Wednesday, Thursday and Saturday and a long run on Sunday, and the race week three easy runs and the race.
The week holding `--end` keeps only as many of its later template sessions as the five runs a week the plan allows leave after the runs already done in it: the long run first, then the intervals, then the easy runs from the latest.
Taking every later template day put six runs in that week for some end dates, which `plan propose` refuses.
The first four weeks and the race week are detailed; the five between are outlines.

The target is 52:00, `DEMO_TARGET_TIME_S`, a made-up goal, and the estimate is the best-efforts 10 km prediction.
`RACE_SPEED_MPS` is set so that the estimate lands near the target on a full history: 52:53 with `--end 2026-12-23` and 51:33 with `--end 2026-10-16`, whose 90 days still hold the 2026-08-25 fixture's intervals.
A history of a few weeks holds no 10 km race, so its estimate is minutes slower.
`expected_vdot` rises by 0.15 a week from the best-efforts series' value in the version's own context, where `plan propose` checks that the curve starts: version 1 from its first week, version 2 from its first week not yet ended.
The prediction's VDOT is not that value: the context's predictions are the store's newest, which for version 1's context lie after its day, and on a short history they sat further from its series value than the check allows.
Both versions take their paces and estimate from version 1's context, since a revision that changed a past session's paces would be refused.

**The plan has heart-rate zones.**
The threshold estimate needs three all-out readings in 365 days, and on the 2026-10-16 build both versions' contexts hold nine, from the 10 km races and two half marathons of the 365 days before.
So the easy ceiling is the top of zone 2, 170 bpm on that build, both versions carry zone boundaries and TRIMP per minute, and the Plan view draws planned TRIMP and the expected fitness, fatigue and form.
`EASY_CEILING_OF_MAX`, 78% of the profile's maximum, is the ceiling only on a history too short to hold three readings, such as `--weeks 4`.
Moving the races changes every run after the first moved one, and with it every figure on this page.

`web/scripts/readme-screenshots.mjs plan` fixes the browser's clock to the day version 2 was written, `--end`, since the Plan view reads today's date for its current week.

## The athlete log

`write_demo_log` writes the demo athlete's `data/athlete_log.json` before the plan, so the plan's context carries it as a real revision's would.
`DEMO_LOG_ENTRIES` places five body entries by days before `--end`: a left calf niggle 63 and 57 days before, an injury there 54 days before and its `resolved` entry 41 days before, and a right knee niggle 10 days before that is still open at `--end`, so Trends marks every status.
Each run of the last 14 days gets an RPE: 8 for a run tagged intervals or all out, 5 for a run of 14 km or more, else 3.
Every `recorded_at` is fixed from the entry's or the run's day, so the same `--end` writes the same file.
The log is stored under the demo athlete id, `demo`, which the app shows and the `log` commands write by default, by `athlete_log.served_athlete`'s rule in `docs/reference/plans.md`, "The athlete log".

## The 12 hour ultra

One synthetic run lasts about 12 hours, for checking chart, map and replay performance at ultra length.
The project has no cap on grid size, and real runs longer than 12 hours are expected.

It falls on the Saturday 18 weeks before `--end`, starting between 05:00 and 05:30 local.
It is eleven loops from the 08-21, 08-23 and 08-28 start, in the order 23, 21, 28 three times and then 23 and 21, slowing from 0.93 to 0.77 of the fixtures' speed, with stops of 5, 8, 12 and 6 minutes at four of the joins.

With `--end 2026-10-16` it is activity `912f0a76789b42bb`, on 2026-06-13: 89.9 km, 42 643 s elapsed, 2159 s stopped, a moving pace of 7:30/km.
Its 1 Hz grid has 42 644 rows, and `GET /api/activities/912f0a76789b42bb/streams` serves 5.8 MB of JSON in 0.1 to 0.2 s.
Every budget `web/scripts/measure-moment.mjs` checks passes on it, recorded under "Replay" in `docs/reference/frontend.md`.
It carries the store's only 35 km and marathon efforts, and is in no route, since nothing else follows its trace.
The three 30.7 km long runs of the ten weeks before it reach 30 km too, but all three contain the 2026-08-21 loop's jump, described under "Traps", so none has a trusted effort there.
The id changes with `--end`; the build summary prints it.

## What it shows on the views

Measured on the 2026-10-16 build.

| View | What it has |
| --- | --- |
| Overview | 156 weekly buckets; a current streak of 53 weeks; 52 of the last 52 weeks with a run |
| Trends | 508 runs in the efficiency fit; heart rate at the median reference pace, smoothed, falls from a mean of 164.2 bpm in 2024-03 to 153.2 bpm in 2026-10, and cadence there rises from 159.9 to 163.3 spm; 57 of the 508 carry no heart rate |
| Fitness | 582 points; Garmin's line on 514 days, from 51.0 to 51.7 |
| Records | All 22 distances; 5 km in 25:08, the 2026-08-25 fixture's, 10 km in 51:46, half marathon in 1:58:11 |
| Records, 5 km open | 529 efforts, 501 eligible, 10 records |
| Predictions | Both series at every distance from 1 km up, the best-efforts one with its band |
| Routes | 11, from 3 to 131 runs each; the five 5 km races form their own route, and the three 30.7 km long runs' route has no record, since every run on it crosses the 2026-08-21 loop's jump |
| Territory | One region of 7 parts, 4.53 km², claimed by 559 runs |

The figures above are a property of the script's constants and seed.
They are not evidence about any metric: correctness is tested against synthetic fixtures with known analytic answers, as `docs/reference/test-fixtures.md` says.

## Traps

**The 2026-08-21 fixture holds a jump in its distance channel that its speed channel does not confirm.**
One sample advances 13.7 m in 1 s, past `IMPLAUSIBLE_SPEED_MPS`, 12.5 m/s, so the fixture's efforts across it are untrusted.
A run re-timed from it keeps that second past 12.5 m/s on the 1 Hz grid only for some scales and some alignments of its samples against the grid's seconds, so a few of the runs built from that loop are untrusted there and ineligible on their route, and the rest are not.
That is the records rule acting on real data, so the script leaves it in.

**`scripts/privacy_scan.py` cannot clear a store.**
It reads every pair of adjacent int32s in a binary file as a position, and over the 201 MB of Parquet of a 2026-10-16 build from before the 10 km races were added, that gives 147 hits per MB against 100 per MB on random bytes, plus three-byte literal matches inside compressed pages.
Every API response the views read, scanned as text, comes back clean, and the store was checked by reading what it holds: none of its 3 014 695 stream positions or 490 territory vertices lies within a denylisted place, and none of its 572 activity ids or 9343 string values matches a literal or pattern rule.
