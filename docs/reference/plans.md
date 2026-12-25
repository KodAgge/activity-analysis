# Training plans

A plan toward a race goal, written and revised by Claude from the store's history and drawn by the Plan view.
The code gathers the facts Claude plans from, checks the plan's shape, holds it to a set of graded training rules, and stores its versions.

Claude writes plans in one of two places, from one coaching text, `src/activity_analysis/plan/coaching.md`:

- **Claude Code**, from a checkout, through the `training-plan` skill in `.claude/skills/training-plan/SKILL.md`, which runs the `plan`, `log` and `pull` commands.
  The skill is not in the wheel.
- **The app's planning chat**, a panel on the Plan view when the server runs with `serve --planner`, where the server calls the Claude API itself; see "The planning chat" below.
  It ships in the wheel, coaching text included.

The coaching text names its steps as operations, such as `get_context` and `propose_draft`, which are the chat's tool names; the skill maps each to its command.

## The flow

1. **Fresh runs in.** A revision is only as current as the store; see "Fresh runs" below.
2. **`/training-plan` in Claude Code, or Plan with Claude in the app.** Claude reads the context and starts a new goal, revises the active one, or closes one whose race has passed.
3. **A new goal.** Claude interviews the athlete one question at a time: distance, target time, race date, surface, runs a week, which days, track access, injuries and other sports.
   Injuries and niggles go in the athlete log, below.
4. **A revision.** Claude first asks about niggles and how each run since the last revision felt, of the runs the athlete has not rated in the app, logs the answers, see "The athlete log" below, then judges every past session against the runs around its day, records each as an outcome, and changes what the evidence supports, with a reason per change.
5. **Check and propose.** Claude writes a draft, runs `plan check` to see what `propose` would print, including the fitness, fatigue and form the plan is expected to reach, revises the draft until it holds, and runs `plan propose`, which checks it and stores it as the goal's proposed version.
6. **Accept or reject.** The athlete decides after looking at the proposal in the Plan view: in Claude Code, Claude runs `plan accept` or `plan reject` on their word; in the app, the athlete presses Accept or Reject on the proposal, and the chat has no tool to do either.

## The files

Plans live under `Paths.plans_dir`, `<root>/data/plans/`, which the `data/*` rule keeps out of git.
`recompute` never reads or writes it, and the HTTP server writes to it only under `serve --planner`, through the chat's `propose_draft` and the Accept and Reject routes.

```
data/plans/<goal_id>/index.json            the goal's status and each version's status
data/plans/<goal_id>/v001.json             a version: the draft plus the provenance propose stamped
data/plans/<goal_id>/v001.context.json     the context propose built, which the version's citations point into
```

A version file is written once and never rewritten; every status change is a rewrite of `index.json`.
Each write goes to a `.tmp` file beside its target and is renamed into place, and `propose` writes the index last, so a crash leaves at worst orphan version or context files that the index does not list.

**Version statuses** are `proposed`, `accepted`, `superseded`, `rejected` and `withdrawn`.
A goal has at most one `proposed` version: proposing again marks the pending one `withdrawn` and takes the next number.
Accepting marks the previous `accepted` version `superseded`.
Accepting a new goal's first version archives the active goal and marks that goal's `proposed` version, if it has one, `withdrawn`, since an archived goal takes no verdict.

**Goal statuses** are `proposed`, `active`, `archived` and `closed`.

| Event | Goal status |
| --- | --- |
| first `propose` of a new goal id | `proposed`, with v1 `proposed` |
| first `accept` of the goal | `active`; any other `active` goal becomes `archived` |
| `reject` of a version | unchanged; a goal whose v1 is rejected stays `proposed` |
| `accept` of a version with `result` set | `closed` |

At most one goal is active.
`accept` writes the accepted goal's index before it archives the others, so a crash between the two leaves two goals active, of which the store reads the newest as the active one, rather than none.
An `archived` or `closed` goal takes no new versions: `propose` refuses it, so another attempt at the same race takes a new goal id.
`accept` and `reject` refuse it too.
`index.json`'s `goal_id` matches the goal id pattern and names its own directory; an index naming another goal is refused as unreadable, naming the file.

## The schema

The pydantic models in `src/activity_analysis/plan/models.py` are the single definition: the CLI validates drafts against them, the API serves them, and `web/src/api/schema.d.ts` is generated from the API's OpenAPI document.
`uv run activity-analysis plan schema` prints `PlanDraft`'s JSON Schema, which is what Claude writes to.

Everything is SI with the unit in the field name: `distance_m`, `target_time_s`, `low_mps`, `high_bpm`.
No pace is stored; `plan propose` and `plan show` print paces derived from the speeds.
Every date is the athlete's local calendar date, since a session is planned for a day the athlete lives through.

A draft holds:

- `goal`: `goal_id`, `distance_m`, `target_time_s`, `race_date`, `surface` (`track`, `road`, `trail` or `other`) and an optional `note`.
- `constraints`: `runs_per_week`, required, 1 to 14; optional `run_days`, `track_days` and `notes`.
- `assessment`: `summary`, `estimate_s`, `estimate_reasoning`, `verdict` (`likely`, `possible` or `unlikely`) and `citations`, each a `label` and a JSON Pointer into the context.
  `rules` names the training rules the plan rests on, by id; see "The training rules" below.
  `estimate_s` is null when no recent effort supports an estimate; check 11 below then requires a time trial.
- `weeks`: each with `start_date`, `phase`, `focus`, `detailed`, `sessions` and, on an outline week only, `planned_distance_m`, and three optional outlook fields: `planned_zone_minutes`, exactly five non-negative minutes in heart-rate zones 1 to 5, `expected_vdot` and `expected_garmin_vo2max`, both positive.
  `expected_vdot` is the value the best-efforts prediction series is expected to have at the end of the week, not Claude's race estimate: it starts at the series' value at `data_through` and trails the training: a held rise is all in after 45 days and a steady rise shows about 23 days late, as `docs/reference/math/predictions.md`, "The lag", measures.
  Versions stored before 2026-11-16 started it from `estimate_vdot` and keep that curve.
  A week may also carry `load_note`, one or two sentences on how to run the week given its expected fitness and fatigue, which the week PDF and the copied week print; check 20 requires it on a detailed week that has not ended.
  The week's planned TRIMP is `sum(minutes[i] * trimp_per_minute[i])`, `planned_trimp` in `models.py`, with the athlete's TRIMP per minute in each zone that `propose` stamps on the version as `provenance.trimp_per_minute`.
  It is null when a zone with planned minutes has no factor, and a version without the stamp has no planned TRIMP.
  The text render prints it as `TRIMP 512 (+8%)` after the week line, and the Plan view mirrors it.
  An outline week also states `long_run_m`, the length of its longest run, and `hard_sessions`, how many it holds, since it has no sessions to read them from; a detailed week leaves both out.
  `rules` names the training rules that shape the week.
