# VO2max against published populations

`analysis/vo2max_norms.py` places each of Garmin's daily VO2max readings in four published populations of the athlete's sex and age on that day.
`recompute` writes the result into `device_vo2max_percentiles`, and the Trends view draws it twice: each population's curve for the athlete's sex and age, with the latest reading as one vertical line crossing each curve at its own percentile, and every reading's percentile in each population over time.
`/api/fitness` serves the latest reading's placements alone, with the one age they were read at, because an age on every day's reading would give away the birth date in the plan snapshot, which embeds that response.
`/api/fitness/populations`, which the snapshot does not read, serves every day's placements with the band each was read in, and the bundled bands the curves are drawn from.
There is no tier and no badge: the populations disagree by more than any tier boundary is wide.

## The populations

Only openly licensed reference data is bundled.
The two other large sets, the Cooper Institute's norms, which Garmin's own rating on the watch is read from, and the FRIEND registry's, carry no open licence, so neither is in the repository and neither is named on the page.

| Id | Who | Test | Published as | Licence |
| --- | --- | --- | --- | --- |
| `hunt3_treadmill` | HUNT 3 Fitness: healthy volunteers aged 20 to 90 in Nord-Trøndelag, Norway, tested October 2006 to June 2008 | Measured by gas analysis on a treadmill to exhaustion | Mean and SD per sex and decade, 70 and over open-ended (Loe et al. 2013, Table 2) | CC BY |
| `hpi_ekblom_bak_cycle` | Swedish employees aged 20 to 69 at occupational health screenings, 2010 to 2022, smokers and heart rate medication excluded | Estimated from the submaximal Ekblom-Bak cycle test | Seven categories per sex and five-year band, bounded at the 10th, 25th, 40th, 60th, 75th and 90th percentiles (Väisänen et al. 2024, Table 3) | CC BY 4.0 |
| `hpi_astrand_cycle` | The same screenings | Estimated from the submaximal Åstrand cycle test | As above (Table 2) | CC BY 4.0 |
| `nhanes_treadmill_estimated` | NHANES 1999-2004: a random sample of the US population aged 20 to 49, weighted to stand for it, tested 1999 to 2004 | Estimated from a submaximal treadmill test | 21 weighted percentiles, the 2.5th to the 97.5th, per sex and decade, tabulated by `scripts/build_vo2max_nhanes.py` from the survey's own files | Public domain |

The HUNT 3 and Swedish numbers are transcribed into `vo2max_norms.py` as the papers print them: HUNT 3's row `VO2max (mL·kg−1·min−1)` with its `n` for each decade, and each Swedish category's lower and upper bound with the band's `n`.
The NHANES numbers are no paper's: they are computed from the survey's files, and "NHANES 1999-2004" below has how.
`tests/test_vo2max_norms.py` checks the published values it spot-reads, that every band's boundaries rise, and that each population covers its published ages exactly once.

## Reading a percentile

**HUNT 3** gives a mean $\mu$ and a standard deviation $\sigma$ per band, so the percentile is read from a normal distribution with those two numbers:

$$
p = 100 \, \Phi\!\left(\frac{x - \mu}{\sigma}\right) = 50 \left(1 + \operatorname{erf} \frac{x - \mu}{\sigma \sqrt 2}\right).
$$

A reading at the mean is the 50th percentile and one SD above it the 84.1st.
The normal shape is an assumption the paper does not test, so the page says "about".
Past the 1st and the 99th percentile the reading is reported as "below the 1st" or "above the 99th" (`NORMAL_PERCENTILE_RANGE`): a band of 199 men cannot resolve a tail finer than that.

**The Swedish screenings** give category bounds, rounded to 0.1, with the 0.1 gap between one category's upper bound and the next one's lower bound.
The percentile boundary is read as the midpoint of that gap: Table 3's men 25-29 have "Average" up to 50.7 and "Somewhat high" from 50.8, so the 60th percentile is at 50.75.
Between two boundaries the percentile is a straight line; below the 10th or above the 90th the reading is reported as "below the 10th" or "above the 90th" (`beyond`), since the table says nothing about where in the tail it lies.

**NHANES** gives 21 percentiles per band, read the same way: a straight line between two neighbouring anchors, and "below the 2.5th" or "above the 97.5th" past the ends.
The page names those two bounds with their half, `97.5th`, because rounding would name a percentile the table does not hold.

