"""Command line entry point."""

from __future__ import annotations

import ipaddress
import socket
import threading
import time
import webbrowser
from datetime import date, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Annotated

import pandas as pd
import typer

from activity_analysis import settings as athlete_settings
from activity_analysis.analysis.athlete import resolve_athletes
from activity_analysis.analysis.pipeline import derived_is_behind
from activity_analysis.analysis.pipeline import recompute as run_recompute
from activity_analysis.analysis.places import place_count
from activity_analysis.athlete_log_cli import log_app
from activity_analysis.basemap.fetch import (
    BasemapError,
    load_run_traces,
    run_tiles,
    urllib_fetch,
)
from activity_analysis.cli_options import RootOption, paths_from
from activity_analysis.cli_recompute import PROGRESS, report_recompute
from activity_analysis.config import DEFAULT_ATHLETE_ID, Paths
from activity_analysis.corrections_cli import correct_app
from activity_analysis.ingest.archive import (
    GARMIN,
    GARMIN_API,
    SINGLE_RUNS,
    STRAVA,
    UNPACK_ERRORS,
    extract_export,
    locate_export,
    unpack_garmin_uploads,
    zipped_export_kind,
)
from activity_analysis.ingest.discover import sniff_format
from activity_analysis.ingest.garmin_api import GarminApiError, GarminClient, NoFitFile, read_key
from activity_analysis.ingest.garmin_metrics import API_VO2MAX_DIR
from activity_analysis.ingest.pipeline import IngestResult
from activity_analysis.ingest.pipeline import ingest as run_ingest
from activity_analysis.ingest.single_runs import stage as stage_single_runs
from activity_analysis.models import SOURCE_GARMIN_FIT
from activity_analysis.plan.cli import plan_app
from activity_analysis.plan.snapshot import deliver as deliver_plan_snapshot
from activity_analysis.store.db import connect
from activity_analysis.store.writer import (
    read_activities,
    read_athlete_details,
    read_profile_observations,
)

if TYPE_CHECKING:
    from activity_analysis.api.routers.planner import Planner

app = typer.Typer(help="Advanced training analysis for runners.", no_args_is_help=True)
app.add_typer(plan_app, name="plan")
app.add_typer(log_app, name="log")
app.add_typer(correct_app, name="correct")

#: An activity's start as a local wall clock, from the UTC instant and the
#: offset it was recorded under.
#:
#: ``AT TIME ZONE 'UTC'`` is what makes this independent of the reader: DuckDB
#: renders a TIMESTAMPTZ in the session timezone otherwise, so without it the
#: expression happens to be right only on a machine set to UTC. Formatted in
#: SQL because handing a TIMESTAMPTZ back to Python makes DuckDB import pytz,
#: which nothing else here needs.
LOCAL_START_SQL = (
    "strftime(start_time_utc AT TIME ZONE 'UTC' "
    "+ to_seconds(coalesce(utc_offset_s, 0)), '%Y-%m-%d %H:%M')"
)


def _export_kind(source: Path, archive_kind: str, paths: Paths) -> str | None:
    """The kind of export ``source`` is read as, or None to read it as single runs.

    A directory or zip is the export ``--archive-kind`` names, or else the one
    its layout shows, at its top or in the one folder it holds. The store's
    own ``raw/garmin_api/`` is what ``pull`` downloaded, told by its place
    since it has no layout of its own. A bare file, and a folder or zip with
    none of these, is single runs.
    """
    if source.is_file() and sniff_format(source) != "zip":
        return None
    if archive_kind != "auto":
        return archive_kind
    if source.is_dir() and source.resolve() == paths.garmin_api.resolve():
        return GARMIN_API
    if source.is_dir():
        found = locate_export(source)
        return found[0] if found else None
    return zipped_export_kind(source)


