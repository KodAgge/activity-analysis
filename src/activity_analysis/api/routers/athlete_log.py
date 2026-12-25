"""The athlete's log of niggles and injuries: the body entries in ``data/athlete_log.json``.

Read as a file, as the plans are, and never through DuckDB: an entry shows
from the next request after ``activity-analysis log`` wrote it, with no
recompute. The server writes nothing but run efforts to the file, through the
effort routes in ``routers/efforts.py``; body entries are logged in the CLI
and, under ``serve --planner``, by the planning chat's tools. It computes
nothing: the entries are served as stored. Trends marks them on its training
load chart.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from activity_analysis import athlete_log
from activity_analysis.api.deps import PathsDep
from activity_analysis.api.models import AthleteLogOut

router = APIRouter(tags=["athlete-log"])


@router.get("/api/athlete-log")
def athlete_log_entries(
    paths: PathsDep,
    start: Annotated[
        date | None,
        Query(alias="from", description="Inclusive lower bound, a local calendar date."),
    ] = None,
    end: Annotated[
        date | None,
        Query(alias="to", description="Inclusive upper bound, a local calendar date."),
    ] = None,
) -> AthleteLogOut:
    """Body entries within inclusive local dates, both optional. 503 naming an unreadable file."""
    try:
        log = athlete_log.served(paths)
    except athlete_log.AthleteLogError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return AthleteLogOut(
        entries=[
            e
            for e in log.entries
            if (start is None or e.date >= start) and (end is None or e.date <= end)
        ]
    )
