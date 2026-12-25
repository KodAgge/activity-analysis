# Heart rate the watch read wrong at the start of a run

A wrist sensor can take minutes to find the pulse, and until it does it writes a heart rate 20 to 50 bpm under the true one.
This document says how such a start is recognised, what every figure does without it, and how the training load of those minutes is estimated.

Implemented in `src/activity_analysis/analysis/hr_misreading.py`, called once per run by `analysis/pipeline.py` right after the 1 Hz grid is built.
Tested in `tests/test_hr_misreading.py` against synthetic runs on both sides of every limit, and in `tests/test_hr_misreading_pipeline.py` for what each table then holds.

Two kinds of figure appear below.
Those from the committed fixtures are reproduced by the script at the end.
Those from the real store were measured on 2026-12-22 over its 337 runs of more than 15 minutes, and are quoted as counts and proportions.

## How it shows

Heart rate follows effort slowly.
After a change of pace it approaches its new level over a minute or more, so a rise of 20 bpm within 30 seconds needs a cause that is itself sudden and large: a sprint, a hill, a restart after standing still.

When a wrist sensor finds the pulse, the recording jumps by that much with none of those present.
On the real store the whole rise at such a step has a median of 30 bpm and is at least 20 on all 117 runs, at a pace and cadence that did not change.
The middle four fifths of it take a median of 9 seconds.

So the evidence is the step and the absence of a cause, and both are stored and shown on the run's page: when the step came, how far and how fast heart rate rose, and pace and cadence in the minute before and after.

## The rule

Heart rate is first read through a centred 7 second running median, so one odd sample neither makes a step nor hides one.
A second $k$ starts a step when all of the following hold.

| Condition | Limit | What it rules out |
| --- | --- | --- |
| Rise from $k$ to $k + 30$ s | at least 20 bpm | an ordinary change of effort |
| Mean of up to 180 s after the rise, less the mean of the 180 s before $k$ | at least 15 bpm | a spike that falls back |
| Running without a walk or a stop from $k - 180$ s to the end of the rise | every second at 9:00/km or faster | the first three minutes of a run, and a restart |
| Running after the rise | at least 60 s | a step at the end of a rep or a run, which cannot be shown to stay |
| Largest gain in speed from $k - 120$ s to the end of the rise | under 0.4 m/s | a faster pace |
| Largest gain in cadence over the same seconds | under 8 spm | a surge the speed channel smooths away |
| Largest gain in altitude over the same seconds | under 6 m | a climb |
| Every earlier minute of running read too low as well | see below | a sensor that lost the pulse later, and an easy warm-up |

Speed and cadence are 30 second means and medians for the gains, and a gain is the largest rise from any second to a later one.
A channel the run did not record, such as altitude on a treadmill, rules nothing out.

**Low since the start.**
The stretch is said to begin at the run's first second, so each earlier minute has to support that.
From the third minute on, each block of 60 seconds is compared with the level after the step.
It read too low when its mean lies more than

$$15 + 30 \cdot \max(0,\ \bar v_{180} - \bar v_\text{block})\ \text{bpm}$$

under that level, where $\bar v_{180}$ is the mean speed of the 180 s before the step and $\bar v_\text{block}$ the block's own.
The second term is the most a slower pace can lower a real heart rate: from standing at 60 bpm to a maximum of 190 bpm at 4.5 m/s is 29 bpm per m/s.
One earlier minute that read right rejects the step.
A block with under 30 seconds of running with heart rate says nothing either way.

When more than one step qualifies, the stretch ends at the last: the sensor found the pulse in stages.
The wrong stretch runs from the first second to the one where nine tenths of the rise is done.

The step stored as evidence is the whole rise from $k$ to $k + 30$, so the run's page never shows less than the rule asked for.
It starts at the last second still at or below the heart rate at $k$ and ends at the first second at or above the one at $k + 30$, which makes it at least 20 bpm in at most 30 seconds.
Pace and cadence before it are read over the minute up to its start, and those after it over the minute from its end.

