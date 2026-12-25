"""The ``correct`` commands: the athlete's corrections to what a device recorded.

``correct distance`` sets or clears a run's official distance, which
``recompute`` scales the run's distances and speeds to. ``correct lanes`` sets
or clears the lanes a track run was run in, which its time on the track is
measured along. ``correct race`` marks or unmarks a run as a race, which the
best-efforts band is scored around and the prediction scorecard lists, and
``correct list`` prints what is set. A change rebuilds the derived layer, as
``athlete`` does. Every expected failure leaves as one message on stderr and
exit code 1. See ``corrections.py`` for the file they write.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Annotated, Any

import typer
from pydantic import ValidationError

from activity_analysis import corrections
from activity_analysis.analysis.pipeline import RUNNING_SPORT, derived_is_behind
from activity_analysis.analysis.pipeline import recompute as run_recompute
from activity_analysis.analysis.track_lanes import lane_effect
from activity_analysis.api.queries import track_run_lanes, track_run_totals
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
from activity_analysis.corrections import (
    DEFAULT_REST_LANE,
    FIRST_LANE,
    LANE_STEP,
    LAST_LANE,
    Corrections,
    CorrectionsError,
    Lanes,
)
from activity_analysis.store.db import connect

correct_app = typer.Typer(
    help=(
        "Correct what a device recorded, such as a race's distance to its official course "
        "or a track run's from the lanes it was run in, "
        "and say which runs were races."
    ),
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
    if clear:
        # A cleared correction may name a run no longer in the store, which
        # is exactly the one ``correct list`` asks to clear, so an id is not
        # resolved against the store.
        target = run
        if DATE_ARGUMENT.fullmatch(run):
            target = resolve_run(paths, served_athlete(paths), run)["activity_id"]
        try:
            corrections.update(paths, lambda held: held.without_distance(target))
        except CorrectionsError as error:
            fail(str(error))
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
        activity_id = found["activity_id"]
        current = _read(paths).official_distances.get(activity_id)
        if current is not None and current.distance_m == official_m:
            typer.echo(f"{activity_id} is already at {km:g} km")
            if recompute and derived_is_behind(paths):
                _recompute(paths)
            return
        now = datetime.now(UTC).replace(microsecond=0)
        try:
            corrections.update(
                paths, lambda held: held.with_distance(activity_id, official_m, now=now)
            )
        except CorrectionsError as error:
            fail(str(error))
        typer.echo(
            f"{describe_run(found)}: official distance {km:g} km, "
            f"recorded {_recorded_m(found) or 0.0:.0f} m, factor {scale:.4f}"
        )
    if recompute:
        _recompute(paths)


@correct_app.command()
def lanes(
    run: Annotated[str, typer.Argument(help=RUN_ARGUMENT_HELP)],
    reps: Annotated[
        float | None,
        typer.Option(help="The average lane the reps were run in, 1 to 8; halves are allowed."),
    ] = None,
    rest: Annotated[
        float,
        typer.Option(help="The average lane of the rest between them, a warm-up included."),
    ] = DEFAULT_REST_LANE,
    clear: Annotated[
        bool, typer.Option(help="Forget the run's lanes, so it reads as recorded.")
    ] = False,
    root: RootOption = None,
    recompute: RecomputeOption = True,
) -> None:
    """Set the lanes a track run was run in, which its distance on the track is measured along.

    A lap is 400 m in lane 1 and 7.67 m more a lane outwards. Only the time on
    the track is corrected, so the way there and back keeps the watch's
    distance. An official distance on the same run wins.
    """
    if clear == (reps is not None):
        fail("give exactly one of --reps and --clear")
    paths = paths_from(root)
    if clear:
        # As for ``distance``: the lanes may name a run no longer in the store.
        target = run
        if DATE_ARGUMENT.fullmatch(run):
            target = resolve_run(paths, served_athlete(paths), run)["activity_id"]
        try:
            corrections.update(paths, lambda held: held.without_lanes(target))
        except CorrectionsError as error:
            fail(str(error))
        typer.echo(f"cleared the lanes of {target}")
    else:
        assert reps is not None
        try:
            given = Lanes(rep_lane=reps, rest_lane=rest)
        except ValidationError:
            fail(
                f"a lane is {FIRST_LANE:g} to {LAST_LANE:g} in steps of {LANE_STEP:g}, "
                f"not --reps {reps:g} --rest {rest:g}"
            )
        found = resolve_run(paths, served_athlete(paths), run)
        activity_id = found["activity_id"]
        with connect(paths) as con:
            on_track = track_run_lanes(con, activity_id)
        if on_track is None:
            fail(
                f"{activity_id} is not a track run, so it has no lanes "
                "(a run ingested since the last recompute is told apart by the next one)"
            )
        try:
            effect = lane_effect(track_run_totals(on_track), given.rep_lane, given.rest_lane)
        except CorrectionsError as error:
            fail(str(error))
        current = _read(paths).track_lanes.get(activity_id)
        if current is not None and (current.rep_lane, current.rest_lane) == (
            given.rep_lane,
            given.rest_lane,
        ):
            typer.echo(f"{activity_id} is already at {_lanes(given)}")
            if recompute and derived_is_behind(paths):
                _recompute(paths)
            return
        now = datetime.now(UTC).replace(microsecond=0)
        try:
            stored = corrections.update(
                paths, lambda held: held.with_lanes(activity_id, given, now=now)
            )
        except CorrectionsError as error:
            fail(str(error))
        typer.echo(
            f"{describe_run(found)}: {_lanes(given)}, "
            f"{effect.on_track_recorded_m:.0f} m recorded on the track, "
            f"{effect.on_track_corrected_m:.0f} m along the lanes"
        )
        if effect.rep_warning is not None:
            typer.echo(f"  {effect.rep_warning}")
        if activity_id in stored.official_distances:
            typer.echo(
                f"  the run's official distance wins over its lanes; correct distance "
                f"{activity_id} --clear removes it"
            )
    if recompute:
        _recompute(paths)


def _lanes(given: Lanes) -> str:
    return f"lane {given.rep_lane:g} for the reps, {given.rest_lane:g} for the rest"


@correct_app.command()
def race(
    run: Annotated[str, typer.Argument(help=RUN_ARGUMENT_HELP)],
    clear: Annotated[bool, typer.Option(help="Unmark the run, so it is not a race.")] = False,
    root: RootOption = None,
    recompute: RecomputeOption = True,
) -> None:
    """Mark a run as a race or a time trial: an all-out effort, whatever its length.

    The best-efforts band around a predicted race time is scored over the
    four weeks that held such an effort, and Trends sets the race's result
    against the prediction from the day before. A run with an official
    distance is a race already, and needs no mark.
    """
    paths = paths_from(root)
    if clear:
        target = run
        if DATE_ARGUMENT.fullmatch(run):
            target = resolve_run(paths, served_athlete(paths), run)["activity_id"]
        stored = _read(paths)
        if target not in stored.races and target in stored.official_distances:
            fail(
                f"{target} is not marked a race; it counts as one through its official "
                f"distance, which correct distance {target} --clear removes"
            )
        try:
            stored = corrections.update(paths, lambda held: held.without_race(target))
        except CorrectionsError as error:
            fail(str(error))
        typer.echo(f"{target} is no longer marked a race")
        if target in stored.official_distances:
            typer.echo(
                f"{target} still counts as a race through its official distance, "
                f"which correct distance {target} --clear removes"
            )
    else:
        found = resolve_run(paths, served_athlete(paths), run)
        if found["recorded_sport"] != RUNNING_SPORT:
            fail(
                f"{found['activity_id']} was recorded as {found['recorded_sport']}; "
                "only a run can be marked a race"
            )
        activity_id = found["activity_id"]
        stored = _read(paths)
        already = None
        if activity_id in stored.races:
            already = "is already marked a race"
        elif activity_id in stored.official_distances:
            already = "already counts as a race through its official distance"
        if already is not None:
            typer.echo(f"{describe_run(found)} {already}")
            if recompute and derived_is_behind(paths):
                _recompute(paths)
            return
        now = datetime.now(UTC).replace(microsecond=0)
        try:
            corrections.update(paths, lambda held: held.with_race(activity_id, now=now))
        except CorrectionsError as error:
            fail(str(error))
        typer.echo(f"{describe_run(found)}: marked a race")
    if recompute:
        _recompute(paths)


@correct_app.command("list")
def list_command(root: RootOption = None) -> None:
    """Print every run's official distance and lanes, with what its device recorded, and every race.

    The races include the runs that count as one through an official distance.
    """
    paths = paths_from(root)
    stored = _read(paths)
    _print_distances(paths, stored)
    _print_lanes(paths, stored)
    _print_races(paths, stored)


def _print_lanes(paths: Paths, stored: Corrections) -> None:
    ids = list(stored.track_lanes)
    if not ids:
        typer.echo("track lanes: none")
        return
    typer.echo("track lanes:")
    runs = {
        r["activity_id"]: r
        for r in find_runs(
            paths, served_athlete(paths), where="list_contains(?, activity_id)", params=[ids]
        )
    }
    # In the order the runs were run in; a run no longer in the store last.
    for activity_id, found in runs.items():
        line = f"  {describe_run(found)}  {_lanes(stored.track_lanes[activity_id])}"
        if activity_id in stored.official_distances:
            line += " (its official distance wins)"
        elif found["rep_lane"] is not None and found["recorded_distance_m"] is not None:
            line += f", recorded {found['recorded_distance_m'] / 1000:.2f} km"
        typer.echo(line)
    for activity_id in ids:
        if activity_id not in runs:
            typer.echo(
                f"  {activity_id}  no longer in the store "
                f"(clear it with correct lanes {activity_id} --clear)"
            )


def _print_races(paths: Paths, stored: Corrections) -> None:
    ids = sorted(stored.race_ids())
    if not ids:
        typer.echo("races: none marked")
        return
    runs = {
        r["activity_id"]: r
        for r in find_runs(
            paths, served_athlete(paths), where="list_contains(?, activity_id)", params=[ids]
        )
    }
    shown = sorted(
        (
            f"{found['local_date']} {found['local_start']}",
            f"  {describe_run(found)}"
            + ("" if activity_id in stored.races else " (official distance)"),
        )
        for activity_id, found in runs.items()
    )
    typer.echo("races:" if shown else "races: none marked")
    for _, line in shown:
        typer.echo(line)
    missing = [activity_id for activity_id in stored.races if activity_id not in runs]
    if missing:
        typer.echo(
            "races naming a run no longer in the store (unmark each with correct race ID --clear):"
        )
        for activity_id in missing:
            typer.echo(f"  {activity_id}")


def _print_distances(paths: Paths, stored: Corrections) -> None:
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
