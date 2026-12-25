# The chance of a goal

Modules: `src/activity_analysis/analysis/goal_odds.py`, functions `needed_vdot`, `expected_ceiling` and `odds`; `src/activity_analysis/plan/odds.py`, function `goal_odds`; the errors come from `best_efforts_errors` in `src/activity_analysis/analysis/fitness.py`.

The Plan view's on-track card says how likely the plan's target is, as a percentage and over time.
The number is how often this runner's own past runs beat the prediction by as much as the target needs.

## The definition

Three quantities, all in VDOT:

- $G$, what the target needs: `vdot` of the goal distance and target time. For a marathon the time is first divided by 1.05, or 1.08 on under 40 km a week, as [plan-rules.md](plan-rules.md), "The verdict", has it.
- $E$, what the best-efforts series is expected to stand at on race day.
- $e_i$, the series' past errors: on each scored day, the best run of the next 28 days less the series that day. [predictions.md](predictions.md), "The band on the best-efforts series", has which days are scored. `recompute` stores them in `prediction_errors.parquet`.

The odds are the share of the past errors that reach the gap:

$$
P = \frac{\#\{i : e_i \ge G - E\}}{n}
$$

A goal 1 VDOT above the expected series is as likely as it has been that the best run of four weeks beat the series by 1 or more.
No distribution is fitted: the share is counted, so a skewed history keeps its skew.
Below 365 scored days, where the band is not drawn either, there is no number.

### What is expected on race day

On day $d$, with $S(d)$ the series on its newest run and $L$ the plan's expected line:

$$
E(d) = \min\bigl(S(d) + L(\text{race}) - L(d),\; C(d)\bigr)
$$

$L$ starts on the day the version was written, at the series' value then, and runs through each week's `expected_vdot` to the race week's.
So the plan's gain is spent as its weeks pass, and what the runner has gained shows in $S$.
A runner on the plan's line keeps the same $E$; one who gains nothing loses the gain the plan had set for the weeks gone.
$C(d)$ is the verdict's cap: 6% faster than $S(d)$ in time, or the highest value held in two years when that is higher.

On the day a version is written $E$ is its race week's `expected_vdot`, so $G - E$ is the gap the verdict was read from.
Both take $G$ and $C$ from the same functions.

## The word and the number

The card has one word, the plan's verdict, and this number beside it.

| Gap | Verdict | Share of errors that reach it |
| --- | --- | --- |
| $G - E \le 0$ | likely | the share of errors at or above 0, 60% on 771 scored days |
| up to the band's fast edge | possible | from there down to 16% |
| above it | unlikely | under 16%, since the edge is the 84th percentile |

The last two hold on any history, because the band's edge is a quantile of the same errors.
The first does not: on a history whose four-week bests mostly fell short of the series, a goal at the expected value is `likely` with odds under one half.

The word is also held at `possible`, whatever the number, when the race is over 16 weeks away or no recent effort is near its distance.
And it is as old as the plan, while the number moves with training.

Neither reads the expected race time the trajectory draws ([predictions.md](predictions.md), "The expected race time"), so that line can look more hopeful than both.

## How well it holds

Measured on the maintainer's store, asking on each day whether the best run of a later four-week span would reach the series plus $-3$ to $+7$ VDOT, in steps of 0.5.
Only errors known on that day were counted, and a day needed 365 of them.
Past days have no stored plan, so the plan's gain is 0 here.

| Four weeks starting | Days | Mean distance between the odds and what happened | Bias |
| --- | --- | --- | --- |
| at once | 380 | 5.0 points | 0.3 too low |
| 8 weeks on | 336 | 10.1 points | 1.2 too low |
| 16 weeks on | 293 | 12.1 points | 5.9 too high |

**Sixteen weeks ahead the odds are about two and a half times as far off as for the coming four weeks.**
Fitness has moved by then, in either direction, and the errors were measured over four weeks.
The extremes suffer: odds averaging 11% came true 24% of the time, and odds averaging 84% did 39%.
Read odds given months before a race as nearer one half than they say.
The card calls the figure rough while the race is more than 8 weeks away, `ROUGH_PAST_WEEKS` in `web/src/charts/goalOddsMath.ts`: at 8 weeks it was already off by twice as much as for the coming four.

The days overlap: 380 days are about 18 separate four-week spans of one runner, so a difference of a few points between two methods is noise.
The number is therefore shown to the nearest 5 points, as `Under 5%` or `Over 95%` at the ends.

**Races go better than the odds.**
Most of the maintainer's scored races beat the series the day before, and the odds of their results averaged under one half, where one half would be right.
The series averages three runs over 42 days, so it trails a runner who is improving, and most scored spans hold a hard run and no race.
From five races on, the card says how many of the runner's own beat the series the day before, `race_scorecard.trend_vdot`, whichever way they fell.

## What was tried and rejected

**Starting from the race-day number**, the best single run of 90 days ([predictions.md](predictions.md), "The race-day number").
Its odds for the coming four weeks were off by 6.2 points against the series' 5.0, inside the noise, and 16 weeks ahead by 16 points.
It also leaves the gap the verdict is read from, so the word and the number could disagree about the same plan.

**The race-day number plus the plan's gain.**
Much of a plan's gain is the series catching up with runs already done, and the race-day number already holds the best of those.
On the 71 scored days with the most catching up left, 1.5 VDOT or more, the sum was above the best run of the next four weeks every time.

**Errors measured 16 weeks ahead**, for a race that far off.
They hold years of large gains, which a runner at their highest level will not repeat, and gave odds 16 points too high.

**A normal distribution around the expected value.**
It needs a spread and a centre, and both would come from these same errors.

## What is left out

- The error in $E$ itself. A plan's gain is a forecast of training not yet done, and no past plan was scored against what followed it.
- The weather, the course and the day.
- An injury or a missed block, until it shows in the series.
- The band's own uncertainty: one runner, a few years.

## Over time

Each day is given the odds that could have been given that day: the runs up to it, the errors whose 28 days were over at the newest run, and the version and target then in force.
A new target or race date therefore makes a step and leaves the days before it as they were.

A version counts from the day it was written, since the store keeps no date of acceptance.
Before the first acceptance the newest proposal is in force; after it, the accepted ones.
The line ends the day before the race.
An archived goal's ends earlier when another goal took over, the day before that goal's first accepted version was written.
That goal is the next one whose first accepted version was written after this goal's, so one written before it and accepted later does not end the line.
A version written without an `expected_vdot` for the race week, and a goal under 1 km, have none.

The errors come from the `recompute` that last ran, so correcting an old run can change a past day's odds.

## Reproducing the figures

On any store with 365 scored days, from the checkout, with the store root as the argument; it takes about 5 s:

```bash
uv run python - . <<'PY'
import sys
from pathlib import Path
import numpy as np, pandas as pd
from activity_analysis.analysis.fitness import BAND_HORIZON_DAYS as H, MIN_BAND_SCORED_DAYS
from activity_analysis.api import queries
from activity_analysis.config import Paths
from activity_analysis.store.db import connect

cur = connect(Paths(Path(sys.argv[1]))).cursor()
stored = pd.DataFrame(queries.best_efforts_by_day(cur), columns=["day", "v"]).groupby("day").v.last()
stored.index = pd.to_datetime(stored.index)
series = stored.astype(float).resample("D").ffill()
scored = pd.DataFrame(queries.prediction_errors(cur), columns=["day", "e"])
error = scored.set_index(pd.to_datetime(scored.day)).e.reindex(series.index).to_numpy()
series = series.to_numpy()
known = error[np.isfinite(error)]
print("scored", known.size, "at least 0:", round((known >= 0).mean(), 3))

gaps = np.arange(-3, 7.01, 0.5)
for lead in (0, 56, 112):
    said, was = [], []
    for i in range(len(series) - lead):
        past = error[: max(0, i - H + 1)]
        past = past[np.isfinite(past)]
        # The best run of the four weeks that start `lead` days on, less the series today.
        later = error[i + lead] + series[i + lead] - series[i]
        if past.size >= MIN_BAND_SCORED_DAYS and np.isfinite(later):
            said += [(past >= g).mean() for g in gaps]
            was += [later >= g for g in gaps]
    said, was = np.array(said), np.array(was, float)
    bins = np.digitize(said, [0.05, 0.16, 0.3, 0.5, 0.65, 0.8, 0.95])
    pairs = [(said[bins == b].mean(), was[bins == b].mean(), (bins == b).sum()) for b in sorted(set(bins))]
    off = sum(n * abs(p - y) for p, y, n in pairs) / said.size
    print(lead, "days", said.size // gaps.size, "off by", round(100 * off, 1), "bias", round(100 * (said - was).mean(), 1))
    print("  ", [(round(float(p), 2), round(float(y), 2)) for p, y, _ in pairs])

races = cur.execute("SELECT result_vdot r, trend_vdot t FROM race_scorecard").df().dropna()
print("races", len(races), "ahead", int((races.r > races.t).sum()), "odds of the results", round(np.mean([(known >= g).mean() for g in races.r - races.t]), 2))
PY
```

`tests/test_goal_odds.py` checks the definition on synthetic series, and that on the day a version is written its odds are read from the verdict's gap.
