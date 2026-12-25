"""The stored training load, decayed from the last loaded session's day to today.

``training_load`` ends on the last loaded day, so that two recomputes of one
canonical store write one table. A reader asking for today's fitness and
fatigue gets the days after it appended here, each the closed form of the
last stored row (``analysis.load.decay_to``): arithmetic on a stored value,
not a metric computed again from canonical data. ``CLAUDE.md`` allows it as
an exception to the API computing nothing on read, and
``docs/reference/api.md`` states its limit.

Every decayed day is flagged, and every consumer passes on ``decay_warning``:
the days assume no training, so a session since then that has not been loaded
leaves fatigue understated.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any, cast

import duckdb
import pandas as pd

from activity_analysis.analysis.load import decay_tail_since, decay_to, decay_warning
from activity_analysis.api import queries


@dataclass(frozen=True)
class LoadSeries:
    """The daily and weekly rows within the requested dates, stored and decayed.

    Each day carries ``decayed``, each week ``decayed_days`` and
    ``zone_minutes``, ``_with_zone_minutes``'s. ``measured_through``
    is the stored series' last day, null on an empty store, and ``warning`` is
    ``decay_warning`` of it when a decayed day is served and null otherwise.
    """

    days: list[dict[str, Any]]
    weeks: list[dict[str, Any]]
    measured_through: date | None
    warning: str | None


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    """``frame``'s rows as dictionaries keyed by its column names, with Python scalars."""
    return cast(list[dict[str, Any]], frame.to_dict("records"))


def _within(day: date, since: date | None, through: date | None) -> bool:
    return (since is None or day >= since) and (through is None or day <= through)


def _with_zone_minutes(
    cur: duckdb.DuckDBPyConnection, weeks: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Each week with its minutes in the five estimated zones, ``weekly_load``'s.

    Five values, zone 1 first, summed over the runs and other cardio dated in
    the week; zeros for a week without any and None for a week whose sessions
    all lack estimated zones. A decayed week holds no session after the last
    loaded one, so its minutes are its stored sessions' as much as a stored
    week's are.
    """
    if not weeks:
        return weeks
    starts = [w["week_start"] for w in weeks]
    minutes = {
        row["period_start"]: row["zone_minutes"]
        for row in queries.weekly_load(cur, since=min(starts), through=max(starts))
    }
    return [{**w, "zone_minutes": minutes.get(w["week_start"])} for w in weeks]


def load_series(
    cur: duckdb.DuckDBPyConnection,
    *,
    since: date | None,
    through: date | None,
    today: date,
    decay: bool = True,
) -> LoadSeries:
    """``training_load`` and its weekly table within inclusive local dates.

    With ``decay``, the days from the stored series' last day through
    ``today`` are appended, and the weeks holding them carry their means over
    stored and decayed days together. The decay always runs through
    ``today`` and is then windowed, so a week's means do not depend on where
    the request's ``through`` cuts it.
    """
    days = [
        {**row, "decayed": False} for row in queries.load_days(cur, since=since, through=through)
    ]
    weeks = [
        {**row, "decayed_days": 0} for row in queries.load_weeks(cur, since=since, through=through)
    ]
    measured_through = queries.load_measured_through(cur)
    if not decay or measured_through is None or measured_through >= today:
        return LoadSeries(days, _with_zone_minutes(cur, weeks), measured_through, None)

    tail = pd.DataFrame(
        queries.load_days(cur, since=decay_tail_since(measured_through), through=None)
    )
    decayed = decay_to(tail, today)
    extra_days = [
        {**row, "decayed": True}
        for row in _records(decayed.days)
        if _within(row["local_date"], since, through)
    ]
    extra_weeks = [
        row for row in _records(decayed.weeks) if _within(row["week_start"], since, through)
    ]
    # A decayed day adds no run, so the last loaded week keeps its stored part.
    estimated = {w["week_start"]: w["trimp_estimated"] for w in weeks}
    extra_weeks = [
        {**row, "trimp_estimated": estimated.get(row["week_start"], 0.0)} for row in extra_weeks
    ]
    replaced = {row["week_start"] for row in extra_weeks}
    weeks = [w for w in weeks if w["week_start"] not in replaced] + extra_weeks
    return LoadSeries(
        days=days + extra_days,
        weeks=_with_zone_minutes(cur, weeks),
        measured_through=measured_through,
        warning=decay_warning(measured_through) if extra_days or extra_weeks else None,
    )
