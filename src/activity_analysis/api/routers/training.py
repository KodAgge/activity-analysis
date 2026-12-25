"""The estimated threshold heart rate and the training load.

Nothing is computed here but the zone edges and the decayed days.
`threshold_readings`, `run_load`, `zone_time_estimated`, `hr_histogram`,
`training_load`, `training_load_weekly` and `ceiling_paces` are written by `recompute`; this
route projects them. The edges are the stored estimate times the fixed zone
fractions of `analysis/threshold.py`, applied on read so the fractions live in
one place. The days after the last loaded session through today are the last
stored day decayed with no training, flagged; `api/load_series.py` has why.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query

from activity_analysis.analysis.threshold import zone_boundaries
from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep, TodayDep
from activity_analysis.api.load_series import load_series
from activity_analysis.api.models import (
    CeilingPace,
    CeilingPaces,
    LoadDay,
    LoadWeek,
    RunLoad,
    Threshold,
    ThresholdNow,
    TrainingLoad,
)

router = APIRouter(tags=["training"])


@router.get("/api/threshold")
def threshold(cur: CursorDep) -> Threshold:
    """The threshold in force at the newest run, and its zone edges."""
    now = queries.threshold_now(cur)
    current = (
        None
        if now is None
        else ThresholdNow(
            lthr_bpm=now["lthr_bpm"],
            boundaries_bpm=zone_boundaries(now["lthr_bpm"]),
        )
    )
    return Threshold(current=current)


@router.get("/api/ceiling-paces")
def ceiling_paces(cur: CursorDep) -> CeilingPaces:
    """The pace likely to keep heart rate under each ceiling the recent runs cover."""
    rows = queries.ceiling_paces(cur)
    # The same on every row.
    read_from = rows[0] if rows else {}
    return CeilingPaces(
        newest_run_date=read_from.get("newest_run_date"),
        runs=read_from.get("runs", 0),
        long_runs=read_from.get("long_runs", 0),
        items=[CeilingPace.model_validate(row) for row in rows],
    )


@router.get("/api/training-load")
def training_load(
    cur: CursorDep,
    today: TodayDep,
    start: Annotated[
        date | None,
        Query(alias="from", description="Inclusive lower bound, a local calendar date."),
    ] = None,
    end: Annotated[
        date | None,
        Query(alias="to", description="Inclusive upper bound, a local calendar date."),
    ] = None,
    runs: Annotated[
        bool,
        Query(
            description="False leaves `runs` empty, for a client that reads only the "
            "daily and weekly series: the sessions' heart rate histograms are most of the body."
        ),
    ] = True,
    decay: Annotated[
        bool,
        Query(
            description="False ends the series at the day of the last loaded run or other "
            "cardio, as stored. True, the default, appends the days after it through today, "
            "each flagged `decayed`: they assume no training, so fatigue is understated if a "
            "session since then has not been loaded."
        ),
    ] = True,
) -> TrainingLoad:
    """Daily load and each session's load within inclusive local dates, both optional.

    The load counts runs, and tennis and the other racket sports, cycling,
    rowing, swimming, cross-country skiing, HIIT, the cardio machines and
    Garmin's Cardio mode. Any other sport adds nothing. `trimp_running` is the
    runs' part of it.
    """
    series = load_series(cur, since=start, through=end, today=today, decay=decay)
    return TrainingLoad(
        measured_through=series.measured_through,
        decay_warning=series.warning,
        days=[LoadDay.model_validate(r) for r in series.days],
        weeks=[LoadWeek.model_validate(r) for r in series.weeks],
        runs=(
            [RunLoad.model_validate(r) for r in queries.run_loads(cur, since=start, through=end)]
            if runs
            else []
        ),
    )
