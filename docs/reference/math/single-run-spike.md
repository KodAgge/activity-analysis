# The single-run spike

Each run's distance against the longest run of the 30 days before it.

Implemented in `src/activity_analysis/analysis/run_spike.py`.
Tested in `tests/test_run_spike.py` against synthetic run sequences with known answers.
Stored as `activity_metrics.longest_prior_30d_m` and `activity_metrics.longest_prior_30d_ratio` from `ANALYSIS_VERSION` 17.

## Definition

For a run starting at instant $t$ with canonical distance $d$, over every run $j$ in the running history:

$$L(t) = \max \{\, d_j : t - 30\,\text{d} \le t_j < t \,\}, \qquad L(t) = 0 \text{ when the set is empty}$$

$$r = \frac{d}{L(t)}, \qquad \text{null when } L(t) = 0$$

$L(t)$ is `longest_prior_30d_m` and $r$ is `longest_prior_30d_ratio`.
A ratio of 1.14 is a run 14% longer than any run in the previous 30 days, and 0.5 a run half the length of the longest.

$L(t)$ is null, and $r$ with it, when $t - 30\,\text{d}$ falls before the first run in the history.
A run with no distance of its own has $L(t)$ and no ratio, and is left out of every other run's maximum.

The window is $30 \times 24$ hours of instants, closed at its start and open at the run.
A second run on the same day is measured against the first.

## Why this quantity

Frandsen et al. (2025) followed 5205 runners with Garmin devices for 18 months, through 588 071 sessions, and 1820 of them (35%) reported an overuse running-related injury.
They compared three ways of measuring a change in load: each session's distance against the longest run of the previous 30 days, the acute:chronic workload ratio of one week against the three before it, and the week-to-week ratio.
For the single session, against a reference of a regression or an increase of up to 10%, the adjusted hazard rate ratios of overuse injury were:

| Single-session distance against the longest of the previous 30 days | Hazard rate ratio | 95% CI |
| --- | --- | --- |
| up to 10% longer, or shorter (reference) | 1 | |
| more than 10% to 30% longer, "small spike" | 1.64 | 1.31 to 2.05 |
| more than 30% to 100% longer, "moderate spike" | 1.52 | 1.16 to 2.00 |
| more than 100% longer, "large spike" | 2.28 | 1.50 to 3.48 |

The acute:chronic workload ratio showed a negative dose-response relationship, and the week-to-week ratio no relationship.
The weekly 10% rule has a randomised test of its own: Buist et al. (2008) gave 532 novice runners either a standard 8-week programme or a graded 13-week one built on it, and injury incidence was 20.3% and 20.8%.

So the single session is the unit this project stores, and the weekly distance stays in `training_load` for the training plan to read as a secondary check.
`docs/reference/math/threshold-and-load.md` explains why the acute:chronic ratio is not stored.

The figures above were taken from the paper's abstract (Br J Sports Med 2025;59:1203-1210, doi:10.1136/bjsports-2024-109380) as published on the Aarhus University research portal, since the journal's page refused automated access.
The full text, with the model's covariates and the injury definition in detail, was not read.

## What the evidence does and does not support

- **It is an association.** The cohort is observational, so a spike and an injury could share a cause, such as a race the runner had been building towards.
- **The bands are not a dose-response.** The moderate band's ratio is lower than the small band's, with overlapping intervals; the paper supports "more than 10% is associated with more injuries", not a curve.
- **The 10% is the reference band's edge, not a fitted threshold.** The study chose the bands; nothing says 9% is safe and 11% is not.
- **The cohort is mostly recreational**: a mean age of 45.8 years and 22% women. Whether the same holds for a competitive runner, or for one returning after a break, which the 30-day window cannot tell from a novice, is not tested.
- **The outcome is self-reported** overuse injury that reduced running.

## The decision: the 10% line is drawn

This project's stance on load, in `threshold-and-load.md`, is that no threshold on it is enforced in code, because the evidence for one is weak.
On 2026-11-16 the maintainer chose to draw the published 10% line beside the ratio on the activity page and the Overview, over showing the ratio with no line, citing the cohort above.
That choice covers this one reference line.

- The analysis layer stores the ratio and no threshold: `run_spike.py` holds no 10%.
- The line is `web/src/components/runSpikeMath.ts`'s `SPIKE_REFERENCE_RATIO`, drawn dashed on a scale beside the run, with a caption naming the study and calling it an association in an observational study, not a rule.
- Nothing turns on it: the bar is one colour on either side, no word such as "risk" or "over" is printed, and no alarm, badge or score is derived from it.
- The training plan skill reads the same 10% as guidance it may depart from with a stated reason; `plan propose` checks nothing about it.

## Why the canonical distance, treadmill runs included

Both sides of the ratio read `activities.distance_m`, the device's session total, for every run.

