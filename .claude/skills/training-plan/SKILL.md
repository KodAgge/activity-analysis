---
name: training-plan
description: Write, revise or close the athlete's training plan toward a race goal, from the activity-analysis store through `uv run activity-analysis plan`. Use for /training-plan, or when asked to make, revise or check a training plan or a race goal in this checkout.
---

# Training plan

You write and revise the athlete's plan toward a race goal.
The code gathers the facts, checks the plan's shape and stores its versions; the coaching judgement is yours.
Explain your reasoning, and quote no figure about the athlete that you did not read from the context.

Run every command from the checkout root.
Each reads the store `ACTIVITY_ANALYSIS_HOME` names, else the platform's user data folder, where the installed app keeps it; `uv run activity-analysis info` prints which.
Add `--root .` to each command only when the athlete keeps the store in the checkout, under `./data`, and the variable is unset.
`docs/reference/plans.md` has the file format, every check `propose` runs and the traps.

## 1. Read the context

Run `uv run activity-analysis plan context` and read all of it before you ask or write anything.

If `freshness.days_since_newest_run` is over 3, or null, run `uv run activity-analysis pull` first, which downloads the newer runs from Garmin when the athlete has a Garmin Personal API key set up, and recomputes.
When it succeeds, run `plan context` again.
If `days_since_newest_run` is still over 3, ask the athlete whether they have runs not yet synced to Garmin, and go on if not.

If `pull` exits 1, it prints why:

- With no key set up, or a key Garmin refused, ask the athlete to ingest their newer runs by hand, as below.
- With no Garmin activity stored to start from, ask for the date of their last stored run and run `pull --since` that date.
- When a download or the recompute failed, report the error lines it printed to the athlete.

When `pull` is not set up, or Garmin refused the key, ask the athlete to ingest their newer runs:

1. Download each new run's "Export Original" from its page in Garmin Connect (a zip) or Strava (a `.fit` file), or copy its `.fit` file off the watch.
2. Run `uv run activity-analysis ingest <the file>` for one run, or `uv run activity-analysis ingest <a folder holding the files>` for several.
   A GPX download is read without laps, zones or the device's speed, and a TCX download is not read, so ask for "Export Original".

Then run `plan context` again.
If the athlete says there are no newer runs, go on.

If `freshness.load_decay_warning` is not null, the `load` days after `freshness.load_measured_through`, the last loaded run's day, are flagged `decayed`.
They are that day's fitness and fatigue decayed as if the athlete did not train since, so a run since then that is not loaded leaves fatigue understated.
Say so to the athlete in plain words whenever you quote a load figure from those days, with the date: `freshness.load_decay_warning` says it.

If `freshness.days_since_resting_hr` is over 28, or any of `recent_runs` has `rest_from_setting` true, ask the athlete for a full Garmin export as well, since a single run's export carries no resting heart rate:

1. In Garmin Connect, open Account, then Data Management, then Export Your Data, and request the export; Garmin emails a link to the zip.
2. Run `uv run activity-analysis ingest <export.zip>`, which recomputes afterwards.

Say why: TRIMP weighs every run against the resting heart rate, and without a fresh one it uses the newest measured rest up to 90 days old, then the watch's resting setting, which sits above the measured rest and reads the load low.
The export takes Garmin a while, so plan meanwhile if the athlete prefers, and say the load figures are weighed against an older rest or the setting.
When `days_since_resting_hr` is null the store has never held a measured rest, as with a Strava-only store: ask once whether the athlete has a Garmin account, and do not ask again if not.

### The athlete log

`athlete_log.entries` is every niggle, injury and resolved site the athlete has logged, of every goal, oldest first: `id`, `date`, `site`, `status` (`niggle`, `injury` or `resolved`), `severity` from 0 to 10 and `note`.
A site's episode is its entries up to its `resolved` one, so a site whose newest entry is not `resolved` is still open.
Each of `recent_runs` carries `rpe`, how hard the athlete said the run felt from 1 to 10, and `rpe_note`, both null when not logged.
They are written with `uv run activity-analysis log`, which steps 3 and 5 run with the athlete's answers; `uv run activity-analysis log --help` lists the commands.

A previous injury is the most consistent risk factor for a running injury (van der Worp et al. 2015, a systematic review), so read the log before you plan load: an open site, or a site that has come back more than once, is a reason to hold a step in load or the long run, and the reason a change cites.
Cite entries as `/athlete_log/entries/<i>/severity` and efforts as `/recent_runs/<i>/rpe`.
A pattern across a handful of episodes is an anecdote: say what the weeks before an episode held, not that they caused it.

### Heart-rate zones

The plans steer by five heart-rate zones estimated from the athlete's own hard efforts, not by the watch's default zones, which are percentages of a configured maximum.
Zone 1 is below 85% of the lactate threshold heart rate (LTHR), zone 2 from 85% to 90%, zone 3 from 90% to 95%, zone 4 from 95% to 100%, and zone 5 at the LTHR and above.
`docs/reference/math/threshold-and-load.md` has how the estimate is made; the plan only reads it.

Read `zones`:

- `zones.lthr_bpm` is the estimate, and `zones.boundaries_bpm` the upper edges of zones 1 to 4 in bpm.
  Round each to a whole bpm before you write it anywhere.
- The **easy ceiling** is the top of zone 2, `zones.boundaries_bpm[1]` rounded.
  Every easy and long run is run under it.
