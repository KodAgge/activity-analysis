"""The estimated threshold heart rate and the training load.

Nothing is computed here but the zone edges and the decayed days.
`threshold_readings`, `run_load`, `zone_time_estimated`, `hr_histogram`,
`training_load` and `training_load_weekly` are written by `recompute`; this
route projects them. The edges are the stored estimate times the fixed zone
fractions of `analysis/threshold.py`, applied on read so the fractions live in
one place. The days after the last loaded run through today are the last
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
            "daily and weekly series: the runs' heart rate histograms are most of the body."
        ),
    ] = True,
    decay: Annotated[
        bool,
        Query(
            description="False ends the series at the last loaded run's day, as stored. "
            "True, the default, appends the days after it through today, each flagged "
            "`decayed`: they assume no training, so fatigue is understated if a run "
            "since then has not been loaded."
        ),
    ] = True,
) -> TrainingLoad:
    """Daily load and per-run load within inclusive local dates, both optional."""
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
