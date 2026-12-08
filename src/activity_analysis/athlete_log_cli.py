"""The ``log`` commands: the athlete's niggles, injuries and perceived efforts.

The ``/training-plan`` skill runs them at each revision with what the athlete
says; they can be run by hand too. Every expected failure leaves as one
message on stderr and exit code 1, as the ``plan`` commands do. See
``athlete_log.py`` for the file they write.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Annotated

import typer

from activity_analysis import athlete_log
from activity_analysis.athlete_log import (
    SEVERITY_ANCHORS,
    AthleteLog,
    AthleteLogError,
    EntryStatus,
)
from activity_analysis.cli_options import RootOption, paths_from
from activity_analysis.cli_runs import (
    DATE_ARGUMENT,
    RUN_ARGUMENT_HELP,
    describe_run,
    fail,
    find_runs,
    resolve_run,
)
from activity_analysis.config import Paths

log_app = typer.Typer(
    help="The athlete's niggles, injuries and how hard each run felt.", no_args_is_help=True
)

AthleteOption = Annotated[
    str | None,
    typer.Option(
        "--athlete",
        help="Athlete identifier. Defaults to the athlete the app shows: the default "
        "athlete, else the store's first by id.",
    ),
]
SiteOption = Annotated[
    str, typer.Option(help="The body site, such as 'left calf'. Reuse the names already logged.")
]
SeverityOption = Annotated[int, typer.Option(help=f"0 to 10: {SEVERITY_ANCHORS}.")]
DateOption = Annotated[
    str | None, typer.Option("--date", help="The local date, YYYY-MM-DD. Defaults to today.")
]
NoteOption = Annotated[str | None, typer.Option(help="What the athlete said, in their words.")]


@contextmanager
def _errors() -> Iterator[None]:
    try:
        yield
    except AthleteLogError as error:
        fail(str(error))


def _parse_date(value: str | None, *, today: date) -> date:
    if value is None:
        return today
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        fail(f"--date must be YYYY-MM-DD, got {value!r}")
    return athlete_log.validate_date(parsed, today=today)


def _athlete(paths: Paths, athlete_id: str | None) -> str:
    return athlete_log.served_athlete(paths) if athlete_id is None else athlete_id


def _now() -> datetime:
    return datetime.now(UTC).replace(microsecond=0)


def _body(
    status: EntryStatus,
    *,
    root: Path | None,
    athlete_id: str | None,
    site: str,
    severity: int,
    on: str | None,
    note: str | None,
) -> None:
    paths = paths_from(root)
    today = date.today()
    with _errors():
        athlete_id = _athlete(paths, athlete_id)
        day = _parse_date(on, today=today)
        log = athlete_log.read(paths, athlete_id)
        updated, entry = athlete_log.add_entry(
            log, on=day, site=site, status=status, severity=severity, note=note, now=_now()
        )
        athlete_log.write(paths, athlete_id, updated)
    typer.echo(f"logged {entry.id}: {entry.site}, {entry.status}, severity {entry.severity}")


@log_app.command()
def niggle(
    site: SiteOption,
    severity: SeverityOption,
    on: DateOption = None,
    note: NoteOption = None,
    root: RootOption = None,
    athlete_id: AthleteOption = None,
) -> None:
    """Log a niggle: something noticed that running carries on through."""
    _body(
        "niggle", root=root, athlete_id=athlete_id, site=site, severity=severity, on=on, note=note
    )


@log_app.command()
def injury(
    site: SiteOption,
    severity: SeverityOption,
    on: DateOption = None,
    note: NoteOption = None,
    root: RootOption = None,
    athlete_id: AthleteOption = None,
) -> None:
    """Log an injury: something that changes or stops the running."""
    _body(
        "injury", root=root, athlete_id=athlete_id, site=site, severity=severity, on=on, note=note
    )


@log_app.command()
def resolved(
    site: SiteOption,
    on: DateOption = None,
    note: NoteOption = None,
    root: RootOption = None,
    athlete_id: AthleteOption = None,
) -> None:
    """Log that a site's niggle or injury has gone, which ends its episode."""
    _body("resolved", root=root, athlete_id=athlete_id, site=site, severity=0, on=on, note=note)