The value placed is Garmin's unrounded estimate, `maxMet` × 3.5, which differs from the whole number the watch shows by up to 0.49 on the real store.
Against HUNT's men in their twenties, 0.5 near the mean is 2.4 percentile points, so placing the rounded number would move the reading by about the width of the page's rounding to a whole percentile.

The age is whole years on the reading's calendar day, by the rule `age-grading.md` gives, and the band is the population's band holding that age.
A day whose age no band covers has no row for that population: under 20 for all four, 50 or over for NHANES, and 70 or over for the two Swedish tests.

### Worked example

A synthetic man aged 27 whose watch reads 50.0:

| Population | Band | Percentile |
| --- | --- | --- |
| HUNT 3 | men 20-29, $\mu = 54.4$, $\sigma = 8.4$ | 30.0 |
| Ekblom-Bak test | men 25-29 | 56.2 |
| Åstrand test | men 25-29 | 76.7 |
| NHANES | men 20-29 | 78.9 |

The same reading is the 30th, the 56th, the 77th or the 79th percentile, 49 points apart.
On his 30th birthday, with no change in fitness, HUNT 3's band becomes men 30-39 and the reading moves to the 55th, and NHANES' becomes men 30-39 and it moves to the 85th; the Swedish two move to their 30-34 bands, the 66th and the 81st.
To reproduce:

```python
from activity_analysis.analysis.vo2max_norms import POPULATIONS, band_for, percentile_in

for age in (27, 30):
    for population in POPULATIONS:
        band = band_for(population.population_id, "male", age)
        print(age, population.population_id, round(percentile_in(band, 50.0).percentile, 1))
```

On the real store, over 255 days of Garmin readings, the four populations put the same day between 44 and 50 percentile points apart, with HUNT 3 lowest on every day and the Ekblom-Bak test second.
NHANES is highest on 234 of the 255 days and the Åstrand test on the other 21; the two stay within 4 points of each other on every day.

## NHANES 1999-2004

The US National Health and Nutrition Examination Survey ran a cardiovascular fitness test in three two-year cycles, 1999-2000, 2001-2002 and 2003-2004, on people aged 12 to 49.
No paper prints its percentiles under an open licence, but the survey's files are US federal data in the public domain, so `scripts/build_vo2max_nhanes.py` tabulates them directly and its output is pasted into `vo2max_norms.py`.
The script pins each file's SHA-256, prints the constants, and with `--check` fails when a rebuild differs from the bundled ones.

### The test

A submaximal treadmill test: a warm-up and two three-minute stages, at speeds and grades chosen by sex, age, body mass index and reported activity to bring the heart rate to about 75% of an age-predicted maximum, 220 minus age.
`CVDESVO2`, the estimated VO2max in mL/kg/min, is extrapolated from the heart rates at those known workloads to that maximum, assuming heart rate and oxygen uptake rise linearly together.
People with some heart and lung conditions, on some medications such as beta blockers, or over the protocol's limits for resting heart rate or blood pressure were not tested.

### Who is kept

Every row with a `CVDESVO2`, a positive exam weight and an age of 20 to 49, joined on `SEQN` to the demographics file for sex (`RIAGENDR`) and age (`RIDAGEYR`), less the 55 tested women whose record shows a positive pregnancy result (`RIDEXPRG` 1).
Pregnancy moves both body mass, the denominator, and heart rate at a given load.
That leaves 3247 people, in three ten-year bands per sex, 439 to 677 in each, the bands the published tabulation uses.
Ages 12 to 19 were tested too, and are left out: no other population here covers them, and the published adult tables do not.

### Weights

The percentiles are survey-weighted, so they stand for the US population of those years rather than for who happened to be tested.
NCHS's rule for combining the three cycles into one six-year sample is followed: a 1999-2002 row takes the four-year exam weight `WTMEC4YR` times 2/3, and a 2003-2004 row the two-year weight `WTMEC2YR` times 1/3 (`combined_weight`, which `tests/test_build_vo2max_nhanes.py` checks on a synthetic frame).

### The weighted percentile

A weighted percentile has more than one definition.
This one is SAS PROC SURVEYMEANS's.
Let $x_{(1)} < \dots < x_{(m)}$ be the distinct values in a band and