- Sessions: `id`, `date`, `kind`, `title`, `description`, optional `planned_duration_s`, `steps`, and `planned_distance_m` on a session without steps only.
  `rules` names the training rules behind a session.
  `stop_rule`, optional, says when to cut the session short because of an injury or niggle: at most 200 characters (`MAX_STOP_RULE_LENGTH`), and refused when blank.
  The Plan view shows it with the session without a tap, and the session's dialog, the PDFs, the copied week, `plan show` and the phone's file carry it too.
  A session without one shows nothing, versions stored before the field included, and nothing reads a rule out of the `description`.
  A detailed week's and a session with steps' distances are worked out, as "Distances" below says.
  A `description`, `assessment.summary`, `assessment.estimate_reasoning` and a change's `reason` may be written as labelled blocks: a line ending in `:` on its own is a label, lines starting `- ` are its items, and a blank line ends a block; the plan view sets them out as headed lists, and one line reads as one paragraph.
  The kinds are `easy`, `long`, `intervals`, `tempo`, `threshold`, `strides`, `time_trial`, `race`, `rest` and `cross_training`; every kind but the last two is a running session.
- Steps: `role` (`warmup`, `work`, `recovery`, `cooldown` or `strides`), `repeat`, exactly one of `distance_m` and `duration_s`, an optional `speed` range in m/s or `heart_rate` range in bpm, and a `note`.
  A `heart_rate` range may leave out `low_bpm`, which makes it a ceiling, printed as `up to 161 bpm (Z2)`; the zone is that of the range's top, and is printed only when the version carries zone boundaries.
  Strides are their own role rather than `work`, so the intensity mix, the key sessions' paces and a time trial's distance never read a few 20 s pickups as the session's quality; the recoveries between them are not written as steps.
  A session's steps are the whole session, warm-up and cool-down included, and `repeat` is how many times a step is run, except a recovery that follows a work step of two or more repeats with the same repeats or one fewer: that recovery runs between the reps, so one fewer than the reps is run whichever way it is written.
- `changes`, on a revision: `title`, `reason`, `session_ids` and `goal_change`.
- `outcomes`, on a revision: `session_id`, `verdict` (`done`, `partial`, `missed`, `moved` or `replaced`), `activity_ids` and a `note`.
- `checkpoints`: `session_id`, `description`, an optional `target_time_s`, and an optional `result_time_s`, the time the checkpoint was run in at the distance its target is for, which Claude records at the revision after its session.
- `rule_exceptions`: each training rule the plan breaks, as `rule`, `week_start`, the Monday of the week that breaks it or null for a rule on the whole plan, and `reason`, which the athlete reads and which may not be blank.
- `result`, on the version that closes a goal: `time_s`, `achieved` and a `note`.

Goal and session ids match `^[a-z0-9][a-z0-9-]{0,99}$`, at most 100 characters, so an id always makes a valid file name.
The goal ids `rules` and `method` are refused, since `GET /api/plans/rules` and the app's `/plan/method` are other routes.
Every distance, duration, speed, heart rate and time is positive, except a week's `planned_distance_m`, which may be 0.
Every model forbids fields it does not declare, so a misspelt field is refused rather than dropped.

A stored version adds `provenance`, which `propose` fills and Claude never writes:

- `number`, and `revises`, the number of the accepted version it was checked against, or null.
- `created_at`, in UTC.
- `data_through`, the newest run's local date on or before the day it was proposed, from the context's `freshness`.
- `snapshot`, one row per distance and model of the context's `predictions.items`, which the trajectory chart draws across versions.
- `lthr_bpm`, `zone_boundaries_bpm`, the four upper edges of zones 1 to 4, and `trimp_per_minute`, the five values the week's planned TRIMP multiplies by, from the context's `zones` key, and `target_vdot` and `estimate_vdot`, the VDOT of the goal's target time and of `assessment.estimate_s`.
  All five are null when their source is missing, and null on every version stored before they existed.
- `expected_load`, what the planned load is expected to do to fitness, fatigue and form, from the context's last measured `load` day, `freshness.load_measured_through`, through the race: `start`, that day's measured `ctl`, `atl` and `form`, or the day before's when that day is `generated_for` and holds other cardio but no run; `race_morning`, the values at the end of the day before the race; `weeks`, the weekly means as `training_load_weekly` holds them, from the week holding the day after `start` through the race week, each with `start`, the values at the end of the Sunday before it, and `end`, at the end of its Sunday or, in the race week, race morning; and `bridged_from`, the goals whose plans supplied the planned load between `start` and this plan's first week.
  Null when it cannot be projected, and on every version stored before it existed; `propose` and `check` print why.
  `docs/reference/math/plan-projection.md` derives it.
- `rules_version`, the version of the training rules the plan was checked against, null on a version stored before they existed.

Every field the rules added has a default, so a version stored before them still loads, prints and is served, with no rules named; it is not checked again.

## The training rules

`src/activity_analysis/plan/rules.json` holds every rule a plan follows and every source behind them, and is the one place a rule's numbers are written.
The checks below read them from it, and `GET /api/plans/rules` serves it.
The coaching text, `coaching.md`, does not read it: it repeats the numbers by hand, a copy `tests/test_plan_rules.py` keeps equal to the file, and that test also fails when the text names a rule or study the file does not hold.
Numbers that are not in a rule's `values`, session prescriptions such as how long a repetition is and what a study measured, stay the text's own and are not compared.
Claude names rules by id and never writes a source, so a plan cannot cite a study nobody read.

A rule has:

- `id`, `title`, `text`, in plain words for the athlete, and `limits`, what the evidence does not show.
  `{name}` in either is filled in from `values` when the file is loaded.
- `grade`: `strong`, `moderate`, `weak`, `conflicting`, `expert-practice` or `judgement`.
  Only a `judgement` may have no source.
- `distances`: all four, or the one a per-distance rule such as `taper-10k` is for.
- `enforcement`: `reason`, a breach needs an entry in `rule_exceptions`; `refuse`, the verdict alone, which takes none; or `guidance`, which code cannot check.
- `sources`, ids in the same file, empty when none was found.
- `values`, its numbers, with the unit in the name.

A source has its citation, its link, `studied`, who the study was on, and `read`: `full`, `parts`, `abstract` or `listing`, how much of it was read when the rules were written.
`note` says when a source is second-hand; the coaching books were not opened, so what is credited to them comes from the excerpts and summaries linked.

A goal takes the per-distance rules of whichever of 5 km, 10 km, half marathon and marathon is nearest by ratio, so a 15 km race takes the half marathon's.
A goal under 3.5 km or over 59.7 km is too far from any of them and takes only the shared rules.

**To change a rule**, edit `rules.json`, raise its `version`, and add the new version's hash to `PINNED` in `tests/test_plan_rules.py`, then change the coaching text where the tests say it disagrees.
A new source needs its `read` set to what was read of it.

## What `propose` checks

The schema refuses a malformed file.
`check_draft` in `src/activity_analysis/plan/validate.py` then refuses a well-formed plan that contradicts itself, the athlete's constraints or the history it revises, with one sentence per problem:

1. Every week starts on a Monday, seven days after the week before it.
2. The race date falls inside the last week.
   A plan with no weeks is refused.
3. Every session is dated inside its week, and no two sessions share an id.
4. A detailed week has at least one session, and an outline week has none.
5. The race week is detailed, and a session of kind `race` is dated on the race date.
6. No week holds more running sessions than `constraints.runs_per_week`.
7. Every citation's pointer resolves in the context `propose` built.
8. Against the accepted version, every session dated on or before `data_through` is unchanged: not edited, added or removed.
   Past sessions are frozen, and a revision adds outcomes for them instead.
