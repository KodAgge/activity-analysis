"""Placing a VO2max in a published population, against known analytic answers."""

from __future__ import annotations

from datetime import date

import pandas as pd
import pytest

from activity_analysis.analysis.athlete import Athlete
from activity_analysis.analysis.vo2max_norms import (
    BANDS,
    HPI_ASTRAND_CYCLE,
    HPI_EKBLOM_BAK_CYCLE,
    HPI_PERCENTILES,
    HUNT_TREADMILL,
    POPULATIONS,
    Band,
    band_for,
    percentile_in,
    vo2max_percentile_rows,
)


def test_a_normal_band_reads_the_mean_as_the_median_and_one_sd_as_the_84th():
    band = Band(HUNT_TREADMILL, "male", 20, 29, 100, mean=50.0, sd=5.0)
    assert percentile_in(band, 50.0).percentile == pytest.approx(50.0)
    # Phi(1) = 0.841345.
    assert percentile_in(band, 55.0).percentile == pytest.approx(84.1345, abs=1e-3)
    assert percentile_in(band, 45.0).percentile == pytest.approx(15.8655, abs=1e-3)


def test_a_normal_band_is_not_read_past_the_1st_and_99th():
    band = Band(HUNT_TREADMILL, "male", 20, 29, 100, mean=50.0, sd=5.0)
    high = percentile_in(band, 70.0)
    low = percentile_in(band, 30.0)
    assert (high.percentile, high.beyond) == (99.0, "above")
    assert (low.percentile, low.beyond) == (1.0, "below")


def test_an_anchored_band_interpolates_in_a_straight_line():
    band = Band(
        HPI_EKBLOM_BAK_CYCLE,
        "male",
        25,
        29,
        100,
        anchors=((30.0, 10.0), (40.0, 25.0), (50.0, 60.0), (60.0, 90.0)),
    )
    assert percentile_in(band, 40.0).percentile == pytest.approx(25.0)
    # A quarter of the way from 40 (25th) to 50 (60th).
    assert percentile_in(band, 42.5).percentile == pytest.approx(33.75)
    reading = percentile_in(band, 61.0)
    assert (reading.percentile, reading.beyond) == (90.0, "above")
    reading = percentile_in(band, 29.0)
    assert (reading.percentile, reading.beyond) == (10.0, "below")


def test_the_screenings_boundaries_are_the_midpoints_of_the_printed_bounds():
    # Table 3, men 25-29: Average is 46.9-50.7 and Somewhat high 50.8-54.1, so
    # the 60th percentile sits at 50.75.
    band = band_for(HPI_EKBLOM_BAK_CYCLE, "male", 27)
    assert band is not None
    assert dict((pct, value) for value, pct in band.anchors)[60.0] == pytest.approx(50.75)
    assert percentile_in(band, 50.75).percentile == pytest.approx(60.0)


def test_hunts_men_in_their_twenties_are_the_published_mean_and_sd():
    band = band_for(HUNT_TREADMILL, "male", 25)
    assert band is not None
    assert (band.mean, band.sd, band.n) == (54.4, 8.4, 199)


def test_every_anchored_band_rises_and_every_normal_band_has_a_spread():
    for band in BANDS:
        if band.mean is None:
            values = [value for value, _ in band.anchors]
            assert values == sorted(values), band
            assert [pct for _, pct in band.anchors] == list(HPI_PERCENTILES)
        else:
            assert band.sd is not None and band.sd > 0


@pytest.mark.parametrize("sex", ["male", "female"])
def test_each_population_covers_its_published_ages_without_overlap(sex: str):
    for population, ages in (
        (HUNT_TREADMILL, range(20, 101)),
        (HPI_EKBLOM_BAK_CYCLE, range(20, 70)),
        (HPI_ASTRAND_CYCLE, range(20, 70)),
    ):
        for age in ages:
            matching = [
                band for band in BANDS if band.population_id == population and band.covers(sex, age)
            ]
            assert len(matching) == 1, (population, sex, age)
        assert band_for(population, sex, 19) is None
    assert band_for(HPI_ASTRAND_CYCLE, sex, 70) is None


def test_neither_unlicensed_population_is_bundled():
    names = " ".join(f"{p.population_id} {p.name} {p.citation}" for p in POPULATIONS).lower()
    assert "friend" not in names and "cooper" not in names


def test_rows_place_each_reading_in_each_covering_population_at_that_days_age():
    readings = pd.DataFrame(
        [
            {"athlete_id": "default", "calendar_date": date(2026, 6, 14), "vo2max": 54.4},
            {"athlete_id": "default", "calendar_date": date(2026, 6, 15), "vo2max": 49.1},
        ]
    )
    athlete = Athlete("default", "male", "setting", date(1996, 6, 15), "setting")
    rows = vo2max_percentile_rows(readings, {"default": athlete})
    hunt = rows[rows["population_id"] == HUNT_TREADMILL].set_index("calendar_date")
    # 29 the day before the birthday, compared with HUNT's 20-29 at its mean;
    # 30 on it, with 30-39 at that band's mean.
    assert hunt.loc[date(2026, 6, 14), "age_years"] == 29
    assert hunt.loc[date(2026, 6, 14), "percentile"] == pytest.approx(50.0)
    assert hunt.loc[date(2026, 6, 15), "band_from_age"] == 30
    assert hunt.loc[date(2026, 6, 15), "percentile"] == pytest.approx(50.0)
    assert len(rows) == 6


def test_no_rows_without_a_sex_or_a_birth_date():
    readings = pd.DataFrame(
        [{"athlete_id": "default", "calendar_date": date(2026, 6, 14), "vo2max": 50.0}]
    )
    unknown = Athlete("default", "male", "fit", None, None)
    assert vo2max_percentile_rows(readings, {"default": unknown}).empty
