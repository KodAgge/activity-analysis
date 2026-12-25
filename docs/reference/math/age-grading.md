# Age grading

`analysis/age_grade.py` grades each eligible best effort against the standard for the runner's sex and age on the day it was run.
`recompute` writes the result into `age_grades`, and the Records view puts it beside each record and in the readout of each effort, and draws the bands as reference lines.

## The grade

For a sex $s$, a distance $D$ and a whole age $a$, the table gives an **open standard** $T_\text{open}(s, D)$ in seconds and an **age factor** $f(s, D, a)$ with $0 < f \le 1$.
The standard for that age is the open standard scaled up by the factor:

$$
T_\text{age}(s, D, a) = \frac{T_\text{open}(s, D)}{f(s, D, a)}
$$

and a time $t$ at that distance grades

$$
g = \frac{T_\text{age}(s, D, a)}{t}.
$$

So $g = 1$ is the standard itself, a time twice the standard grades 50%, and the grade is a ratio of times, so it is linear in speed: a 1% faster time raises it by 1% of itself.
Through the open ages the factor is exactly 1: for men it is 1 at every distance from 22 to 29 in the 2025 tables, and at 5 km $f = 0.9999$ at 30, so the grade of a man in his twenties moves only with his times.

### A worked example on the fixtures

`run-2026-08-28.fit`, the reference activity, has a 5 km best effort of 1967.85 s.
For a synthetic man born on 1 January 1990, who is 36 on that day, the table gives $T_\text{open} = 769$ s and $f(36) = 0.9755$:

$$
T_\text{age} = \frac{769}{0.9755} = 788.31 \text{ s}, \qquad g = \frac{788.31}{1967.85} = 0.4006,
$$

which the Records view prints as `40.1%`.
To reproduce it, and the other fourteen grades of the five fixtures under the same birth date:

```python
import shutil, tempfile
from datetime import date
from pathlib import Path

from activity_analysis import settings
from activity_analysis.analysis.pipeline import recompute
from activity_analysis.config import Paths
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.store.writer import read_age_grades

with tempfile.TemporaryDirectory() as tmp:
    dump = Path(tmp) / "dump"
    dump.mkdir()
    for fit in Path("data/examples").glob("*.fit"):
        shutil.copy(fit, dump / fit.name)
    paths = Paths(Path(tmp) / "store")
    ingest(paths, dump)
    settings.write(paths, "default", settings.AthleteSettings(birth_date=date(1990, 1, 1)))
    recompute(paths)
    print(read_age_grades(paths))
```

The fixtures' FIT files name their wearer male, which is where the sex comes from; see "Where sex and age come from" below.

## The table

