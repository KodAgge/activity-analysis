"""Collapse per-activity profile observations into versioned intervals.

Maximum heart rate, resting heart rate and body mass drift over years, and
applying today's values to a run from three years ago would silently corrupt
every zone distribution in the application.

The versioning captures configuration changes, not physiology. These are
settings the athlete typed into Garmin Connect, so a new interval appears only
when they edited one. An interval that has stood for a year means nobody
touched the setting, and nothing downstream should read anything into it.

One value is inferred rather than copied: an interval whose recorded maximum
heart rate is missing takes it from the top of its zone boundaries, when the
zones are percentages of the maximum and another interval records that same
zone set with a maximum equal to its top, or, for an athlete whose running
files never record a maximum, another sport's observation does. See
``infer_missing_max_hr``.
"""

from __future__ import annotations

import math
from typing import Any

import pandas as pd

PROFILE_COLUMNS = [
    "athlete_id",
    "effective_from",
    "effective_to",
    "weight_kg",
    "height_m",
    "resting_hr_bpm",
    "max_hr_bpm",
    "hr_zone_boundaries",
    "hr_calc_type",
]

#: FIT ``hr_calc_type`` values under which the top zone boundary is the
#: maximum heart rate by construction: the zones are percentages of maximum
#: heart rate, the top one 100%. Heart rate reserve zones would end at the
#: maximum too, but no real file has shown them, so they stay unfilled.
MAX_HR_BOUNDARY_CALC_TYPES = frozenset({"percent_max_hr"})

_VALUE_COLUMNS = [
    "weight_kg",
    "height_m",
    "resting_hr_bpm",
    "max_hr_bpm",
    "hr_zone_boundaries",
    "hr_calc_type",
]


def _key(row: pd.Series) -> tuple[Any, ...]:
    """A hashable identity for the settings, so consecutive equals collapse."""
    values: list[Any] = []
    for column in _VALUE_COLUMNS:
        value = row[column]
        if value is None:
            values.append(None)
        elif isinstance(value, (list, tuple)) or hasattr(value, "tolist"):
            values.append(tuple(float(v) for v in value))
        elif pd.isna(value):
            values.append(None)
        else:
            values.append(value)
    return tuple(values)


def observations_for_sport(
    observations: pd.DataFrame, activities: pd.DataFrame, sport: str
) -> pd.DataFrame:
    """Observations recorded during activities of one sport.

    Heart rate zone settings are per sport in FIT. The real export configures a
    maximum heart rate of 207 for running and 205 for walking, so versioning
    every sport into one athlete timeline produces hundreds of alternating
    intervals that record which sport happened next rather than anything the
    athlete ever edited.

    Weight, height and resting heart rate come from `user_profile` and are not
    sport-specific, but they travel with the zone settings in the same message
    set, so the whole observation is scoped rather than half of it.
    """
    if observations.empty or activities.empty:
        return observations.iloc[0:0]
    wanted = set(activities.loc[activities["sport"] == sport, "activity_id"])
    filtered: pd.DataFrame = observations[observations["activity_id"].isin(wanted)]
    return filtered


def version_profile(
    observations: pd.DataFrame, confirming: pd.DataFrame | None = None
) -> pd.DataFrame:
    """One row per change in the recorded settings, per athlete.

    ``confirming`` holds observations that cut no interval but may confirm a
    zone set for ``infer_missing_max_hr``: the other sports' observations,
    when ``observations`` is one sport's.
    """
    if observations.empty:
        return pd.DataFrame(columns=PROFILE_COLUMNS)

    frame = observations.sort_values(["athlete_id", "observed_at"]).reset_index(drop=True)
    rows: list[dict[str, Any]] = []

    for athlete_id, group in frame.groupby("athlete_id", sort=True):
        previous: tuple[Any, ...] | None = None
        for _, observation in group.iterrows():
            key = _key(observation)
            if key == previous:
                continue
            previous = key
            if rows and rows[-1]["athlete_id"] == athlete_id:
                rows[-1]["effective_to"] = observation["observed_at"]
            row: dict[str, Any] = {
                "athlete_id": athlete_id,
                "effective_from": observation["observed_at"],
                "effective_to": pd.NaT,
            }
            row.update({column: observation[column] for column in _VALUE_COLUMNS})
            rows.append(row)

    result = pd.DataFrame(rows, columns=PROFILE_COLUMNS)
    result = infer_missing_max_hr(result, confirming)
    result["effective_from"] = pd.to_datetime(result["effective_from"], utc=True)
    result["effective_to"] = pd.to_datetime(result["effective_to"], utc=True)
    return result