@app.command()
def ingest(
    source: Annotated[
        Path,
        typer.Argument(
            help=(
                "An export's .zip or unpacked directory, or single runs: a .fit or .gpx file, "
                "Garmin Connect's Export Original .zip, or a folder of them."
            )
        ),
    ],
    root: RootOption = None,
    athlete: Annotated[str, typer.Option(help="Athlete identifier.")] = DEFAULT_ATHLETE_ID,
    archive_kind: Annotated[
        str,
        typer.Option(
            "--archive-kind",
            help=(
                "'strava' or 'garmin' to read a directory or zip as that export whatever its "
                "layout, or 'garmin_api' as files pull downloaded; 'auto' tells an export by "
                "its layout, and the store's raw/garmin_api by its place, and reads anything "
                "else as single runs."
            ),
        ),
    ] = "auto",
    force: Annotated[bool, typer.Option(help="Reprocess files already in the ledger.")] = False,
    recompute: Annotated[
        bool,
        typer.Option(help="Rebuild the derived layer afterwards, if anything was ingested."),
    ] = True,
) -> None:
    """Ingest an export or single runs: their FIT and GPX files go into the canonical store."""
    paths = paths_from(root)
    if archive_kind not in ("auto", STRAVA, GARMIN, GARMIN_API):
        typer.echo(
            "--archive-kind must be 'auto', 'strava', 'garmin' or 'garmin_api', "
            f"not {archive_kind!r}"
        )
        raise typer.Exit(code=1)
    if not source.exists():
        typer.echo(f"Source does not exist: {source}")
        raise typer.Exit(code=1)

    try:
        kind = _export_kind(source, archive_kind, paths)
    except UNPACK_ERRORS as exc:
        typer.echo(f"Cannot unpack {source}: {exc}")
        raise typer.Exit(code=1) from exc

    unread: list[tuple[Path, str]] = []
    if kind is not None:
        found = locate_export(source) if source.is_dir() else None
        export = source / found[1] if found else source
        if source.is_file():
            # Unpacked into the store's raw/ rather than beside the zip, which
            # is usually a Downloads folder: raw/ is where the store keeps its
            # exports.
            into = paths.raw / source.stem
            typer.echo(f"unpacking {source} into {into}")
            try:
                export = extract_export(source, into, PROGRESS)
            except UNPACK_ERRORS as exc:
                typer.echo(f"Cannot unpack {source}: {exc}")
                raise typer.Exit(code=1) from exc
        typer.echo(f"reading {export} as a {kind} export")
        if kind == GARMIN:
            unpacked, unpack_errors = unpack_garmin_uploads(export, PROGRESS)
            unread = [
                (zipped, f"cannot unpack, so its activities were not read: {message}")
                for zipped, message in unpack_errors
            ]
            if unpacked:
                typer.echo(f"unpacked {len(unpacked)} Garmin upload zip(s)")
        result = run_ingest(
            paths, export, athlete_id=athlete, archive_kind=kind, force=force, progress=PROGRESS
        )
    else:
        staged = stage_single_runs(source, paths.single_runs)
        files, unread = staged.files, staged.unread
        if not files and not unread:
            typer.echo(
                f"No run to ingest in {source}: ingest takes an export as a .zip or a directory, "
                "or single runs as .fit or .gpx files, Export Original .zip files, "
                "or a folder of them"
            )
            raise typer.Exit(code=1)
        typer.echo(
            f"reading {source} as single runs: {len(files)} file(s), kept under {paths.single_runs}"
        )
        if any(file.fmt == "gpx" for file in files):
            typer.echo(
                "  GPX is read without laps, zones, the device's speed or its time zone, and "
                "flagged: the run's Export Original gives its FIT, which replaces the GPX"
            )
        result = run_ingest(
            paths,
            paths.single_runs,
            athlete_id=athlete,
            archive_kind=SINGLE_RUNS,
            files=files,
            force=force,
            progress=PROGRESS,
        )
        result.skipped_unsupported = len(staged.unsupported)

    _report_ingest(result, unread)
    _finish(paths, result, recompute=recompute, failed=bool(result.errors or unread))