9. Every outcome names a session in the draft dated on or before `data_through`.
10. Against the accepted version, the goal id is the same, and a goal that differs in any field needs `changes[0].goal_change` set.
11. With `estimate_s` null, the draft holds a `time_trial` session dated within two weeks of the version's start, from that start to 13 days after it, and a checkpoint naming it.
   The start is the first week's start, or in a revision of an accepted version, with `data_through`, the day after it when that is later: two weeks after the newest stored run, so a trial on or before that run's date, missed or frozen, does not count.
   A closing version, one with a `result`, schedules nothing and is exempt, and so is a draft whose race date falls inside the window, since the race itself gives the time and a trial would cost the taper.
12. Every checkpoint's `session_id` names a session in the draft, and every id in a change's `session_ids` names a session in the draft or one the accepted version had and the draft removes.
13. Against the accepted version, every outcome it had is in the draft unchanged: earlier outcomes are kept.
14. Against the accepted version, every week that has ended, meaning its start date plus 6 days is on or before `data_through`, keeps its `phase`, `focus` and `planned_distance_m`, and no such week is added or removed: past weeks are frozen, as their sessions are by check 8.
15. A `result` needs `data_through` on or after the race date.
16. Every week that has not ended, meaning its start date plus 6 days is after `data_through` (every week when it is null), has `planned_zone_minutes` and `expected_vdot`, and `expected_garmin_vo2max` when the context's `fitness_now.garmin_vo2max` is not null.
    A store without Garmin's VO2max, such as a Strava-only one, has no value for that curve to start from.
    Ended weeks are exempt, since check 14 freezes them.
17. In such a week, if it is detailed, in every session dated after `data_through`, every step of an `easy` or `long` session whose role is not `strides` has a `heart_rate`, and no step of one has a `speed`.
18. In such a detailed week, every running session dated after `data_through` has `planned_duration_s`.
19. In such a detailed week that holds no session dated on or before `data_through`, `sum(planned_zone_minutes)` is within 10% (`ZONE_MINUTES_TOLERANCE`) of the running sessions' `planned_duration_s` summed, in minutes.
    Checks 17 to 19 skip sessions check 8 has frozen, and 19 skips a week holding one, whose total cannot be checked against durations nobody can change.
20. In such a detailed week, `load_note` is set and not blank.
21. The first such week's `expected_vdot` is within `EXPECTED_VDOT_START_TOLERANCE` (1.9 VDOT units) of the context's `fitness_now.best_efforts_vdot`, the prediction series' value at `data_through`.
    The tolerance is the largest 7 day change of that value over a year of the real store, measured 2026-11-16, which is how far the series can move before the week ends.
    The check is skipped when the context holds no series value.
22. A detailed week states no `planned_distance_m`, and an outline week states one.
23. A running session with steps states no `planned_distance_m`, and a running session without steps states one.
    Both refusals name the distance worked out and the one stated, such as `session w1-intervals has steps, which add up to 11.38 km, so its distance is theirs; leave out planned_distance_m (10 km)`.
24. A description block labelled `Warm-up:` or `Cool-down:` quotes, as the first distance in its items, the distance of the session's warm-up or cool-down steps, when those steps are written by distance.
    In a block labelled `Main set:`, each `N x D m` or `N x D km` figure, `×` included, is the repeat and distance of a work or strides step, and the last distance before `between` in an item, such as `- 400 m easy jog between`, is a recovery step's, a pace such as `5 km race pace` left out, each checked only against steps written by distance.
    The label is matched in any case, with a hyphen, a space or nothing between its words.
    Free prose and blocks under any other label are not read, so `Warm up with 2 km easy` or a `Before the reps:` block can still contradict the steps.
    Checks 22 to 24 skip what checks 8 and 14 freeze, sessions dated and weeks ended on or before `data_through` in a revision, since a version stored before them may state a distance its steps contradict.
    A closing version, one with a `result`, is exempt from checks 16 to 24.
25. A checkpoint's `result_time_s` is set only when its session is dated on or before `data_through`, and, against the accepted version, every checkpoint result it had is in the draft unchanged: earlier results are kept, as outcomes are by check 13.
26. A checkpoint whose outcome is `done` has a `result_time_s`.
    Without it the Plan view's Key sessions card shows `run, no time` until a later revision records one.
    An outcome of `partial`, `missed`, `moved` or `replaced` is exempt, since the checkpoint was not run at its distance, and so is a checkpoint that is the race itself, a `race` session on the race date, whose time is the `result`, as the card reads it.
    A closing version is not exempt: it records every trial's time as well as the race's.
    The check reads the draft alone, so a version accepted before `result_time_s` existed, 2026-12-05, which judged a checkpoint done without one, is refused at its next revision until the draft records the time; the context's `plan.checkpoints_without_result` lists such checkpoints.

Checks 8, 10, 13, 14 and the second half of 25 compare against the goal's `accepted` version, and check 11's window and check 12's allowance for a removed session depend on it, so they do not apply to a goal never accepted, and a pending version is never the reference.

`check_rules` in `src/activity_analysis/plan/rule_checks.py` then holds the plan to the training rules.
Checks 28 to 38 pass when `rule_exceptions` gives a reason for that rule and that week, or with `week_start` null for the plan-wide ones: 28, the plan's share in 33, a longest run that is too short or at the wrong time in 36, and 38.
A distance may pass its limit by 0.5 km and a percentage by 2 points, the registry's `rounding`, except the 4% of `improvement`, which takes none.

27. The verdict is no more hopeful than `verdict` gives, from the goal, the race week's `expected_vdot` and the prediction band. No exception is taken.
28. `improvement`: the race week's `expected_vdot` is at most 4% faster in time at the goal distance than the series today.
29. `single-run`: no run but the goal race is more than 10% longer than the longest of the 30 days before it, stored or planned. With no run in those 30 days, the first run back needs a reason whatever its length.
30. `week-distance`: no week is more than 10% above the highest of the four before it. A rise above 30% is remarked on too. After four weeks without running, the first week back needs a reason.
31. `week-load`: the same for planned TRIMP against the TRIMP of the runs alone, the first week back included, so other cardio does not raise what the plan may hold. Skipped without heart-rate zones to price it.
32. `recovery-week`: at most three weeks in a row without one at least 15% below the highest of the four before it. A week without running starts the count again.
33. `easy-share`: at least 80% of the plan's minutes without the race are in zones 1 and 2, and 75% of any week without a race, 70% for a marathon. The plan's share is summed over the weeks that have not ended, and the race week's minutes leave out the runs after the race.
34. `hard-sessions`: at most one on up to three runs and two on four or more, the goal race not counted. A long run with race pace in it, a `tempo`, is one of them.
35. `long-run-share`: the longest run is at most 50% of a week of three or four runs, 40% of five and 30% of six or more, and 55% in a marathon's biggest weeks. Weeks with a race or under three runs are skipped.
36. `long-run-half`, at least 18 km on or after the plan's first day, and `long-run-marathon`, 28 to 32 km or 3 h 15 min, 3 to 5 weeks before the race to the nearest week, which is 18 to 38 days. An outline week's long run counts on its Sunday. A plan that starts too late for it is remarked on instead.
37. `taper-<distance>`: the running of the race week before the race, or of the seven days before a race on Monday to Thursday, is 40 to 75% below the biggest, and a marathon's last weeks each fall.
38. `checkpoint-<distance>`: a plan over 8 weeks has a checkpoint with a target time besides the race.
39. Every rule id and every exception names a rule in the registry that covers the goal's distance, and an exception a week of the plan.
40. The assessment, every week not yet ended, and every long or hard session after `data_through` name at least one rule, and an outline week not yet ended states `long_run_m`, no longer than the week, and `hard_sessions`.
41. Against the accepted version, a week that has ended keeps its exceptions, and none is added for it.

