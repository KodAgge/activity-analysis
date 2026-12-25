# Holding a training plan to the training rules

Module: `src/activity_analysis/plan/rule_checks.py`, functions `check_rules` and `rules_verdict`.
Numbers: `src/activity_analysis/plan/rules.json`, through `rules.py`.

`plan propose` compares a draft with the rules in `rules.json` and refuses a breach that carries no written reason.
[`docs/reference/plans.md`](../plans.md), "The training rules", has the file's format, the exceptions and the list of checks.
This document derives the quantities the checks compare, and says what each comparison cannot see.

**Which limits are evidence.**
Each rule carries a grade, which `GET /api/plans/rules` serves with its sources.
The single-run step, the easy share, the long run's length, the taper and the improvement rate rest on studies of runners.
The weekly rises, the recovery week, the long run's share and the verdict's cut-offs are judgements, some with a study beside them, and are graded so.

## What a week and a run are measured at

Let $D(w)$ be a week's running distance and $T(w)$ its running TRIMP.
Other cardio counts in neither: a plan prices runs alone, and tennis counted in a measured week would raise the running the next one may hold.

- **A week that has ended**, its Sunday before the context's `generated_for` or on or before `data_through`, counts at what was run: `distance_m` and `trimp_running` of the context's `weekly` row.
- **A week still to come** counts at its plan: `week_distance_m`, and $\sum_z m_z r_z$, its zone minutes at the athlete's TRIMP per minute.
- **A detailed week under way** counts at what was run on the days that are over and what is planned for the rest. Its $T$ stays the plan's, since zone minutes are written per week.
  Its hard sessions and its number of runs leave out a session whose day is over and that was not run, and its longest run is the longest done or left.
  A session replaced by another run counts as a run and not as a hard session.
  The outcome does not say how hard the replacement was, so the check does not see a hard one.
- **A week before the plan that has not ended** counts at the plan of the other goal holding it, the soonest race first, as [plan-projection.md](plan-projection.md) bridges queued goals.

After five weeks off, the sessions planned for those weeks are therefore no training, and the first run back has nothing recent to be measured against; "A break of a month" below says what happens then.

The goal race and any run after it are left out of its week's distance, and the race week has no $T$ here, since its zone minutes include the race.
The other goal's race stays in, since the athlete will have run it.

The longest run before day $d$ is the longest of the runs in $[d - 30, d)$, done or planned.
An outline week's `long_run_m` is dated its Sunday, the latest day it can fall on.
A long run done earlier that week leaves the 30-day window sooner than the check assumes, by the days between.

**Rounding.**
Plans are written in round figures, so a distance may pass its limit by 0.5 km and a share or a percentage by 2 points.
The 4% of `improvement` takes no rounding: two points more would reach the 6% past which a gain no longer counts towards the verdict.
On a 10 km long run 0.5 km is a further 5%, and on a 30 km one 1.7%: the step check is loosest where the runs are shortest.

## The steps

| Rule | Breach |
| --- | --- |
| `single-run` | a run over $1.10\,\max_{[d-30,\,d)} + 0.5$ km |
| `week-distance` | $D(w) > 1.10\,\max_{1 \le k \le 4} D(w-k) + 0.5$ km |
| `week-load` | $T(w) > 1.12\,\max_{1 \le k \le 4} T(w-k)$ |
| `recovery-week` | a fourth week in a row with neither $D(w)$ nor $T(w)$ at most 0.87 of the highest of the four before it |

The weekly rules compare with the highest of four weeks, not the week before.
Against the week before, a return from a recovery week reads as a jump: 40, 30, 40 km is a 33% rise that repeats a week already run.
Against the highest of four, it is no rise.
A long build is not let through by this, since each new high is held to the last one.

**A break of a month.**
When the 30 days before a run, or the four weeks before a week, hold no running, stored or planned, the highest is 0 and any step up from it is a breach.
The first run back then needs a reason for `single-run`, and the first week back one for `week-distance` and `week-load`; the runs and weeks after are measured against those.
The 0.5 km of rounding is all that passes without one.
Weeks between today and the plan that no plan holds count as no running too, so a plan starting more than a month ahead needs the same reasons.

That holds only when the stored history, the context's `weekly` rows, reaches back to the start of the window.
Before the first stored run nothing is known, so a new store's first run and week are remarked on and not refused.
A week whose recent weeks hold runs but no TRIMP, because none recorded heart rate, is remarked on as well.

The recovery count starts at the plan's first week, so three weeks of building before the plan are not counted.
Counting them would need a rule for which measured weeks were building, and a week cut short by a cold reads as recovery whatever it was.
A week without running starts the count again, so the weeks of a break are not building weeks.

## Easy and hard

The easy share is the planned minutes in zones 1 and 2 over all planned minutes, and the plan's is summed over the weeks that have not ended.
In the race week the goal's target time comes off first, from zones 3 to 5 and then, once those are empty, from the easy ones.
Runs dated after the race come off the easy ones too, at their `planned_duration_s`.

**The zones reach higher than the studies'.**
Studies split at the first lactate or ventilatory threshold; zone 2 here ends at 90% of the threshold heart rate, which can lie above it.
A plan at 80% by this measure may therefore hold less easy running than a study's 80%.

A hard session is an `intervals`, `tempo`, `threshold`, `time_trial` or tune-up `race`.
A long run with race pace in it is written as a `tempo`, so it is one of them on any number of runs: beside it a week of four runs has room for one more.

## The verdict

Let $E$ be the race week's `expected_vdot`, $f$ the fast offset of the best-efforts band, and $G$ the VDOT the goal time needs.