#: How far before the newest stored Garmin activity a pull starts, so an
#: activity that synced to Garmin late is still listed.
PULL_OVERLAP_DAYS = 3

#: Builds the Personal API client; tests replace it with a fake.
_connect = GarminClient.connect


@app.command()
def pull(
    root: RootOption = None,
    athlete: Annotated[str, typer.Option(help="Athlete identifier.")] = DEFAULT_ATHLETE_ID,
    since: Annotated[
        str | None,
        typer.Option(
            help=(
                "YYYY-MM-DD. Pull from this day on, rather than from three days before the "
                "newest Garmin activity stored."
            )
        ),
    ] = None,
    recompute: Annotated[
        bool,
        typer.Option(help="Rebuild the derived layer afterwards, if anything was ingested."),
    ] = True,
) -> None:
    """Download new activities and running VO2max from the Garmin Personal API, and ingest them.

    The key is read from GARMIN_PERSONAL_API_KEY, else ~/garmin/key.txt. What is
    downloaded is kept under the store's raw/garmin_api/, which ingest --force
    re-reads after an upgrade.
    """
    paths = paths_from(root)
    start = _pull_start(paths, athlete, since)
    try:
        client = _connect(read_key())
    except GarminApiError as exc:
        hint = (
            ": the key may have expired or been revoked, so renew it in Garmin Connect"
            if exc.status in (401, 403)
            else ""
        )
        typer.echo(f"Cannot connect to Garmin: {exc}{hint}")
        raise typer.Exit(code=1) from None

    typer.echo(f"pulling from Garmin from {start}")
    unread: list[tuple[Path, str]] = []
    try:
        rows = client.list_activities(start)
    except GarminApiError as exc:
        typer.echo(f"Cannot list Garmin activities: {exc}")
        raise typer.Exit(code=1) from None
    downloaded = skipped = 0
    for row in rows:
        if row.get("manualActivity") or row.get("isParent"):
            skipped += 1
            continue
        activity_id = int(row["activityId"])
        target = paths.garmin_api / f"{activity_id}.fit"
        if target.exists():
            continue
        try:
            _write_atomically(target, client.download_fit(activity_id))
        except NoFitFile:
            skipped += 1
            continue
        except GarminApiError as exc:
            unread.append((target, f"not downloaded: {exc}"))
            continue
        downloaded += 1
    typer.echo(f"listed {len(rows)}, downloaded {downloaded}, skipped {skipped} with no FIT file")

    today = date.today()
    vo2max = paths.garmin_api / API_VO2MAX_DIR / f"{start.isoformat()}_{today.isoformat()}.json"
    try:
        _write_atomically(vo2max, client.max_met(start, today))
    except GarminApiError as exc:
        unread.append((vo2max, f"VO2max not downloaded: {exc}"))

    result = run_ingest(
        paths, paths.garmin_api, athlete_id=athlete, archive_kind=GARMIN_API, progress=PROGRESS
    )
    _report_ingest(result, unread)
    _finish(paths, result, recompute=recompute, failed=bool(result.errors or unread))


def _pull_start(paths: Paths, athlete: str, since: str | None) -> date:
    """The first day a pull lists, from ``--since`` or the newest stored Garmin activity."""
    if since is not None:
        try:
            return date.fromisoformat(since)
        except ValueError:
            typer.echo(f"--since must be YYYY-MM-DD, not {since!r}")
            raise typer.Exit(code=1) from None
    stored = read_activities(paths)
    garmin = stored[(stored["source"] == SOURCE_GARMIN_FIT) & (stored["athlete_id"] == athlete)]
    if garmin.empty:
        typer.echo(
            "No Garmin activity is stored to pull on from: pass --since YYYY-MM-DD, "
            "the first day to download"
        )
        raise typer.Exit(code=1)
    newest = pd.to_datetime(garmin["start_time_utc"], utc=True).max()
    start: date = newest.date() - timedelta(days=PULL_OVERLAP_DAYS)
    return start