Indoors the 1 Hz grid's odometer is a footpod estimate.
On the real store the two differ by a median of 1.9% and at most 17.6% on the 82 treadmill runs, and every other distance in this project, including the activity page's header, reads the session total; `units.md` has the argument.

Treadmill runs are kept on both sides because their distance was run, as `tags.md` keeps a long treadmill run a long run and `training_load` counts its distance.
Measured on the real store on 2026-11-16, 351 runs:

| Variant | Runs with a ratio over 1.10 | Runs whose side of 1.10 changes against the stored rule |
| --- | --- | --- |
| Stored: canonical distance, treadmill runs included | 32 of 347 | |
| The grid's odometer in place of the canonical distance | 33 of 347 | 1 |
| Treadmill runs removed from both sides | 33 of 267 | 6 of the 269 outdoor runs |

Removing treadmill runs would let an outdoor run after weeks on a treadmill read as a step from nothing, which is what moves the six.
Five treadmill runs are themselves over 1.10, and a treadmill run is the longest prior run of two others.
The demo store has no treadmill runs, so it says nothing either way.

## When there is no ratio

Two cases have no ratio, and the store keeps them apart because they mean different things.

**No run in the 30 days.**
$L(t)$ is 0.0, which the store knows: the history covers the window and holds no run in it.
The ratio is null, since nothing divides by zero, and the activity page says the run was the first in 30 days.
Every run is then a step up from nothing, the case the study's critics name, a runner returning after a break, which a 30-day window cannot tell from a beginner.
On the demo store this is 1 of 568 runs, the first run back from its scripted five-week injury, and the nine runs after it read 1.17, 0.55, 0.55, 0.85, 1.00, 1.40, 0.61, 0.71 and 2.00 as the rebuilt long run grows from the short returning runs.
On the real store it is 2 of 351.
The Overview ranks such a run above any ratio when it picks the week's biggest step.

**A window reaching before the history.**
$L(t)$ and the ratio are null.
A run less than 30 days after the first run in the store may follow runs the store never saw, so its longest prior run is not known, and 0.0 would claim a fact the store does not hold.
This is the same argument `rest-days.md` makes for the first run's null gap.
On the committed fixtures it is every run: all five fall within 8 days of the first.
On the demo store it is 14 of 568 runs, and on the real store 2 of 351.
The API serves the reason as `spike_absent_reason`, and tells it from a file written before `ANALYSIS_VERSION` 17 by the row's version.

The history starts at the first run, not the first activity of any sport.
An activity of another sport says the watch was in use, not that the athlete was running.

## Measured

The demo store, built with `--end 2026-11-16`, holds 568 runs, 553 with a ratio.
Its median ratio is 0.44 and its 90th and 95th percentiles 1.00, since its long runs repeat the same joined loops week after week.
12 of the 553 are over 1.10: three in the rebuild after the injury, the 12-hour ultra at 2.92, and eight long runs that add a loop.

The real store, 351 runs on 2026-11-16, has 347 with a ratio.
The median is 0.48, the 90th percentile 1.08, the 95th 1.33 and the 99th 1.53.
By the study's bands, 315 runs (90.8%) are in the reference band, 13 (3.7%) are 10% to 30% longer, 18 (5.2%) 30% to 100% longer and 1 (0.3%) more than twice the longest.

## Reproducing the measurement

```python
from pathlib import Path

import pandas as pd
from activity_analysis.analysis.run_spike import longest_prior_runs
from activity_analysis.config import Paths

paths = Paths(root=Path("<store root>"))
acts = pd.read_parquet(paths.activities_parquet)
walks = set(pd.read_parquet(paths.sport_reclassifications_parquet)["activity_id"])
runs = acts[(acts["sport"] == "running") & ~acts["activity_id"].isin(walks)]
out = longest_prior_runs(runs[["activity_id", "start_time_utc", "distance_m"]])
ratio = out["longest_prior_30d_ratio"].dropna()
print(len(out), out["longest_prior_30d_m"].isna().sum(), (out["longest_prior_30d_m"] == 0).sum())
print((ratio > 1.10).sum(), ratio.quantile([0.5, 0.9, 0.95, 0.99]))
```

The treadmill variants replace `distance_m` with `activity_metrics.distance_m`, or drop the runs whose `activity_metrics.is_indoor` is true, and compare which side of 1.10 each run falls on.

## Deliberately not modelled

- **A threshold in the derived layer.** The ratio is stored without one; see "The decision" above.
- **Pace, terrain or time on feet.** The study measured distance, so the ratio reads distance; a hilly 10 km and a flat one count alike.
- **A run's own history before the store.** A run near the start of the history is unknown rather than estimated.
- **Other sports.** A long hike or ride in the 30 days does not count as the longest run, for the reason `rest-days.md` gives for runs only.
- **The bands as categories.** The stored ratio is continuous; the 30% and 100% edges of the moderate and large bands are not stored or drawn, since only the 10% line was chosen.