- `zones.trimp_per_minute` is what a minute in each zone has cost the athlete over the last 84 days, which turns planned zone minutes into a planned TRIMP; "Load" in step 6 uses it.
- Cite the LTHR and the ceiling in `assessment.citations`: `/zones/lthr_bpm` and `/zones/boundaries_bpm/1`.

The LTHR is due to the athlete, with how to set it on the watch, when any of these holds:

- The plan you write is the first with zones: `plan` is null, `plan.accepted` is null, or `plan.accepted.provenance.lthr_bpm` is null.
- `zones.lthr_bpm` differs from `plan.accepted.provenance.lthr_bpm` by 2 bpm or more.
- The athlete says the watch's zones are not the plan's.

Skip a repeat of the instructions when the athlete confirms the watch already shows these zones.

On a Garmin watch:

1. In Garmin Connect, open the watch's heart-rate zone settings for running.
2. Base the zones on %LTHR, and set the lactate threshold heart rate to the rounded `zones.lthr_bpm`.
3. Check that zones 1 to 4 on the watch end at the four rounded `zones.boundaries_bpm`, and edit them to those values if they do not.
   If the watch offers no %LTHR basis, set the zones in bpm to the same four values.

Without that, the watch's zone numbers and the plan's disagree, and an easy run under the ceiling shows on the watch as a harder zone than the plan means.
Give the instructions at the hand-over, step 8.

When `zones` is null, the store holds too few qualifying hard efforts to estimate a threshold.
Tell the athlete so, and which efforts would give it one, from "Which efforts give a reading" in the math document.
Plan the quality sessions by pace as before, with no heart-rate ranges, and leave the LTHR instructions out.
Say which zones the athlete then sees: the watch's own, `profile.zone_boundaries_bpm`, percentages of the configured maximum, which do not match the plan's zone numbers.
`propose` still requires a heart-rate ceiling on every easy and long run and zone minutes for every week not yet ended, so ask the athlete what heart rate their easy runs stay under, record it in `constraints.notes` as `Athlete-reported:`, and use it as the easy ceiling.
Without zones `propose` stamps no TRIMP per minute, so the plan has no planned TRIMP: write the zone minutes by the zone each part of a session aims for, and bound the weeks by time and distance instead.

## 2. Decide what to do

Read `plan`:

- `null`: no goal is active or pending.
  Start a new goal at step 3.
- `pending` set: a version awaits the athlete's verdict.
  Show it with `uv run activity-analysis plan show <goal_id>` and ask whether to accept it, reject it or replace it.
  Proposing again withdraws it.
- `pending_new_goal` set: a new goal's first version awaits a verdict while `goal_id` is active.
  Accepting it archives the active goal.
- `accepted.goal.race_date` on or before `generated_for`: the race has passed.
  Race day itself counts once the race's run is in the store, `freshness.newest_run_local_date` being the race date.
  Ask for the result and write a closing version, step 5.
- Otherwise: revise the accepted version, step 5.

If the athlete asks for a new goal while one is active, start one at step 3 and tell them that accepting it archives the active goal.

## 3. A new goal: the interview

Ask one question at a time, and wait for each answer before the next:

1. The race distance.
2. The target time, and a result they would still be happy with if the target proves out of reach, such as "under 25:30".
   Record the second in `goal.note`, and use it when the plan says what a checkpoint's result means.
3. The race date.
4. The surface: track, road, trail or other.
5. How many runs a week.
   This is required, and the plan never schedules more.
6. Their weekly volume now, read from `weekly`, and whether they want it to change.
   Hold the recent level unless they ask otherwise, and give every week that drops below it a reason in its `focus`, such as the taper.
7. Which days they can run, and on which days they can reach a track.
8. Anything that could close a surface during the plan, such as snow on a track or a closed gym treadmill.
   Every session that needs that surface then carries a `Treadmill:` block, without the reason.
9. Injuries or niggles, now or in recent months.
   Read `athlete_log.entries` first, ask about every site still open there, and log each answer as step 5's check-in does, rather than in `constraints.notes`.
10. Other training and sports, and on which days.
    Schedule around them, and say in a session's description what to skip the day before it or that week, such as a heavy leg day or Hyrox.
    Read `other_sports` in the context for the gym sessions, rides and other sports of the last 84 days, and place the hard sessions around the days they usually fall on; lean on their duration and heart rate, and do not infer which exercises or muscle groups a gym session trained, since the watch only guesses them.

Record the answers in `goal` and `constraints`; anything without a field of its own goes in `constraints.notes`, except injuries and niggles, which go in the log.
Give the goal an id of lowercase letters, digits and hyphens, such as `5k-2027-03-13`.

## 4. The estimate

Before estimating, ask the athlete whether they have data of their own that the store lacks or gets wrong:

- Official race results and course distances.
  A watch can measure a course short, which makes every best effort the store extracts from that race slow.
- Recent races or time trials that are not in the store.
- How hard a recent effort really was.

Use what they give.
Record each fact the athlete reports in `constraints.notes`, starting it with `Athlete-reported:`.
In `estimate_reasoning`, say which figures came from the athlete and which from the store.

Then tell the athlete the goal-distance time you estimate they could run today, and the evidence for it.
From the store, base it on recent best efforts only:

- `predictions.recent_best_efforts`: the best effort at each prediction distance in the predictions' 90-day window, with its activity id and date.
  Efforts at or near the goal distance weigh most, and of those the most recent.