@log_app.command()
def effort(
    run: Annotated[
        str,
        typer.Argument(help=RUN_ARGUMENT_HELP),
    ],
    rpe: Annotated[
        int | None, typer.Option(help="How hard the run felt, 1 (very easy) to 10 (maximal).")
    ] = None,
    note: NoteOption = None,
    clear: Annotated[bool, typer.Option(help="Forget the run's logged effort.")] = False,
    root: RootOption = None,
    athlete_id: AthleteOption = None,
) -> None:
    """Log how hard a run felt. Logging a run again replaces its effort."""
    if clear == (rpe is not None):
        fail("give exactly one of --rpe and --clear")
    if clear and note is not None:
        fail("--note goes with --rpe, not --clear")
    paths = paths_from(root)
    with _errors():
        athlete_id = _athlete(paths, athlete_id)
        log = athlete_log.read(paths, athlete_id)
        if clear:
            # A cleared effort may name a run no longer in the store, which is
            # exactly the one ``log list`` asks to clear, so it is not resolved.
            target = run
            if DATE_ARGUMENT.fullmatch(run):
                target = resolve_run(paths, athlete_id, run)["activity_id"]
            athlete_log.write(paths, athlete_id, athlete_log.clear_effort(log, target))
            typer.echo(f"cleared the effort of {target}")
            return
        assert rpe is not None
        found = resolve_run(paths, athlete_id, run)
        updated, logged = athlete_log.set_effort(
            log, activity_id=found["activity_id"], rpe=rpe, note=note, now=_now()
        )
        athlete_log.write(paths, athlete_id, updated)
    typer.echo(f"logged RPE {logged.rpe} for {describe_run(found)}")


@log_app.command("list")
def list_command(
    since: Annotated[
        str | None, typer.Option(help="Only what is dated on or after YYYY-MM-DD.")
    ] = None,
    root: RootOption = None,
    athlete_id: AthleteOption = None,
) -> None:
    """Print the body entries and the efforts, oldest first."""
    paths = paths_from(root)
    with _errors():
        athlete_id = _athlete(paths, athlete_id)
        log = athlete_log.read(paths, athlete_id)
    start: date | None = None
    if since is not None:
        try:
            start = date.fromisoformat(since)
        except ValueError:
            fail(f"--since must be YYYY-MM-DD, got {since!r}")
    _print_entries(log, start)
    _print_efforts(paths, athlete_id, log, start)


def _print_entries(log: AthleteLog, start: date | None) -> None:
    entries = [e for e in log.entries if start is None or e.date >= start]
    typer.echo("body entries:" if entries else "body entries: none")
    for e in entries:
        note = f"  {e.note}" if e.note else ""
        typer.echo(f"  {e.id}  {e.site}, {e.status}, severity {e.severity}{note}")


def _print_efforts(paths: Paths, athlete_id: str, log: AthleteLog, start: date | None) -> None:
    ids = [e.activity_id for e in log.efforts]
    runs = (
        {
            r["activity_id"]: r
            for r in find_runs(
                paths, athlete_id, where="list_contains(?, activity_id)", params=[ids]
            )
        }
        if ids
        else {}
    )
    shown: list[tuple[str, str]] = []
    missing: list[str] = []
    for e in log.efforts:
        run = runs.get(e.activity_id)
        note = f"  {e.note}" if e.note else ""
        if run is None:
            missing.append(f"  {e.activity_id}  RPE {e.rpe}{note}")
        elif start is None or run["local_date"] >= start:
            shown.append(
                (
                    f"{run['local_date']} {run['local_start']}",
                    f"  {describe_run(run)}  RPE {e.rpe}{note}",
                )
            )
    typer.echo("efforts:" if shown else "efforts: none")
    for _, line in sorted(shown):
        typer.echo(line)
    if missing:
        typer.echo(
            "efforts naming a run no longer in the store (clear each with log effort ID --clear):"
        )
        for line in missing:
            typer.echo(line)


@log_app.command()
def remove(
    entry_id: Annotated[str, typer.Argument(help="The entry's id, as log list prints it.")],
    root: RootOption = None,
    athlete_id: AthleteOption = None,
) -> None:
    """Delete a body entry logged by mistake. A change is a new entry, not an edit."""
    paths = paths_from(root)
    with _errors():
        athlete_id = _athlete(paths, athlete_id)
        log = athlete_log.read(paths, athlete_id)
        athlete_log.write(paths, athlete_id, athlete_log.remove_entry(log, entry_id))
    typer.echo(f"removed {entry_id}")