def _write_atomically(target: Path, data: bytes) -> None:
    """Write ``data`` to ``target`` through a temporary file, so no half file is left."""
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".partial")
    partial.write_bytes(data)
    partial.replace(target)


def _report_ingest(result: IngestResult, unread: list[tuple[Path, str]]) -> None:
    """Print what an ingest did, and every file it could not read."""
    typer.echo(
        f"ingested {result.ingested}, replaced {result.replaced}, "
        f"already processed {result.skipped_already_processed}, "
        f"lower priority {result.skipped_lower_priority}"
    )
    if result.skipped_not_an_activity:
        typer.echo(
            f"  {result.skipped_not_an_activity} file(s) held no recording: saved routes, "
            "or a Garmin export's monitoring and sleep files"
        )
    if result.skipped_unsupported:
        typer.echo(
            f"  {result.skipped_unsupported} activity file(s) in an unsupported format "
            "were left out: no reader handles that format yet"
        )
    if result.vo2max_files:
        typer.echo(f"  {result.vo2max_files} Garmin VO2max file(s) read")
    if result.resting_hr_files:
        typer.echo(f"  {result.resting_hr_files} Garmin resting heart rate file(s) read")
    if result.user_profile_files:
        typer.echo("  the Garmin profile read for sex and birth date")
    for unread_path, message in unread:
        typer.echo(f"  error: {unread_path}: {message}")
    for path, message in result.errors:
        typer.echo(f"  error: {path}: {message}")


def _finish(paths: Paths, result: IngestResult, *, recompute: bool, failed: bool) -> None:
    """Recompute when the ingest changed the store, deliver the plan snapshot, set the exit.

    Exits 1 when ``failed`` or the recompute failed, after doing the rest.
    """
    # Every view reads the derived layer, so an ingest that changed the store
    # leaves the application showing the old one until this has run. A store
    # whose last recompute never finished counts too: re-running the same
    # ingest after an interrupted one ingests nothing, and must still finish it.
    # A new resting heart rate counts too, since every run's TRIMP is weighed
    # against it, and so do Garmin's VO2max and the export's profile, which
    # the VO2max percentiles and the age grades are read from.
    rebuilt = True
    changed = (
        result.ingested
        or result.replaced
        or result.resting_hr_files
        or result.vo2max_files
        or result.user_profile_files
    )
    if recompute and (changed or derived_is_behind(paths)):
        typer.echo("recomputing the derived layer")
        rebuilt = report_recompute(run_recompute(paths, PROGRESS))
    # The phone's copy of the plan follows the store, when a folder is set
    # for it; a store left behind by --no-recompute would date it wrongly.
    if not derived_is_behind(paths):
        deliver_plan_snapshot(paths, typer.echo)
    if failed or not rebuilt:
        raise typer.Exit(code=1)


@app.command("recompute")
def recompute_command(root: RootOption = None) -> None:
    """Rebuild the derived layer from the canonical store."""
    # A partial rebuild is a failure, not a warning: a scripted
    # `recompute && <next step>` must not proceed against a derived layer
    # that is missing activities.
    if not report_recompute(run_recompute(paths_from(root), PROGRESS)):
        raise typer.Exit(code=1)


#: Where ``analysis.athlete`` found a value, as ``athlete`` prints it.
_SOURCE_WORDS = {
    "setting": "set with this command",
    "garmin_export": "from the Garmin export's profile",
    "fit": "from the FIT files' user profile",
}


