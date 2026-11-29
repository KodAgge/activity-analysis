# VO2max against published populations

`analysis/vo2max_norms.py` places each of Garmin's daily VO2max readings in three published populations of the athlete's sex and age on that day.
`recompute` writes the result into `device_vo2max_percentiles`, and the Trends view shows the latest reading's three percentiles side by side, each named with who was tested and how, with the spread between them and the reasons for it.
`/api/fitness` serves the latest reading's placements alone, with the one age they were read at, because an age on every day's reading would give away the birth date in the plan snapshot, which embeds that response.
There is no tier and no badge: the populations disagree by more than any tier boundary is wide.

## The populations

Only openly licensed reference data is bundled.
The two other large sets, the Cooper Institute's norms, which Garmin's own rating on the watch is read from, and the FRIEND registry's, carry no open licence, so neither is in the repository and neither is named on the page.

| Id | Who | Test | Published as | Licence |
| --- | --- | --- | --- | --- |
| `hunt3_treadmill` | HUNT 3 Fitness: healthy volunteers aged 20 to 90 in Nord-Trøndelag, Norway, tested October 2006 to June 2008 | Measured by gas analysis on a treadmill to exhaustion | Mean and SD per sex and decade, 70 and over open-ended (Loe et al. 2013, Table 2) | CC BY |
| `hpi_ekblom_bak_cycle` | Swedish employees aged 20 to 69 at occupational health screenings, 2010 to 2022, smokers and heart rate medication excluded | Estimated from the submaximal Ekblom-Bak cycle test | Seven categories per sex and five-year band, bounded at the 10th, 25th, 40th, 60th, 75th and 90th percentiles (Väisänen et al. 2024, Table 3) | CC BY 4.0 |
| `hpi_astrand_cycle` | The same screenings | Estimated from the submaximal Åstrand cycle test | As above (Table 2) | CC BY 4.0 |

The numbers are transcribed into `vo2max_norms.py` as the papers print them: HUNT 3's row `VO2max (mL·kg−1·min−1)` with its `n` for each decade, and each Swedish category's lower and upper bound with the band's `n`.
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

The value placed is Garmin's unrounded estimate, `maxMet` × 3.5, which differs from the whole number the watch shows by up to 0.49 on the real store.
Against HUNT's men in their twenties, 0.5 near the mean is 2.4 percentile points, so placing the rounded number would move the reading by about the width of the page's rounding to a whole percentile.

The age is whole years on the reading's calendar day, by the rule `age-grading.md` gives, and the band is the population's band holding that age.
A day whose age no band covers has no row for that population: under 20 for all three, and 70 or over for the two Swedish tests.

### Worked example

A synthetic man aged 27 whose watch reads 50.0:

| Population | Band | Percentile |
| --- | --- | --- |
| HUNT 3 | men 20-29, $\mu = 54.4$, $\sigma = 8.4$ | 30.0 |
| Ekblom-Bak test | men 25-29 | 56.2 |
| Åstrand test | men 25-29 | 76.7 |

The same reading is the 30th, the 56th or the 77th percentile, 47 points apart.
On his 30th birthday, with no change in fitness, HUNT 3's band becomes men 30-39 and the reading moves to the 55th; the other two move to their 30-34 bands, the 66th and the 81st.
To reproduce:

```python
from activity_analysis.analysis.vo2max_norms import POPULATIONS, band_for, percentile_in

for age in (27, 30):
    for population in POPULATIONS:
        band = band_for(population.population_id, "male", age)
        print(age, population.population_id, round(percentile_in(band, 50.0).percentile, 1))
```

On the real store, over 248 days of Garmin readings, the three populations put the same day between 41 and 49 percentile points apart, and on every one of those days in the same order: HUNT 3 lowest, the Åstrand test highest.

## Why they disagree

- **Who was tested.** HUNT 3 tested volunteers: of the 12609 residents of the three municipalities chosen for testing who were cleared as suitable, 5633 volunteered. People who volunteer for a maximal treadmill test are likely fitter than those who decline, which would pull its percentiles down for any given reading. The Swedish screenings tested employees whose employers bought occupational health checks.
- **How.** HUNT 3 measured oxygen uptake directly while running; the Swedish tests estimate it from heart rate at a submaximal load on a cycle ergometer. Most people who are not cyclists reach a higher VO2max running than cycling, so a running estimate placed among cycling estimates reads high.
- **Two tests in one population.** The Åstrand and Ekblom-Bak tests estimate differently from the same kind of session, and their tables differ by up to 20 percentile points for one reading in the example above.
- **Garmin's own estimate.** The watch reads heart rate against running speed, the same family as this project's heart rate estimate (`vo2max.md`, "Against Garmin's own"); consumer wearables' estimates are acceptable on average across a group and off by several percent for one person (Molina-Garcia et al. 2022, *Sports Med* 52:1577-1597).

The page leads with the spread for these reasons, and states no tier: a tier boundary would sit in a different place for each line, and a birthday moves the HUNT 3 reading across a decade boundary without any change in fitness.

## What is not modelled

- **No correction between running and cycling.** The gap varies between people and between studies, so any single factor would be a guess presented as a correction.
- **No error band on Garmin's reading.** The watch reports a point estimate with no uncertainty, and a percentage applied by this project would claim a precision the published validations do not support for one person.
- **This project's own VO2max estimates** are not placed: the heart rate estimate runs above Garmin's (`vo2max.md`), and VDOT is a performance index rather than an oxygen uptake.

## Sources

- Loe H, Rognmo Ø, Saltin B, Wisløff U. Aerobic capacity reference data in 3816 healthy men and women 20-90 years. *PLoS ONE* 2013;8:e64319. [doi:10.1371/journal.pone.0064319](https://doi.org/10.1371/journal.pone.0064319). CC BY.
- Väisänen D, Ekblom B, Wallin P, Andersson G, Ekblom-Bak E. Reference values for estimated VO2max by two submaximal cycle tests: the Åstrand-test and the Ekblom-Bak test. *Eur J Appl Physiol* 2024;124:1747-1756. [doi:10.1007/s00421-023-05398-8](https://doi.org/10.1007/s00421-023-05398-8). CC BY 4.0.
