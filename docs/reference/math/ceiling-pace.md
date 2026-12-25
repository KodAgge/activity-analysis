# The pace that keeps heart rate under a ceiling

A training plan's easy and long runs are written as a heart rate ceiling alone, `up to 150 bpm`.
That says how hard to run and not how fast it is likely to be.
`analysis/ceiling_pace.py` estimates the pace from the athlete's own recent runs, and `recompute` stores one row per whole bpm those runs cover in `ceiling_paces.parquet`.
It knows no plan: the Plan view looks a session's ceiling up in the table.

The ceiling stays the target.
The estimate is worded `about 6:20/km`, and no verdict on a run reads it.

## What "under the ceiling" means

A run is said to keep its heart rate under a ceiling $C$ when 90% of its seconds do, after the first 600 moving seconds, over which heart rate is still climbing.

$$ L = Q_{0.90}(h_t), \quad t > 600 \text{ s},\ v_t > 1 \text{ m/s} $$

$L$ is the run's **level**.
The maximum would let one hill or one bad reading decide it.
The mean leaves about half the run above it: with the mean as the level, runs at or slower than the estimate spent a median 44% of their seconds above the ceiling on the real store, against 1% with the 90th percentile.

## Moving one run to the ceiling

Speed is taken as proportional to the heart rate above rest, so a run at mean speed $\bar v$ with resting heart rate $r$ gives

$$ v(C) = \bar v \, \frac{C - r}{L - r} $$