The rule prefers missing a wrong start to discarding a right one.
Every condition above can only reject.

## How sure it is

No run in the store was recorded with a chest strap beside the watch, so no step has been checked against a true heart rate.
The rule was checked in two other ways.

**Its mirror image.**
A real cause that the conditions fail to see, such as a badly recorded hill, would produce sudden falls as readily as sudden rises.
So the rule was run again with every change reversed, which finds falls of 20 bpm in 30 seconds with no slowdown, no drop in cadence and no descent.

| Rule | Rises | Falls |
| --- | ---: | ---: |
| As above | 117 (35% of runs) | 0 |
| Without "low since the start" | 124 | 5 |

Falls under the same conditions are what chance and unseen causes produce.
None of 337 runs has one that also read too high since the start, against 117 with a rise.

**By eye.**
All 117 were plotted with pace, cadence and altitude, as were the 36 runs whose step fell just short of a limit.
The 117 all end in a near-vertical step at an even pace.
Many of the 36 look like the same fault and are kept as recorded, which is the direction the rule is meant to be wrong in.

**The opposite explanation.**
A wrist sensor can also lock on to the arm's swing, and a step up could be a sensor that read right and then jumped to the cadence.
The level after the step lies within 5 bpm of the cadence on 3% of the 117 runs, against 20% of all three-minute stretches in the runs that are not flagged, so the later level is not the cadence.

**The limits.**
No value of the 20 bpm separates right from wrong sharply: a lower one finds more runs and, without "low since the start", more falls.

| Least rise | Rises | Falls | Rises without "low since the start" | Falls without it |
| --- | ---: | ---: | ---: | ---: |
| 15 bpm | 132 | 1 | 143 | 10 |
| 18 bpm | 121 | 0 | 130 | 7 |
| 20 bpm | 117 | 0 | 124 | 5 |
| 25 bpm | 97 | 0 | 98 | 3 |

20 bpm is kept because it leaves some distance to the first fall.

Treadmill runs are flagged twice as often as outdoor ones, 52% against 26%.
The stretch lasts a median of 9 minutes, 4.6 to 22.8 minutes between the 5th and 95th percentile, and more than half of the run on 15 runs.

**On the committed fixtures** the rule flags none of the five runs.
Lowering the first minutes of each by 25 bpm tests it with a known answer:

| Fixture | 8 min | 10 min | 12 min | 15 min |
| --- | --- | --- | --- | --- |
| `run-2026-08-21` | found, 16 s late | found, 6 s late | found | found, 23 s late |
| `run-2026-08-23` | missed | found | found | missed |
| `run-2026-08-25` | missed | missed | missed | missed |
| `run-2026-08-26` | missed | missed | missed | missed |
| `run-2026-08-28` | found | found | found | found, 26 s late |

The misses have a cause for a rise beside the step, a change of pace, a walk or a climb, or too little running before it.
The late ends take a few right seconds with the wrong ones.

## Only the start

Seven runs, 2%, have a qualifying rise later in the run and heart rate that read right before it, against 5 with a fall.
Those two counts do not differ by enough to say that a later rise is the sensor's, so later rises are left alone.
A sensor that loses the pulse in the middle of a run is not corrected.

A step in the first three minutes is not looked for either.
Heart rate is then climbing for real, and at most 4 runs have one.

## What each figure does without it

The grid's `hr_bpm` is null through the stretch and `hr_recorded_bpm` keeps what the watch wrote, so every reader of the grid leaves the same seconds out without knowing the rule.
Canonical data is not touched.