- `records`: each all-time record with `fitness_then`, to set against `fitness_now` when you judge how much an older record still says.

Do not base it on the `ordinary_runs` prediction or on `hr_vo2max_smoothed`.
The ordinary-run model reads slow after a breakthrough effort by design; `docs/reference/math/predictions.md`, "Why it runs slow after a breakthrough effort", explains why.

When the best effort nearest the goal distance was on different ground from the goal, such as a road race with climb against a flat track, say which way that moves the estimate, and do not put a number on it unless the athlete or the store supplies one.

If no effort in `recent_best_efforts` lies between half and twice the goal distance, give no estimate.
Set `assessment.estimate_s` to null, say why in `estimate_reasoning`, and schedule a `time_trial` session within two weeks of this version's start, named by an entry in `checkpoints`.
In a revision of an accepted version, the time trial must fall within the 14 days after `freshness.newest_run_local_date`; a trial on or before that date does not count.
No trial is needed when the race itself falls within those 14 days, or in a closing version, with `result` set.
The revision after the trial sets the estimate from its result.

Then give the verdict, `likely`, `possible` or `unlikely`, with your reasoning in `assessment.summary`, opening with the `Verdict:` block step 6 describes.

## 5. A revision, or closing a goal

### The check-in

Before judging anything, ask the athlete, one question at a time, and log each answer:

1. Any niggle, pain or injury since the last revision, and for each site still open in `athlete_log.entries`, whether it has changed or gone.
   Ask for the severity on this scale: 0 none, 1-3 noticed but running unchanged, 4-6 changed or shortened a run, 7-10 cannot run.
   Log each answer on the day it describes, with the athlete's words as the note:
   `uv run activity-analysis log niggle --site "left calf" --severity 3 --date 2026-12-02 --note "..."`, `log injury` for one that changed or stopped the running, and `log resolved --site "left calf"` for one that has gone.
   Reuse the site names already in the log, so one site keeps one name.
   A niggle that comes back after a `resolved` entry is a new episode: log it, and say so.
2. How hard each run since the last revision felt, from 1 (very easy) to 10 (maximal), for only the runs still without an effort.
   The athlete can set an effort in the app with one tap, on the Plan view's "How the runs felt" card, which lists the runs since the goal's newest version and every earlier run of the last 28 days still without an effort, on a done session's dialog or on the run's page; the app stores it in the same log, so `recent_runs[*].rpe` already holds those.
   Before asking, read `recent_runs` for the runs after the newest version's `provenance.data_through` whose `rpe` is null.
   When none is, ask nothing and say the efforts came from the app.
   Otherwise ask one question listing those runs by day and what the plan asked of them, and say they can be set on the Plan view instead; the athlete may skip any.
   Log each answer with `uv run activity-analysis log effort <activity id> --rpe 7 --note "..."`.
   A run logged again replaces its effort.

When the accepted version's `constraints.notes` holds an injury or niggle the log lacks, ask the athlete for its date, site and status once, and log it.
A mistaken entry is removed with `log remove <id>`; an entry is never edited, so a change is a new entry on the day it was noticed.

Then run `plan context` again, so the entries and efforts are in the context you write from and `propose` will check your pointers against.

### Judging the sessions

Start from `plan.accepted`.
Judge every session dated on or before `freshness.newest_run_local_date` that has no outcome yet, against the runs in `recent_runs` on and around its day: `done`, `partial`, `missed`, `moved` or `replaced`, with the activity ids you matched and a note.
Read each matched run against the longest run of the 30 days before it, as "The single-run step" in step 6 says.
Keep the accepted version's outcomes unchanged, since the view reads outcomes from the version it shows: `propose` refuses a version that drops or edits one.
Leave every session dated on or before that date exactly as it is, and every week that has ended (its Sunday on or before that date) with its phase, focus and planned distance: `propose` refuses a version that changes one.
Keep them as they are even when they state a `planned_distance_m` the steps contradict, which versions stored before 2026-11-17 do; drop it from every other session with steps and every detailed week that has not ended, as "Distances" in step 6 says.
Give an ended week no zone minutes or expected values it did not have: a plan written after the week cannot say what it planned.

For a session with a heart-rate ceiling, the outcome's note says how much of the matched run stayed under it, from that run's `recent_runs[*].estimated_zone_s`, its seconds in zones 1 to 5: the seconds in the ceiling's zone and the zones below it, as a share of all five, such as "82% of the run in zones 1 and 2".
A run mostly above the ceiling was harder than the session asked, and the note says so.
The run's zones are the ones in force on its own date, so the share reads the ceiling as the top of its zone even if the estimate has moved by a bpm since; the Plan view's session dialog gives the exact share at the ceiling as written.
A run without heart rate has an empty `estimated_zone_s`, and its note says the share is unknown.
When a step with a ceiling has laps of its own, such as a quality session's warm-up and cool-down, the note also names each of those laps whose `max_hr_bpm` passed the ceiling.

