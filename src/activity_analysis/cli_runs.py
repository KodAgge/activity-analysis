"""Naming a run on the command line, for the commands that act on one.

A RUN argument is an activity id, or a local date that holds exactly one run;
a date with none or several exits 1 listing that day's runs with their ids,
so the athlete can name one. ``log effort`` and the ``correct`` commands take it.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, NoReturn

import typer

from activity_analysis.api.queries import LOCAL_DATE_SQL, RUNNING
from activity_analysis.config import Paths
from activity_analysis.store.db import connect

#: A RUN argument that is a local date rather than an activity id.
DATE_ARGUMENT = re.compile(r"^\d{4}-\d{2}-\d{2}$")

RUN_ARGUMENT_HELP = "An activity id, or a local date YYYY-MM-DD that holds one run."


def fail(message: str) -> NoReturn:
    """Leave with ``message`` on stderr and exit code 1, every expected failure's way out."""
    typer.echo(message, err=True)
    raise typer.Exit(1)


def find_runs(
    paths: Paths, athlete_id: str, *, where: str, params: list[Any]
) -> list[dict[str, Any]]:
    """Activities of the athlete matching ``where``, with their local date and start.

    Read through the ``activities`` view, so ``distance_m`` is the corrected
    distance of a corrected run and ``recorded_distance_m`` what its device
    recorded, null on a run not corrected.
    """
    with connect(paths) as con:
        table = con.execute(
            f"""
            SELECT activity_id, sport, recorded_sport, distance_m, recorded_distance_m,
                   rep_lane,
                   {LOCAL_DATE_SQL} AS local_date,
                   strftime(start_time_utc AT TIME ZONE 'UTC'
                            + to_seconds(coalesce(utc_offset_s, 0)), '%H:%M') AS local_start
            FROM activities
            WHERE athlete_id = ? AND ({where})
            ORDER BY start_time_utc, activity_id
            """,
            [athlete_id, *params],
        ).to_arrow_table()
    rows: list[dict[str, Any]] = table.to_pylist()
    return rows


def describe_run(run: dict[str, Any]) -> str:
    """One line naming a run: its id, local start, sport and distance."""
    distance = run["distance_m"]
    km = "-" if distance is None else f"{distance / 1000:.1f} km"
    return f"{run['activity_id']}  {run['local_date']} {run['local_start']}  {run['sport']}  {km}"


def resolve_run(paths: Paths, athlete_id: str, run: str) -> dict[str, Any]:
    """The activity a RUN argument names: an activity id, or a date holding one run."""
    if DATE_ARGUMENT.fullmatch(run):
        try:
            day = date.fromisoformat(run)
        except ValueError:
            fail(f"{run!r} is not a date")
        found = find_runs(
            paths, athlete_id, where=f"{RUNNING} AND {LOCAL_DATE_SQL} = ?", params=[day]
        )
        if len(found) == 1:
            return found[0]
        if not found:
            fail(f"no run on {run}; name the activity id instead")
        listing = "\n".join(f"  {describe_run(r)}" for r in found)
        fail(f"{len(found)} runs on {run}, name one by its activity id:\n{listing}")
    found = find_runs(paths, athlete_id, where="activity_id = ?", params=[run])
    if not found:
        fail(f"no activity {run} in the store")
    return found[0]
