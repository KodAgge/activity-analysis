"""Age grading against a synthetic table with known answers, and the bundled table's shape."""

from __future__ import annotations

from datetime import date

import pandas as pd
import pytest

from activity_analysis.analysis.age_grade import AgeGradeTable, age_grade_rows, bundled_table
from activity_analysis.analysis.athlete import Athlete
from activity_analysis.analysis.best_efforts import STANDARD_DISTANCES_M

#: A two-age table: the open standard at 5 km is 800 s, and at 40 the factor
#: is 0.8, so a 40-year-old's standard is 1000 s.
TABLE = AgeGradeTable.from_frame(
    pd.DataFrame(
        [
            {
                "sex": "male",
                "distance_m": 5000.0,
                "age": 39,
                "factor": 1.0,
                "open_standard_s": 800.0,
            },
            {
                "sex": "male",
                "distance_m": 5000.0,
                "age": 40,
                "factor": 0.8,
                "open_standard_s": 800.0,
            },
            {
                "sex": "female",
                "distance_m": 5000.0,
                "age": 40,
                "factor": 0.5,
                "open_standard_s": 900.0,
            },
        ]
    )
)

MAN_BORN_1986 = Athlete("default", "male", "setting", date(1986, 6, 1), "setting")


def _runs(*rows: tuple[str, str, int | None]) -> pd.DataFrame:
    """``(activity_id, start UTC, offset s)``."""
    return pd.DataFrame(
        [
            {
                "activity_id": activity_id,
                "athlete_id": "default",
                "start_time_utc": pd.Timestamp(start, tz="UTC"),
                "utc_offset_s": offset,
            }
            for activity_id, start, offset in rows
        ]
    )


def _efforts(*rows: tuple[str, str, float, float, bool | None]) -> pd.DataFrame:
    """``(activity_id, key, metres, seconds, distance_trusted)``."""
    return pd.DataFrame(
        [
            {
                "activity_id": activity_id,
                "distance_key": key,
                "distance_m": metres,
                "elapsed_time_s": seconds,
                "distance_trusted": trusted,
            }
            for activity_id, key, metres, seconds, trusted in rows
        ]
    )


def test_the_grade_is_the_age_standard_over_the_time():
    rows = age_grade_rows(
        _efforts(("a", "5k", 5000.0, 1600.0, True)),
        _runs(("a", "2026-07-01 08:00", 7200)),
        excluded_activity_ids=set(),
        athletes={"default": MAN_BORN_1986},
        table=TABLE,
    )
    row = rows.iloc[0]
    assert row["age_years"] == 40
    assert row["age_factor"] == 0.8
    assert row["age_standard_s"] == pytest.approx(1000.0)
    # 1000 s standard over a 1600 s time.
    assert row["age_grade"] == pytest.approx(0.625)


def test_the_age_is_taken_on_the_efforts_local_day():
    # 23:30 UTC on 31 May is 01:30 on 1 June at UTC+2, the 40th birthday.
    on_birthday = age_grade_rows(
        _efforts(("a", "5k", 5000.0, 1000.0, True)),
        _runs(("a", "2026-05-31 23:30", 7200)),
        excluded_activity_ids=set(),
        athletes={"default": MAN_BORN_1986},
        table=TABLE,
    )
    assert on_birthday.iloc[0]["age_years"] == 40
    # The same instant with no offset is still 31 May, a day before it.
    day_before = age_grade_rows(
        _efforts(("a", "5k", 5000.0, 1000.0, True)),
        _runs(("a", "2026-05-31 23:30", None)),
        excluded_activity_ids=set(),
        athletes={"default": MAN_BORN_1986},
        table=TABLE,
    )
    assert day_before.iloc[0]["age_years"] == 39
    assert day_before.iloc[0]["age_grade"] == pytest.approx(0.8)


