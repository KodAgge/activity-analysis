# Race prediction

Module: `src/activity_analysis/analysis/fitness.py`, functions `_prediction_vdots`, `best_efforts_errors`, `best_efforts_band`, `predict_from_ordinary_run`, `race_predictions`, `_race_day_spans`, `race_day_times`, `race_result`, `has_much_faster_part`, `race_scorecard`, `with_race_day_range` and `time_for_vdot`.
Table: the `best_efforts_vdot`, `best_efforts_low_vdot`, `best_efforts_high_vdot`, `ordinary_runs_vdot` and `race_day_*` columns of `data/derived/<generation>/fitness_series.parquet`, and `race_scorecard.parquet` and `prediction_errors.parquet` beside it.
Served by `GET /api/predictions`, `GET /api/predictions/history`, `GET /api/predictions/races` and each plan version's `expected_prediction` and `expected_race_time`.

Two prediction series, both in VDOT, both shown together, each with a band, and one number for race day.
[The race-day number](#the-race-day-number) is the best single run of the last 90 days and is the prediction up to 10 km.
The best-efforts series reads the athlete's best recent runs: it is the trend, the line a plan's `expected_vdot` forecasts, and the prediction above 10 km.
Its band is its own measured error against the best run of the following four weeks, over the four weeks that held a race-like effort, so a move inside it does not read as progress.
The ordinary-runs series reads the smoothed heart-rate VO2max from `vo2max.md`, needs no maximal effort, carries the residual band of its calibration, and reads what typical training supports.
The gap between the two is information, so neither is folded into the other and no picker hides one.

Each is a daily value averaged over the 42 days up to the day, stored on every run's row as the value on that run's local day.
A time at any distance is `time_for_vdot` of the VDOT, evaluated on read; times are never stored.
The history charts and the race-day time above 10 km read the same column, so there a chart line ends at the time the predictions table prints.

Two models from one effort, Riegel and Cameron, were removed on 2026-11-16, and a critical-speed fit on 2026-10-06; [the sections below](#why-there-is-no-riegel-or-cameron-model) record why.

## The best-efforts series

1. **A run's VDOT** is the highest Daniels VDOT over its eligible efforts at `VDOT_DISTANCES_M` of at least `MIN_PREDICTION_DISTANCE_M` (1000 m).
2. **Each day's raw value** is the mean of the `PREDICTION_TOP_RUNS` (3) highest run VDOTs in the `PREDICTION_WINDOW_DAYS` (90) ending that day, or of all of them when there are fewer than three.
   A day with no such run in its 90 days has no raw value.
3. **The smoothed value** is the trailing mean of the raw values over the `SMOOTHING_WINDOW_DAYS` (42) ending that day, over the days that have one.
   It is `best_efforts_vdot`.

Days are local calendar days, `start_time_utc + utc_offset_s` with a null offset read as 0, as `queries.LOCAL_DATE_SQL` has them.

The mean is over distinct runs, so one run cannot fill it with its own 5 km and 10 km.
A single run's best effort is too noisy to carry a trend: "What the measurement showed" below has the best run in 90 days 1.49 VDOT units above the best run of the following four weeks on average, against 0.35 for the mean of three.

### Which efforts enter

Eligible is the records rule: `is_indoor` explicitly false and `distance_trusted` explicitly true, which since `ANALYSIS_VERSION` 10 admits a jump the measured speed confirms within 1%.

Efforts under 1 km are neither a source nor a target.
The Daniels percentage curve exceeds 1.0 below about two minutes and his tables start at 1500 m, and a 400 m window is short enough that one bad second dominates it, which is why the five fastest 400 m efforts on the real store all carry `contains_jump`.

**Only efforts at `VDOT_DISTANCES_M` count**, the original nine of `analysis/best_efforts.py`'s twenty-two, from phase 1.
The prediction's candidate set is a modelling choice and the records ladder's is a display one, so the two are separate constants.
A run's VDOT is a maximum over its efforts, and an activity that scored highest at 3 km would score higher at a new 2 km or 4 km rung, so adding a rung to the ladder would otherwise move every predicted time.
`vo2max.md` argues the split.

## The race-day number

The series above is slow on race day.
It is a mean of three runs averaged over 42 more days, so a run at a new level enters as a third and takes 41 days to do so ("The lag").
Since `ANALYSIS_VERSION` 35 `recompute` also stores what the athlete could race now, decided by the maintainer on 2026-12-22:

- **Up to and including 10 km**, `RACE_DAY_MAX_DISTANCE_M`, it is the highest run VDOT in the 90 days ending on the day, `race_day_vdot`, with the run and the effort it is.
  There is no mean and no smoothing, so it can name one run.
  Of two runs with one VDOT the later is named.
- **Above 10 km** it stays `best_efforts_vdot` with its band.
  A short fast run says little about holding a pace for more than an hour.
  In the one half marathon there is to check against, the best run would have been 7.5% too fast and the series was 3.9%.

A run's VDOT and its 90 days are those of the best-efforts series, so both read the same runs.
When no run of those 90 days has an eligible effort there is no number up to 10 km, although the series still has a value for up to 42 days more: the series does not stand in for a run that is not there.

The number changes on days without a run, when the best run leaves the 90 days, so it is stored by the days it holds and not by run.
`_race_day_spans` gives each run the days on which it is the best: from its own day, or the day the last better run before it leaves, until its 90th day or the day before a better run.
Those days are always one span, and no two runs' spans overlap.
With a 50 on day 0, a 47 on day 20, a 40 on day 30 and nothing after, the number is 50 to day 89, 47 to day 109, 40 to day 119 and then none.

The number can sit below the trend.
On the day the best run leaves its 90 days the number falls at once, while the 42-day mean still holds it.
On the real store as of 2026-12-22 that is 5% of the runs' days, and the number sits a median 1.7 units above the trend.

### Against past races

The scorecard, `race_scorecard.parquet`, has one row per race, a run marked with `correct race` or given an official distance.
Up to 10 km its prediction is the race-day number of the day before the race's local day, off the same stored days the page reads, whether or not the athlete ran that day.
Above 10 km it is `best_efforts_vdot` on the newest `fitness_series` row on a day before the race.
Neither the race nor a warm-up recorded that morning enters it.
It is computed with today's rules and corrections, not kept from the day, so it can differ from what the page showed then.

No recording says how long a race was.
`race_result` takes the first of these that holds:

1. The official distance, over the whole run's elapsed time.
2. The longest of `VDOT_DISTANCES_M` within 5% of the run's distance, `RACE_COVERS_RUN`: the shorter of the two is at least 95% of the longer.
   Without a trusted effort at that distance the race has no result: a part of it is not the race.
   A run the watch read short holds no effort at the full distance, so it has no result until it is given an official distance.
   One real race read 3.2% short ([best-efforts.md](best-efforts.md)), which the 5% covers.
   Nor has a run a result when a shorter effort in it scores more than 5% above the whole in VDOT, `SHORTER_EFFORT_MARGIN`.
   It is a shorter race whose warm-up and jog home happen to fill a standard distance, or a race of the whole distance where the runner faded, and the two look alike.
   The whole is the effort at that distance, or the run from start to stop where it holds none.
   A 5 km race in 20:00 inside a 10 km recording of 49:10 is VDOT 49.8 against 40.8; a half marathon in 1:45:00 with a first 10 km of 45:00 is 45.3 against 42.6.
   Over the 6 real races that fill their recording the best shorter effort is between 2.8% below and 1.5% above the whole, so 5% is a round number and not a fitted one, and none of the 6 faded that much.
   An official distance is for the whole recording, so it scores the race that faded and not the one with a warm-up; the page asks for it if the whole run was the race.
3. The longest effort whose VDOT is within the same 5% of the highest, for a race with a warm-up or a jog home in the same recording.
   The highest itself is often a split: a 10 km race in 46:00 with 5 km in 22:00 is VDOT 44.1 against 44.5.

A race of another distance, 8 km say, or one the watch read more than 5% short, is read as the wrong one until it is given an official distance.
A race recorded with its warm-up where the runner faded by more than the 5% is read as its faster part, and an official distance cannot correct it.
A treadmill race, or one without a trusted effort, keeps its row without a result.

Measured on the real store on 2026-12-22 over its 8 races, 6 of them up to 10 km, as the size of the error in the predicted time.
The 90 days then ended on the last run before each race instead of the day before it, and the table has not been measured again since:

| rule | mean error, 6 races up to 10 km | too slow in |
| --- | --- | --- |
| `best_efforts_vdot` | 5.7% | 6 of 6 |
| `race_day_vdot` | 2.6% | 4 of 6 |

Six races are too few to choose a rule by, and none was: 90 days is the window the series already had, and the 10 km limit was decided before this table was made.

### The range

`race_day_low_vdot` and `race_day_high_vdot` are the number plus the 16th and 84th percentile, `BAND_QUANTILES`, of the scored races' errors, result VDOT less predicted VDOT.
Only races of up to 10 km with a prediction count, since the longer ones scored the other number.
Below `MIN_RANGE_RACES` (10) there is no range, and the page says how many races there are and how many it takes.
Ten is a round number: at ten, one or two races lie outside each edge, and with fewer the edges are little more than the two most extreme races.
The best-efforts band does not stand in for it, since that one measures the series.

### What one run can get wrong

A mean of three dilutes a bad run to a third; here it is the whole number.
Kept out, by the rules the records have: treadmill runs, efforts whose distance jump the measured speed does not confirm, and efforts under 1 km.
Corrected: a run with an official distance, and a track run with its lanes.

What remains, measured over the 35 runs that have set the number on the real store:

- **Downhill is not corrected.** None fell by more than 1% net over its effort and 3 by more than 0.5%, on 13% of the runs' days.
- **A track run without lanes** is at the watch's distance, which usually reads long. One set the number on 25% of the runs' days. The page says so beside the number.
- **A short effort can set a 10 km time.** A 1 km effort did on 23% of the runs' days. The page names the effort, so the reader sees it.
- **A jump the detector missed** makes the number too fast by its full margin; "The error that propagates from best efforts" below has the size.

## The ordinary-runs series

1. **Each day's raw value** is the calibrated VDOT of the latest `hr_vo2max_smoothed` in the 90 days ending that day: `ORDINARY_RUN_CALIBRATION_SLOPE * x + ORDINARY_RUN_CALIBRATION_INTERCEPT`.
2. **The smoothed value** is the trailing 42-day mean of the raw values, as above.
   It is `ordinary_runs_vdot`.

`hr_vo2max_smoothed` is itself a trailing 42-day mean, so this series is smoothed twice, which "The lag" below measures.
[The prediction from ordinary runs](#the-prediction-from-ordinary-runs) derives the calibration and its band.

## Per day, then stored per run

Both series are computed over every calendar day from the first run's day to the newest's, in memory during `recompute`, and each run's row stores the values on its own day.
A chart draws one point per run, as the VO2max chart does, and the newest row is what `/api/predictions` serves.

Averaging per day weighs each day once: a day without a run still holds the raw value its 90 days give, and three runs in one week do not count that week's raw value three times.
`test_smoothing_is_over_days_not_runs` constructs the case.

Averaging the raw values per run instead was measured on the real store on 2026-11-16 and rejected.
It is as accurate, scored on the 262 run days that have a run in the four weeks after them: a mean absolute error of 2.73 VDOT units against 2.77 for the series per day.
It steps on the run, though: with few runs in the window each one moves the mean, by up to 2.0 VDOT units, about 4% of a 5 km time, between consecutive runs 50 days apart, and by up to 1.76 between runs 14 days apart.
The series per day moves by at most 0.17 VDOT units on any day, so a step between two runs grows with the days between them; between consecutive runs at most 42 days apart its largest is 1.67, across 20 days.

## From a VDOT to a time

`time_for_vdot(distance_m, vdot)` inverts the Daniels relation at a fixed distance by bisection, as `vo2max.md` derives.
It is the only conversion from VDOT to a time anywhere, the same one the plan's `expected_vdot` goes through, so a plan's expected line and its measured line differ only by the athlete's fitness.

Times are not stored because a plan's goal can be any distance of at least 1 km, and a stored time per standard distance could not serve it.
The inversion holds no input of its own, so it cannot disagree with the stored layer.

`/api/predictions` inverts the newest row's two values at each of the `VDOT_DISTANCES_M` from 1 km up.
The newest row's day is the newest run's, so the 90 days end at the most recent run in the store, not today: the answer is a function of the store alone, and an athlete who stopped running still sees the prediction their last block of training supports.
90 days is the window the long-run tag already calls recent; the 42-day smoothing window would leave the 15 km and half marathon almost never inside it on the real history, where those two have 20 and 5 eligible efforts across three years.

## What the measurement showed

Measured on the real store on 2026-11-16 over 1139 days, scoring each rule's daily value against the highest run VDOT in the 28 days after it, in VDOT units.
A day without a run in those 28 days is not scored, and the ordinary-run rows score only the 710 of those days that have a heart-rate estimate in their 90 days.
The two smoothed rows are the stored columns: the script rebuilds them per day and checks every run's value against `fitness_series` before scoring.

| rule | days moving more than 1 VDOT | largest daily move | mean absolute error | bias |
| --- | --- | --- | --- | --- |
| best run in 90 days, the removed models' anchor | 18 | 4.04 | 2.83 | +1.49 |
| mean of three best runs in 90 days | 24 | 2.11 | 2.65 | +0.35 |
| the same, then 42-day mean, `best_efforts_vdot` | 0 | 0.17 | 2.88 | +0.14 |
| ordinary runs, unsmoothed | 10 | 3.27 | 2.63 | -0.08 |
| ordinary runs, then 42-day mean, `ordinary_runs_vdot` | 0 | 0.15 | 2.76 | -0.24 |

One VDOT unit is 2.1% of a 5 km time at VDOT 40, 1.9% at 45 and 1.7% at 50.

This scores every day, raced or not, and so asks which rule follows training.
On race day the same bias is an advantage, since a race is a best run too: "Against past races" above.

The single best run reads the best day of the window and so runs fast, 1.49 units above what the next four weeks show.
The mean of three takes most of that bias out and halves the largest daily move, but still moves more than a unit on 24 days, each a day a run entered or left the window.
The 42-day mean removes every such day for 0.23 units of mean absolute error, and that cost is the lag.

## The band on the best-efforts series

`best_efforts_low_vdot` and `best_efforts_high_vdot` are the series' value plus the 16th and the 84th percentile of its error, `BAND_QUANTILES`.
A day's error is the highest run VDOT in the `BAND_HORIZON_DAYS` (28) after it less the series' value that day, the horizon "What the measurement showed" scores the series against.
`best_efforts_errors` measures it once per `recompute` over the athlete's whole history, and `recompute` stores the errors as `prediction_errors.parquet`, which [goal-odds.md](goal-odds.md) reads.
`best_efforts_band` takes the two percentiles, and the same two offsets are added to every row, so the band is equally wide in VDOT on every run.
Each edge is inverted to a time with `time_for_vdot`, as the ordinary-run band is, and the higher VDOT gives `low_s`, the faster time.

A day is scored when it has a series value and its 28 days hold a race-like effort: a run that gave a threshold reading, a 30 to 60 minute all-out effort that passes the guards in `threshold-and-load.md`, or a race.
A race is a run the athlete marked one with `activity-analysis correct race`, or a run with an official distance, whose course was measured because it was raced; both are read from `data/corrections.json`.
The error is still the best run of those 28 days, race-like or not.
The newest 28 days of the history are not scored, since their best run may still be to come.
Below `MIN_BAND_SCORED_DAYS` (365) scored days no band is stored: both columns are null on every row, the API serves `low_s` and `high_s` null, and no view draws one.
A history with few threshold readings and few races, or one whose threshold pass failed and whose races are few, therefore has no band.

### Which days are scored

The band is drawn round the trend on Trends and the Plan view, and stands beside a predicted time above 10 km.
Scored on every day, it measured something else: four weeks of easy running have a best run far below what the athlete can race, and those weeks drew out the slow edge.
Measured on the real store on 2026-12-09:

| days scored | 16th | 84th | 5 km band, from the newest prediction | out-of-sample coverage |
| --- | --- | --- | --- | --- |
| all 1136 | -4.26 | +3.35 | 6.4% faster to 9.6% slower | 54.9% of 743 days |
| the 674 with a threshold reading ahead | -1.92 | +3.62 | 6.9% faster to 4.1% slower | 70.0% of 300 days |
| the 737 with a threshold reading or a race ahead | -1.89 | +3.59 | 6.8% faster to 4.0% slower | 72.3% of 357 days |

Out-of-sample coverage is the share of days whose error fell inside the band measured only on days whose four weeks had passed, from a year of such days on, against the 68% the band is drawn for.
Scored on every day the band ran narrow out of sample; scored around race-like efforts it covers about what it claims.

Two other markers were measured and rejected:

- **The `all_out` tag.** It is read from heart rate against the configured maximum, and marked 115 runs, most of them not races. Scoring around them changed neither edge by more than 0.03 units.
- **An effort of 10 minutes or more with a high heart rate.** Held at 90% of the configured maximum for half its seconds, it marked 24 runs but neither of the two most recent race efforts, whose heart rate stayed under that share. Held at 93% to 97% of the threshold heart rate on average, it marked 48 to 123 runs, long and hot training runs among them, and put the slow edge 4.3 to 6.3 units below the series.

A race shorter than 30 minutes gives no threshold reading, which is why races are marked by the athlete: no recording says a run was raced, and the heart rate markers above miss short races.
The athlete marked 6 races and time trials among the 49 outdoor runs whose best effort of 3 km or longer came within 1.5 units of the series that day; the list only saved searching, and the marks were the athlete's.
They added 63 scored days, most of the races falling in four weeks a threshold reading already marked, and moved each edge by under 0.05 units.
A marker must select on effort or intent, never on the result: scoring the four weeks that held a run at or above the series picks the error in advance, since the error is the best run of those weeks.

### Which statistic

Over the 737 scored days, in VDOT units, the best run ahead less the series:

| quantile | 10th | 16th | 25th | 50th | 75th | 84th | 90th |
| --- | --- | --- | --- | --- | --- | --- | --- |
| error | -4.02 | -1.89 | -0.70 | +1.33 | +2.81 | +3.59 | +4.40 |

The mean absolute error is 2.66, and the series sits 0.70 below the best run ahead on average: it trails, as "The lag" below measures, and the band sits mostly on the fast side of it.

- **Quantiles, because the error is skewed.** The low tail is longer: a race-like effort can fall on a hot or hilly day, and the high side has no counterpart. A band of one standard deviation either side would be centred where the error is not.
- **The 16th to the 84th percentile**, one standard deviation either side for a normal error. The band then covers the share the ordinary-run band's one residual SD covers, so the two bands drawn side by side are read the same way: about two days in three.
  The 10th percentile sits 2.13 units below the 16th, so the slow edge moves a long way with the quantile chosen.
- **One pair per history.** Whether the error depends on how many runs fed the 90-day window was measured by binning the scored days by the eligible runs in the window:

| runs in the 90 days | days | 16th | 84th | mean absolute error |
| --- | --- | --- | --- | --- |
| 1 to 3 | 28 | +1.99 | +2.80 | 2.21 |
| 4 to 6 | 50 | +0.79 | +2.12 | 1.57 |
| 7 to 10 | 72 | -1.89 | +4.84 | 2.16 |
| 11 to 15 | 117 | -2.43 | +5.22 | 3.06 |
| 16 to 20 | 117 | -3.04 | +2.69 | 2.46 |
| 21 to 30 | 224 | -6.84 | +3.33 | 2.87 |
| over 30 | 129 | +0.05 | +4.39 | 2.88 |

The size of the error barely rises with the count: the rank correlation between the absolute error and the runs in the window is 0.11.
The bins differ, but each holds a few stretches of autocorrelated days.
A band per count would fit those stretches.

### How far to trust it

- **It settles slowly.** Neighbouring days share most of their window and their horizon, so 737 days hold far fewer independent readings. Over the first 180 scored days the 16th and 84th percentiles were -0.48 and +4.54, and over the first 365 -1.89 and +3.55. A year of scored days is the minimum for that reason, and a year also holds a summer and a winter.
- **It rests on 48 efforts.** Every scored day has one of the 43 threshold readings or the 6 races in its four weeks, one race being also a reading, so a new reading or race can move both edges.
- **No four weeks of change reached its width.** The band is 5.48 units wide. The series moved by at most 1.21 units in any 7 days and 4.58 in any 28, with a median 28-day move of 0.81.

On a 5 km the band spans 7.0% faster to 4.2% slower at VDOT 40, 6.3% to 3.7% at 45 and 5.8% to 3.4% at 50.

## The lag

The smoothing trails the athlete, and it trails a rise and a fall differently, because the raw value is a mean of the best runs in 90 days.
Measured by `_prediction_vdots` on synthetic histories with a run every second day, and pinned for the held steps by `test_a_held_rise_is_in_full_45_days_after_it` and `test_a_held_fall_waits_for_the_best_runs_to_leave_the_window`:

| change in the athlete's run VDOT | best-efforts series | ordinary-runs series |
| --- | --- | --- |
| held step up | half after 22 days, all after 45 | half after 40 days, all after 81 |
| steady rise | 23 days late | 41 days late |
| held step down | starts after 84 days, all after 129 | as a step up |
| steady fall | 107 days late | as a steady rise |
| one breakthrough run among unchanged ones | one third of its step, reached after 41 days, gone after 131 | |

In the ordinary-runs column the change is in the per-run heart-rate estimate.
It treats a rise and a fall alike, because its raw value is the latest estimate rather than a best of several.

**A rise.** The third run at a new level lifts the raw value to it, on day 4 here, and the 42-day mean holds only such days from day 45.
A steady rise shows about three weeks late: two days for the mean of the three newest runs, half a day for the days between runs, and 20.5 days for the mean over 42 days.
With a run every day it trails by 21.5 days and with one every third day by 24.5.

**A fall.** The three best runs in 90 days are the old ones until the first of them leaves the window, so a drop shows nothing for 84 days and is in full only after 129.
In a steady decline the three best runs are the oldest in the window, and the series trails by 107 days.
So the best-efforts series says what the athlete has shown they can run within the last three months, not what they can run today after a lay-off.

**One breakthrough run** among unchanged ones enters as one third of its step, the mean of three, reaches that after 41 days and is gone after 131.
The raw value reaches a new level only with three runs at it.

A plan's `expected_vdot` forecasts this series, so it keeps rising through a taper while the efforts of the block before it are still entering the mean.

## The rate on the Plan view

The Plan view's trajectory gives two rates of the best-efforts time at the goal distance, behind its `What this measures`, both in seconds a week and positive when faster: the rate the plan's expected line moves at from the newest run's day to the race, and the rate the series moved at over the last 28 days.
Both are rates of this one series, since the expected line forecasts it, so they share its lag and compare.

The measured rate is `planProgressMath.bestEffortsRate`.
Take the history points with a `best_efforts_s` whose local day $x_i$ is at most 28 days before the newest one's, with $y_i$ the time in seconds.
The least-squares slope through them is

$$b = \frac{\sum_i (x_i - \bar{x})(y_i - \bar{y})}{\sum_i (x_i - \bar{x})^2},$$

in seconds a day, slower positive, and the rate is $-7b$.
With fewer than three points, or less than 14 days between the first and the newest, there is no rate.

**Why a fit through every point.**
The difference between the window's first and last points, over its days, was rejected because one run that moved the series sets it alone.
`planProgressMath.test.ts` constructs the case: three weeks unchanged and a fourth 14 s faster give 4.7 s a week from the two ends and 4.2 from the fit.

**Why 28 days.**
The series is a 42-day mean, so over a short window its slope is mostly the step each new run adds, which grows with the days since the run before ("Per day, then stored per run"); 14 days is the shortest span the rate is given over.
A window longer than the 42-day mean averages over changes of trend the mean has already followed and trails them further.
28 days is four whole weeks, so a week's pattern of long and short runs enters it four times whatever weekday the newest run falls on.

**What it says.**
The series trails a steady rise by about three weeks ("The lag"), so the measured rate is how the series moved, not how fast the athlete is changing today.
No rate needed to reach the target is given: it would set a lagged mean against a race-day time, and the expected line itself need not reach the target by race day.

**Not modelled.** The fit's standard error is not shown, and a rate is given on any three points over 14 days, however scattered.

## The expected race time

The Plan view's trajectory draws, as `Plan's race time`, what the athlete could race the goal distance in on each day up to the race, beside the 42-day trend a plan's `expected_vdot` forecasts.
The two differ because the trend is a mean of past runs: it trails a steady rise by about three weeks ("The lag"), and once it has caught up with the runs behind it, it holds level unless the plan expects faster ones.

Function: `_expected_race_time` in `src/activity_analysis/api/routers/plans.py`, worked out on read from the stored version and the training rules, as `expected_prediction` is.

Let $t_0$ be the version's `assessment.estimate_s`, $D$ the days from the day it was written to the race, and $g$ and $g_{max}$ the `improvement` rule's `typical_pct` and `outer_pct`, 3% and 6%.
With $W$ the rule's `study_weeks_min`, 8 weeks, the share of the gain a plan gets is

$$s = \min\left(1, \frac{D}{7W}\right),$$

and $d$ days after it was written the time is

$$t(d) = t_0 \left(1 - s\,g\,\frac{d}{D}\right).$$

The fast edge puts $g_{max}$ in place of $g$, and the slow edge is $t_0$, no gain at all.
A 50:00 estimate twelve weeks before a 10 km gives 48:30 on race day, within 47:00 to 50:00; written four weeks before, $s$ is 0.5 and it gives 49:15, within 48:30 to 50:00.

**Where the gain comes from.**
Trained recreational runners in studies of 8 to 16 weeks ran about 3% faster on average, most of them between 0 and 6%; the rule's `sources` in `rules.json` names the studies.
It is their typical gain and not a forecast from this athlete's training: a plan with more or harder sessions draws the same line.

**Why these shapes.**

- **Under 8 weeks, a share in proportion.** No study used here measured a shorter block, and the whole gain two weeks before a race would promise what took others two months.
- **Over 16 weeks, the same 3% spread over all of it.** No controlled study found follows runners longer, and a second block adds less than the first, so repeating the 3% per block would claim more than was measured. Reaching it at week 16 and holding level was rejected, since it says fitness peaks months before the race.
- **Straight, through the taper too.** The studies tested before and after a block, which says nothing of the shape between. The 3% is the whole gain up to race day, so nothing is added for the taper.

**When there is no line**, `missing` says why: `written_after_race` for a version written on race day or later, which a closed goal's last version is; `newcomer` for a version naming the `newcomer` rule, in its assessment, a week or a session, since new runners vary too much to forecast; and `no_estimate`.
A version stored before the rules names none, so it is read as a trained runner's.

**Not modelled.** A revision starts a new line at its own estimate with a new gain, whatever the earlier versions already gave, so a goal revised often can promise more in all than one block did.
The error in the estimate is not in the range, which starts at a single time.
The verdict does not read this line: it compares the goal with the race week's `expected_vdot`, the trend ([plan-rules.md](plan-rules.md), "The verdict"), so the line can look more hopeful than the verdict.

## Why there is no Riegel or Cameron model

### The models

Peter Riegel's 1981 relation, from a fit to record performances across many events, scales a time by a power of the distance:

$$
T_2 = T_1 \left( \frac{D_2}{D_1} \right)^{1.06} .
$$

Dave Cameron's 1998 model, fitted to observed times from 400 m to the marathon, scales pace by the ratio of a fatigue factor at each distance:

$$
f(d) = 13.49681 - 0.048865\,d + \frac{2.438936}{d^{0.7905}}, \qquad
\text{pace}_2 = \text{pace}_1 \cdot \frac{f(d_1)}{f(d_2)} ,
$$

with $d$ in miles, the unit the coefficients were fitted in.

Both were anchored on the eligible effort with the highest VDOT in the 90 days, and reported together as a range.

### What they agreed on

From a synthetic 5 km in 25:00, in minutes, against the time at which the target carries the same VDOT, `time_for_vdot`:

| target | Riegel | Cameron | equal VDOT |
| --- | --- | --- | --- |
| 10 km | 52.1 | 52.1 | 51.9 |
| half marathon | 115.0 | 114.8 | 115.1 |
| marathon | 239.8 | 244.0 | 237.9 |

Three independent fits to observed performance agree to within a minute below the marathon.

### Why they were removed

- **They extrapolate from an effort, and the series is a VDOT.** Each needs a time at a distance to start from, so they would read the series through `time_for_vdot` at some anchor distance first, and their answer would depend on which distance was picked.
- **Their anchor was one effort.** The best run in 90 days is the first row of the table above: 1.49 VDOT units fast against the following four weeks, moving by up to 4.04 units in a day.
- **Their range measured the models.** Its width was how far two extrapolations disagree, narrow from 3 km to the half marathon and wider at either end, not any uncertainty about the athlete, which neither model can see.
- **One conversion everywhere.** The plan's `expected_vdot` was already a VDOT turned into a time by `time_for_vdot`, so the plan's expected line and the measured one could only be compared through the same conversion.

On the store as of 2026-11-16 the switch moved the headline little: the newest `best_efforts_vdot` is 0.7% below the old anchor's VDOT, and its predicted time is 1.1% slower than Riegel's from that anchor at 5 km, 0.6% at 10 km and 1.1% at the half marathon.

## Why there is no critical speed model

### The model

The hyperbolic relation between speed and time to exhaustion, in its distance form:

$$
D = CS \cdot t + D' .
$$

$CS$, the critical speed, is the asymptote: roughly the highest speed that can be sustained aerobically.
$D'$ is the finite distance available above it, the anaerobic reserve, typically one to three hundred metres for a runner.
It was fitted by ordinary least squares in $(t, D)$ over the per-distance bests in the 90-day window, and a prediction was $t = (D - D') / CS$.

### What it did on efforts that were not races

The model assumes every point is a maximal effort at its duration.
The window's bests are not.
On the store as of 2026-10-06 the window held a best at six distances, here by their VDOT against the highest of them, the 10 km's:

| distance | VDOT against the 10 km |
| --- | --- |
| 1 km | -0.2% |
| 1 mile | -7.8% |
| 3 km | -2.4% |
| 5 km | -0.7% |
| 10 km | 0 |
| 15 km | -22.7% |

The 15 km is a window inside an easy long run, and in a least-squares fit over $t$ the longest point has the most leverage.
With $CS$ and $D'$ against the fit without the 15 km, and each predicted time against the window's own best at that distance:

| fitted over | $CS$ | $D'$ | 1 km | 5 km | 10 km |
| --- | --- | --- | --- | --- | --- |
| all six bests | 0.79 | 5.3 | 0.22 | 1.10 | 1.18 |
| without the 15 km | 1 | 1 | 1.02 | 1.01 | 1.00 |

With the easy 15 km in, the slope is the long run's pace and the intercept is three times a runner's reserve, so the model predicted a 10 km 18% slower than the one the window holds, a kilometre in under a quarter of the window's own best time, and a half marathon 23% slower than the clean fit's.
On the store as of 2026-09-05 the same fit gave a $CS$ within 2% of this one and a $D'$ four times the 2026-10-06 clean fit's, so this was the model's standing behaviour on this history, not one bad window.

### Why it was removed rather than repaired

Without the 15 km the fit is sensible, but keeping it out takes a rule: a duration cap, or a minimum VDOT relative to the best.
Either is a constant chosen to make the model behave on these inputs rather than measured from anything.
A clean fit would still err at the long end, because $CS$ cannot be held for the hours a half marathon or a marathon takes.
And what it contributed was the width of the Riegel and Cameron range: it set whichever end was further out, so the range it produced measured the model's misfit rather than any uncertainty about the athlete.

## The prediction from ordinary runs

### Why the raw estimate cannot be inverted

The heart-rate VO2max from `vo2max.md` is a fitness estimate on days the athlete did not race, and inverting the Daniels relation at it gives a time.
Applied raw that time is wrong by a wide margin: over the 188 points the calibration below is fitted on, raw inversion predicts a median 5 km in 26.1% less time than the fastest eligible 5 km in the 42 days up to the run.
The estimate's level is a model output, as its document says, and the inversion inherits every unit of its offset.

### The calibration

It does track performance well enough to calibrate.
The fit is one least-squares regression over the `fitness_series` this module writes, so on the shipped `hr_vo2max`.
A run is a point when it has an `hr_vo2max_smoothed` and at least two eligible 5 km efforts in the 42 days up to and including it; its $x$ is that smoothed estimate and its $y$ is the VDOT of the fastest of those 5 km efforts.
Measured on 2026-11-14 over 188 points:

$$
\mathrm{VDOT} = 0.586 \cdot \mathrm{VO}_2^{\text{hr}} + 5.92, \qquad r = 0.597, \qquad \text{residual SD } 2.30 \text{ VDOT units},
$$

held in `ORDINARY_RUN_CALIBRATION_SLOPE`, `ORDINARY_RUN_CALIBRATION_INTERCEPT` and `ORDINARY_RUN_RESIDUAL_VDOT`.
The residual SD is taken with two degrees of freedom removed, one for each fitted coefficient.
These constants replaced a fit made during design, before this module existed, on an exploratory estimator; "Why it runs slow after a breakthrough effort" below measures what the replacement changed.

`_prediction_vdots` applies the calibration to each day's raw value, and `predict_from_ordinary_run` inverts the smoothed result, and the result plus and minus one residual standard deviation for the band.
The band is computed by inverting at $\mathrm{VDOT} \pm 2.30$ rather than by adding seconds, because time is a nonlinear function of VDOT and a symmetric band in one is asymmetric in the other; `test_the_band_brackets_the_prediction_and_is_not_symmetric_in_time` checks that.
A higher VDOT is a lower time, so `low_s` comes from the upper VDOT.

The response model refuses an `ordinary_runs` model without `low_s` and `high_s`, because **the band is wide**: for a synthetic 5 km in 25:00, from 1.20 minutes faster to 1.34 minutes slower, roughly 5%.

The slope of 0.586 is not a scale factor between the two series, and should not be read as the heart-rate estimate moving faster than performance.
A least-squares slope is $r \cdot \sigma_{\mathrm{VDOT}} / \sigma_{\mathrm{VO}_2^{\text{hr}}}$, and over the 188 points the ratio of standard deviations is 0.98, so a slope well below 1 is almost entirely the correlation, the scatter between the two, rather than a difference in how far each moves.

### Re-measured against the smoothed series

The calibration was fitted on the once-smoothed estimate, and the series applies it to each day's value and then averages over 42 days.
Re-measured on 2026-11-16 with the same selection over 203 points:

| $x$ | slope | intercept | $r$ | residual SD |
| --- | --- | --- | --- | --- |
| `hr_vo2max_smoothed` on the run, the fitted definition | 0.627 | 3.87 | 0.622 | 2.285 |
| the 42-day daily mean of it, as the series smooths it | 0.481 | 11.79 | 0.456 | 2.595 |

The script below recovers that mean by undoing the calibration on the stored `ordinary_runs_vdot`; computing it directly from `hr_vo2max_smoothed` puts the intercept 0.004 lower, at 11.78, and moves no other figure in the row.

Refitting on the series' own smoothing makes the fit worse, a residual SD 0.31 units wider and $r$ 0.456 against 0.622; the second mean adds about three weeks of lag against the 5 km efforts it is scored against.
The fitted definition refitted on the larger store moves the residual SD by 0.015 units, so the constants are kept.
Re-measured on 2026-12-22 over 269 points, leaving out the heart rate some runs start with before the watch finds the pulse ([hr-misreadings.md](hr-misreadings.md)) does not move the slope, 0.599 with those starts and without, and the residual SD goes from 2.435 to 2.420.

### Why this is not the calibration that was rejected

`vo2max.md` records a decision not to calibrate the reported VO2max onto the VDOT scale.
That correction would have adjusted a headline number using an offset derived from our own two models with no external reference, inventing precision.
This one is different in kind: it is a regression of predicted performance on **observed** performance, fitted against the athlete's own recorded efforts, and it reports its own residual as a band on every number it produces.
The reported VO2max stays raw; only the race time derived from it is calibrated.

### Why it runs slow after a breakthrough effort

On the store as of 2026-11-16 the newest `ordinary_runs_vdot` is 2.23 VDOT units below the newest `best_efforts_vdot`, a 10 km 4.9% slower, and the best-efforts time lies just inside the band's fast edge.
Over the 205 runs that carry both, the ordinary-runs value sits a median 1.1 units below, and the best-efforts value is faster than the band on 24% of them and slower on 9%.
The gap has three causes, none of them a defect.

- **It reads typical training.** The calibration's target is the best 5 km inside 42 days of training, and most of those are windows inside training runs rather than races, so the prediction says what training usually shows rather than what the athlete can race.
- **It is regressed toward the middle.** With $r = 0.60$, a regression of VDOT on the estimate pulls every prediction toward the mean VDOT of the points it was fitted on, so it runs slow at the athlete's peaks and fast at the troughs.
- **It is smoothed twice.** One fast run moves the estimate little, and only through heart rate at pace, and a rise reaches the series 41 days late against 23 for the best-efforts series.

The design fit these constants replaced, $\mathrm{VDOT} = 0.510 \cdot \mathrm{VO}_2^{\text{hr}} + 11.60$ with a residual SD of 2.37, was nearer the best efforts on the store as of 2026-11-14 for the wrong reason: it was fitted on an exploratory estimator, and applied to the shipped estimator's 188 points it puts VDOT 1.64 units too high on average, so it was fast everywhere rather than right at that point.

Showing it only where no recent best effort exists was considered and rejected, because measured over the history it would never be shown: on the store as of 2026-11-14, all 190 runs that carried a smoothed estimate also had an eligible best effort of a kilometre or more in the 90 days before them.

## The error that propagates from best efforts

The best-efforts series consumes `best_efforts` directly, so an error there becomes a predicted race time.
The eligibility rule removes the treadmill runs and the efforts the jump detector caught, and the jump detector under-detects badly.
Measured over the real history on 2026-08-30: 330 odometer advances above 6 m/s across 107 of 307 runs, median 14.3 m and the largest 107.8 m in 5 s, against only 50 samples across 31 runs caught by the 12.5 m/s bound the flag uses.
A 107.8 m jump inside a 1 km window credits a kilometre of which a tenth was never run, which is about 25 s off a four-minute kilometre, and that kilometre is the kind of effort that becomes a run's VDOT and one of the three best in the window.
The mean of three dilutes it to a third of the raw value, and the 1 km minimum removes the worst of it, since a jump is a larger fraction of a shorter window, but neither removes it.
Jumps are not corrected, for the reason [best-efforts.md](best-efforts.md) gives, so a series lifted by a short effort can still be too fast by a third of the margin above.

## Deliberately not modelled

- Course, weather and terrain. A prediction is for a flat course on a fair day.
- Taper and race-day effort. The inputs are training efforts; the athlete may race faster than any of them.
- Whether the athlete has ever run the target distance. A marathon prediction for a runner whose longest run is 15 km is an equal-VDOT extrapolation, and nothing in it says so.
- Fitness lost in a break. The series trails a fall by months, as "The lag" measures, and a chart breaks its line where runs are more than 42 days apart rather than drawing across the break.

## Reproducing the numbers

The table, the per-run alternative and the newest values against the removed anchor, on the real store:

```bash
uv run activity-analysis recompute
uv run python - <<'PY'
from pathlib import Path
import numpy as np
import pandas as pd
from activity_analysis.analysis.fitness import (
    MIN_PREDICTION_DISTANCE_M, ORDINARY_RUN_CALIBRATION_INTERCEPT, ORDINARY_RUN_CALIBRATION_SLOPE,
    ORDINARY_RUN_RESIDUAL_VDOT, PREDICTION_TOP_RUNS, PREDICTION_WINDOW_DAYS, SMOOTHING_WINDOW_DAYS,
    time_for_vdot, vdot,
)
from activity_analysis.analysis.smoothing import trailing_mean
from activity_analysis.api import queries
from activity_analysis.config import Paths
from activity_analysis.store.db import connect
cur = connect(Paths(Path("."))).cursor()

# Every fitness_series row on its local day, with its run VDOT over eligible efforts of 1 km up.
runs = cur.execute(f"""
    SELECT f.activity_id, d.local_date, f.hr_vo2max_smoothed x, f.best_efforts_vdot, f.ordinary_runs_vdot
    FROM fitness_series f
    JOIN (SELECT activity_id, {queries.LOCAL_DATE_SQL} local_date FROM activities) d USING (activity_id)
    ORDER BY f.start_time_utc, f.activity_id""").df()
efforts = cur.execute(f"""
    SELECT be.activity_id, be.distance_m, be.elapsed_time_s FROM best_efforts be
    JOIN activity_metrics m USING (activity_id)
    WHERE {queries._EFFORT_ELIGIBLE_SQL} AND be.distance_key IN {queries._VDOT_DISTANCE_KEYS_SQL}
      AND be.distance_m >= {MIN_PREDICTION_DISTANCE_M}""").df()
efforts["v"] = [vdot(d, s) for d, s in zip(efforts.distance_m, efforts.elapsed_time_s)]
runs["v"] = runs.activity_id.map(efforts.groupby("activity_id").v.max())
dates = pd.to_datetime(runs.local_date)
days = pd.date_range(dates.min(), dates.max(), freq="D")

# Each rule's raw daily value.
best1, best3, ordinary = (np.full(len(days), np.nan) for _ in range(3))
for i, day in enumerate(days):
    inside = ((dates > day - pd.Timedelta(days=PREDICTION_WINDOW_DAYS)) & (dates <= day)).to_numpy()
    top = np.sort(runs.v[inside].dropna().to_numpy())[::-1]
    if top.size:
        best1[i], best3[i] = top[0], top[:PREDICTION_TOP_RUNS].mean()
    hr = runs.x[inside].dropna()
    if len(hr):
        ordinary[i] = ORDINARY_RUN_CALIBRATION_SLOPE * hr.iloc[-1] + ORDINARY_RUN_CALIBRATION_INTERCEPT
when = pd.Series(days)
def smooth(raw):
    return pd.Series(trailing_mean(when, pd.Series(raw), window_days=SMOOTHING_WINDOW_DAYS).to_numpy(), index=days)
rules = {
    "best run in 90 days": pd.Series(best1, index=days),
    "mean of three best runs": pd.Series(best3, index=days),
    "best_efforts_vdot": smooth(best3),
    "ordinary runs, unsmoothed": pd.Series(ordinary, index=days),
    "ordinary_runs_vdot": smooth(ordinary),
}
for column in ("best_efforts_vdot", "ordinary_runs_vdot"):
    assert np.allclose(rules[column].reindex(dates), runs[column].astype(float), equal_nan=True), column

# Each rule against the highest run VDOT in the 28 days after the day.
future = pd.Series([runs.v[(dates > d) & (dates <= d + pd.Timedelta(days=28))].max() for d in days], index=days)
for name, s in rules.items():
    step, err = s.diff().abs(), (s - future).dropna()
    print(f"{name:26s} days moving >1 {int((step > 1).sum()):3d}  largest {step.max():.2f}"
          f"  MAE {err.abs().mean():.2f}  bias {err.mean():+.2f}  n {len(err)}")
print("one VDOT unit, % of a 5 km at 40, 45, 50",
      [round(100 * (time_for_vdot(5000, v - 0.5) / time_for_vdot(5000, v + 0.5) - 1), 2) for v in (40, 45, 50)])

# The per-run alternative, against the series per day, on the same run days.
per_run = trailing_mean(dates, pd.Series([
    runs.v[(dates > d - pd.Timedelta(days=PREDICTION_WINDOW_DAYS)) & (dates <= d)]
    .nlargest(PREDICTION_TOP_RUNS).mean() for d in dates]), window_days=SMOOTHING_WINDOW_DAYS)
run_future = pd.Series([runs.v[(dates > d) & (dates <= d + pd.Timedelta(days=28))].max() for d in dates])
gap = dates.diff().dt.days
for label, s in (("per day", runs.best_efforts_vdot.astype(float)), ("per run", per_run)):
    err, step = (s - run_future).dropna(), s.diff().abs()
    print(label, "MAE", round(err.abs().mean(), 2), "n", len(err),
          "steps over 1 (gap, step)", [(int(g), round(x, 2)) for g, x in zip(gap[step > 1], step[step > 1])])

# The newest values, against the removed models' anchor and each other.
best, ordinary_now, _, _ = queries.latest_prediction_vdots(cur)
recent = [r for r in queries.recent_eligible_efforts(cur, window_days=PREDICTION_WINDOW_DAYS)
          if r["distance_m"] >= MIN_PREDICTION_DISTANCE_M]
anchor = max(recent, key=lambda r: vdot(r["distance_m"], r["elapsed_time_s"]))
print("series against the anchor's VDOT, %", round(100 * (best / vdot(anchor["distance_m"], anchor["elapsed_time_s"]) - 1), 1))
for d in (5000.0, 10000.0, 21097.5):
    riegel = anchor["elapsed_time_s"] * (d / anchor["distance_m"]) ** 1.06
    print(d, "against Riegel, %", round(100 * (time_for_vdot(d, best) / riegel - 1), 1),
          "ordinary against best, %", round(100 * (time_for_vdot(d, ordinary_now) / time_for_vdot(d, best) - 1), 1))
print("ordinary minus best now", round(ordinary_now - best, 2))
both = cur.execute("""SELECT ordinary_runs_vdot - best_efforts_vdot d FROM fitness_series
    WHERE ordinary_runs_vdot IS NOT NULL AND best_efforts_vdot IS NOT NULL""").df().d
print("rows", len(both), "median", round(both.median(), 2),
      "best faster than the band", round((both < -ORDINARY_RUN_RESIDUAL_VDOT).mean(), 3),
      "slower", round((both > ORDINARY_RUN_RESIDUAL_VDOT).mean(), 3))

# The calibration re-measured: x on the run, and x as the series smooths it.
df = cur.execute("""
    WITH e AS (
        SELECT a.start_time_utc t, be.elapsed_time_s s FROM best_efforts be
        JOIN activities a USING (activity_id) JOIN activity_metrics m USING (activity_id)
        WHERE m.is_indoor IS FALSE AND be.distance_trusted IS TRUE AND be.distance_key = '5k')
    SELECT f.activity_id, f.start_time_utc, a.utc_offset_s, f.hr_vo2max_smoothed x, min(e.s) best_s
    FROM fitness_series f JOIN activities a USING (activity_id)
    JOIN e ON e.t <= f.start_time_utc AND e.t > f.start_time_utc - INTERVAL 42 DAY
    WHERE f.hr_vo2max_smoothed IS NOT NULL
    GROUP BY ALL HAVING count(*) >= 2""").df()
y = np.array([vdot(5000.0, s) for s in df.best_s])
# ordinary_runs_vdot is linear in x, so undoing the calibration gives x's 42-day daily mean.
x_series = (smooth(ordinary) - ORDINARY_RUN_CALIBRATION_INTERCEPT) / ORDINARY_RUN_CALIBRATION_SLOPE
run_days = pd.to_datetime(df.activity_id.map(runs.set_index("activity_id").local_date))
for label, x in (("on the run", df.x.to_numpy()), ("42-day daily mean", x_series.reindex(run_days).to_numpy())):
    slope, intercept = np.polyfit(x, y, 1)
    print(label, len(x), round(slope, 3), round(intercept, 2), round(np.corrcoef(x, y)[0, 1], 3),
          round((y - (slope * x + intercept)).std(ddof=2), 3))
PY
```

The band, on the real store after a `recompute`: the stored offsets, the quantiles over the scored days, the error against the runs in the window, how the quantiles settle, the out-of-sample coverage and the moves of the series.

```bash
uv run activity-analysis recompute
uv run python - <<'PY'
from pathlib import Path
import numpy as np
import pandas as pd
from activity_analysis.analysis.fitness import (
    BAND_HORIZON_DAYS, BAND_QUANTILES, MIN_PREDICTION_DISTANCE_M, PREDICTION_WINDOW_DAYS,
    _prediction_vdots, time_for_vdot, vdot,
)
from activity_analysis.api import queries
from activity_analysis.config import Paths
from activity_analysis.store.db import connect
cur = connect(Paths(Path("."))).cursor()
runs = cur.execute(f"""
    SELECT f.activity_id, d.local_date, f.best_efforts_vdot b, f.best_efforts_low_vdot lo, f.best_efforts_high_vdot hi
    FROM fitness_series f
    JOIN (SELECT activity_id, {queries.LOCAL_DATE_SQL} local_date FROM activities) d USING (activity_id)
    ORDER BY f.start_time_utc, f.activity_id""").df()
efforts = cur.execute(f"""
    SELECT be.activity_id, be.distance_m, be.elapsed_time_s FROM best_efforts be
    JOIN activity_metrics m USING (activity_id)
    WHERE {queries._EFFORT_ELIGIBLE_SQL} AND be.distance_key IN {queries._VDOT_DISTANCE_KEYS_SQL}
      AND be.distance_m >= {MIN_PREDICTION_DISTANCE_M}""").df()
efforts["v"] = [vdot(d, s) for d, s in zip(efforts.distance_m, efforts.elapsed_time_s)]
runs["v"] = runs.activity_id.map(efforts.groupby("activity_id").v.max())
from activity_analysis.corrections import read as read_corrections
races = read_corrections(Paths(Path("."))).race_ids()
runs["race"] = runs.activity_id.isin(set(cur.execute("SELECT activity_id FROM threshold_readings").df().activity_id) | races)
dates = pd.to_datetime(runs.local_date)
days = pd.date_range(dates.min(), dates.max(), freq="D")

# The series on every day, rebuilt and checked against the stored rows.
day_best = runs.groupby(dates).v.max().reindex(days).to_numpy()
raced = runs.groupby(dates).race.any().reindex(days, fill_value=False).to_numpy()
rows = pd.DataFrame({"local_date": [d.date() for d in days], "hr_vo2max_smoothed": np.nan})
series = _prediction_vdots(rows, pd.Series(day_best), pd.Series(raced))[0].best_efforts_vdot.to_numpy()
assert np.allclose(pd.Series(series, index=days).reindex(dates), runs.b.astype(float), equal_nan=True)
print("stored offsets", round((runs.lo - runs.b).dropna().iloc[0], 2), round((runs.hi - runs.b).dropna().iloc[0], 2))

# Each day's error: the best run in the 28 days after it less the series.
# Scored only where those 28 days held a run that gave a threshold reading or a race;
# `every` is the error on every day, the band before it was scored that way.
n, h = len(days), BAND_HORIZON_DAYS
ahead = [day_best[i + 1 : i + 1 + h] for i in range(n - h)]
future = np.array([np.nanmax(a) if np.isfinite(a).any() else np.nan for a in ahead])
every = future - series[: n - h]
error = np.where([raced[i + 1 : i + 1 + h].any() for i in range(n - h)], every, np.nan)
ok = np.isfinite(error)
e = error[ok]
past = every[np.isfinite(every)]
print("every day", past.size, [round(float(np.quantile(past, q)), 2) for q in BAND_QUANTILES])
print("scored days", e.size, {q: round(float(np.quantile(e, q)), 2) for q in (0.1, 0.16, 0.25, 0.5, 0.75, 0.84, 0.9)})
print("MAE", round(np.abs(e).mean(), 2), "series minus best ahead", round(-e.mean(), 2))

# Against the eligible runs in the 90-day window.
count = np.array([np.isfinite(day_best[max(0, i - PREDICTION_WINDOW_DAYS + 1) : i + 1]).sum() for i in range(n - h)])[ok]
print("rank correlation", round(np.corrcoef(pd.Series(np.abs(e)).rank(), pd.Series(count).rank())[0, 1], 3))
for b, g in pd.Series(e).groupby(pd.cut(pd.Series(count), [0, 3, 6, 10, 15, 20, 30, 1000]), observed=True):
    print(b, len(g), round(g.quantile(0.16), 2), round(g.quantile(0.84), 2), round(g.abs().mean(), 2))

# How the quantiles settle, and the out-of-sample coverage from a year on.
for k in (180, 365, 730, e.size):
    print("first", k, [round(float(np.quantile(e[:k], q)), 2) for q in BAND_QUANTILES])
def coverage(err):
    days_ok = np.flatnonzero(np.isfinite(err))
    hits = []
    for k, j in enumerate(days_ok):
        known = err[days_ok[:k][days_ok[:k] < j - h]]
        if known.size >= 365:
            lo, hi = np.quantile(known, BAND_QUANTILES)
            hits.append(bool(lo <= err[j] <= hi))
    return round(float(np.mean(hits)), 3), len(hits)
print("coverage", coverage(error), "every day", coverage(every))

# Week and four-week moves of the series, and the band at three VDOTs as a share of a 5 km.
full = pd.Series(series, index=days)
for k in (7, 28):
    move = (full - full.shift(k)).dropna().abs()
    print(k, "day move median", round(move.median(), 2), "max", round(move.max(), 2))
low, high = np.quantile(e, BAND_QUANTILES)
for x in (40, 45, 50):
    t = time_for_vdot(5000, x)
    print(x, [round(100 * (time_for_vdot(5000, x + o) / t - 1), 1) for o in (high, low)])
PY
```

The race-day number against past races, and what set it, on the real store after a `recompute`:

```bash
uv run python - <<'PY'
from pathlib import Path
import pandas as pd
from activity_analysis.analysis.fitness import time_for_vdot
from activity_analysis.config import Paths
from activity_analysis.store.db import connect
cur = connect(Paths(Path("."))).cursor()

# Each race's two predictions: the stored one, and the series on the newest row on a day before it.
day = "CAST(timezone('UTC', a.start_time_utc) + to_seconds(coalesce(a.utc_offset_s, 0)) AS DATE)"
races = cur.execute(f"""
    WITH d AS (SELECT f.*, {day} AS on_day FROM fitness_series f JOIN activities a USING (activity_id))
    SELECT s.*, (SELECT best_efforts_vdot FROM d WHERE on_day < {day}
                 ORDER BY d.start_time_utc DESC LIMIT 1) AS series
    FROM race_scorecard s JOIN activities a USING (activity_id)
    WHERE s.predicted_vdot IS NOT NULL""").df()
for name, column in (("race day", "predicted_vdot"), ("series", "series")):
    races[name] = [100 * (s / time_for_vdot(d, v) - 1)
                   for d, s, v in zip(races.distance_m, races.elapsed_time_s, races[column])]
short = races[races.from_best_run]
print("up to 10 km", len(short), "of", len(races))
for name in ("series", "race day"):
    print(name, "mean error %", round(short[name].abs().mean(), 1), "too slow in", int((short[name] < 0).sum()))

# The runs that set the number: their effort, their track and their net slope.
rows = cur.execute(f"""
    WITH d AS (SELECT f.best_efforts_vdot, {day} AS on_day FROM fitness_series f JOIN activities a USING (activity_id))
    SELECT f.activity_id AS run, f.race_day_distance_key AS key, f.race_day_vdot - d.best_efforts_vdot AS over,
           coalesce(m.surface = 'track', FALSE) AND a.recorded_distance_m IS NULL AS uncorrected,
           be.distance_m, be.start_t_s, be.end_t_s
    FROM d JOIN fitness_series f ON d.on_day BETWEEN f.race_day_from AND f.race_day_until
    JOIN activities a ON a.activity_id = f.activity_id
    JOIN activity_metrics m ON m.activity_id = f.activity_id
    JOIN best_efforts be ON be.activity_id = f.activity_id AND be.distance_key = f.race_day_distance_key""").df()
print("below the trend", round((rows.over < 0).mean(), 2), "median above", round(rows.over.median(), 1))
print("uncorrected track", round(rows.uncorrected.mean(), 2), "1 km", round((rows.key == "1k").mean(), 2))
def slope(r):
    z = cur.execute("SELECT altitude_m FROM streams_1hz WHERE activity_id = ? AND t_s BETWEEN ? AND ? "
                    "ORDER BY t_s", [r.run, r.start_t_s, r.end_t_s]).df().altitude_m.dropna()
    return 100 * (z.tail(10).mean() - z.head(10).mean()) / r.distance_m if len(z) >= 30 else float("nan")
runs = rows.drop_duplicates("run")
runs = runs.assign(slope=[slope(r) for r in runs.itertuples()])
print("runs", len(runs), "drop > 1%", int((runs.slope < -1).sum()), "> 0.5%", int((runs.slope < -0.5).sum()),
      "share of days", round(rows.run.isin(runs[runs.slope < -0.5].run).mean(), 2))
PY
```

The lag, on synthetic histories with a run every second day:

```bash
uv run python - <<'PY'
from datetime import date, timedelta
import numpy as np
import pandas as pd
from activity_analysis.analysis.fitness import (
    ORDINARY_RUN_CALIBRATION_INTERCEPT, ORDINARY_RUN_CALIBRATION_SLOPE, _prediction_vdots, smooth_series,
)

offsets = np.arange(-300, 301)  # a row every day, a run every second day
runs_on = offsets % 2 == 0
days = [date(2025, 1, 1) + timedelta(days=int(o)) for o in offsets]

def series(run_vdot=None, hr=None):
    nan = np.full(len(offsets), np.nan)
    hr = nan if hr is None else np.where(runs_on, hr, np.nan)
    run_vdot = nan if run_vdot is None else np.where(runs_on, run_vdot, np.nan)
    rows = pd.DataFrame({"local_date": days,
                         "hr_vo2max_smoothed": smooth_series(pd.Series(pd.to_datetime(days)), pd.Series(hr)).to_numpy()})
    return _prediction_vdots(rows, pd.Series(run_vdot), pd.Series(False, index=range(len(offsets))))[0].set_axis(offsets)

def first(s, hit):
    return int(s[(s.index >= 0) & hit(s)].index[0])

a, b = 40.0, 42.0
up = series(np.where(offsets >= 0, b, a)).best_efforts_vdot
down = series(np.where(offsets >= 0, a, b)).best_efforts_vdot
print("rise: half", first(up, lambda s: s >= (a + b) / 2), "all", first(up, lambda s: s >= b - 1e-9))
print("fall: starts", first(down, lambda s: s < b - 1e-9), "all", first(down, lambda s: s <= a + 1e-9))
one = series(np.where(offsets == 0, b, a)).best_efforts_vdot[lambda s: s.index >= 0]
print("one run: share", round((one.max() - a) / (b - a), 3), "peak", int(one.idxmax()),
      "gone", first(one[one.index > 0], lambda s: s <= a + 1e-9))
r = 0.25 / 7
rise, fall = series(a + r * offsets).best_efforts_vdot, series(a - r * offsets).best_efforts_vdot
print("ramp: rise late by", round((a + r * 200 - rise[200]) / r, 1), "fall late by", round((fall[200] - (a - r * 200)) / r, 1))
o_up = series(hr=np.where(offsets >= 0, 62.0, 60.0)).ordinary_runs_vdot
lo, hi = o_up[-1], o_up.max()
print("ordinary rise: half", first(o_up, lambda s: s >= (lo + hi) / 2), "all", first(o_up, lambda s: s >= hi - 1e-9))
o_ramp = series(hr=60.0 + r * offsets).ordinary_runs_vdot
calibrated = ORDINARY_RUN_CALIBRATION_SLOPE * (60.0 + r * 200) + ORDINARY_RUN_CALIBRATION_INTERCEPT
print("ordinary ramp late by", round((calibrated - o_ramp[200]) / (ORDINARY_RUN_CALIBRATION_SLOPE * r), 1))
PY
```