`src/activity_analysis/data/age_grade_road_2025.parquet` is the 2025 road running standards compiled by Alan Jones from Tom Bernhard's single-age bests, approved by USA Track & Field's Masters Long Distance Running Council on 2025-01-10, as published at [AlanLyttonJones/Age-Grade-Tables](https://github.com/AlanLyttonJones/Age-Grade-Tables) under CC0 1.0.
`scripts/build_age_grades.py` builds it from `MaleRoadStd2025.xlsx` (version 2025-07-27) and `FemaleRoadStd2025.xlsx` at commit `061cb85`, checks each file's SHA-256, and records the provenance.
It holds one row per sex, distance and age from 5 to 100: 2 sexes, 22 distances and 96 ages, 4224 rows.
The script reads the workbooks with the standard library's `zipfile` and `xml.etree`, so the build adds no dependency; `--check` rebuilds in memory and exits 1 if the committed file differs, and `tests/test_build_age_grades.py` does the same comparison whenever the pinned sources can be fetched.

The tables are built at four distances, 5 km, 10 km, the half marathon and the marathon, and every other column is interpolated between them in the logarithm of distance, as the source's `Readme.txt` describes.
The open standard sits near the best time ever run on the road at that distance; for men at 5 km it is 769 s, 12:49.

### Which distances are graded

A best effort is graded when its distance is one of the table's columns, matched to within 0.5 m (`DISTANCE_MATCH_M`).
Thirteen of the 22 extracted distances are: 1 mile, 5, 6 and 8 km, 5 miles, 10 and 15 km, 10 miles, 20 km, the half marathon, 25 and 30 km and the marathon.
400 m, 1, 2, 3 and 4 km, 3 miles, 8 miles, 15 miles and 35 km have no column, and the page leaves their grade out rather than interpolating one: the source interpolates only between the distances it built, and this project would be inventing a standard.
On the real store, 899 of 3140 best efforts are graded: the eligible ones at those thirteen distances.

### Which efforts are graded

An effort is graded only when it is **eligible** under the records' rule (`docs/reference/derived-layer.md`, "Records exclude the efforts the best-efforts invariant above says they must"): its run is explicitly not indoor and its distance is trusted.
A treadmill effort's distance comes from an uncalibrated footpod, and an untrusted one holds a jump in the recorded distance, so either would be graded against a world-class standard over a distance it did not cover.
A null flag counts as not eligible, as it does for records.

### Age on the day

The age is whole years on the effort's **local** calendar day, the run's start plus its UTC offset, the day the records ladder files it under (`analysis.fitness.local_date`).
It rises on the birthday; someone born on 29 February turns a year older on 1 March in a year without one, because 28 February still falls before the birthday in calendar order.
The table is per whole year, and the calculators that use it read whole years too, so the factor is not interpolated by fractional age.
The men's 5 km factor is 1 to 29, falls 0.01% to 30 and then by up to 0.6% a year to 35, and by 0.9% a year at 60, which is the size of the step a birthday makes in the grade at those ages.

## The bands

By the convention of masters athletics, 60% is called local class, 70% regional class, 80% national class and 90% world class, and nothing below 60% has a name.
They are names for ranges of the grade, not rankings of any population, and the frontend's `format.ageGradeBand` is the one place they are defined.
The chart a distance opens on Records draws the time that grades each band, $T_\text{age} / g_\text{band}$, as a dashed line: every band the efforts cross, and the next band above the best grade, so the line a runner is working towards is always on the panel.
The line steps where $T_\text{age}$ changes, at the first graded effort after a birthday (`progressionMath.ageGradeBandLines`).

## Where sex and age come from

`analysis/athlete.py` resolves both per athlete, the first source that holds a value winning:

1. The setting, `activity-analysis athlete --sex … --birth-date …`, stored in `data/athlete.json`.
2. A Garmin export's `DI_CONNECT/DI-Connect-User/user_profile.json`: `gender` and `birthDate`. `ingest` reads only those two fields and stores them in the canonical `athlete_details` table.
3. For sex only, FIT's `user_profile.gender`, which `ingest` stores per activity in `profile_observations.sex`; the most recent observation that names one wins.
   The Venu 2 Plus writes no age and no year of birth into its FIT files, so no FIT file supplies a birth date.

The setting wins because it is the one place the athlete stated the value on purpose, and it is how an athlete picks the other table if they prefer it.
With no sex or no birth date, nothing is graded and the pages say which is missing and how to supply it.
`profile_observations` rows a store wrote before `sex` existed read it as null until their files are ingested again with `--force`; the Garmin export's profile is a new file to the ledger, so re-running `ingest` on an export already stored fills both without `--force`.

**The birth date itself is never served.**
No DuckDB view exposes `athlete_details`, and the derived `athlete` table says only whether a birth date is known and where it came from.
The dated grades imply the age, though: an effort's `standard_s`, or its grade times its time, is $T_\text{age}$ for one age in the public table, so on the local server the birthday can be narrowed to between the last run before the step and the first after it, as the band lines on Records' chart show.
The plan snapshot, the one file the app writes into a folder that may sync off the machine, embeds no records and no progression, and the one age it carries is the latest Garmin VO2max reading's, which the populations were read at (`vo2max-percentiles.md`).

## What the grade does not account for

- **Course and conditions.** The table is for road racing on certified courses; a training run's best 5 km inside a longer run, on hills or in heat, grades lower than the same fitness would on race day.
- **Track.** The track standards for 5000 m and 10000 m are faster than the road's, so a track race graded here reads high; World Masters Athletics' track tables exist, and their licence was not checked.
- **GPS distance.** The grade is proportional to $1/t$ at a fixed nominal distance, so a race the watch measured 3% short is graded about 3% low at the official distance it really was, until the athlete gives that distance; see [best-efforts.md](best-efforts.md#correcting-a-run-to-its-official-distance).
- **The records rule.** Only the effort's own time is graded, so a 5 km inside a 10 km race is graded as a 5 km.

## Rejected

- **A finish-time percentile.** Race-result percentiles by sex and age exist only without an open licence, and their population is whoever entered and finished, walkers included at 5 km, so the same time ranks high there and below local class here; the grade is an absolute scale that does not depend on who turned up.
- **Computing the grade on read.** The age on each effort's day and the table lookup are a metric, and `CLAUDE.md` rules out compute-on-read; `recompute` stores it and the API reads it.
- **Reading the `.xlsx` at run time.** The package ships a small Parquet file, as it does for places, so nothing at run time parses a spreadsheet.