@app.command()
def athlete(
    root: RootOption = None,
    athlete_id: Annotated[
        str, typer.Option("--athlete", help="Athlete identifier.")
    ] = DEFAULT_ATHLETE_ID,
    sex: Annotated[
        str | None,
        typer.Option(help="'male' or 'female': which age-grade table and VO2max norms apply."),
    ] = None,
    birth_date: Annotated[
        str | None,
        typer.Option(help="YYYY-MM-DD. Kept in the store; the app serves an age, never the date."),
    ] = None,
    clear_sex: Annotated[
        bool, typer.Option(help="Forget the sex set here, so the files decide again.")
    ] = False,
    clear_birth_date: Annotated[
        bool, typer.Option(help="Forget the birth date set here, so the files decide again.")
    ] = False,
    recompute: Annotated[
        bool, typer.Option(help="Rebuild the derived layer afterwards, if anything changed.")
    ] = True,
) -> None:
    """Show or set the athlete's sex and birth date, which age grades and VO2max norms need.

    Read from the files when they say: sex from FIT and a Garmin export,
    the birth date from a Garmin export. A value set here wins over both.
    With no option, prints what is set and what the files say.
    """
    paths = paths_from(root)
    today = date.today()
    if sex is not None and clear_sex:
        typer.echo("--sex and --clear-sex contradict each other")
        raise typer.Exit(code=1)
    if birth_date is not None and clear_birth_date:
        typer.echo("--birth-date and --clear-birth-date contradict each other")
        raise typer.Exit(code=1)
    try:
        current = athlete_settings.read(paths, athlete_id, today=today)
        new_sex = None if clear_sex else current.sex
        new_birth = None if clear_birth_date else current.birth_date
        if sex is not None:
            new_sex = athlete_settings.validate_sex(sex)
        if birth_date is not None:
            new_birth = athlete_settings.validate_birth_date(birth_date, today=today)
    except athlete_settings.SettingsError as exc:
        typer.echo(str(exc))
        raise typer.Exit(code=1) from exc

    updated = athlete_settings.AthleteSettings(sex=new_sex, birth_date=new_birth)
    changed = updated != current
    if changed:
        athlete_settings.write(paths, athlete_id, updated)

    resolved = resolve_athletes(
        [athlete_id],
        settings={athlete_id: updated},
        details=read_athlete_details(paths),
        observations=read_profile_observations(paths),
    )[athlete_id]
    if resolved.sex is None:
        typer.echo("sex: not known; set it with --sex")
    else:
        typer.echo(f"sex: {resolved.sex}, {_SOURCE_WORDS.get(resolved.sex_source or '', '')}")
    if resolved.birth_date is None:
        typer.echo("birth date: not known; set it with --birth-date")
    else:
        typer.echo(
            f"birth date: {resolved.birth_date.isoformat()}, "
            f"{_SOURCE_WORDS.get(resolved.birth_date_source or '', '')}"
        )

    if changed and recompute and paths.activities_parquet.is_file():
        typer.echo("recomputing the derived layer")
        if not report_recompute(run_recompute(paths, PROGRESS)):
            raise typer.Exit(code=1)


@app.command()
def tiles(
    root: RootOption = None,
    dry_run: Annotated[
        bool, typer.Option("--dry-run", help="Print the areas to fetch and send nothing.")
    ] = False,
    pmtiles: Annotated[
        str, typer.Option("--pmtiles", help="The pmtiles CLI, if it is not on PATH.")
    ] = "pmtiles",
) -> None:
    """Fetch the basemap areas the stored runs need, and the map's fonts and sprites.

    Each area fetched sends its box, at least 10 x 10 km, to the Protomaps
    build host. Areas already fetched are never requested again.
    """
    paths = paths_from(root)
    try:
        result = run_tiles(
            paths,
            load_run_traces(paths),
            binary=pmtiles,
            fetch=urllib_fetch,
            dry_run=dry_run,
            echo=typer.echo,
        )
    except BasemapError as exc:
        typer.echo(f"error: {exc}")
        raise typer.Exit(code=1) from exc
    if not dry_run:
        typer.echo(
            f"fetched {len(result.fetched)}, kept {len(result.kept)}, "
            f"replaced {len(result.removed)}"
        )
    for area, message in result.errors:
        typer.echo(f"  error: {area}: {message}")
    if result.errors:
        raise typer.Exit(code=1)