The share of the heart rate reserve in use equals the share of the oxygen uptake reserve in use ([Swain and Leutholtz 1997](https://pubmed.ncbi.nlm.nih.gov/9139182/)), and the uptake above rest is proportional to speed when a kilometre costs the same at every easy pace.
$r$ is `run_load.rest_bpm`, the resting heart rate in force on the run's day ([threshold-and-load.md](threshold-and-load.md)).

**Worked example.**
A run at 2.5 m/s, 6:40/km, with a level of 130 bpm and a rest of 50 gives, at a ceiling of 122, $2.5 \cdot 72/80 = 2.25$ m/s, 7:24/km.
`tests/test_ceiling_pace.py` and `tests/test_api_training.py` check this arithmetic.

## From runs to one figure

The estimate at $C$ is the median of $v(C)$ over the runs in the 90 days up to the newest one.
The runs are the easy and steady ones ([tags.md](tags.md)) outdoors; other cardio, which counts towards the training load, is not read.
Left out are treadmill runs, runs on a track and runs from a GPX file, whose speed is not comparable, walks, runs without a resting heart rate, and runs with under 600 usable seconds.
Heart rate the watch read wrong at a run's start is already null on the grid ([hr-misreadings.md](hr-misreadings.md)).

There is no figure when it would rest on too little:

| Rule | Constant |
| --- | --- |
| At least 5 runs in the window | `MIN_RUNS` |
| At least 3 of them with a level within 10 bpm of the ceiling | `MIN_NEAR_RUNS`, `NEAR_BPM` |
| The newest run is at most 28 days old when the figure is shown | `MAX_AGE_DAYS`, in the frontend |

The second rule keeps the figure to heart rates the athlete has run at, where the scaling moves the nearby runs by about a tenth at most.
The third is in the frontend because `recompute` does not know the day the page is read.

**A session of over an hour has its own figure.**
Heart rate drifts up over a run, so on the real store pace at the same ceiling was about 5% slower per doubling of the run's length.
Such a session is estimated from runs of over an hour, looked for over 180 days, at least 4 of them with 2 near the ceiling, and never faster than the figure for shorter runs.
Whether a session takes over an hour is decided once for the whole session: from its planned time, or else from the sum of its steps, warm-up included, with a distance taken at the ordinary estimate, the slowest one where the steps have different ceilings.
Without enough such runs it has no figure, rather than the faster one.

**The figure is rounded to the slower 10 seconds.**
Too slow costs an easy run nothing, and too fast breaks the ceiling.
Rounded to the nearest 10 seconds instead, runs over an hour at or slower than the figure spent a median 52% of their seconds above the ceiling.

## How well it does

Each past run on the real store was estimated from the runs of earlier days only, at four ceilings, and compared with what it did: 98 runs, each at four ceilings, of which 226 of 392 were covered.

| Check | Result |
| --- | --- |
| Runs at or slower than the figure, 17 runs | median 1% of the seconds above the ceiling |
| Runs faster than the figure | median 54% above |
| Runs that topped out at the ceiling, 2 to 20% of seconds above it, 23 runs | figure 5.7% slower than run, in the median |
| Mean absolute error on those | 6.4% |
| Figure more than 15 s/km too fast on those | 3% |

The figure is therefore a safe pace and a slow one: a run right at the ceiling is usually about 6% faster than it says.
Two parts of that evidence are thin.
Only 4 runs of over an hour topped out at a ceiling, with a median 4.3% too slow, and the lowest of the four ceilings was reached by one run.

## Alternatives that lost

All were run through the same test.
"Too fast" is more than 15 s/km faster than a run that topped out at the ceiling.

| Method | Too fast | Why it lost |
| --- | --- | --- |
| Invert the per-run slope of [efficiency.md](efficiency.md) | 69% | Within a run heart rate barely follows speed, so the slope is shallow and its inverse runs off |
| Heart rate reserve on the run's mean heart rate | 33% | The mean is half above |
| Mean speed over all steady seconds near the ceiling | 36% | Picks out each run's easy minutes |
| Regression of speed on heart rate between runs | 24% | 78% on runs over an hour; the correlation between runs is only 0.17 to 0.28 |
| The median pace of recent easy runs | 31% | Ignores the ceiling |
| The method above | 0% in the comparison, 3% as shipped | |

The shipped figure differs from the comparison's in applying the cover rules of the table above.

## The committed fixtures

The five runs in `data/examples/` include four easy or steady ones, one short of `MIN_RUNS`, so a store of them alone has an empty `ceiling_paces`.
At a ceiling of 160 bpm, with their device's resting setting of 67, the four give:

| Run | Pace after 600 s | Level | Pace at 160 bpm |
| --- | --- | --- | --- |
| 2026-08-21 | 6:39/km | 168 | 7:14/km |
| 2026-08-23 | 6:19/km | 173 | 7:11/km |
| 2026-08-26 | 7:17/km | 153 | 6:45/km |
| 2026-08-28 | 6:42/km | 167 | 7:12/km |

The three runs that were above the ceiling agree within 3 s/km, though they were run up to 23 s/km apart.
The fourth, scaled up from below, is 27 s/km faster, which is why the median is taken and why runs near the ceiling are asked for.

```python
from pathlib import Path

import pandas as pd

derived = Path("data/derived")
gen = derived / (derived / "CURRENT").read_text().strip()
tags = pd.read_parquet(gen / "activity_tags.parquet").query("kind == 'effort'").set_index("activity_id")["tag"]
rest = pd.read_parquet(gen / "run_load.parquet").set_index("activity_id")["rest_bpm"]
for run, tag in tags[tags.isin(["easy", "steady"])].items():
    grid = pd.read_parquet(gen / f"streams_1hz/{run}.parquet")
    grid = grid[~grid["paused"]].iloc[600:]
    grid = grid[(grid["speed_mps"] > 1) & grid["hr_bpm"].notna()]
    level = grid["hr_bpm"].quantile(0.9)
    at = grid["speed_mps"].mean() * (160 - rest[run]) / (level - rest[run])
    print(run, round(level), round(1000 / at))
```

## Not modelled

- **Hills.** On the real store climbing moved the pace at a ceiling by about 3% either way, and the figure is for the athlete's usual terrain.
- **Heat, wind, sleep and fatigue.** All raise heart rate at a pace, and the figure does not know the day.
- **Fitness gained since the runs.** The median sits about half a window back, so after a quick gain the figure is slow.
- **Strides and other hard parts of a session.** The figure is for the step run by the ceiling, not for the session's average.