Checks 27 to 41 skip weeks that have ended, which nobody can change, though later weeks are measured against what was run in them.
Here a week has ended once its Sunday is before the context's `generated_for`, or on or before `data_through`, so sessions planned for days that passed without a run count as nothing.
In a week under way, checks 34 and 35 leave out a session whose day is over and that was not run: its outcome is `missed`, or it has no outcome and no run on its day, nor a day either side on a day without a session.
A session whose outcome is `replaced` counts as a run in both and not as a hard session in check 34.
Check 35 reads the longest run and the week's distance from what was run and what is left.
Checks 39 to 41 keep to `data_through`, as checks 8 and 14 do, since they are about what a revision may change.
A closing version is exempt from all of them but 39.
`check` and `propose` also print remarks that refuse nothing: the verdict the rules give and its figures, a run, a week or a week's load with nothing known to measure it against, because the store holds no history that far back or no load for it, and an exception that matches no breach.
`docs/reference/math/plan-rules.md` derives the checks.

## Distances

A session with steps goes as far as its steps add up to, `session_distance_m` in `src/activity_analysis/plan/distance.py`, and a detailed week as far as its running sessions, `week_distance_m`.
Only a session without steps and an outline week state their own `planned_distance_m`, and checks 22 and 23 refuse a draft that states one anywhere else, so a stated distance cannot drift from the steps it describes.
`plan check`, `propose` and `show` print the worked-out distances, the weekly planned distance and the Plan view's calendar, session detail, copied week, weekly distance and intensity mix all read them, and `web/src/components/plan/planDistance.ts` mirrors the rule.
`web/src/components/plan/distanceContract.json` holds both sides to the same answers: `tests/test_plan_distance.py` and `planDistance.test.ts` each assert every case in it, so a change to one side fails until the other follows.

A step is counted as the workout profile draws it, at the constants `sessionProfileMath.ts` names:

- A step written by distance counts its distance times the times it is run.
- A step written by duration counts its duration at the middle of its speed range, or without one at its role's speed: 2.7 m/s for a warm-up, a cool-down and the work of an easy, long or strides run, 0.85 of that for a recovery, and 1.2 times it for the work of any other session.
- A stride runs at its top speed, 1.15 times the session's fastest work speed and at least 4.5 m/s, and covers 0.75 of what its duration at that speed would, since it builds up to the speed and eases off.
  A strides step adds the walk back between each two strides, 45 s at the recovery speed, which the plan does not write as a step.
  The profile draws that walk slower where the session's own paces are slower (`docs/reference/frontend.md`); the distance does not follow it.
- A recovery that alternates with a work step is run once fewer than the work, as the profile draws it, so 6 x 800 m with 6 x 400 m written is 5 x 400 m run.

Planned TRIMP is priced from `planned_zone_minutes`, which check 19 holds to the sessions' `planned_duration_s`, so distance does not enter the load or the expected load.

The stride and walk-back figures were calibrated against a recording of a planned 6 x 800 m session on a track, run as the plan wrote it.
Its laps confirmed five recoveries between six reps, not six.
Its four strides covered 6% more than the rule's 0.75 of their duration at 4.5 m/s, where counting them at the full 4.5 m/s overstated them by 25%, and its three walk-backs came within 7% of the rule's 45 s at the recovery speed.
The recording came out 8% longer than the rule's distance for the session, where the distance the version stated was 12% short of it.
About half of that 8% was GPS reading the track's reps and recoveries long, which the rule leaves alone, since a plan states the distance of the track; most of the rest was a walk after the last rep that the session did not plan.
The warm-up and cool-down, both written by distance, came within 0.2% of their steps once the jog the description left out of the warm-up was counted.

## Planned load per session

A plan prices its load per week only: `planned_zone_minutes` times `provenance.trimp_per_minute`, zone by zone (`planned_trimp`).
The Plan view's added up load steps its planned amount on session dates, so it shares each week's planned TRIMP over the week's running sessions in proportion to their `planned_duration_s`, the durations check 19 holds the week's zone minutes to (`planProgressMath.accumulatedLoad` and `plannedShares`).
Where none of a week's sessions states a planned time, the share is even, and an outline week's whole planned TRIMP falls on its Sunday.
A week whose planned TRIMP is unknown, without zone minutes or with a null TRIMP per minute in a zone it plans minutes in, adds nothing, and the chart says how many weeks do.

The split is the view's assumption, not the plan's: a session of the same length but more time in zone 4 carries more TRIMP than its share, so the planned line is right at each week's end and approximate inside it.
The chart's load view explains the assumption; `docs/reference/frontend.md` has where.
Nothing in Python reads it.

## The CLI

| Command | Does |
| --- | --- |
| `plan context [--today D]` | Prints the context as indented JSON. |
| `plan schema` | Prints the draft's JSON Schema. |
| `plan check FILE [--today D]` | Does everything `propose` does except store: validates the draft, builds the context, runs the checks, and prints the plan as `propose` would, with the expected load. It prints the plan even when checks fail, then lists every problem and exits 1; a draft that does not validate, or a finished goal, fails before anything is printed. |
| `plan propose FILE [--today D]` | Validates the draft, builds the context, runs the checks, stores the version and its context, and prints the plan in paces and local dates. |
| `plan accept [GOAL_ID]` | Accepts the goal's pending version. |
| `plan reject [GOAL_ID]` | Rejects the goal's pending version. |
| `plan list` | One line per goal, newest first: id, status, accepted and pending version, race date. |
| `plan show [GOAL_ID] [--version N]` | Prints a version: the pending one, else the newest accepted, else the newest. |
| `plan snapshot [--output FILE]` | Writes the Plan view of the active goal, else of a goal with a pending version, else of the newest, as one HTML file that opens with no server; see "The plan on the phone". |

Every command takes `--root`; `plan schema` accepts it and ignores it, since the schema does not depend on the store.
`--today` sets the date the context's windows are measured from, and defaults to the machine's date.
Without a goal id, `accept` and `reject` act on the one goal with a pending version and fail when there is none or more than one; `show` picks that goal, else the active one, else the newest.
`show` puts the pending goal first, unlike `/plan` and `snapshot`, because it serves the same decision as `accept` and `reject`: reading back the proposal that awaits a verdict.
`snapshot` picks the active goal, else the first goal with a pending version, else the newest.
Every expected failure, a refused draft or an unreadable file under `data/plans/` among them, is one message on stderr naming the file or the problems, and exit code 1.

## The endpoints