@app.command()
def activities(root: RootOption = None, limit: int = 20) -> None:
    """List stored activities, newest first."""
    with connect(paths_from(root)) as con:
        rows = con.execute(
            # Rendered at the offset the run was recorded under, not at the
            # reader's. The session timezone would be a guess that happens to
            # be right only while the athlete runs in the reader's own
            # timezone. Storage stays UTC; local time is a presentation
            # concern.
            f"""
            SELECT {LOCAL_START_SQL} AS start,
                   utc_offset_s IS NULL AS offset_unknown,
                   sport, round(distance_m) AS distance_m,
                   round(elapsed_time_s) AS elapsed_s, source
            FROM activities ORDER BY start_time_utc DESC LIMIT ?
            """,
            [limit],
        ).fetchall()

    if not rows:
        typer.echo("No activities. Run 'ingest' first.")
        return
    for start, offset_unknown, sport, distance, elapsed, source in rows:
        # A GPX file records no offset, so the instant is all there is to show.
        stamp = f"{start} UTC" if offset_unknown else start
        typer.echo(
            f"{stamp:<20} {str(sport or '-'):<9} {_whole(distance):>8} m  "
            f"{_whole(elapsed):>6} s  {source}"
        )


def _whole(value: float | None) -> str:
    """A rounded figure, or "-" for one the device never wrote.

    A strength session has no distance, and a real store holds such rows.
    """
    return "-" if value is None else f"{value:.0f}"


@app.command()
def info(root: RootOption = None) -> None:
    """Show store location, row counts, and the bundled reference data."""
    paths = paths_from(root)
    typer.echo(f"root:      {paths.root}")
    typer.echo(f"canonical: {paths.canonical}")
    typer.echo(f"derived:   {paths.derived}")
    # Two labelled sections rather than one flat list, because the two halves
    # answer to different things: the store rows are what this installation
    # ingested and must agree table for table with `/api/health`, while the
    # bundled table ships with the package and never appears there.
    # `tests/test_api_health.py` reads the store section alone to compare the
    # two surfaces, so the indentation is a contract, not decoration - a
    # reference line added flat would be mistaken for one more store table.
    typer.echo("")
    typer.echo("store rows:")
    with connect(paths) as con:
        for table in (
            "activities",
            "laps",
            "streams",
            "streams_1hz",
            "best_efforts",
            "zone_time",
            "activity_metrics",
            "athlete_profile",
            "activity_tags",
            "activity_efficiency",
            "athlete_fit",
            "fitness_series",
            "sport_reclassifications",
        ):
            row = con.execute(f"SELECT count(*) FROM {table}").fetchone()
            typer.echo(f"  {table}: {row[0] if row else 0}")
    typer.echo("")
    typer.echo("bundled reference data:")
    typer.echo(f"  places: {place_count()}")


@app.command()
def openapi(root: RootOption = None) -> None:
    """Print the OpenAPI schema the frontend generates its TypeScript from.

    Built from the application object, not fetched from a running server, so
    `npm run generate:api` needs no `serve` and the result can be diffed in a
    check. Takes no store: the schema describes shapes, not data.
    """
    import json

    from activity_analysis.api.main import create_app
    from activity_analysis.api.routers.planner import Planner

    # With the planner's routes, so the frontend's types cover the chat and
    # the Accept and Reject buttons; building it reads no key.
    paths = paths_from(root)
    typer.echo(json.dumps(create_app(paths, planner=Planner(paths)).openapi(), indent=2))