For a session whose work steps carry a heart-rate range, judge the reps one by one from the matched run's `recent_runs[*].laps`.
The athlete presses lap at each rep's start and end, so a rep is a lap whose distance and speed match the work step, and the laps between are the recoveries.
Judge each rep by its peak heart rate, the lap's `max_hr_bpm`, against the step's range, never by its `avg_hr_bpm`.
Heart rate lags the pace by a minute or more, so it climbs through the whole rep and peaks at its end, and the average carries that first minute's climb and reads a hard rep as easy.
The note quotes every rep's peak, says which reps reached the range and whether any passed it before the final reps, and gives the averages after the peaks, only as supporting detail.
Cite the peaks as `/recent_runs/<i>/laps/<j>/max_hr_bpm`.
A recovery lap's peak is the rep before it still falling, so it says nothing about the recovery.
A run with empty `laps`, or with only laps the watch split by distance (`trigger` `distance`), has no reps to read: the note says so and judges the session from its zone time and the run's `max_hr_bpm`.
Weigh what the athlete says about the session with the peaks, such as soreness from a gym session the day before: a session that reached its range on sore legs was hard, whatever its averages say.
Look in `other_sports` for a session whose `local_date` is the day before the judged run, and weigh it by its duration and heart rate, never by which exercises a gym session held, since the watch only guesses them.
Weigh the run's `rpe` the same way: a session that hit its heart-rate range at an RPE well above the effort the plan gave it, or an easy run logged at 6 or more, is a run that cost more than its numbers say, and the note says so.

For every checkpoint whose session was run, set its `result_time_s`: the time it was run in, at the distance its `target_time_s` is for, in seconds.
`plan.checkpoints_without_result` lists the accepted version's checkpoints still owed one, including any an earlier version judged `done` without a time: record each of those too.
`propose` refuses a checkpoint whose outcome is `done` without a `result_time_s`.
Read it off the matched run's `laps` between the athlete's lap presses that bracket the effort, as the outcome's note does, and give the time between those presses even where GPS reads the distance long on a track.
For a checkpoint run on a treadmill or without presses, take the time from what the athlete reports, and say in the outcome's note where it came from.
Until it is recorded the Plan view's Checkpoints card shows a dash for the checkpoint's time.
Leave it unset for a missed checkpoint, and never on one dated after `freshness.newest_run_local_date`: `propose` refuses it.
Keep the accepted version's checkpoint results unchanged, as its outcomes: `propose` refuses a version that drops or edits one.

Change future sessions only where the evidence supports it, and give each change an entry in `changes` with its reason and the session ids it touches.
When the LTHR is due to the athlete because the estimate moved, move every future session's heart-rate targets with it, as one change listing those sessions.
A version accepted before the zones existed has no heart-rate targets and no load or outlook fields: give every future session and every week not yet ended the ones step 6 describes, as one change listing the sessions.
A new target time or race date goes first in `changes`, with `goal_change: true`.
If the estimate was waiting on a time trial, set it from the trial's result.

To close a goal after its race, ask for the result: the time, and whether the goal was achieved.
Mark the race's run a race with `uv run activity-analysis correct race <date or id>`, and a time trial's run once it is in the store: the best-efforts band is scored around races, and a race shorter than 30 minutes is not found any other way.
A race given its official distance with `correct distance` counts already.
The race's run has to be in the store first, since `propose` refuses an outcome for a session dated after `freshness.newest_run_local_date`, and a `result` while that date is before the race.
Write a final version from the accepted one with `result` set and outcomes for the sessions still unjudged.
Accepting it closes the goal.

## 6. Write the draft

Read the schema with `uv run activity-analysis plan schema`, and write the draft as JSON to `data/plan-draft.json`, which the `data/*` rule keeps out of git.

- A version holds the whole plan, from the goal's first week to the race week.
- Weeks start on consecutive Mondays, and the last one holds the race date, with a session of kind `race` on it.
- Write sessions out in detail about three weeks ahead.
  Later weeks are outlines, `detailed: false` with phase, focus and planned distance and no sessions.
  The race week is always detailed.
- Every week that has not ended carries `planned_zone_minutes`, `expected_vdot` and, when `fitness_now.garmin_vo2max` is not null, `expected_garmin_vo2max`, from "Load" and "The VO2max outlook" below.
  A closing version, with `result` set, needs none of them.
- Every running session dated after `freshness.newest_run_local_date` in a detailed week has a `planned_duration_s`, warm-up and cool-down included: a quality session's from its steps' paces, an easy or long run's as "Heart-rate targets" below says, and the race's and a time trial's from the target time.
- Distances are worked out, not written, as "Distances" below says.
- A session keeps its `id` from one version to the next.
- No week holds more running sessions than `constraints.runs_per_week`.
  Every kind but `rest` and `cross_training` counts.
- Speeds are in m/s: `speed_mps = 1000 / pace_seconds_per_km`.
  Distances are in metres, durations in seconds, and dates are the athlete's local `YYYY-MM-DD`.
- Every figure about the athlete that the assessment or a change's reason quotes gets an entry in `assessment.citations`: a label, and a JSON Pointer into the context such as `/predictions/recent_best_efforts/2/elapsed_time_s`.
  A figure you cannot point at stays out of the plan, unless the athlete reported it in step 1 or 4 and `constraints.notes` records it.

Every session's `description` is read on a phone, before and during the run, at a glance.
Say only the key details, as briefly as they fit:

- Keep: distances, paces, reps and recoveries; the effort out of 10, in a few words; the heart-rate ceiling, in one line; what to skip the day or week before, such as a leg day or Hyrox; a race's or time trial's pacing plan, as lap splits.
- Drop: drills, the reason for anything, such as the taper, and other-lane conversions, such as lane 4 lap times.
- Explain a term only the first time the plan uses it, in a few words, such as strides.
- When the athlete's constraints mention a surface that may be unavailable, add a plain `Treadmill:` block with the incline and the speeds in km/h, `km_per_h = 3.6 * speed_mps`, and no reason for it.
- Spell out the warm-up for every fast session and for the race.
- Put each step's own effort in that step's `note`, such as `7-8/10`.
- Write strides as their own step with role `strides`, a duration of 15-20 s and a repeat count, such as `{"role": "strides", "repeat": 4, "duration_s": 20}`.
  The recoveries between strides need no step.

Write each description, `assessment.summary`, `assessment.estimate_reasoning` and each change's `reason` as short labelled blocks, which the plan view sets out as headed lists:

- A label is a line of its own ending in `:`, such as `Warm-up:`, `Main set:`, `Feel:`, `Treadmill:` or `Cool-down:`.
- Under a label, each line starting `- ` is one item, and holds one instruction.
- A blank line separates one block from the next.
- Any other line is a paragraph.
- A session with steps describes them under `Warm-up:`, `Main set:` and `Cool-down:`, with the distances "Distances" below requires.

For example, a track session:

```text
Warm-up:
- 2 km easy, heart rate under 167
- 4 strides

Main set:
- 6 x 400 m in 98-100 s (4:05-4:10/km)
- 200 m easy jog between

Feel:
- 7/10, quick and relaxed

Treadmill:
- 1% incline
- Reps at 14.4-14.7 km/h

Cool-down:
- 1.5 km very easy

This week:
- No leg day or Hyrox
```

The first time the plan uses strides, the item reads `- 4 strides: short accelerations to near top speed, never a sprint`.

Open `assessment.summary` with a block labelled `Verdict:` of one or two items: the verdict on the target in a line, and the one figure it turns on.
The plan view shows that block alone under the feasibility badge, and folds the rest of the summary, `estimate_reasoning` and the citations under "Why this verdict".
For example:

```text
Verdict:
- 41:00 is possible; under 42:00 is likely
- 41:00 is about 3% faster than today's estimate

Why it can work:
- ...
```

A checkpoint, such as a time trial, replaces a quality session of its week rather than adding a run, and its description says so and gives what each range of results means for the target and the second goal, one line per range.

On a track, efforts are timed by laps and a stopwatch: give every track trial and race its lap count and the target per 400 m, with no reason and no conversion for other lanes.

### Distances

A session's steps are the whole session, warm-up, strides and cool-down included, and `plan check` works its distance out from them; a detailed week's distance is its running sessions' summed.

- Give `planned_distance_m` only to a session without steps and to an outline week; `propose` refuses it on a session with steps and on a detailed week, naming the distance it worked out.
- `repeat` is how many times a step is run, with one exception: a recovery right after a work step of two or more repeats runs between the reps, so write it with the work's repeats and one fewer is run, as 6 x 800 m with a 400 m recovery is five 400 m recoveries.
- A step written by time counts its duration at the middle of its speed range, else at a speed its role implies, and strides count with the walk back between them, so a session with timed steps has an approximate distance.
- Read each session's and each week's distance off `plan check`'s output, and measure the weekly distance and "The single-run step" below against those figures, not against a sum of your own.
- Give every session with steps a description with labelled `Warm-up:`, `Main set:` and `Cool-down:` blocks for the steps it has, since `propose` reads distances only from those blocks.
- A description's `Warm-up:` and `Cool-down:` blocks quote the same distance as their steps, such as `- 2.5 km easy jog` over a 2500 m warm-up step; `propose` refuses a block whose first distance differs from its step's.
  Put that distance in the block's first item that names one, before any strides, whose own metres would be read in its place.
- A `Main set:` block writes its reps as `N x D`, such as `- 6 x 800 m at 4:15-4:20/km`, with N and D a work or strides step's `repeat` and `distance_m`, and a recovery written by distance as an item with `between`, such as `- 400 m easy jog between`, with the recovery step's `distance_m`; `propose` refuses either when it differs from the steps.

### Heart-rate targets

Heart rate steers the easy running, where overtraining happens, and checks the quality work; it does not steer work it cannot follow, since heart rate takes one to two minutes to answer a change of pace.
`propose` checks the easy and long runs' part of this, and the durations, in every session of a detailed week dated after `freshness.newest_run_local_date`, which it stamps as `data_through`: checks 17 to 19 in `plans.md`.
The quality sessions' ranges are yours to keep.

- **Easy and long runs** are run by the easy ceiling, with no pace target.
  Every step but strides carries `"heart_rate": {"high_bpm": <ceiling>}`, a range without `low_bpm`, which is a ceiling, and no step carries a `speed`, strides included.
  Write the session by distance, and give it a `planned_duration_s` estimated from the pace of the athlete's recent runs held under the ceiling: runs in `recent_runs` tagged `easy` or `steady` whose `estimated_zone_s` lies mostly in zones 1 and 2.
  Lean slower: those runs were not all run under the ceiling the whole way, and a run held under it is slower than one that drifted above it.
  The description gives the time as an estimate, such as "8 km, about 50 min", and says the time follows from the heart rate, not the other way round.
