"""Where a VO2max sits in a published population, for the athlete's sex and age.

Garmin's watch estimates a running VO2max and shows its own rating beside
it, from the Cooper Institute's table. That table is not openly licensed,
and neither is the other large reference set, FRIEND, so neither is bundled.
Three openly licensed sources are, four populations in all, and they are
read here:

- **HUNT 3 Fitness** (Loe et al. 2013, PLoS ONE, CC BY): VO2max measured
  directly, by gas analysis, on a treadmill to exhaustion, in healthy
  Norwegian volunteers aged 20 to 90 tested from 2006 to 2008. Published as a
  mean and standard deviation per sex and decade, so a percentile is read
  from a normal distribution with those two numbers.
- **Swedish occupational health screenings** (Väisänen et al. 2024, Eur J
  Appl Physiol, CC BY 4.0, from the HPI Health Profile Institute database):
  VO2max estimated from a submaximal cycle-ergometer test in Swedish
  workers aged 20 to 69 tested between 2010 and 2022, by two different
  tests, the Åstrand test and the Ekblom-Bak test. Published as the
  boundaries of seven categories, at the 10th, 25th, 40th, 60th, 75th and
  90th percentiles, per sex and five-year band; a percentile is read by
  straight lines between them.
- **NHANES 1999-2004** (US National Center for Health Statistics, public
  domain): VO2max estimated from a submaximal treadmill test in a sample
  of the US population aged 20 to 49, weighted to stand for it. Tabulated
  from the survey's own files by ``scripts/build_vo2max_nhanes.py`` at 21
  weighted percentiles per sex and decade; a percentile is read by straight
  lines between them.

The four disagree, sometimes by tens of percentile points for one reading,
and the disagreement is the finding: who was tested and how decides where a
number lands. docs/reference/math/vo2max-percentiles.md has the derivation,
the transcription and the reasons.

The HUNT 3 and Swedish numbers below are transcribed from the papers'
tables: HUNT 3's Table 2, its row "VO2max (mL·kg−1·min−1)" for each sex and
decade, and the screenings' Tables 2 (Åstrand) and 3 (Ekblom-Bak), each
category's bounds as printed. The NHANES numbers are pasted from the build
script's output.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Any

import pandas as pd

from activity_analysis.analysis.athlete import Athlete, age_on

HUNT_TREADMILL = "hunt3_treadmill"
HPI_ASTRAND_CYCLE = "hpi_astrand_cycle"
HPI_EKBLOM_BAK_CYCLE = "hpi_ekblom_bak_cycle"
NHANES_TREADMILL = "nhanes_treadmill_estimated"


@dataclass(frozen=True)
class Population:
    """A published reference population, named the way the page names it."""

    population_id: str
    name: str
    #: Who was tested, where and when.
    population: str
    #: How VO2max was obtained.
    test: str
    citation: str
    licence: str
    url: str


POPULATIONS: tuple[Population, ...] = (
    Population(
        population_id=HUNT_TREADMILL,
        name="HUNT 3, Norway",
        population="Healthy Norwegian volunteers aged 20 to 90, tested 2006-2008",
        test="Measured on a treadmill to exhaustion",
        citation=(
            "Loe H, Rognmo Ø, Saltin B, Wisløff U. Aerobic capacity reference data in 3816 "
            "healthy men and women 20-90 years. PLoS ONE 2013;8:e64319"
        ),
        licence="CC BY",
        url="https://doi.org/10.1371/journal.pone.0064319",
    ),
    Population(
        population_id=HPI_EKBLOM_BAK_CYCLE,
        name="Swedish workers, Ekblom-Bak test",
        population="Swedish employees aged 20 to 69 in occupational health screenings, 2010-2022",
        test="Estimated from a submaximal cycle test (Ekblom-Bak)",
        citation=(
            "Väisänen D, Ekblom B, Wallin P, Andersson G, Ekblom-Bak E. Reference values for "
            "estimated VO2max by two submaximal cycle tests: the Åstrand-test and the "
            "Ekblom-Bak test. Eur J Appl Physiol 2024;124:1747-1756"
        ),
        licence="CC BY 4.0",
        url="https://doi.org/10.1007/s00421-023-05398-8",
    ),
    Population(
        population_id=HPI_ASTRAND_CYCLE,
        name="Swedish workers, Åstrand test",
        population="Swedish employees aged 20 to 69 in occupational health screenings, 2010-2022",
        test="Estimated from a submaximal cycle test (Åstrand)",
        citation=(
            "Väisänen D, Ekblom B, Wallin P, Andersson G, Ekblom-Bak E. Reference values for "
            "estimated VO2max by two submaximal cycle tests: the Åstrand-test and the "
            "Ekblom-Bak test. Eur J Appl Physiol 2024;124:1747-1756"
        ),
        licence="CC BY 4.0",
        url="https://doi.org/10.1007/s00421-023-05398-8",
    ),
    Population(
        population_id=NHANES_TREADMILL,
        name="NHANES, United States",
        population=(
            "A random sample of the US population aged 20 to 49, weighted to stand for it, "
            "tested 1999-2004"
        ),
        test="Estimated from a submaximal treadmill test",
        citation=(
            "Centers for Disease Control and Prevention (CDC). National Center for Health "
            "Statistics (NCHS). National Health and Nutrition Examination Survey Data. "
            "Hyattsville, MD: U.S. Department of Health and Human Services, Centers for "
            "Disease Control and Prevention, 1999-2004"
        ),
        licence="Public domain",
        url="https://wwwn.cdc.gov/nchs/nhanes/",
    ),
)

#: HUNT 3's Table 2, VO2max in mL/kg/min as mean and standard deviation:
#: (sex, first age, last age or None for the open band, n, mean, sd).
_HUNT_ROWS: tuple[tuple[str, int, int | None, int, float, float], ...] = (
    ("male", 20, 29, 199, 54.4, 8.4),
    ("male", 30, 39, 324, 49.1, 7.5),
    ("male", 40, 49, 526, 47.2, 7.7),
    ("male", 50, 59, 466, 42.6, 7.4),
    ("male", 60, 69, 300, 39.2, 6.7),
    ("male", 70, None, 76, 35.3, 6.5),
    ("female", 20, 29, 215, 43.0, 7.7),
    ("female", 30, 39, 359, 40.0, 6.8),
    ("female", 40, 49, 493, 38.4, 6.9),
    ("female", 50, 59, 428, 34.4, 5.7),
    ("female", 60, 69, 240, 31.1, 5.1),
    ("female", 70, None, 53, 28.3, 5.2),
)

#: The percentiles the screenings' category boundaries fall at: very low is
#: the 0th to 10th, low the 11th to 25th, and so on up to very high.
HPI_PERCENTILES: tuple[float, ...] = (10.0, 25.0, 40.0, 60.0, 75.0, 90.0)

#: The screenings' Tables 2 and 3 as printed: (sex, first age, last age, n,
#: then for each of the six boundaries the upper bound of the category below
#: it and the lower bound of the category above it), in mL/kg/min.
_HPI_ASTRAND_ROWS = (
    (
        "male",
        20,
        24,
        6459,
        (29.8, 29.9, 35.3, 35.4, 39.1, 39.2, 44.1, 44.2, 48.7, 48.8, 56.0, 56.1),
    ),
    (
        "male",
        25,
        29,
        14057,
        (29.8, 29.9, 35.0, 35.1, 39.0, 39.1, 44.3, 44.4, 49.1, 49.2, 56.6, 56.7),
    ),
    (
        "male",
        30,
        34,
        17606,
        (28.4, 28.5, 33.3, 33.4, 37.2, 37.3, 42.3, 42.4, 47.1, 47.2, 54.8, 54.9),
    ),
    (
        "male",
        35,
        39,
        20289,
        (27.0, 27.1, 31.8, 31.9, 35.5, 35.6, 40.4, 40.5, 45.1, 45.2, 52.1, 52.2),
    ),
    (
        "male",
        40,
        44,
        23254,
        (25.9, 26.0, 30.5, 30.6, 34.1, 34.2, 38.9, 39.0, 43.2, 43.3, 50.0, 50.1),
    ),
    (
        "male",
        45,
        49,
        23302,
        (25.0, 25.1, 29.3, 29.4, 32.8, 32.9, 37.3, 37.4, 41.5, 41.6, 47.9, 48.0),
    ),
    (
        "male",
        50,
        54,
        20707,
        (23.8, 23.9, 27.8, 27.9, 31.0, 31.1, 35.3, 35.4, 39.2, 39.3, 45.3, 45.4),
    ),
    (
        "male",
        55,
        59,
        15046,
        (22.6, 22.7, 26.5, 26.6, 29.5, 29.6, 33.7, 33.8, 37.1, 37.2, 42.8, 42.9),
    ),
    (
        "male",
        60,
        64,
        9033,
        (22.0, 22.1, 25.4, 25.5, 28.4, 28.5, 32.1, 32.2, 35.5, 35.6, 40.7, 40.8),
    ),
    (
        "male",
        65,
        69,
        1136,
        (21.5, 21.6, 25.0, 25.1, 27.5, 27.6, 30.9, 31.0, 34.0, 34.1, 39.1, 39.2),
    ),
    (
        "female",
        20,
        24,
        3903,
        (30.3, 30.4, 35.3, 35.4, 39.2, 39.3, 44.4, 44.5, 49.2, 49.3, 56.9, 57.0),
    ),
    (
        "female",
        25,
        29,
        9238,
        (30.2, 30.3, 35.5, 35.6, 39.3, 39.4, 44.9, 45.0, 50.0, 50.1, 57.9, 58.0),
    ),
    (
        "female",
        30,
        34,
        11777,
        (28.8, 28.9, 33.8, 33.9, 37.7, 37.8, 43.1, 43.2, 48.2, 48.3, 55.6, 55.7),
    ),
    (
        "female",
        35,
        39,
        15202,
        (27.0, 27.1, 31.9, 32.0, 35.7, 35.8, 40.7, 40.8, 45.3, 45.4, 52.6, 52.7),
    ),
    (
        "female",
        40,
        44,
        18178,
        (25.6, 25.7, 30.2, 30.3, 34.0, 34.1, 38.8, 38.9, 43.2, 43.3, 50.0, 50.1),
    ),
    (
        "female",
        45,
        49,
        18266,
        (24.3, 24.4, 28.9, 29.0, 32.4, 32.5, 37.1, 37.2, 41.3, 41.4, 48.0, 48.1),
    ),
    (
        "female",
        50,
        54,
        15849,
        (23.1, 23.2, 27.4, 27.5, 30.6, 30.7, 35.1, 35.2, 39.1, 39.2, 45.2, 45.3),
    ),
    (
        "female",
        55,
        59,
        12050,
        (22.1, 22.2, 25.8, 25.9, 28.8, 28.9, 32.9, 33.0, 36.6, 36.7, 42.0, 42.1),
    ),
    (
        "female",
        60,
        64,
        7269,
        (21.2, 21.3, 24.6, 24.7, 27.4, 27.5, 31.1, 31.2, 34.5, 34.6, 40.0, 40.1),
    ),
    (
        "female",
        65,
        69,
        753,
        (20.3, 20.4, 23.7, 23.8, 26.9, 27.0, 30.7, 30.8, 33.3, 33.4, 38.7, 38.8),
    ),
)
_HPI_EB_ROWS = (
    (
        "male",
        20,
        24,
        2221,
        (39.7, 39.8, 45.3, 45.4, 49.0, 49.1, 53.4, 53.5, 56.8, 56.9, 61.6, 61.7),
    ),
    (
        "male",
        25,
        29,
        5449,
        (38.0, 38.1, 43.4, 43.5, 46.8, 46.9, 50.7, 50.8, 54.1, 54.2, 58.6, 58.7),
    ),
    (
        "male",
        30,
        34,
        6702,
        (36.5, 36.6, 41.2, 41.3, 44.5, 44.6, 48.6, 48.7, 51.8, 51.9, 56.4, 56.5),
    ),
    (
        "male",
        35,
        39,
        6757,
        (35.5, 35.6, 39.6, 39.7, 42.8, 42.9, 46.5, 46.6, 49.7, 49.8, 54.3, 54.4),
    ),
    (
        "male",
        40,
        44,
        7676,
        (34.1, 34.2, 38.0, 38.1, 41.0, 41.1, 44.7, 44.8, 47.7, 47.8, 52.0, 52.1),
    ),
    (
        "male",
        45,
        49,
        8360,
        (32.9, 33.0, 36.7, 36.8, 39.4, 39.5, 42.8, 42.9, 45.6, 45.7, 49.9, 50.0),
    ),
    (
        "male",
        50,
        54,
        8535,
        (31.3, 31.4, 34.8, 34.9, 37.4, 37.5, 40.6, 40.7, 43.4, 43.5, 47.6, 47.7),
    ),
    (
        "male",
        55,
        59,
        6437,
        (29.7, 29.8, 33.1, 33.2, 35.5, 35.6, 38.4, 38.5, 40.9, 41.0, 44.7, 44.8),
    ),
    (
        "male",
        60,
        64,
        3785,
        (28.4, 28.5, 31.6, 31.7, 33.9, 34.0, 36.5, 36.6, 38.8, 38.9, 42.6, 42.7),
    ),
    ("male", 65, 69, 491, (27.9, 28.0, 30.6, 30.7, 32.5, 32.6, 35.0, 35.2, 37.7, 37.8, 41.7, 41.8)),
    (
        "female",
        20,
        24,
        1082,
        (30.6, 30.7, 35.3, 35.4, 38.2, 38.3, 41.7, 41.8, 44.7, 44.8, 48.8, 48.9),
    ),
    (
        "female",
        25,
        29,
        3476,
        (30.2, 30.3, 35.1, 35.2, 38.3, 38.4, 41.8, 41.9, 44.6, 44.7, 48.7, 48.8),
    ),
    (
        "female",
        30,
        34,
        4199,
        (29.0, 29.1, 33.4, 33.5, 36.3, 36.4, 39.9, 40.0, 42.9, 43.0, 47.0, 47.1),
    ),
    (
        "female",
        35,
        39,
        4829,
        (28.4, 28.5, 32.8, 32.9, 35.5, 35.6, 39.0, 39.1, 41.7, 41.8, 46.1, 46.2),
    ),
    (
        "female",
        40,
        44,
        5958,
        (27.2, 27.3, 31.3, 31.4, 34.2, 34.3, 37.7, 37.8, 40.6, 40.7, 44.9, 45.0),
    ),
    (
        "female",
        45,
        49,
        6255,
        (26.0, 26.1, 29.8, 29.9, 32.5, 32.6, 36.1, 36.2, 39.0, 39.1, 42.9, 43.0),
    ),
    (
        "female",
        50,
        54,
        5929,
        (25.2, 25.3, 28.8, 28.9, 31.4, 31.5, 34.6, 34.7, 37.3, 37.4, 41.2, 41.3),
    ),
    (
        "female",
        55,
        59,
        4278,
        (24.3, 24.4, 27.6, 27.7, 30.1, 30.2, 33.1, 33.2, 35.7, 35.8, 39.4, 39.5),
    ),
    (
        "female",
        60,
        64,
        2366,
        (23.5, 23.6, 27.0, 27.1, 29.2, 29.3, 31.8, 31.9, 34.0, 34.1, 37.1, 37.2),
    ),
    (
        "female",
        65,
        69,
        258,
        (22.9, 23.0, 26.1, 26.2, 28.5, 28.6, 31.8, 31.9, 33.6, 33.7, 36.6, 36.7),
    ),
)

#: The weighted percentiles NHANES is tabulated at, from the 2.5th to the
#: 97.5th: scripts/build_vo2max_nhanes.py has why these and no further.
NHANES_PERCENTILES: tuple[float, ...] = (
    2.5,
    5.0,
    10.0,
    15.0,
    20.0,
    25.0,
    30.0,
    35.0,
    40.0,
    45.0,
    50.0,
    55.0,
    60.0,
    65.0,
    70.0,
    75.0,
    80.0,
    85.0,
    90.0,
    95.0,
    97.5,
)

#: scripts/build_vo2max_nhanes.py's output: (sex, first age, last age, people
#: tested, then the estimated VO2max in mL/kg/min at each of
#: NHANES_PERCENTILES), survey-weighted over the three cycles.
_NHANES_ROWS = (
    (
        "male",
        20,
        29,
        677,
        (
            31.54,
            32.87,
            35.22,
            36.89,
            37.87,
            38.83,
            40.11,
            41.03,
            42.0,
            42.88,
            43.84,
            44.55,
            45.27,
            46.15,
            47.36,
            48.77,
            50.33,
            52.4,
            55.45,
            59.83,
            66.12,
        ),
    ),
    (
        "male",
        30,
        39,
        578,
        (
            29.87,
            31.88,
            33.35,
            35.16,
            36.38,
            37.29,
            38.0,
            38.87,
            39.98,
            41.06,
            41.88,
            42.8,
            43.81,
            44.95,
            45.84,
            47.0,
            48.25,
            50.04,
            53.06,
            58.68,
            64.18,
        ),
    ),
    (
        "male",
        40,
        49,
        469,
        (
            29.33,
            30.47,
            33.16,
            34.57,
            35.7,
            37.01,
            37.6,
            38.17,
            39.17,
            40.14,
            41.03,
            41.84,
            43.03,
            44.32,
            45.43,
            46.83,
            47.56,
            49.76,
            53.85,
            60.99,
            68.66,
        ),
    ),
    (
        "female",
        20,
        29,
        554,
        (
            25.16,
            26.42,
            28.64,
            29.85,
            30.61,
            31.65,
            32.45,
            33.13,
            33.74,
            34.67,
            35.33,
            35.97,
            37.03,
            38.31,
            39.18,
            40.51,
            41.78,
            43.49,
            46.76,
            50.9,
            56.17,
        ),
    ),
    (
        "female",
        30,
        39,
        530,
        (
            24.13,
            25.25,
            27.1,
            27.92,
            29.14,
            30.47,
            31.13,
            31.8,
            32.55,
            33.24,
            34.12,
            35.29,
            36.27,
            37.55,
            38.98,
            40.11,
            41.5,
            43.82,
            46.55,
            51.18,
            55.16,
        ),
    ),
    (
        "female",
        40,
        49,
        439,
        (
            21.49,
            22.89,
            26.0,
            26.98,
            28.18,
            29.01,
            29.94,
            31.02,
            31.84,
            32.82,
            33.58,
            34.39,
            35.3,
            36.22,
            37.9,
            39.36,
            40.49,
            42.11,
            46.25,
            52.53,
            55.23,
        ),
    ),
)

#: A normal approximation is not read past these, so a reading far out in a
#: tail is "above the 99th" rather than a 99.97th no population of a few
#: hundred can resolve.
NORMAL_PERCENTILE_RANGE: tuple[float, float] = (1.0, 99.0)


@dataclass(frozen=True)
class Band:
    """One sex and age band of one population, with what a percentile is read from."""

    population_id: str
    sex: str
    from_age: int
    to_age: int | None
    n: int
    #: For a normal population, the mean and standard deviation.
    mean: float | None = None
    sd: float | None = None
    #: For an anchored one, (value, percentile) in ascending order.
    anchors: tuple[tuple[float, float], ...] = ()

    @property
    def resolved_percentiles(self) -> tuple[float, float]:
        """The lowest and highest percentile a reading in this band is read at.

        ``NORMAL_PERCENTILE_RANGE`` for a normal band, the first and last
        anchor's for an anchored one: past either, ``percentile_in`` reports
        the bound with ``beyond`` set.
        """
        if self.mean is not None and self.sd is not None:
            return NORMAL_PERCENTILE_RANGE
        return (self.anchors[0][1], self.anchors[-1][1])

    def covers(self, sex: str, age: int) -> bool:
        return (
            sex == self.sex and age >= self.from_age and (self.to_age is None or age <= self.to_age)
        )


def _hpi_bands(population_id: str, rows: Iterable[tuple[Any, ...]]) -> list[Band]:
    bands = []
    for sex, from_age, to_age, n, bounds in rows:
        # A boundary lies between the upper bound printed for the category
        # below it and the lower bound printed for the one above, 0.1 apart
        # at the table's rounding, so it is read as their midpoint.
        values = [(bounds[2 * i] + bounds[2 * i + 1]) / 2 for i in range(len(HPI_PERCENTILES))]
        bands.append(
            Band(
                population_id,
                sex,
                from_age,
                to_age,
                n,
                anchors=tuple(zip(values, HPI_PERCENTILES, strict=True)),
            )
        )
    return bands


BANDS: tuple[Band, ...] = (
    *(
        Band(HUNT_TREADMILL, sex, first, last, n, mean=mean, sd=sd)
        for sex, first, last, n, mean, sd in _HUNT_ROWS
    ),
    *_hpi_bands(HPI_EKBLOM_BAK_CYCLE, _HPI_EB_ROWS),
    *_hpi_bands(HPI_ASTRAND_CYCLE, _HPI_ASTRAND_ROWS),
    *(
        Band(
            NHANES_TREADMILL,
            sex,
            first,
            last,
            n,
            anchors=tuple(zip(values, NHANES_PERCENTILES, strict=True)),
        )
        for sex, first, last, n, values in _NHANES_ROWS
    ),
)


@dataclass(frozen=True)
class Reading:
    """A percentile, and whether the value is past the range the band resolves."""

    percentile: float
    #: below or above when percentile is the band's last anchor
    #: the value lies beyond, else None.
    beyond: str | None


def _normal_percentile(value: float, mean: float, sd: float) -> Reading:
    percentile = 50.0 * (1.0 + math.erf((value - mean) / (sd * math.sqrt(2.0))))
    low, high = NORMAL_PERCENTILE_RANGE
    if percentile < low:
        return Reading(low, "below")
    if percentile > high:
        return Reading(high, "above")
    return Reading(percentile, None)


def _anchored_percentile(value: float, anchors: tuple[tuple[float, float], ...]) -> Reading:
    first_value, first_pct = anchors[0]
    last_value, last_pct = anchors[-1]
    if value < first_value:
        return Reading(first_pct, "below")
    if value > last_value:
        return Reading(last_pct, "above")
    for (low_value, low_pct), (high_value, high_pct) in zip(anchors, anchors[1:], strict=False):
        if low_value <= value <= high_value:
            if high_value == low_value:
                return Reading(high_pct, None)
            share = (value - low_value) / (high_value - low_value)
            return Reading(low_pct + share * (high_pct - low_pct), None)
    raise AssertionError("anchors are ascending, so a value inside them falls between two")


def percentile_in(band: Band, value: float) -> Reading:
    if band.mean is not None and band.sd is not None:
        return _normal_percentile(value, band.mean, band.sd)
    return _anchored_percentile(value, band.anchors)


def band_for(population_id: str, sex: str, age: int) -> Band | None:
    for band in BANDS:
        if band.population_id == population_id and band.covers(sex, age):
            return band
    return None


def vo2max_percentile_rows(readings: pd.DataFrame, athletes: dict[str, Athlete]) -> pd.DataFrame:
    """One row per Garmin reading and population whose bands cover the athlete then.

    readings is the canonical device_vo2max table. The value placed is
    vo2max, Garmin's unrounded estimate, rather than the whole number the
    watch shows, so a reading is not moved by rounding before it is compared.
    """
    columns = [
        "athlete_id",
        "calendar_date",
        "population_id",
        "sex",
        "age_years",
        "band_from_age",
        "band_to_age",
        "percentile",
        "beyond",
    ]
    rows: list[dict[str, Any]] = []
    for reading in readings.to_dict("records"):
        athlete = athletes.get(str(reading["athlete_id"]))
        if athlete is None or athlete.sex is None or athlete.birth_date is None:
            continue
        if pd.isna(reading["vo2max"]):
            continue
        day: date = pd.Timestamp(reading["calendar_date"]).date()
        age = age_on(athlete.birth_date, day)
        for population in POPULATIONS:
            band = band_for(population.population_id, athlete.sex, age)
            if band is None:
                continue
            placed = percentile_in(band, float(reading["vo2max"]))
            rows.append(
                {
                    "athlete_id": athlete.athlete_id,
                    "calendar_date": day,
                    "population_id": population.population_id,
                    "sex": athlete.sex,
                    "age_years": age,
                    "band_from_age": band.from_age,
                    "band_to_age": band.to_age,
                    "percentile": placed.percentile,
                    "beyond": placed.beyond,
                }
            )
    frame = pd.DataFrame(rows, columns=columns)
    if frame.empty:
        return frame
    return frame.astype({"age_years": "int16", "band_from_age": "int16", "band_to_age": "Int16"})
