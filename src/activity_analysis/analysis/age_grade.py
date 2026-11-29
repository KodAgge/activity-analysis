"""Age grading: a time against the standard for the runner's age, sex and distance.

The standard is the bundled 2025 road table (`data/age_grade_road_2025.parquet`,
built by `scripts/build_age_grades.py`): for each sex, distance and whole year
of age from 5 to 100, an age factor, and for each sex and distance one open
standard, the time the factor scales. The standard for an age is
``open_standard_s / factor``, and a run's grade is that standard over its
time, so 100% is the standard itself and 50% is twice its time.

Only an eligible effort is graded, under the rule the records ladder uses:
an outdoor run, explicitly not indoor, and a distance the measured speed
does not contradict. An effort the ladder would not trust would be graded
against a world-class standard on a distance it did not cover.

See docs/reference/math/age-grading.md for the derivation, the bands and what
the table is and is not.
"""

from __future__ import annotations

import functools
from dataclasses import dataclass
from importlib import resources
from typing import Any

import pandas as pd

from activity_analysis.analysis.athlete import Athlete, age_on
from activity_analysis.analysis.fitness import local_date

#: The bundled table's file name in ``activity_analysis.data``.
TABLE_FILE = "age_grade_road_2025.parquet"

#: How far a best effort's distance may sit from a table column's and still
#: be that column. The table states its distances in kilometres to the
#: metre or finer, 1.609344 for the mile, and the extractor's are the same
#: lengths in metres, so any real match is exact to well under a millimetre.
DISTANCE_MATCH_M = 0.5


@dataclass(frozen=True)
class AgeGradeTable:
    """The bundled standards, indexed for lookup by sex, distance and age."""

    #: ``(sex, table distance in metres)`` to the open standard in seconds.
    open_standards: dict[tuple[str, float], float]
    #: ``(sex, table distance in metres, age)`` to the age factor.
    factors: dict[tuple[str, float, int], float]
    distances_m: tuple[float, ...]

    @classmethod
    def from_frame(cls, frame: pd.DataFrame) -> AgeGradeTable:
        open_standards: dict[tuple[str, float], float] = {}
        factors: dict[tuple[str, float, int], float] = {}
        for row in frame.to_dict("records"):
            sex, distance_m = str(row["sex"]), float(row["distance_m"])
            open_standards[(sex, distance_m)] = float(row["open_standard_s"])
            factors[(sex, distance_m, int(row["age"]))] = float(row["factor"])
        distances = tuple(sorted({distance for _, distance in open_standards}))
        return cls(open_standards, factors, distances)

    def table_distance(self, distance_m: float) -> float | None:
        """The table's own distance for ``distance_m``, or None when no column is it."""
        for candidate in self.distances_m:
            if abs(candidate - distance_m) <= DISTANCE_MATCH_M:
                return candidate
        return None

    def standard(self, sex: str, distance_m: float, age: int) -> tuple[float, float] | None:
        """``(age factor, open standard in seconds)``, or None outside the table."""
        column = self.table_distance(distance_m)
        if column is None:
            return None
        factor = self.factors.get((sex, column, age))
        open_standard = self.open_standards.get((sex, column))
        if factor is None or open_standard is None or factor <= 0:
            return None
        return factor, open_standard


@functools.lru_cache(maxsize=1)
def bundled_table() -> AgeGradeTable:
    """The packaged 2025 road table, read once per process."""
    source = resources.files("activity_analysis.data").joinpath(TABLE_FILE)
    with resources.as_file(source) as path:
        frame = pd.read_parquet(path)
    return AgeGradeTable.from_frame(frame)


def age_grade_rows(
    efforts: pd.DataFrame,
    runs: pd.DataFrame,
    *,
    excluded_activity_ids: set[str],
    athletes: dict[str, Athlete],
    table: AgeGradeTable,
) -> pd.DataFrame:
    """One row per eligible effort the table and the athlete's details can grade.

    ``runs`` supplies each effort's athlete, start and offset, so the age is
    taken on the effort's own local calendar day, the day the records ladder
    files it under. ``excluded_activity_ids`` are the runs not known to be
    outdoors, which the records exclude.
    """
    columns = [
        "activity_id",
        "distance_key",
        "sex",
        "age_years",
        "age_factor",
        "open_standard_s",
        "age_standard_s",
        "age_grade",
    ]
    if efforts.empty or runs.empty:
        return pd.DataFrame(columns=columns)
    by_id: dict[str, dict[Any, Any]] = {
        str(run["activity_id"]): run for run in runs.to_dict("records")
    }
    rows: list[dict[str, Any]] = []
    for effort in efforts.to_dict("records"):
        activity_id = str(effort["activity_id"])
        run = by_id.get(activity_id)
        if activity_id in excluded_activity_ids or run is None:
            continue
        # A null flag is "not known", which the records treat as untrusted.
        trusted = effort["distance_trusted"]
        if trusted is None or pd.isna(trusted) or not bool(trusted):
            continue
        if pd.isna(effort["elapsed_time_s"]):
            continue
        elapsed = float(effort["elapsed_time_s"])
        if elapsed <= 0:
            continue
        athlete = athletes.get(str(run["athlete_id"]))
        if athlete is None or athlete.sex is None or athlete.birth_date is None:
            continue
        age = age_on(
            athlete.birth_date, local_date(pd.Timestamp(run["start_time_utc"]), run["utc_offset_s"])
        )
        found = table.standard(athlete.sex, float(effort["distance_m"]), age)
        if found is None:
            continue
        factor, open_standard = found
        age_standard = open_standard / factor
        rows.append(
            {
                "activity_id": activity_id,
                "distance_key": str(effort["distance_key"]),
                "sex": athlete.sex,
                "age_years": age,
                "age_factor": factor,
                "open_standard_s": open_standard,
                "age_standard_s": age_standard,
                "age_grade": age_standard / elapsed,
            }
        )
    frame = pd.DataFrame(rows, columns=columns)
    return frame.astype({"age_years": "int16"}) if not frame.empty else frame