def _complete_boundaries(value: Any) -> list[float] | None:
    """The boundaries as floats, or None unless every one is a usable bpm.

    Usable means present, finite, positive and strictly increasing, which is
    what a zone set the device actually applied looks like.
    """
    if value is None or not (isinstance(value, (list, tuple)) or hasattr(value, "tolist")):
        return None
    boundaries: list[float] = []
    for entry in value:
        if entry is None:
            return None
        number = float(entry)
        if not math.isfinite(number) or number <= 0.0:
            return None
        boundaries.append(number)
    if not boundaries:
        return None
    if any(lower >= upper for lower, upper in zip(boundaries, boundaries[1:], strict=False)):
        return None
    return boundaries


def _missing(value: Any) -> bool:
    return value is None or (isinstance(value, float) and math.isnan(value))


def _confirmed_zone_sets(frame: pd.DataFrame) -> set[tuple[Any, tuple[float, ...]]]:
    """The (athlete, boundaries) pairs a row records with its maximum at the top.

    Only percentage-of-maximum zones confirm, the one zone type whose top
    boundary is the maximum by construction.
    """
    confirmed: set[tuple[Any, tuple[float, ...]]] = set()
    for _, row in frame.iterrows():
        boundaries = _complete_boundaries(row["hr_zone_boundaries"])
        value = row["max_hr_bpm"]
        if (
            boundaries is not None
            and row["hr_calc_type"] in MAX_HR_BOUNDARY_CALC_TYPES
            and not _missing(value)
            and float(value) == boundaries[-1]
        ):
            confirmed.add((row["athlete_id"], tuple(boundaries)))
    return confirmed


def infer_missing_max_hr(
    profile: pd.DataFrame, confirming: pd.DataFrame | None = None
) -> pd.DataFrame:
    """Fill a null ``max_hr_bpm`` from the top of the interval's zone boundaries.

    The boundaries are the zones the device applied to the run, and under
    ``percent_max_hr`` they are percentages of the maximum, the top one 100%,
    so the top one is the maximum itself. On the real store the top boundary
    equals the recorded maximum in every running observation carrying both.

    The zone set must also be confirmed: another interval of the same athlete
    carries exactly these boundaries as percentages of the maximum with a
    recorded maximum equal to the top one. A set nothing confirms may be a
    stale default that sat below the athlete's maximum, and on the real store
    the one such set did.

    ``confirming`` is there for the watches that write no maximum into any
    running file: one athlete's two watches recorded it in every other sport's
    files, over exactly the running zone set, and in none of the running ones.
    Its observations confirm a set in the same way, but only for an athlete
    none of whose running intervals records a maximum. An athlete whose watch
    does write one into running files keeps the running-only confirmation, so
    a set its running files never recorded one with stays unfilled. Zone
    settings are per sport, so another sport confirms only a set that matches
    boundary for boundary.

    Nothing else is inferred. An interval with a recorded maximum keeps it,
    even where the top boundary disagrees, and one whose boundaries are missing,
    unusable or unconfirmed, or whose zones are custom or a percentage of
    threshold heart rate, keeps its null: there the top boundary is a choice,
    not the maximum. Heart rate reserve zones keep their null too, until a real
    file shows them.
    """
    result = profile.copy()
    rows = [
        (
            row["athlete_id"],
            row["max_hr_bpm"],
            _complete_boundaries(row["hr_zone_boundaries"]),
            row["hr_calc_type"],
        )
        for _, row in result.iterrows()
    ]
    confirmed = _confirmed_zone_sets(result)
    if confirming is not None and not confirming.empty:
        records_a_maximum = {athlete_id for athlete_id, value, _, _ in rows if not _missing(value)}
        confirmed |= {
            pair for pair in _confirmed_zone_sets(confirming) if pair[0] not in records_a_maximum
        }
    values: list[Any] = []
    for athlete_id, value, boundaries, calc_type in rows:
        fill = (
            _missing(value)
            and boundaries is not None
            and calc_type in MAX_HR_BOUNDARY_CALC_TYPES
            and (athlete_id, tuple(boundaries)) in confirmed
        )
        values.append(boundaries[-1] if fill and boundaries is not None else value)
    result["max_hr_bpm"] = pd.Series(values, index=result.index, dtype="float64")
    return result


def profile_at(profile: pd.DataFrame, athlete_id: str, moment: pd.Timestamp) -> pd.Series | None:
    """The settings in force at ``moment``, or None if they predate the record.

    Nothing is extrapolated backwards. A run older than the first observation
    has no attributable profile, and saying so is better than guessing.
    """
    if profile.empty:
        return None
    mine = profile[profile["athlete_id"] == athlete_id]
    in_force = mine[
        (mine["effective_from"] <= moment)
        & (mine["effective_to"].isna() | (mine["effective_to"] > moment))
    ]
    if in_force.empty:
        return None
    row: pd.Series = in_force.iloc[-1]
    return row