- **Tempo, threshold and repetitions of 3 minutes or more** keep their `speed` range and add a `heart_rate` range on the work step: the range of the zone the final repetitions should reach.
  That is zone 3, `zones.boundaries_bpm[1]` to `[2]`, for tempo, zone 4, `[2]` to `[3]`, for threshold, and zone 5, from the LTHR to 106% of it, for repetitions at 5 km pace or faster.
  The range is a check that the session is not harder than intended, not a target to chase: the description gives it as one line, such as "The last two reps reach 180-190; past 190 before then, run the rest at the slow end".
  A rep is read against the range by its peak heart rate, as step 5 judges it, since heart rate is still climbing when the rep ends.
- **Strides and repetitions shorter than 3 minutes** carry no heart rate, since it never settles within them.
- Warm-up and cool-down steps of a quality session carry the easy ceiling and no speed.

Every description with a ceiling gives it in one line that also says what to do past it: slow down until heart rate is back under, and on a hill, walk briefly.
For example:

```text
Run:
- 8 km easy, about 50 min
- Heart rate under 150, slow down or walk a hill if it passes

Feel:
- 3/10, conversational the whole way
```

### Load

The plan's load is Banister's TRIMP, the heart-rate training impulse `recompute` computes for every run and every HIIT session; `docs/reference/math/threshold-and-load.md` has how.
The measured `load` and `weekly[*].trimp` include HIIT sessions, which is how the watch records a Hyrox race, and `other_sports[*].trimp` gives each one's share; every other sport adds nothing.
A plan prices its running sessions only, so a week holding a HIIT session reads above its planned TRIMP by that session's: say so when you judge the week, and do not count the excess as running done over plan.
A week's planned TRIMP is `sum(planned_zone_minutes[i] * trimp_per_minute[i])` over zones 1 to 5, with `zones.trimp_per_minute`, which `propose` stamps on the version; cite it as `/zones/trimp_per_minute`.

- Give every week that has not ended `planned_zone_minutes`, outline weeks included.
- In a detailed week, split each running session's `planned_duration_s` across the zones its steps aim for: easy and long running, warm-ups and cool-downs in zones 1 and 2, in the proportion the recent runs under the ceiling show, recoveries in zones 1 and 2, and each work step in the zone of its heart-rate range, or for short repetitions the zone their pace reaches.
  The week's five numbers then add up to its running sessions' durations, in minutes; `propose` refuses more than 10% apart in a week with no past session.
  A week with past sessions counts them at the minutes they were planned to take.
  A past session from a version written before durations existed has none; estimate it the way you would plan it, or leave the week's total as your best figure, since check 19 skips a week that holds a past session.
- In an outline week, split its expected running time the same way, by the sessions its phase would hold.
- Start from the load the athlete is used to.
  `load[*].ctl`, fitness, is the 42-day exponential mean of the daily TRIMP, and settles near a seventh of a steady weekly TRIMP, so seven times the last entry's `ctl` is the weekly TRIMP the athlete's fitness is built on.
  Cite it as `/load/<last index>/ctl`, and set it beside `weekly[*].trimp` for the recent weeks.
  `atl`, fatigue, is the 7-day mean, and `form` is `ctl - atl`; at a few runs a week both zigzag from day to day, so read them over the last week rather than on one day.
  The series runs through `generated_for`: the days after `freshness.load_measured_through` are `decayed`, assuming no training, so when the last entry is decayed say that its fatigue is understated if a run since then has not been loaded.
- Raise planned weekly TRIMP gradually, by about 10% a week at most, with a recovery week about a quarter lower every third or fourth week and the taper falling into the race.
  Give any week that rises faster, or falls without being a recovery week or the taper, a reason in its `focus`.
  TRIMP counts intensity as well as time, so a week that keeps its distance and adds a threshold session rises too.
- A zone with planned minutes and a null `trimp_per_minute`, which no run reached in the 84 days, leaves the week without a planned TRIMP; judge that week's rise by its minutes, and say so at the hand-over.
- Watch distance separately: TRIMP measures the heart, distance the legs, and a heart that has grown fitter can absorb a jump in distance that tendons cannot.
  The single-run step below comes first; the weekly distance is the secondary check.
  `load[*].distance_7d_m` is the running distance over the 7 days ending each day.
  When a week raises its planned distance above the recent level, cite the last entry's `distance_7d_m` and keep the rise to about 10% a week, whatever the TRIMP says, unless the week's `focus` gives a reason.
  The weekly 10% rule has weak evidence behind it: a randomised trial of novices found the same injury rate under it as without it (Buist et al., 2008).

### The single-run step

Compare every running session you plan, and every run you judge in a revision, with the longest run of the 30 days before it.
A prospective cohort of 5205 runners (Frandsen et al., 2025) found overuse injury rates higher after a single run more than 10% longer than the longest run of the previous 30 days, and no relationship for week-to-week change in volume.
It is an observational association from mostly recreational runners, not a proven cause, so it steers the plan rather than forbidding anything; `docs/reference/math/single-run-spike.md` has the figures and their limits.

- For a stored run, `recent_runs[*].longest_prior_30d_m` is the longest run of the 30 days before it and `recent_runs[*].longest_prior_30d_ratio` its own distance over that, both from the canonical distance, so a treadmill run counts at its session total.
  `longest_prior_30d_m` is 0 when the 30 days held no run, with a null ratio, and null when the store's history does not reach back that far.
- For a planned session, the longest run of the 30 days before its date is the longest of the `recent_runs[*].distance_m` dated in those 30 days and the distances `plan check` prints for the sessions before it in the same window.
  `recent_runs` covers 84 days, so it holds every run that window can reach until the plan is 54 days past `generated_for`, and the plan's own sessions cover the rest.