def _reaches_beyond_this_machine(host: str) -> bool:
    """Whether binding ``host`` exposes the server past the loopback interface.

    Resolved through ``ipaddress`` rather than compared against a literal, so
    that ``::1`` and ``127.0.0.2`` are recognised as loopback and ``0.0.0.0``
    and ``::`` are not. A name is resolved first, which is what makes
    ``localhost`` come out right. A name that does not resolve is treated as
    exposed: the safe answer when the question cannot be settled is the one
    that warns.
    """
    try:
        addresses = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            resolved = socket.getaddrinfo(host, None)
        except OSError:
            return True
        addresses = [ipaddress.ip_address(str(info[4][0]).split("%")[0]) for info in resolved]
    return not addresses or not all(address.is_loopback for address in addresses)


def _open_once_listening(host: str, port: int) -> threading.Thread:
    """Open the app in the browser from a daemon thread, once ``port`` accepts a connection.

    Opened any earlier, the browser shows a connection error before the
    server is up, and someone who has just run the install script has no
    reason to think a reload would fix it. A wildcard bind is reached through
    loopback. Gives up quietly after 30 seconds: the URL is printed anyway.
    """
    reach = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(host, host)
    url = f"http://[{reach}]:{port}" if ":" in reach else f"http://{reach}:{port}"

    def wait_then_open() -> None:
        deadline = time.monotonic() + 30.0
        while time.monotonic() < deadline:
            try:
                with socket.create_connection((reach, port), timeout=1.0):
                    pass
            except OSError:
                time.sleep(0.2)
                continue
            webbrowser.open(url)
            return

    thread = threading.Thread(target=wait_then_open, daemon=True)
    thread.start()
    return thread


@app.command()
def serve(
    root: RootOption = None,
    host: Annotated[str, typer.Option(help="Interface to bind.")] = "127.0.0.1",
    port: Annotated[int, typer.Option(help="Port to bind.")] = 8000,
    open_browser: Annotated[
        bool, typer.Option("--open", help="Open the app in the web browser once it is up.")
    ] = False,
    planner: Annotated[
        bool,
        typer.Option(
            "--planner",
            help=(
                "Also serve the planning chat and the Plan view's Accept and Reject buttons, "
                "which write plans and the athlete log and call the Claude API with the key "
                "in ANTHROPIC_API_KEY, else ~/anthropic/key.txt."
            ),
        ),
    ] = False,
) -> None:
    """Serve the store over HTTP, with the web frontend when it is built."""
    # Imported here so that 'activities' and 'info' do not pay FastAPI's
    # import cost for a command that never starts a server.
    import uvicorn

    from activity_analysis.api import frontend
    from activity_analysis.api.main import create_app

    paths = paths_from(root)
    build = frontend.find_build()
    typer.echo(f"serving {paths.root} on http://{host}:{port}")
    if build is not None:
        typer.echo(f"frontend: {build}")
    else:
        # Only a checkout gets here: the wheel carries the build.
        typer.echo(
            "no built frontend found, so only the API is served. Build it with "
            "'cd web && npm ci && npm run build', or run 'npm run dev' in web/ beside this server."
        )
    typer.echo(f"docs: http://{host}:{port}/docs")
    if _reaches_beyond_this_machine(host):
        typer.echo(
            f"WARNING: {host} is not a loopback address, so the store is being served "
            "to every network this machine is on, with no authentication of any kind. "
            "Anyone who can reach this port can read the whole history, including the "
            "GPS traces of where the runs started from."
        )
    chat: Planner | None = None
    if planner:
        from activity_analysis.api.routers.planner import Planner
        from activity_analysis.planner.key import KeyUnavailable, read_key

        chat = Planner(paths)
        try:
            read_key()
            typer.echo("planner: on, so this server also writes plans and the athlete log")
        except KeyUnavailable as error:
            typer.echo(f"planner: on, but the chat cannot run until there is a key: {error}")
        if _reaches_beyond_this_machine(host):
            typer.echo(
                "WARNING: the planner's routes have no authentication either, so anyone who "
                "can reach this port can change the plans and spend on the Claude API key."
            )
    if open_browser:
        _open_once_listening(host, port)
    uvicorn.run(create_app(paths, frontend=build, host=host, planner=chat), host=host, port=port)
