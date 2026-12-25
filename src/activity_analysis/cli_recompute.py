"""Printing a rebuild of the derived layer, for every command that runs one."""

from __future__ import annotations

from collections.abc import Iterator, Sequence

import typer

from activity_analysis.analysis.pipeline import RecomputeResult
from activity_analysis.progress import Progress


class _TerminalProgress(Progress):
    """A bar for each counted loop, and a line for each step that has no count.

    A full export takes minutes to ingest, and a command that prints nothing
    for that long looks hung. Off a terminal, ``click`` prints each bar's label
    once instead of redrawing it.
    """

    def track[T](self, items: Sequence[T], label: str) -> Iterator[T]:
        with typer.progressbar(items, label=label, show_pos=True) as bar:
            yield from bar

    def stage(self, label: str) -> None:
        typer.echo(label)


PROGRESS = _TerminalProgress()


def report_recompute(result: RecomputeResult) -> bool:
    """Print what a recompute built, and whether every activity was rebuilt."""
    typer.echo(
        f"{result.activities} activities, {result.best_efforts} best efforts, "
        f"{result.zone_rows} zone rows, {result.tag_rows} tags, "
        f"{result.profile_intervals} profile intervals, "
        f"{result.efficiency_rows} efficiency rows, {result.fitness_rows} fitness rows"
        f", {result.threshold_readings} threshold readings"
        f", {result.reclassified} run(s) counted as walks"
        f", {result.hr_misreadings} run(s) with a wrong heart rate at the start"
        f", {result.distance_corrections} run(s) at an official distance"
        f", {result.lane_corrections} at the lanes given"
        f", {result.routes} routes"
        f", {result.territory_claims} territory claims"
        f" ({result.territory_area_m2 / 1e6:.2f} km2)"
        f", {result.track_runs} track runs"
        f", {result.tracks} route thumbnails"
        f", {result.age_grades} age grades"
    )
    if result.skipped_no_streams:
        typer.echo(f"  {result.skipped_no_streams} activity/activities had no stream data")
    for activity_id, message in result.errors:
        typer.echo(f"  error: {activity_id}: {message}")
    return not result.errors