- Keep each planned session's distance at most about 10% above that longest run.
  This bounds the long run most of all: the long run of each week is measured against the longest run of the 30 days before it, recovery weeks included, so a cutback week's shorter long run does not reset the base.
- When a session steps further, give the reason in its week's `focus`, not in the description, such as a race, or a return to a distance the athlete ran comfortably before a short break, and cite the longest recent run it is measured against as `/recent_runs/<index>/distance_m`.
  The race itself is exempt: its distance is set by the goal.
- After 30 days without a run, `longest_prior_30d_m` is 0 and every run is a step up from nothing: rebuild from short runs and say so in the weeks' `focus`.
- In a revision, read each judged run's `longest_prior_30d_ratio`.
  When it is above 1.10, the outcome's note says so as a fact, such as "14% longer than any run in the previous 30 days", and the sessions still to come are measured against the new longest run.

### Fitness, fatigue and form

`plan check` and `plan propose` run the planned TRIMP through the same recursion as the measured `ctl` and `atl`, from the last measured `load` day, `freshness.load_measured_through`, to the race, and print the result; `docs/reference/math/plan-projection.md` has how.
They print `Expected from <day> to race morning: fitness 40.0 -> 41.2, fatigue 52.5 -> 35.0, form -12.5 -> +6.2`, and after each week's TRIMP its expected means, `week means fitness 41, fatigue 44, form -3`.
Read both before proposing, and change the draft until they hold:

- **The build raises fitness.** Across the build weeks the fitness means rise, and a recovery week dips them only a little.
  Fitness flat or falling through a build means the planned TRIMP sits at or below seven times the current `ctl`; raise it within the 10% rule above, or give the reason in the weeks' `focus`.
- **Form is positive on race morning.** The taper turns fatigue into form: race-morning form below zero means the athlete starts the race still carrying training, so make the taper longer or cut more of its volume.
  The taper literature (Mujika and Padilla, 2003) puts an effective taper at 8 to 14 days, volume cut by about 40 to 60%, with the intensity and the number of sessions kept; a 5 km or 10 km needs the short end, a marathon the long end.
- **The taper keeps most of the fitness.** Race-morning fitness is within about a tenth of the highest weekly mean before the taper; a taper that costs more is longer or deeper than the race needs.
- **Form is not a target in numbers.** TRIMP's scale is not the TSS scale that published form targets are quoted in, so read the sign of race-morning form and how much fitness the taper gives up, not a number from elsewhere.

When it prints `No expected fitness and fatigue: <reason>`, fix the draft if the reason names a week without a planned TRIMP; for any other reason say at the hand-over that the plan has no projection, and why.
A goal queued behind another prints `Before this plan's first week it runs the plan of <goal>`: the projection runs that goal's plan until this one starts, so check it names the goal the athlete will run first.
Quote the race-morning form and fitness in `estimate_reasoning` or the taper week's `focus` when they shaped the taper; the figures are not in the context, so there is nothing to cite.

Every detailed week that has not ended carries a `load_note`: one or two sentences, to the athlete, on how to run the week given its load, which opens the week's PDF beside the start and end figures.
`plan check` prints each week's `Fitness 40.0 -> 41.2, fatigue 52.5 -> 35.0, form -12.5 -> +6.2 over the week`, even while it lists problems such as a missing note; write the note from that line and the week's sessions.
Say what the numbers mean for the runs: which sessions carry the week and which to hold back on so they land, what to do when fatigue shows, and in the taper why the volume falls.
Do not restate the numbers, which the PDF prints beside it; `propose` refuses a detailed week without one (check 20).

### Long runs and decoupling

Long runs progress on a schedule, and decoupling is a brake on it, not a gate.

- Lengthen the long run by about 1-2 km every one to two weeks, with the recovery weeks' cutbacks, toward the longest run the race needs, keeping each long run within about 10% of the longest run of the 30 days before it, as "The single-run step" says.
  For a marathon that is 30-32 km, 3 to 5 weeks before the race.
- A long run that is part marathon pace or a progression has a pace target, which check 17 refuses on a session of kind `long`.
  Write it as kind `tempo`, titled as the week's long run, such as "Long run with 8 km at marathon pace", with the easy part under the ceiling and the marathon-pace block carrying its `speed` and a `heart_rate` range.
  It counts as the week's long run.

Aerobic decoupling is how much heart rate drifts up against pace from a run's first half to its second.
Under 5% is the conventional mark of durability over the distance, and 5-10% is common in a build.
It is read only on long aerobic runs, which the trends mark, and only from those that mostly stayed under the ceiling, since a run spent in zones 3 to 5 drifts for that reason alone:

- `trends.items[*].is_aerobic_long_run` marks the runs it is defined on, and `trends.items[*].decoupling_smoothed_pct` is the trailing mean over them, the trend to read.
- Of those runs, count only the ones whose `estimated_zone_s` in `recent_runs`, matched by `activity_id`, lies mostly in zones 1 and 2.
- A single long run's figure swings by several points with heat, hills and fuelling, so one high value is no signal.

The brake applies only to a step beyond the longest recent long run, and holds the distance for one week, when the last two such long runs both exceed about 10% or the smoothed series rises clearly.
With fewer than two such runs, read the smoothed series alone.
Quote the smoothed figure in the week's `focus` or a change's reason, and cite it in `assessment.citations` as `/trends/items/<index>/decoupling_smoothed_pct`.
Then give the way forward: repeat the distance once at a lower effort, under the ceiling the whole way, and then take a smaller step.
The description says only the repeat; the heat, hills and fuelling of the runs that drifted go in the week's `focus`.