`GET /api/plans` lists the goals, newest first, each with its status, its distance, target time and race date, and its accepted and pending version numbers.
The goal's figures come from its pending version, else its accepted one, else its newest, `PlanStore.current`, so a rejected revision does not speak for the goal; `plan list` takes the race date from the same version.
`GET /api/plans/rules` serves the training rules and their sources, `rules.json` with its text filled in, whether or not the store holds a plan.
`GET /api/plans/{goal_id}` serves the goal and every version, oldest first, each with its status, its plan and `expected_prediction`, the time at the goal distance each week's `expected_vdot` implies, dated its Sunday or the race date, and `expected_race_time`, a line from its estimate to race day at the `improvement` rule's typical gain.
Both read the files and never DuckDB, like the basemap; the context files are not served.
`GET /api/plans/{goal_id}/odds` serves the chance of the target on each day of the plan, from the versions and the stored series; `docs/reference/math/goal-odds.md` derives it.
Under `serve --planner`, `POST /api/plans/{goal_id}/accept` and `/reject` do what `plan accept` and `plan reject` do.
An id that does not match the goal id pattern, or a directory without `index.json`, is 404, and a file that does not validate is 503 naming it.
`docs/reference/api.md` has the response shapes.

## The planning chat

`activity-analysis serve --planner` runs the planning conversation inside the app: the server calls the Claude API with the `anthropic` SDK and runs the tools Claude asks for, and the Plan view's Plan with Claude button opens the panel it is shown in.
The code is `src/activity_analysis/planner/`, and `docs/reference/api.md`, "The planner", has its routes.

**The key** is a Claude API key from the Claude Console, read from `ANTHROPIC_API_KEY`, else `~/anthropic/key.txt`, on every request; the Console bills it, separately from any Claude subscription.
It is never written to the store, a log, a response or the page.
Without one the panel says where it goes, and the rest of the app works as under plain `serve`.

**The request** is to Claude Opus 5.5, `claude-opus-5-5`, with adaptive thinking at effort `high`, streamed (`planner/client.py`).
A refusal ends the turn with an error.
The system prompt is the app's own instructions, `planner/prompt.py`'s `APP_INSTRUCTIONS`, then the coaching text, then the draft's JSON Schema, with no date or other value that changes between requests, so it and the tool definitions form a prefix cached for an hour.
The conversation after it is cached as it grows, so a request pays full price only for what was added since the last.

**The loop** is `planner/session.py`: send the conversation, run every tool call in the reply, send the results back, and stop when Claude answers without one.
Each conversation stops at 80 requests, after which the athlete starts a new one; what it logged and proposed is in the store.
Tools run only when the reply ended to call them.
A reply that was refused, cut off at the length limit, stopped for another reason or came back empty ends the turn with an error the panel shows; it is left out of the conversation and none of its tool calls run, since their input may be cut short.
A refusal also takes everything since Claude's last finished answer out of the conversation, the athlete's messages from earlier failed turns included, since the API goes on refusing requests that hold a declined message; what the tools wrote stays in the store.

**The tools** are `planner/tools.py`, one per operation the coaching text names, each a wrapper around the code the CLI runs:

| Tool | Does | Writes |
| --- | --- | --- |
| `get_context` | the context `plan context` prints, whole or at a JSON pointer, optionally a slice of an array | no |
| `read_reference` | one of `plans`, `threshold-and-load`, `predictions`, `single-run-spike` and `plan-projection`, whole or one section | no |
| `vdot` | the VDOT of a distance run in a time | no |
| `pull_runs` | runs `activity-analysis pull` on this store | the store |
| `log_body`, `log_effort`, `log_remove` | what `log niggle`, `log injury`, `log resolved`, `log effort` and `log remove` do | the athlete log |
| `mark_race` | runs `activity-analysis correct race` | the store |
| `write_draft`, `patch_draft`, `read_draft` | the draft the server holds for the conversation: written whole, changed by RFC 6902 JSON Patch, read at a pointer | no |
| `check_draft` | what `plan check` does to the held draft | no |
| `propose_draft` | what `plan propose` does to the held draft | the plans |
| `show_version` | what `plan show` prints | no |

`pull_runs` and `mark_race` run the command as a child process, `python -m activity_analysis`, so their recompute runs as it does from the terminal.
The reference documents ship in the wheel under `activity_analysis/reference/`, added by `hatch_build.py`; a checkout reads them from `docs/reference/`.
There is no tool to accept or reject: that is the athlete's decision, by the buttons on the proposal.

**What is sent to Anthropic** is what the athlete types and what the tools return: the context, the plans and the athlete log.

**The panel** shows each tool call as one line, which opens to the tool's output, and the conversation's running cost, the tokens each request reports at the model's list prices.
`docs/reference/frontend.md`, "The planning chat", has the panel.

## Fresh runs

A revision needs each run in the store soon after it is run, and a bulk export takes days to arrive.
With a Garmin Personal API key, `activity-analysis pull` downloads every activity since the last one stored and ingests it; README.md, "Pulling from Garmin", has the setup.
Without one, single activities go in through `ingest` as they were downloaded, one file or one folder at a time:

```bash
uv run activity-analysis ingest <activity>.zip            # Garmin Connect's "Export Original"
uv run activity-analysis ingest <activity>.fit            # Strava's "Export Original", or a file off the watch
uv run activity-analysis ingest <folder of such files>    # several runs, one recompute
```

`ingest` reads anything without an export's layout as single runs.
It tells each file's kind from its bytes, so a renamed download is read the same, and it unpacks the FIT and GPX files of each zip it finds.
Each run is kept under `data/raw/single_runs/<hash>/`, where `<hash>` begins the download's SHA-256: the same download lands in the same place again, and two downloads sharing a name, as Strava's default activity names do, are both kept.
That copy is what `ingest --force data/raw/single_runs` re-reads after an upgrade bumps `INGEST_VERSION`, once the download itself is gone.
`ingest` recomputes afterwards when it ingested something, and a file already ingested is skipped by its content hash.

| Download | Read as | What it lacks |
| --- | --- | --- |
| Garmin Connect "Export Original", a zip of one `.fit` | `fit` | Nothing: it is the watch's file |
| Strava "Export Original", the uploaded `.fit` | `fit` | Garmin's undocumented record fields, and positions inside a privacy zone, in about half the runs measured |
| A `.fit` copied off the watch | `fit` | Nothing |
| Either service's GPX export | `gpx`, flagged `is_gpx_sourced` | Laps, zones, the athlete profile, the device's speed and the time zone; its speed is derived from positions |
| Either service's TCX export | not read | On its own, `ingest` exits 1 with one line naming the files it reads; in a folder or a zip beside other runs, it is counted among the files left out |

A FIT file on its own cannot say whether it came from Garmin or from Strava, so it is stored as `fit`, ranked between the two exports' FIT files.
When the bulk exports arrive later, the run is stored once and the richer copy is kept whichever came first: a Garmin export replaces the single download, and a Strava export does not.
`docs/reference/math/identity.md`, "A FIT of unknown origin", has every arrival order.
A single run is stored as `fit` whatever `--archive-kind` says, which applies to a directory or zip only, and reads it as that export.
An export inside the folder, unpacked or zipped, is named and not read, since read as single runs its files would be stored as `fit`.
`tests/test_cli_single_runs.py` tests each kind of download and each arrival order end to end.

The coaching text asks for this before planning when `freshness.days_since_newest_run` is over 3.
When `freshness.days_since_resting_hr` is over 28, or a recent run has `rest_from_setting` true, it also asks for a full Garmin export (Account, Data Management, Export Your Data) to ingest, since single-run exports carry no resting heart rate and TRIMP is otherwise weighed against an older rest or the device setting.
`ingest` recomputes after an export that brought only new resting heart rate days too.