$$
F(x_{(j)}) = \frac{\sum_{i : x_i \le x_{(j)}} w_i}{\sum_i w_i}
$$

the share of the weight at or below each.
The $p$-th percentile is the straight line between the two distinct values whose $F$ straddles $p/100$:

$$
q_p = x_{(j)} + \frac{p/100 - F(x_{(j)})}{F(x_{(j+1)}) - F(x_{(j)})} \left(x_{(j+1)} - x_{(j)}\right),
$$

or $x_{(1)}$ when $p/100 < F(x_{(1)})$.
Tied values are merged before $F$ is taken, so a tie is one step of the distribution.

### The percentiles tabulated

`NHANES_PERCENTILES` is the 2.5th, the 5th, every 5th from the 10th to the 90th, the 95th and the 97.5th, 21 in all, stored to 0.01 mL/kg/min.

Every 5, because `vo2max_norms` reads a straight line between two anchors and the script prints how far those lines stray from the weighted distribution they stand for.
Measured on 2026-12-10, the largest gap in a band is 1.4 to 2.0 percentile points with anchors every 5, 1.5 to 2.8 every 10, and 1.0 to 1.3 every 2.5.
The sampling error of a median in the smallest band, 439 people, is about 2.4 points before the survey's design effect widens it, so a finer grid would resolve sampling noise.

No further out than the 2.5th and the 97.5th.
At least 10 tested people lie beyond each of those in every band, while the 1st and the 99th rest on 3 to 9.
The top tail also holds estimates up to 132 mL/kg/min, above any VO2max measured in an athlete, which only the extrapolation can produce.

| Band | n | 10th | 50th | 90th |
| --- | --- | --- | --- | --- |
| men 20-29 | 677 | 35.2 | 43.8 | 55.5 |
| men 30-39 | 578 | 33.4 | 41.9 | 53.1 |
| men 40-49 | 469 | 33.2 | 41.0 | 53.9 |
| women 20-29 | 554 | 28.6 | 35.3 | 46.8 |
| women 30-39 | 530 | 27.1 | 34.1 | 46.6 |
| women 40-49 | 439 | 26.0 | 33.6 | 46.3 |

### The cross-check

Wang et al. 2010 tabulated the same three cycles for ages 20 to 49.
Its percentile table is behind a paywall and could not be read when this was built; its abstract prints the weighted mean per sex and decade, which the script prints beside the same means from these rows.
All six of ours are higher, by 0.22 to 0.58 mL/kg/min, 0.5% to 1.7% of the mean.
The paper analysed 3250 people against these 3247, so the rows are nearly the same, and what else differs cannot be read from the abstract.
Capping the estimates at 80 mL/kg/min, as an exclusion of implausible values would, brings the men's three within 0.1 and leaves the women's 0.3 to 0.6 higher.
Near the median of men 20-29, 0.5 mL/kg/min is about 2.5 percentile points, so if the paper's means are the right ones, a reading here sits up to that much higher than in the paper's own table.

### Caveats

- **Estimated, not measured.** The extrapolation assumes the age-predicted maximum, 220 minus age, which can be off by 10 beats or more for one person, and an error there moves that person's estimate with it.
- **The US of 1999 to 2004.** The fitness of a country two decades ago, with its own mix of body mass and activity.
- **Not everyone was tested.** People with some conditions or on some medications were excluded before the test, and about 70% of eligible participants were tested in 1999-2002, so the weights stand for the people who could be tested.
- **Nothing past 49.** The test stopped at 49, so a day at 50 or over has no NHANES row.

## Why they disagree

- **Who was tested.** HUNT 3 tested volunteers: of the 12609 residents of the three municipalities chosen for testing who were cleared as suitable, 5633 volunteered. People who volunteer for a maximal treadmill test are likely fitter than those who decline, which would pull its percentiles down for any given reading. The Swedish screenings tested employees whose employers bought occupational health checks. NHANES tested a random sample of US residents, and its weights make the tested stand for the US population of 1999 to 2004 aged 20 to 49, people who would not volunteer for a fitness test included.
- **How.** HUNT 3 measured oxygen uptake directly while running; the Swedish tests estimate it from heart rate at a submaximal load on a cycle ergometer, and NHANES from heart rate at a submaximal load on a treadmill. Most people who are not cyclists reach a higher VO2max running than cycling, so a running estimate placed among cycling estimates reads high.
- **Two tests in one population.** The Åstrand and Ekblom-Bak tests estimate differently from the same kind of session, and their tables differ by up to 20 percentile points for one reading in the example above.
- **Garmin's own estimate.** The watch reads heart rate against running speed, the same family as this project's heart rate estimate (`vo2max.md`, "Against Garmin's own"); consumer wearables' estimates are acceptable on average across a group and off by several percent for one person (Molina-Garcia et al. 2022, *Sports Med* 52:1577-1597).

