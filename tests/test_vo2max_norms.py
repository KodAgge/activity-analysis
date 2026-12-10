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
    NHANES_PERCENTILES,
    NHANES_TREADMILL,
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
    percentiles = {
        HPI_ASTRAND_CYCLE: HPI_PERCENTILES,
        HPI_EKBLOM_BAK_CYCLE: HPI_PERCENTILES,
        NHANES_TREADMILL: NHANES_PERCENTILES,
    }
    for band in BANDS:
        if band.mean is None:
            values = [value for value, _ in band.anchors]
            assert values == sorted(values), band
            assert [pct for _, pct in band.anchors] == list(percentiles[band.population_id])
        else:
            assert band.sd is not None and band.sd > 0


def test_nhanes_is_anchored_from_the_2_5th_to_the_97_5th():
    band = band_for(NHANES_TREADMILL, "male", 25)
    assert band is not None
    assert (band.from_age, band.to_age, band.n) == (20, 29, 677)
    assert band.resolved_percentiles == (2.5, 97.5)
    # The build script's median for men 20-29.
    assert dict((pct, value) for value, pct in band.anchors)[50.0] == pytest.approx(43.84)
    assert percentile_in(band, 43.84).percentile == pytest.approx(50.0)
    # Halfway between the 45th (42.88) and the 50th (43.84).
    assert percentile_in(band, 43.36).percentile == pytest.approx(47.5)
    low = percentile_in(band, 30.0)
    high = percentile_in(band, 70.0)
    assert (low.percentile, low.beyond) == (2.5, "below")
    assert (high.percentile, high.beyond) == (97.5, "above")
    # The 97.5th itself is inside the table, not past it.
    at_top = percentile_in(band, 66.12)
    assert (at_top.percentile, at_top.beyond) == (pytest.approx(97.5), None)


@pytest.mark.parametrize(
    ("age", "band"),
    [(19, None), (20, (20, 29)), (29, (20, 29)), (30, (30, 39)), (49, (40, 49)), (50, None)],
)
@pytest.mark.parametrize("sex", ["male", "female"])
def test_nhanes_covers_20_to_49_in_decades_and_nothing_else(
    sex: str, age: int, band: tuple[int, int] | None
):
    found = band_for(NHANES_TREADMILL, sex, age)
    assert (None if found is None else (found.from_age, found.to_age)) == band


@pytest.mark.parametrize("sex", ["male", "female"])
def test_each_population_covers_its_published_ages_without_overlap(sex: str):
    for population, ages in (
        (HUNT_TREADMILL, range(20, 101)),
        (HPI_EKBLOM_BAK_CYCLE, range(20, 70)),
        (HPI_ASTRAND_CYCLE, range(20, 70)),
        (NHANES_TREADMILL, range(20, 50)),
    ):
        for age in ages:
            matching = [
                band for band in BANDS if band.population_id == population and band.covers(sex, age)
            ]
            assert len(matching) == 1, (population, sex, age)
        assert band_for(population, sex, 19) is None
    assert band_for(HPI_ASTRAND_CYCLE, sex, 70) is None
    assert band_for(NHANES_TREADMILL, sex, 50) is None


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
    # Two days, each placed in all four populations at 29 and 30.
    assert len(rows) == 8
    assert set(rows["population_id"]) == {p.population_id for p in POPULATIONS}


def test_no_rows_without_a_sex_or_a_birth_date():
    readings = pd.DataFrame(
        [{"athlete_id": "default", "calendar_date": date(2026, 6, 14), "vo2max": 50.0}]
    )
    unknown = Athlete("default", "male", "fit", None, None)
    assert vo2max_percentile_rows(readings, {"default": unknown}).empty
