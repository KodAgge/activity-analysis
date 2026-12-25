"""How hard each run felt: the efforts in ``data/athlete_log.json``, read and written.

With the track lanes' (``track_lanes.py``), the only routes of a plain ``serve``
that write. ``PUT`` sets a run's effort and ``DELETE`` removes it, through
``athlete_log.log_effort`` and ``forget_effort``, the functions
``activity-analysis log effort`` calls, so an effort set in the app is the one
``plan context`` and the ``/training-plan`` skill read. Both are narrow: one
run's effort, nothing else in the log and nothing in the store.

Read as a file, as ``GET /api/athlete-log`` is, never through DuckDB, so a
write shows from the next request with no recompute. The cursor is used only
to check that the run being rated is the athlete's.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Response

from activity_analysis import athlete_log
from activity_analysis.api.deps import CursorDep, PathsDep
from activity_analysis.api.models import EffortIn, EffortsOut
from activity_analysis.athlete_log import RunEffort

router = APIRouter(tags=["efforts"])


def _served_athlete(paths: PathsDep) -> str:
    try:
        return athlete_log.served_athlete(paths)
    except athlete_log.AthleteLogUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@router.get("/api/efforts")
def efforts(paths: PathsDep) -> EffortsOut:
    """Every logged run effort; 503 naming an unreadable log file."""
    try:
        log = athlete_log.served(paths)
    except athlete_log.AthleteLogError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return EffortsOut(items=log.efforts)


@router.put("/api/activities/{activity_id}/effort")
def set_effort(activity_id: str, body: EffortIn, cur: CursorDep, paths: PathsDep) -> RunEffort:
    """Sets how hard a run felt, replacing any effort it had, and answers what was stored.

    404 for an activity that is not the athlete's, 422 for an RPE outside 1
    to 10 or a note over the limit, 503 naming an unreadable log file.
    """
    athlete_id = _served_athlete(paths)
    known = cur.execute(
        "SELECT 1 FROM activities WHERE activity_id = ? AND athlete_id = ?",
        [activity_id, athlete_id],
    ).fetchone()
    if known is None:
        raise HTTPException(status_code=404, detail=f"no activity {activity_id} in the store")
    try:
        return athlete_log.log_effort(
            paths,
            athlete_id,
            activity_id=activity_id,
            rpe=body.rpe,
            note=body.note,
            now=datetime.now(UTC).replace(microsecond=0),
        )
    except athlete_log.AthleteLogUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except athlete_log.AthleteLogError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.delete("/api/activities/{activity_id}/effort", status_code=204)
def clear_effort(activity_id: str, paths: PathsDep) -> Response:
    """Removes a run's effort. 404 when it has none, 503 naming an unreadable log file.

    Like ``log effort --clear``, it takes the id of a run no longer in the
    store, so an effort left behind by a re-ingest can still be removed.
    """
    athlete_id = _served_athlete(paths)
    try:
        athlete_log.forget_effort(paths, athlete_id, activity_id)
    except athlete_log.AthleteLogUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except athlete_log.AthleteLogError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return Response(status_code=204)