The page draws the spread for these reasons, one reading crossing every population's curve, and states no tier: a tier boundary would sit in a different place for each line, and a birthday moves the HUNT 3 reading across a decade boundary without any change in fitness.
The chart over time shows that last point directly: on the first reading in a new age band a population's line steps with no change in the reading, and the hover readout names the new band.

## Drawing the curves

The curves are drawn in the browser from the bundled bands `/api/fitness/populations` serves, and only drawn: every percentile the page prints is the stored one, and its dot sits at the stored value.
A HUNT 3 curve is $p(x) = 100\,\Phi((x - \mu)/\sigma)$ from the 1st to the 99th percentile, where `NORMAL_PERCENTILE_RANGE` stops the reading, so the curve ends where a reading turns into "above the 99th".
JavaScript has no `erf`, so `web/src/charts/populationCurvesMath.ts` uses a Chebyshev fit to `erfc` with a fractional error under $1.2 \times 10^{-7}$, a ten-thousandth of a pixel on any panel here, and finds the two ends by bisection.
A Swedish curve is its six boundaries joined by straight lines, the same reading `_anchored_percentile` makes, from the 10th to the 90th and no further, because the table says nothing about the tails.
An NHANES curve is its 21 anchors joined the same way, from the 2.5th to the 97.5th.
A reading past a curve's end is a hollow dot at the bound the analysis reports, off the end of the curve.

## What is not modelled

- **No correction between running and cycling.** The gap varies between people and between studies, so any single factor would be a guess presented as a correction.
- **No error band on Garmin's reading.** The watch reports a point estimate with no uncertainty, and a percentage applied by this project would claim a precision the published validations do not support for one person.
- **This project's own VO2max estimates** are not placed: the heart rate estimate runs above Garmin's (`vo2max.md`), and VDOT is a performance index rather than an oxygen uptake.

## Sources

- Loe H, Rognmo Ø, Saltin B, Wisløff U. Aerobic capacity reference data in 3816 healthy men and women 20-90 years. *PLoS ONE* 2013;8:e64319. [doi:10.1371/journal.pone.0064319](https://doi.org/10.1371/journal.pone.0064319). CC BY.
- Väisänen D, Ekblom B, Wallin P, Andersson G, Ekblom-Bak E. Reference values for estimated VO2max by two submaximal cycle tests: the Åstrand-test and the Ekblom-Bak test. *Eur J Appl Physiol* 2024;124:1747-1756. [doi:10.1007/s00421-023-05398-8](https://doi.org/10.1007/s00421-023-05398-8). CC BY 4.0.
- Centers for Disease Control and Prevention (CDC). National Center for Health Statistics (NCHS). National Health and Nutrition Examination Survey Data. Hyattsville, MD: U.S. Department of Health and Human Services, Centers for Disease Control and Prevention, 1999-2004. Files `CVX`, `CVX_B`, `CVX_C`, `DEMO`, `DEMO_B` and `DEMO_C` from [wwwn.cdc.gov/Nchs/Data/Nhanes/Public](https://wwwn.cdc.gov/Nchs/Data/Nhanes/Public/). Public domain; the citation is the one NCHS asks for at [NhanesCitation.aspx](https://wwwn.cdc.gov/nchs/nhanes/NhanesCitation.aspx).
- Wang CY, Haskell WL, Farrell SW, LaMonte MJ, Blair SN, Curtin LR, Hughes JP, Burt VL. Cardiorespiratory fitness levels among US adults 20-49 years of age: findings from the 1999-2004 National Health and Nutrition Examination Survey. *Am J Epidemiol* 2010;171:426-435. [doi:10.1093/aje/kwp412](https://doi.org/10.1093/aje/kwp412). The cross-check, from its abstract.
