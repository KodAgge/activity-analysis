"""The ``correct`` commands: the athlete's corrections to what a device recorded.

``correct distance`` sets or clears a run's official distance, which
``recompute`` scales the run's distances and speeds to, and ``correct list``
prints what is set. A change rebuilds the derived layer, as ``athlete`` does.
Every expected failure leaves as one message on stderr and exit code 1. See
``corrections.py`` for the file they write.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Annotated, Any

import typer

from activity_analysis import corrections
from activity_analysis.analysis.pipeline import RUNNING_SPORT, derived_is_behind
from activity_analysis.analysis.pipeline import recompute as run_recompute
from activity_analysis.athlete_log import served_athlete
from activity_analysis.cli_options import RootOption, paths_from
from activity_analysis.cli_recompute import PROGRESS, report_recompute
from activity_analysis.cli_runs import (
    DATE_ARGUMENT,
    RUN_ARGUMENT_HELP,
    describe_run,
    fail,
    find_runs,
    resolve_run,
)
from activity_analysis.config import Paths
from activity_analysis.corrections import Corrections, CorrectionsError

correct_app = typer.Typer(
    help="Correct what a device recorded, such as a race's distance to its official course.",
    no_args_is_help=True,
)

RecomputeOption = Annotated[
    bool, typer.Option(help="Rebuild the derived layer afterwards, if anything changed.")
]


def _read(paths: Paths) -> Corrections:
    try:
        return corrections.read(paths)
    except CorrectionsError as error:
        fail(str(error))


def _recorded_m(run: dict[str, Any]) -> float | None:
    """What the device recorded: the view's distance, unless a correction replaced it."""
    recorded = run["recorded_distance_m"]
    value = run["distance_m"] if recorded is None else recorded
    return None if value is None else float(value)


def _recompute(paths: Paths) -> None:
    if not paths.activities_parquet.is_file():
        return
    typer.echo("recomputing the derived layer")
    if not report_recompute(run_recompute(paths, PROGRESS)):
        raise typer.Exit(code=1)


@correct_app.command()
def distance(
    run: Annotated[str, typer.Argument(help=RUN_ARGUMENT_HELP)],
    km: Annotated[
        float | None,
        typer.Option(help="The course's official distance in kilometres, such as 5 or 21.0975."),
    ] = None,
    clear: Annotated[
        bool, typer.Option(help="Forget the run's official distance, so it reads as recorded.")
    ] = False,
    root: RootOption = None,
    recompute: RecomputeOption = True,
) -> None:
    """Set a run's official distance, which its distances, paces and best efforts are scaled to.

    For a race whose course the watch measured short or long. Every distance
    and speed of the run is multiplied by official over recorded distance.
    """
    if clear == (km is not None):
        fail("give exactly one of --km and --clear")
    paths = paths_from(root)
    stored = _read(paths)
    if clear:
        # A cleared correction may name a run no longer in the store, which
        # is exactly the one ``correct list`` asks to clear, so an id is not
        # resolved against the store.
        target = run
        if DATE_ARGUMENT.fullmatch(run):
            target = resolve_run(paths, served_athlete(paths), run)["activity_id"]
        try:
            updated = stored.without_distance(target)
        except CorrectionsError as error:
            fail(str(error))
        corrections.write(paths, updated)
        typer.echo(f"cleared the official distance of {target}")
    else:
        assert km is not None
        if not math.isfinite(km) or km <= 0:
            fail(f"--km is a positive distance, not {km}")
        found = resolve_run(paths, served_athlete(paths), run)
        if found["recorded_sport"] != RUNNING_SPORT:
            fail(
                f"{found['activity_id']} was recorded as {found['recorded_sport']}; "
                "only a run's distance can be corrected"
            )
        official_m = km * 1000.0
        try:
            scale = corrections.scale_for(official_m, _recorded_m(found))
        except CorrectionsError as error:
            fail(str(error))
        current = stored.official_distances.get(found["activity_id"])
        if current is not None and current.distance_m == official_m:
            typer.echo(f"{found['activity_id']} is already at {km:g} km")
            if recompute and derived_is_behind(paths):
                _recompute(paths)
            return
        updated = stored.with_distance(
            found["activity_id"], official_m, now=datetime.now(UTC).replace(microsecond=0)
        )
        corrections.write(paths, updated)
        typer.echo(
            f"{describe_run(found)}: official distance {km:g} km, "
            f"recorded {_recorded_m(found) or 0.0:.0f} m, factor {scale:.4f}"
        )
    if recompute:
        _recompute(paths)


@correct_app.command("list")
def list_command(root: RootOption = None) -> None:
    """Print every run's official distance, with what its device recorded."""
    paths = paths_from(root)
    stored = _read(paths)
    ids = list(stored.official_distances)
    if not ids:
        typer.echo("official distances: none")
        return
    runs = {
        r["activity_id"]: r
        for r in find_runs(
            paths, served_athlete(paths), where="list_contains(?, activity_id)", params=[ids]
        )
    }
    shown: list[tuple[str, str]] = []
    missing: list[str] = []
    for activity_id, entry in stored.official_distances.items():
        official = f"official {entry.distance_m / 1000:g} km"
        found = runs.get(activity_id)
        if found is None:
            missing.append(f"  {activity_id}  {official}")
            continue
        recorded = _recorded_m(found)
        line = f"  {describe_run(found)}  {official}"
        if recorded is not None:
            off = (entry.distance_m - recorded) / entry.distance_m
            line += f", recorded {recorded / 1000:.2f} km, {abs(off):.1%} "
            line += "short" if off >= 0 else "long"
        shown.append((f"{found['local_date']} {found['local_start']}", line))
    typer.echo("official distances:" if shown else "official distances: none")
    for _, line in sorted(shown):
        typer.echo(line)
    if missing:
        typer.echo(
            "official distances naming a run no longer in the store "
            "(clear each with correct distance ID --clear):"
        )
        for line in missing:
            typer.echo(line)