def test_the_table_of_the_athletes_sex_is_read():
    woman = Athlete("default", "female", "setting", date(1986, 1, 1), "setting")
    rows = age_grade_rows(
        _efforts(("a", "5k", 5000.0, 1800.0, True)),
        _runs(("a", "2026-07-01 08:00", 0)),
        excluded_activity_ids=set(),
        athletes={"default": woman},
        table=TABLE,
    )
    # 900 / 0.5 = 1800, graded 100%.
    assert rows.iloc[0]["age_grade"] == pytest.approx(1.0)


@pytest.mark.parametrize(
    ("trusted", "excluded"),
    [(False, set()), (None, set()), (True, {"a"})],
    ids=["untrusted distance", "unknown trust", "not known to be outdoors"],
)
def test_an_ineligible_effort_is_not_graded(trusted: bool | None, excluded: set[str]):
    rows = age_grade_rows(
        _efforts(("a", "5k", 5000.0, 1600.0, trusted)),
        _runs(("a", "2026-07-01 08:00", 0)),
        excluded_activity_ids=excluded,
        athletes={"default": MAN_BORN_1986},
        table=TABLE,
    )
    assert rows.empty


def test_a_distance_or_age_the_table_lacks_is_not_graded():
    rows = age_grade_rows(
        _efforts(("a", "3k", 3000.0, 900.0, True), ("b", "5k", 5000.0, 1600.0, True)),
        _runs(("a", "2026-07-01 08:00", 0), ("b", "2030-07-01 08:00", 0)),
        excluded_activity_ids=set(),
        athletes={"default": MAN_BORN_1986},
        table=TABLE,
    )
    # 3 km is no column of the table, and at 44 the table has no row.
    assert rows.empty


@pytest.mark.parametrize("missing", ["sex", "birth_date"])
def test_an_athlete_without_sex_or_birth_date_is_not_graded(missing: str):
    athlete = Athlete(
        "default",
        None if missing == "sex" else "male",
        None,
        None if missing == "birth_date" else date(1986, 6, 1),
        None,
    )
    rows = age_grade_rows(
        _efforts(("a", "5k", 5000.0, 1600.0, True)),
        _runs(("a", "2026-07-01 08:00", 0)),
        excluded_activity_ids=set(),
        athletes={"default": athlete},
        table=TABLE,
    )
    assert rows.empty


def test_the_bundled_table_matches_the_published_2025_road_standards():
    table = bundled_table()
    # Spot values from MaleRoadStd2025.xlsx and FemaleRoadStd2025.xlsx,
    # sheet one: the open standards and two factors.
    assert table.standard("male", 5000.0, 29) == (1.0, 769.0)
    assert table.standard("male", 5000.0, 30) == (0.9999, 769.0)
    assert table.standard("male", 42195.0, 25) == (1.0, 7235.0)
    assert table.standard("male", 1609.344, 25) == (1.0, 227.0)
    assert table.standard("female", 10000.0, 29) == pytest.approx((0.9991, 1726.0))
    assert table.standard("female", 5000.0, 25) == pytest.approx((1.0, 834.0))
    # Ages 5 to 100 for both sexes, nothing outside.
    assert table.standard("male", 5000.0, 4) is None
    assert table.standard("male", 5000.0, 101) is None
    assert table.standard("female", 5000.0, 100) is not None


def test_the_bundled_table_covers_these_extracted_distances():
    table = bundled_table()
    covered = {key for key, metres in STANDARD_DISTANCES_M.items() if table.table_distance(metres)}
    assert covered == {
        "1mi",
        "5k",
        "6k",
        "8k",
        "5mi",
        "10k",
        "15k",
        "10mi",
        "20k",
        "half",
        "25k",
        "30k",
        "marathon",
    }


def test_the_bundled_factors_fall_with_age_past_the_open_years():
    table = bundled_table()
    for sex in ("male", "female"):
        for metres in table.distances_m:
            factors = [table.factors[(sex, metres, age)] for age in range(35, 101)]
            assert all(a >= b for a, b in zip(factors, factors[1:], strict=False)), (sex, metres)
            assert all(0 < factor <= 1 for factor in factors)