### The VO2max outlook

Every week that has not ended carries `expected_vdot` and `expected_garmin_vo2max`, the values you expect at the end of that week, and the race week's at the race; the second only when there is a Garmin value to start from.

- `expected_vdot` is the value you expect the best-efforts prediction series to have at the end of the week, the series the Trends view draws as its solid line.
  It starts at `fitness_now.best_efforts_vdot`, cited as `/fitness_now/best_efforts_vdot`, whether or not `estimate_s` is null.
  `propose` refuses a draft whose first week that has not ended sits more than `EXPECTED_VDOT_START_TOLERANCE` (1.9 VDOT units) from it (check 21), so the dotted line begins where the solid one ends.
  When `fitness_now.best_efforts_vdot` is null, start from the VDOT of `assessment.estimate_s`, which `propose` stamps as `provenance.estimate_vdot`, and say so.
  Compute that VDOT with the same function: `uv run python -c "from activity_analysis.analysis.fitness import vdot; print(vdot(<goal distance_m>, <estimate_s>))"`.
  Each day's raw value is the mean VDOT of the three best runs in the 90 days up to it, and the series averages that value over the 42 days up to the day, so it trails the fitness the training builds.
  With a run every second day, a rise held from one day is half in after 22 days and all in after 45, and a steady rise shows about 23 days late.
  A fall shows nothing for 84 days, while the old best runs stay in the 90 days, and is all in after 129.
  One breakthrough run among unchanged ones lifts the series by a third of its step, after 41 days; it takes three runs at a new level to reach it.
  `docs/reference/math/predictions.md`, "The lag", has the measurement.
  The race week's `expected_vdot` is the series value expected on race day, which trails race-day fitness by that lag.
  The `likely`, `possible` or `unlikely` verdict rests on your race-day estimate, `assessment.estimate_s` against the target, not on where the curve ends.
  Let the curve trail accordingly: it keeps rising through a taper.
  It is not `fitness_now.vdot`, which is one run's VDOT, easy runs included, and reads far below race fitness.
- `expected_garmin_vo2max` starts at `fitness_now.garmin_vo2max`, cited as `/fitness_now/garmin_vo2max`.
  When that is null, as on a store without Garmin's VO2max, leave `expected_garmin_vo2max` out: there is nothing to start from, and `propose` does not ask for it.
  The value is unrounded, so write each week's `expected_garmin_vo2max` to one decimal.
  The watch shows it as a whole number that moves slowly, a point or two over a block of training, so expect little change.
- Neither curve is a straight line: each flattens in base weeks and recovery weeks and rises through the quality blocks.
  Through the taper they differ: `expected_vdot` keeps rising, because the efforts of the block before it are still entering the 42-day mean, while `expected_garmin_vo2max` holds.
  Say in `estimate_reasoning` why the curves have the shape they have.
- With `estimate_s` null, `expected_vdot` still starts at `fitness_now.best_efforts_vdot`; say so, and reset the curve from the time trial's result in the revision after it.

Before proposing, read every description back: split any line that holds more than one instruction, and cut any line that is a drill, a reason or a lane conversion.

## 7. Propose

Run `uv run activity-analysis plan check data/plan-draft.json` first.
It runs every check `propose` runs and prints what `propose` would, storing nothing, so a fix costs no version number: every `propose` takes the next one and withdraws the version pending before it.
It prints the plan and its expected load even when the draft fails a check, then lists one sentence per problem and exits 1; fix each one and check again.
When it passes and its output holds up against "Load" and "Fitness, fatigue and form" above, run `uv run activity-analysis plan propose data/plan-draft.json`.
On success it prints the plan back in paces and local dates; check every pace against the one you meant.
It also prints each week's planned TRIMP with its change from the week before, such as `TRIMP 512 (+8%)`, and each step steered by heart rate alone with its zone, such as `up to 150 bpm (Z2)`; a step with a pace prints the pace only.
Check every rise against "Load" above, the expected fitness and form against "Fitness, fatigue and form", and every ceiling against the zone you meant, and fix the draft before handing it over.
The first week prints no change, so check it against seven times the last `ctl` yourself.

`propose` builds the context again and resolves your pointers in that copy.
An ingest or a change of date between `plan context` and `propose` can move what a pointer names, so after either, run `plan context` again and check your pointers.

## 8. Hand over

Tell the athlete to open the Plan view at `/plan` in the app, or at `/plan/<goal_id>` for a new goal's proposal while another goal is active, since `/plan` opens the active goal, and summarise the plan or the changes, with the form and fitness it expects on race morning.
When step 1 says the LTHR is due, give the athlete its value and the watch instructions here, before the verdict.
`serve` serves the frontend from `web/dist`, which a checkout builds by hand, so tell them to run `cd web && npm run build` first and then `uv run activity-analysis serve`.
A `web/dist` built before the Plan view existed has no `/plan`.
Alternatively, `cd web && npm run dev` beside `uv run activity-analysis serve` serves the current frontend at `http://localhost:5173/plan` without a build.
Wait for their verdict, then run `uv run activity-analysis plan accept <goal_id>` or `uv run activity-analysis plan reject <goal_id>`.
Do not accept a version without their word.