| Figure | What it does |
| --- | --- |
| Time in zone, estimated zones, heart rate histogram, and the Overview's zone history, which sums the histogram | The stretch counts in no zone |
| Average heart rate of a run, a lap, a split or a best effort | The mean of the seconds left, and none when they are under half of those recorded |
| Highest heart rate of a run | The device's own: the wrong readings are the low ones |
| Highest heart rate of a lap | The highest of the seconds left, null with the average |
| Heart rate and cadence at the reference paces | The heart rate fit reads the seconds left; cadence is unchanged |
| Aerobic decoupling | Compares the seconds left after the warm-up, [efficiency.md](efficiency.md#aerobic-decoupling) |
| Effort tag | Read from the seconds left, and no tag when they are under half of the run, [tags.md](tags.md) |
| Threshold heart rate | The seconds are cut from a reading's window, [threshold-and-load.md](threshold-and-load.md#the-stop-guard) |
| VO2max from heart rate | Segments holding a null second do not qualify, [vo2max.md](vo2max.md) |
| Peak heart rate behind the load's maximum | Read from the seconds left; no run's changed |
| Training load | Estimated, below |
| The heart rate chart on the run's page | Draws what was recorded, with the stretch shaded and dimmed |
| The page of another sport | Unchanged: the rule judges runs only, so its average, highest and chart are as recorded |

On the real store this leaves out 8% of the time in zone.
Heart rate at the median reference pace, as a 42-day mean, rises by a median 3.5 bpm.
Fifteen runs lose their effort tag, and ten become all out rather than steady.
The threshold estimate moves by at most 0.6 bpm.

## What the load counts instead

A run's load is a sum over its seconds, so leaving seconds out would say they cost nothing.
Counting them at the recorded heart rate says they cost less than they did.
They are therefore counted at an estimate, and the load alone reads it.

The estimate starts from what is known: the mean heart rate $L$ over the minutes after the step, and that an ordinary run at an even effort climbs towards such a level.
That climb follows the logarithm of time closely, so with $t_L$ the middle of the minutes $L$ was read over,

$$\widehat{\text{hr}}(t) = L - 11 \ln\frac{t_L}{t}.$$

11 bpm for each factor of $e$ means 7.6 bpm for each doubling of the time run: a run at 160 bpm after 12 minutes is put at 152 after 6 and 145 after 3.

**Where 11 comes from, and what it leaves.**
104 real runs that read right had their first minutes hidden, and the estimate was compared with what was recorded.
The errors are of the hidden stretch's own load:

| Hidden | Median error, rising estimate | 80th percentile of its size | Median error, flat at $L$ |
| --- | ---: | ---: | ---: |
| 5 min | +7% | 23% | +40% |
| 10 min | +2% | 18% | +30% |
| 15 min | -1% | 16% | +25% |
| 20 min | +1% | 16% | +25% |
| 30 min | 0% | 17% | +24% |

As a share of the whole run's load the median size of the error is 0.7% to 3.8%.

One constant serves every effort.
Split into thirds by effort, the easiest and middle thirds stay within 4% at every length, and the hardest third is overestimated by 15% at 5 minutes and 11% at 10, because heart rate rises faster at the start of a hard run.
That is under about 2% of such a run's load.

On the fixtures, the load of a run lowered by 25 bpm for its first 8 to 15 minutes reads 4% to 13% too low as recorded, and between 3.3% too low and 3.5% too high with the estimate.

**What it changes.**
On the real store the total load rises by 3.4%, 2.6% to 4.3% in any one year.
A flagged run's load rises by a median 9%, and the estimated part is a median 19% of it.
Fitness, the 42-day mean of the load, rises by a median 3.5%.

`run_load.trimp_estimated` stores the estimated part, and every page that shows the load of a flagged run says how much of it is estimated.
`training_load_weekly.trimp_estimated` sums it per week, which the Trends view reads its share from.

## Rejected alternatives

- **Correcting the recorded values instead of leaving them out.**
  The recording before the step does not hold the true heart rate at an offset: its distance from the later level varies within the stretch.
- **Filling the stretch for every figure.**
  Zones, decoupling and heart rate at pace would then be measuring the estimate's own shape.
- **A flat estimate at the level after the step.**
  It overstates the stretch by a quarter or more, as the table shows, because it skips the climb every run starts with.
- **Leaving the load as recorded.**
  It is 4% to 13% low on the fixtures above.
- **A general outlier filter over the whole run.**
  The mirror test does not support one, as "Only the start" says.
- **Comparing with the athlete's usual heart rate at that pace.**
  A low heart rate at a pace is what getting fitter looks like, so the rule would discard the change this application exists to show.

## Deliberately not modelled

- **Starts that read wrong without a step.**
  A sensor that drifts up to the true value over a minute or more looks like a warm-up and is kept.
- **Starts that read too high.**
  A sensor can follow the cadence instead of the pulse. None was found by the mirrored rule.
- **Which device or strap was worn.**
  The rule reads the recording alone and would treat a chest strap's step the same way.

## Reproducing it

The fixture figures, from the repository root:

```python
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from activity_analysis.analysis import hr_misreading as hm
from activity_analysis.analysis.resample import resample_to_1hz
from activity_analysis.analysis.trimp import run_trimp
from activity_analysis.ingest.fit_reader import read_fit
from activity_analysis.ingest.normalize import normalize
from activity_analysis.models import SOURCE_STRAVA_FIT

for path in sorted(Path("data/examples").glob("*.fit")):
    activity = normalize(read_fit(path), source=SOURCE_STRAVA_FIT, source_file=path.name,
                         source_file_sha256="x", athlete_id="t",
                         ingested_at=datetime(2026, 12, 22, tzinfo=UTC))
    grid = resample_to_1hz(activity.streams)
    grid["hr_recorded_bpm"] = grid["hr_bpm"]
    true = run_trimp(grid, 45, 207)
    print(path.stem, "read wrong:", hm.find_misreading(grid) is not None)
    for minutes in (8, 10, 12, 15):
        for low in (15, 25, 35):
            wrong = grid.copy()
            early = wrong["t_s"] < 60 * minutes
            wrong.loc[early, "hr_bpm"] -= low
            wrong["hr_recorded_bpm"] = wrong["hr_bpm"]
            found = hm.find_misreading(wrong)
            if found is None:
                print(f"  {minutes} min {low} bpm low: missed")
                continue
            left = hm.leave_out(wrong, found)
            filled = run_trimp(hm.estimated_heart_rate(left, found), 45, 207)
            as_read = run_trimp(wrong, 45, 207)
            print(f"  {minutes} min {low} bpm low: ends {found.end_t_s - 60 * minutes:+.0f} s off,"
                  f" load as read {100 * (as_read / true - 1):+.1f}%, estimated {100 * (filled / true - 1):+.1f}%")
```

The store's counts, against a store that has been recomputed:

```python
from activity_analysis.analysis import hr_misreading as hm
from activity_analysis.config import default_paths
from activity_analysis.store.db import connect
from activity_analysis.store.writer import read_derived_stream


class Mirrored(hm._Run):
    """The same run with every change reversed, so that the rule finds falls."""

    def __init__(self, grid):
        super().__init__(grid)
        for name in ("hr", "speed", "cadence", "altitude", "smooth_speed", "smooth_cadence"):
            setattr(self, name, -getattr(self, name))


paths = default_paths()
recorded = hm._Run
rises = falls = runs = 0
for (activity_id,) in connect(paths).execute("select activity_id from activity_metrics").fetchall():
    grid = read_derived_stream(paths, activity_id)
    grid["hr_bpm"] = grid["hr_recorded_bpm"]
    runs += len(grid) > 900
    rises += hm.find_misreading(grid) is not None
    hm._Run = Mirrored
    falls += hm.find_misreading(grid) is not None
    hm._Run = recorded
print(runs, "runs over 15 minutes:", rises, "rises,", falls, "falls")
```