## The athlete log

The athlete's niggles, injuries and resolved sites, and how hard each run felt, are kept in `data/athlete_log.json` across goals, written by `activity-analysis log`, or by the planning chat's `log_body`, `log_effort` and `log_remove`, which call what it calls; `docs/reference/derived-layer.md`, "The athlete log", has the file and why it sits beside the canonical layer.
A run's effort can also be set in the app, on the run's page, in a done session's dialog and on the Plan view's "How the runs felt" card, which lists the runs since the goal's newest version and every earlier run of the last 28 days that still have no effort, and drops each once it is rated; the app writes it through the same function `log effort` calls (`docs/reference/api.md`, "Run efforts").
Claude's check-in at each revision, in the skill or the chat, asks about niggles, and about the effort of each run since the last revision that has none yet, one question at a time, and logs the answers; the interview reads the log for open sites before asking about injuries.

| Command | Does |
| --- | --- |
| `log niggle --site S --severity N [--date D] [--note T]` | Logs a niggle: noticed, and running carries on. |
| `log injury --site S --severity N [--date D] [--note T]` | Logs an injury: it changes or stops the running. |
| `log resolved --site S [--date D] [--note T]` | Logs that a site has gone, which ends its episode; severity 0. |
| `log effort RUN --rpe N [--note T]` | Logs how hard a run felt, 1 to 10, replacing any effort it had. `RUN` is an activity id, or a local date holding exactly one run; a date with none or several exits 1 listing that day's runs. |
| `log effort RUN --clear` | Forgets a run's effort; it also takes the id of a run no longer stored. |
| `log list [--since D]` | Prints the entries and the efforts oldest first, and flags an effort whose run is no longer stored. |
| `log remove ID` | Deletes an entry logged by mistake. |

Severity reads 0 none, 1-3 noticed but running unchanged, 4-6 changed or shortened a run, 7-10 cannot run.
`--date` defaults to today, and a date after today is refused.
A site is stored trimmed and lowercased; Claude reuses the names already logged so one site keeps one name.
Entries are never edited, so the log is a history: a change is a new entry on the day it was noticed.
Every command takes `--root` and `--athlete`, and every expected failure is one line on stderr and exit 1.
`--athlete` defaults to the athlete the app shows, `athlete_log.served_athlete`: the default athlete when the stored activities or the log hold it, else the first of their athletes by id, so the commands write the log Trends and `plan context` read.

`plan context` carries the entries as `athlete_log` and each recent run's effort as `rpe` and `rpe_note`, below, and Trends marks the entries on its training load chart (`docs/reference/frontend.md`, "Training load").
Nothing in the code reads the log to judge load: Claude weighs it, and the coaching text says that a pattern across a handful of episodes is an anecdote.

## The context

`plan context` prints one JSON document, built by `build_context` in `src/activity_analysis/plan/context.py`.
It introduces no metric: every figure is read through the query and analysis functions the API calls, and the predictions, records and trends pass through the API's own response models, so a figure in the context and the same figure in the app cannot disagree.

| Key | Holds |
| --- | --- |
| `generated_for` | The date every window below is measured from, `--today`. |
| `freshness` | `newest_run_local_date`, the newest run on or before that date, and `days_since_newest_run`; `resting_hr_measured_through`, the newest day with a measured resting heart rate on or before that date, null without one, and `days_since_resting_hr`. Only a full Garmin export carries the resting series, so it ages while single-run exports keep the runs fresh. `load_measured_through`, the day of the last loaded run or other cardio, where the stored load series ends, null on an empty store; and `load_decay_warning`, null unless `load` holds a decayed day after it, the sentence the skill passes on: the decayed days assume no training, so fatigue is understated if a session since then has not been loaded. |
| `profile` | `max_hr_bpm` and `zone_boundaries_bpm` from the newest `athlete_profile` row. |
| `zones` | The threshold heart rate in force at the newest run: `lthr_bpm`, `boundaries_bpm` (the four upper edges of zones 1 to 4), `readings`, the efforts the estimate was taken from, and `trimp_per_minute`, five values for zones 1 to 5: each zone's summed TRIMP over its summed minutes across the runs of the last 84 days, other cardio left out, counting only the minutes that carry a TRIMP, null for a zone with none. `propose` stamps it on the version. Null until three readings exist. |
| `load` | The daily training load series, `local_date`, `trimp`, `trimp_running`, the runs' part of it, `ctl`, `atl`, `form`, `distance_7d_m`, the rolling seven day distance, and `decayed`, from 84 days before `generated_for` through it. But for the seven day distance, which only the context carries, it is `GET /api/training-load`'s `days` for the same dates: the stored series through the last loaded session's day, then each day after it through `generated_for` as that day decayed with no training, `decayed` true. |
| `recent_runs` | Every run from 84 days before `generated_for` through it, oldest first: activity id, local date, distance, moving time, `session_time_s`, average speed and heart rate, `max_hr_bpm`, the run's peak heart rate, `indoor`, tags, time per zone, `decoupling_pct`, `longest_prior_30d_m`, `longest_prior_30d_ratio`, `trimp`, `trimp_estimated`, `hr_left_out_s`, `rest_from_setting` and `estimated_zone_s`, seconds in the five estimated zones. `session_time_s` is moving time with the standstill the watch recorded counted; the skill judges a session's `planned_duration_s` against it, because the planned time includes the standing rests. `hr_left_out_s` is how long the watch read the start of the run wrong, null when it did not: average heart rate, zones and laps leave those seconds out, null where too little is left, and `trimp_estimated` is the part of `trimp` estimated for them. `trimp` is null and `estimated_zone_s` empty for a run without heart rate. `rpe`, how hard the athlete said the run felt from 1 to 10, and `rpe_note` come from the athlete log, both null when not logged. `longest_prior_30d_m` is the longest run of the 30 days before the run and `longest_prior_30d_ratio` its distance over that, from `activity_metrics`: 0 and null when those days held no run, both null when the store's history does not reach back 30 days; the skill measures every planned session and judged run against it, "The single-run step" in `coaching.md`. `rest_from_setting` is true when the run's rest came from the device's resting setting, because no measured rest was 90 days or less old, whether or not the run had heart rate to weigh. `laps` is the run's device laps in `lap_index` order, each with `lap_index`, `trigger`, `elapsed_time_s`, `distance_m`, `avg_speed_mps`, `avg_hr_bpm` and `max_hr_bpm`, the lap's peak heart rate, and nothing positional; `avg_speed_mps` leaves out the lap's stopped seconds and the metres the odometer advanced in them, while its time and distance are the whole lap's; empty for a run without laps, as a GPX import is. The skill judges a quality session's reps by each rep lap's `max_hr_bpm` against the work step's heart-rate range, because heart rate lags the pace by a minute or more and a rep's average carries that first minute's climb and reads a hard rep as easy. |
| `other_sports` | Every activity of another sport over the same days as `recent_runs`, oldest first, read through the query behind `/api/activities` that the Plan calendar's other-sport cards are drawn from and filtered as the calendar filters it: no runs, and no walks, including a run `recompute` counted as a walk. Each carries `activity_id`, `local_date`, `sport`, `sub_sport` (`strength_training` for the gym), `duration_s`, the device's timer else the elapsed time, `distance_m`, null where none or zero was recorded, `avg_hr_bpm` and `max_hr_bpm`, null without heart rate, and `trimp`, the session's training load, which is in `load` and `weekly` too; null for a sport the load does not count, such as the gym or golf, and without heart rate. It carries no exercise names or categories: the watch guesses which exercises a gym session held, so duration and heart rate are its facts. Empty when the window holds no other sport. |
| `weekly` | 26 weeks of run count, distance and moving time, ending with the current week, each with `trimp` and `zone_minutes`, minutes in the five estimated zones, of its runs and other cardio together, and `trimp_running` and `zone_minutes_running`, the same of its runs alone, which a planned week is compared with. A TRIMP is null for a week whose sessions, or runs, all lack heart rate, the minutes for one whose all lack estimated zones (no heart rate, or before the first threshold estimate), and both are zero for a week without any. |
| `predictions` | `/api/predictions`' payload without `race_day`, plus `recent_best_efforts`, the window's best effort at each prediction distance with its activity id and local date, and `newest_local_date`, the day of the newest effort at that distance. |
| `records` | The all-time record at each prediction distance, as `/api/records` serves it, plus `local_date` and `fitness_then`. |
| `fitness_now` | `hr_vo2max_smoothed`, `best_efforts_vdot`, `vdot` and `garmin_vo2max` in force on `generated_for`. `best_efforts_vdot` is the prediction series' smoothed value, null when the series has none, and is where `expected_vdot` starts. `anchor` no longer exists: predictions are no longer converted from one effort. |
| `fitness_peak` | `best_efforts_vdot`, the highest value of the best-efforts series in the two years up to `generated_for`, and its `local_date`; null without one. The verdict lets a plan count on a level held before. |
| `trends` | `/api/trends`' payload, with points from 84 days before `generated_for` through it. |
| `plan` | The active goal, else the newest goal with a pending version: `goal_id`, `accepted`, `pending`, `pending_new_goal`, another goal's first version awaiting a verdict, and `checkpoints_without_result`. Null when there is neither. `checkpoints_without_result` lists the accepted version's checkpoints still owed a `result_time_s`: no result, the session dated on or before `freshness.newest_run_local_date`, an outcome of `done` or none yet, and not the race itself, each with `session_id`, `date`, `kind`, `target_time_s`, `outcome`, the verdict or null, and `activity_ids`, the outcome's runs, empty without one. A revision that judges one `done` must record its time, check 26 in "What `propose` checks"; empty when none is owed, or nothing is accepted. |
| `athlete_log` | `entries`: every niggle, injury and resolved site in the athlete log dated on or before `generated_for`, of every goal, oldest first, each as the file holds it: `id`, `date`, `site`, `status`, `severity`, `note` and `recorded_at`. Across goals because an injury written in an archived goal's `constraints.notes` left the context with that goal. |