- `likely` when $G \le E$
- `possible` when $E < G \le E + f$
- `unlikely` when $G > E + f$

**What the words are worth.**
The band is measured in [predictions.md](predictions.md), "The band on the best-efforts series", as the best run of the next 28 days less the series.
The error is at least 0, meaning the runner reached the series' value, on the share of scored days that [goal-odds.md](goal-odds.md), "The word and the number", counts: 60%.
$f$ is the 84th percentile, so a goal at $E + f$ was reached on 16% of them.
`likely` is therefore better than an even chance, `possible` runs from about three in five down to one in six, and `unlikely` is below that.
Those shares are one runner's, and they leave out the error in $E$ itself, which is a forecast of training not yet done.
The Plan view's on-track card shows the share itself for the plan's own gap, day by day.

**Both sides carry the same lag.**
$E$ is the smoothed series' value, which trails fitness, and $f$ was measured against that same trailing series.
Comparing the goal with `assessment.estimate_s`, what the athlete could run today, would mix a race-day question with today's answer.

**The cap on $E$.**
The gain a plan expects is $1 - t(E) / t(E_0)$, with $t$ the time at the goal distance and $E_0$ the series today.
Trials of 8 to 16 weeks in trained recreational runners found about 3%, mostly 0 to 6%.
A gain over 4% needs a reason, and for the verdict $E$ counts only up to the value 6% faster than today, or up to the highest value the series held in the last two years when that is higher.
Without the cap a plan could make any goal `likely` by expecting enough.

**The marathon.**
$G$ is worked out from the goal time divided by 1.05, or by 1.08 when the last four whole weeks average under 40 km.
Vickers and Vertosick (2016) checked the usual conversion on 156 recreational marathoners, and its median prediction was about 10 minutes too fast.
The 1.08 is a judgement in the same direction.

**Without a band**, on a store with under 365 scored days, the reach is 4% in time.

**At most `possible`** when the race is more than 16 weeks away, since no study found follows runners longer, and when no effort in the last 90 days lies from about half to twice the goal distance.
The lower bound is 47% of the goal, just low enough that a 10 km, 47.4% of a half marathon, counts for one, since the half marathon's own checkpoint is a 10 km.
Of the distances best efforts are kept at, it admits no others than 50% does, for a 5 km, 10 km or marathon goal.

The check refuses only a verdict more hopeful than this one, since a coach may know of a niggle or a hot race.

## The long run and the taper

The marathon's longest run is at most the shorter of 32 km and what 3 h 15 min covers at the pace of the plan's longest `long` session.
At 7:30/km that is 26 km, below the 28 km the rule asks for, so there the least is lowered to 26 km as well.
It has to fall 3 to 5 weeks before the race, the days between rounded to the nearest whole week, so 18 to 38 days.
Exact weeks, 21 to 35 days, would leave out the Sunday run of the third week before a Saturday race, which is 20 days before it.
Counting calendar weeks would let in the same Sunday before a Monday race, only 15 days before it.
An outline week's long run counts on its Sunday, so a week keeps its result when it is written out with the long run on that day.
A plan whose first open day is under 18 days before the race starts too late for the run, and is remarked on instead.
A half marathon's 18 km has to be run on or after the plan's first day; an earlier one says little about a race 12 to 16 weeks on.

The taper is $1 - D_{\text{last}} / \max D$, with $D_{\text{last}}$ the race week's running before the race.
A race on Monday to Thursday leaves at most three days before it in its week, so the seven days before the race stand in for it.
When those reach into an outline week, whose days are unknown, nothing is checked.
The meta-analysis behind the taper found 41 to 60% best; the limit is 75% because a 5 km trial that cut 85% for a week still improved.

## A worked example

`web/tests/fixtures/plan-draft.json`, the end-to-end suite's synthetic 5 km plan, against the store of the five committed fixture runs:

```bash
uv run activity-analysis ingest data/examples --archive-kind garmin --root /tmp/rules
uv run activity-analysis plan check web/tests/fixtures/plan-draft.json --root /tmp/rules --today 2026-08-29
```

The goal, 25:00, needs $G = 38.3$, and the plan expects $E = 33.3$.
Five runs give no band, so the reach is 4% faster than 33.3 at 5 km, $35.0$, and the verdict is `unlikely`.
The first week still open is under way: 20.76 km was run by its Friday and 10 km is planned for its Sunday.
That is 30.76 km against a highest recent week of 16.8 km, an 83% rise, which passes only because the draft gives its reason.

## What was rejected

- **Refusing every breach.** A race, a trip or a return to a known distance is a good reason, and a check with no way past it would be met by bending the plan's figures.
- **Reading the reason from a week's `focus`.** Code cannot tell a reason from any other sentence, so an exception is its own field, naming the rule and the week.
- **Warnings instead of refusals.** A printed warning reaches Claude and not the athlete; an exception is stored and shown.
- **Fitness, fatigue and form as limits.** No study was found that gives a threshold on them for runners, as [threshold-and-load.md](threshold-and-load.md) says.
- **The acute:chronic workload ratio**, for the reason [single-run-spike.md](single-run-spike.md) gives.

## Deliberately not modelled

- **Whether a reason is good.** The check asks that one is written.
- **Where in the week the hard sessions fall**, and whether two are back to back. The coaching text asks for an easy or rest day between them.
- **The pace of any session**, and whether the sessions suit the distance.
- **Injury.** The rules slow a build after one, but nothing here reads the athlete log.
- **Other sports.** Cross-training has no distance and no planned TRIMP, and the measured load of other cardio is left out too, so no rule asks whether a hard match leaves room for a hard run.