`fitness_then` and `fitness_now` hold the latest `fitness_series` row's `hr_vo2max_smoothed` and `vdot` on or before the date, `vdot` being that run's own and null when it held no eligible effort, and `garmin_vo2max`, Garmin's value on the latest day on or before it, unrounded, where the watch shows it as a whole number.

Measured on the real store on 2026-11-15: 115635 bytes as compact JSON, with 42 recent runs.
The stored plans account for about 50 KB of that, and the zones, load and new per-run and per-week fields for about 15 to 20 KB, so the figure is not growth from the load fields alone.
Measured on the real store on 2026-11-17, with `laps` added: the 42 recent runs carry 426 laps, which take the context from about 177 KB to about 238 KB as compact JSON.

## The Plan view

`/plan` opens on the active goal, else the first goal with a pending version, else the newest, and `/plan/$goalId` on one goal.
Of that goal it shows the version `?version=N` names, else the pending one, else the accepted one, else the newest.
It draws the goal with the days to the race, a pending version's changes, the next session with its stop rule and workout profile, the week's sessions, Claude's verdict, estimate and the chance of the target, a calendar of the sessions beside the runs done each day, each session done, missed or to come, a done session's run against its plan, each session as a workout profile, weekly distance planned against run, distance or load accumulated over the plan, measured and expected fitness, fatigue and form, the expected race time beside the best-efforts trend, with the trend's gap to its expected line, the key sessions with their paces, their targets and what was run, and the version history.
Under `serve --planner` it opens the planning chat and a proposal carries Accept and Reject buttons; elsewhere, the snapshot included, it names `/training-plan` or `plan accept` where it asks for a decision.
The one thing it writes without the planner is how hard each run felt, on the "How the runs felt" card and in a done session's dialog, which the next revision reads.
It prints as a PDF of the page, of the page with every session, or of the next week's sessions alone, and copies the next week as plain text, for taking the week along after a Sunday revision.
`docs/reference/frontend.md`, "The views", has each section and why it is drawn as it is.

## The plan on the phone

The server binds to loopback, so a phone cannot reach the Plan view.
`plan snapshot` writes it as one HTML file instead: the app's own Plan view, its script, styles and fonts inlined, with the API responses it reads embedded.
It opens from a file with no server and no network, and it is stale by design: it shows the store as it was when written, under a line saying `Snapshot written 16 November 2026, 21:04 · runs through 15 November 2026`, the second date being the newest activity in the store.
Today is the phone's own day, so the next session, the countdown and the next week move on while the runs stay as they were.
Everything on the page works as in the app, the tabs, the session details, the charts, the PDFs and `Copy as text`, except that it leaves out the All plans tab, since it holds one goal, and a link to an activity opens a page saying the snapshot holds the plan only.

It holds one goal: the active one, else the first goal with a pending version, so a first plan reaches the phone before it is accepted, else the newest.
That is the goal `/plan` opens in the app, by the same rule, `displayedGoalContract.json` holding both to the same cases.
It embeds the responses for the one version the page opens on, `opened_version`: the pending version, else the accepted one, else the newest.
The goal's detail still carries every version's plan, but the runs, load and laps the other versions' weeks would ask for are not embedded.
A `?version=N` for another version, or for a number no version has, is dropped from the fragment, and the page shows the version it opens on, as the app does for a number no version has; the All plans tab, whose links name the older versions, is not in the file.
The training rules, `GET /api/plans/rules`, are embedded too, for the rules the plan names, for the trajectory's `improvement` rule and for the page on how a plan is made, `/plan/method`, which the snapshot holds.
Nothing else is embedded; none of the endpoints the Plan view reads carries a position or a trace.
A done session's detail compares its run with the plan step by step from the run's laps, so the snapshot embeds `GET /api/activities/{id}/laps` for every run a session would line up, `laps_requests`, which mirrors `planActualMath.lapsRunId`: the one run a session counts, when it has a work or recovery step.
Besides the plan, the page carries the load the app measures from heart rate: each done session's TRIMP in its dialog, this week's TRIMP against its plan and the weekly TRIMP planned against run, the planned and run minutes in each zone group, the newest measured day's fitness, fatigue and form, and the weekly means of all three measured against the plan's expected ones, with all three on race morning.
It also carries the race-day time at the goal distance, on the trajectory with the run it rests on, and the best-efforts series with its band.
The page opens as the app's Summary does, on the goal with its countdown and the next session.
None of it adds a request: the load is the training load the page already embedded, and the band rides on the prediction history.
The Key sessions card lines up the same runs' laps the session dialogs ask for, through `lapsRunId`, so it adds no request either.
The chance of the target does add one, `GET /api/plans/{goal_id}/odds` for the version the page opens on; its last day is the day the page was written, and the card dates it from the day after.
Measured on the real store on 2026-11-28: 1.41 MB, of which 0.68 MB is data, and 2.1 s to write; the same store written without the band and the load figures was 1.39 MB, so they add 25 KB, 22 KB of it data.

### Sending it to the phone through Google Drive

`ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR` names a folder Google Drive for desktop syncs.
When it is set, `plan accept` rewrites `training-plan.html` in it after it succeeds, and `ingest` whenever it leaves the derived layer current with the canonical store, and both print `plan snapshot written to <path>`; the Accept button's route rewrites it too (`docs/reference/api.md`, "The planner"); `plan snapshot` without `--output` writes there too.
An ingest in which some files failed still writes it, since the runs it did read are stored and recomputed, and still exits 1.
When it is unset, nothing is written and nothing is printed, and `plan snapshot` writes `training-plan.html` in the current directory.
The file name is fixed, so Drive replaces the one file rather than adding one per ingest.
The page is written to `.training-plan.html.tmp` beside it and renamed over it, so a write that fails leaves the last page in place rather than a truncated one for Drive to sync.

1. Install Google Drive for desktop on the PC and sign in. It shows My Drive as a drive, `G:` by default.
2. Make a folder in it, such as `G:\My Drive\Training`.
3. Point the variable at it, in the shell profile or the checkout's `.envrc` beside `ACTIVITY_ANALYSIS_HOME`.
   In WSL the drive is under `/mnt/<letter>/`, with the folder's name quoted for its space:
   ```bash
   export ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR="/mnt/g/My Drive/Training"
   ```
   If `/mnt/g` is missing, mount it once with `sudo mkdir -p /mnt/g && sudo mount -t drvfs G: /mnt/g`.
   On Windows itself, `setx ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR "G:\My Drive\Training"`.
4. Run `activity-analysis plan snapshot` once to check it says the file was written into the folder.
5. On the phone, open the file from the Drive app, and choose to open it in Chrome if Drive offers its own preview: the page needs a browser that runs its script.
   Marking the file available offline in the Drive app keeps the newest copy on the phone without a connection.

The folder must exist: a Drive that is not running or a drive not mounted in WSL would otherwise become a local folder nothing syncs.
A snapshot that cannot be written, a missing folder or no plan yet, is a one-line warning after the ingest or the accept, whose exit code it leaves as it was.
An `ingest --no-recompute` that stored anything writes none, since the derived layer is then behind the runs.

### How the page is built

`npm run build` builds the template after the app, `web/vite.snapshot.config.ts` into `web/dist/plan-snapshot.html`, and the wheel carries it beside the app; `docs/reference/frontend.md`, "The plan snapshot", has the frontend side.
`plan/snapshot.py` calls the FastAPI application in-process through ASGI, with no socket, for the requests the Plan view will make and the training rules, and replaces the template's placeholder with them.
Which requests those are is the view's own logic, the threshold, the paces under each heart rate ceiling, the VO2max and the efficiency trend once each, the runs over the plan's weeks and the eight before, the training load from the fitness chart's first day, the history at the goal distance, the chance of the target and the laps of each run a done session is compared with, so `plan_requests` and `laps_requests` mirror it.
The plan's own span is asked for every sport, since the calendar draws the other sports as small cards, and the weeks before it for running only; an activity summary carries no position or trace, so neither reaches the page.
The laps depend on the runs, so `snapshot.py` asks for them after the runs, from the runs it collected over the embedded version's span, `runs_only`.
`web/src/snapshot/requestContract.json` holds both sides to one list, for the version it names in `version`: `tests/test_plan_snapshot.py` computes it in Python, and `planRequests.test.tsx` records what the Plan view asks for on the same goal, with each session's detail opened in turn; the contract's `runs` answer `/api/activities` on both sides.
A change to what the view reads fails the Vitest test until `plan_requests` or `laps_requests` follows it.

## Traps

**A version stored before 2026-11-17 states distances the steps overrule.**
Its sessions with steps and its detailed weeks carry a `planned_distance_m` that nothing reads, and that may disagree with the steps: on the real store, a plan's sessions stated up to 12% less than their steps.
The version still loads, and `plan show`, `check`, `propose` and the Plan view show the worked-out distances, not the stated ones.
A revision copies a frozen session or ended week as it was, stated distance included, and checks 22 to 24 let it.

**A version stored before the load fields has none of them.**
Every new field is optional in the schema, so older versions still validate and `plan show` prints them without load lines or zones; only `propose` demands them, through checks 16 to 20.

**The expected load is a snapshot of the other goals' plans too.**
A queued goal's `expected_load` runs the earlier goal's plan, as it stood when the queued version was proposed, up to the queued plan's first week.
A later revision of the earlier plan does not change it; the queued goal's next revision projects again.

**The expected load counts the days since the newest run or other cardio as planned.**
The projection starts at the day of the newest run or other cardio (`docs/reference/math/plan-projection.md`, "The starting day"), so a run done since but not yet ingested counts as whatever the plan had on its day.
Ingest first, as "Fresh runs" says, and the start moves up to the newest run.

**A pointer can resolve to a different figure than the one Claude read.**
`propose` builds the context again and resolves the citations in that copy, checking only that each pointer resolves.
`recent_runs` starts 84 days before `--today`, so a day later its indices shift, and an ingest between `plan context` and `propose` moves the newest run, the predictions and the records.
Run `plan context` again after either before writing pointers.

**A change entry has no citations of its own.**
A figure a change's reason quotes is cited in `assessment.citations`, which is the only list `propose` resolves.

**The predictions' 90-day window ends at the newest run, not at `--today`.**
On a stale store, `recent_best_efforts` describes the 90 days before the newest run, while `recent_runs` and `trends` count back from `--today` and may be empty.
The verdict's limit on recent efforts counts back from `--today`, by each distance's `newest_local_date`.

**Frozen means unchanged against the accepted version.**
A draft that replaces a pending revision still has to keep the accepted version's past sessions, whatever the pending one did to them.

**A goal change includes the note.**
Check 10 compares the whole `goal`, so editing only `goal.note` needs `changes[0].goal_change` too.

**The race's outcome needs the race run ingested.**
Check 9 refuses an outcome for a session dated after `data_through`, and check 15 a result before the race date, so a closing version waits for the race's activity to be in the store.

**A goal whose v1 was rejected drops out of the context.**
It stays `proposed` with no pending version, so the context's `plan` leaves it out; proposing again under the same id makes v2 its pending version.

**One unreadable file fails the whole list.**
`GET /api/plans` and `plan list` read every goal's first version and the one `PlanStore.current` picks, so a truncated or hand-edited file under `data/plans/` makes both fail, naming it, until the file is fixed or moved out.

**Session ids are kept across versions by the coaching text's instruction alone.**
Only check 8 compares ids with the accepted version's, and only for sessions dated on or before `data_through`, where a renamed session reads as one removed and another added.
A future session given a new id passes every check, and the Plan view then marks it changed whatever its content, since it compares a proposal's sessions with the accepted version's by id.
