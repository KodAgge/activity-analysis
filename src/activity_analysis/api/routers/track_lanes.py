"""The lanes a track run was run in: read, set and removed by the app.

``PUT`` and ``DELETE`` write one run's lanes into ``data/corrections.json``,
the file ``activity-analysis correct lanes`` writes, and nothing else. The
numbers themselves change at the next ``recompute``, which rebuilds the whole
derived layer and takes a minute or more on a long history, so no request
waits for it or starts one: the answer says that it is still to come
(``state``), and what the lanes will do (``effect``), which is read from sums
``recompute`` already stored in ``track_runs``.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import ValidationError

from activity_analysis import corrections
from activity_analysis.analysis.track_lanes import lane_effect, require_measured
from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep, PathsDep
from activity_analysis.api.models import TrackLaneEffect, TrackLaneRecords, TrackLanesOut
from activity_analysis.config import LEGACY_GENERATION, Paths
from activity_analysis.corrections import (
    DEFAULT_REST_LANE,
    Corrections,
    CorrectionsError,
    CorrectionsUnreadable,
    Lanes,
)
from activity_analysis.store.generations import generation_started

router = APIRouter(tags=["track lanes"])


def _track_run(cur: CursorDep, activity_id: str) -> dict[str, Any]:
    run = queries.track_run_lanes(cur, activity_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"no track run {activity_id} in the store")
    return run


def _effect(run: dict[str, Any], lanes: Lanes) -> TrackLaneEffect:
    """Raises ``CorrectionsError`` when the lanes cannot be applied to the run."""
    effect = lane_effect(queries.track_run_totals(run), lanes.rep_lane, lanes.rest_lane)
    # A device that wrote no session distance leaves the track's own.
    recorded = run["run_recorded_m"] or effect.on_track_recorded_m
    return TrackLaneEffect(
        on_track_recorded_m=effect.on_track_recorded_m,
        on_track_corrected_m=effect.on_track_corrected_m,
        run_recorded_m=recorded,
        run_corrected_m=recorded + effect.on_track_corrected_m - effect.on_track_recorded_m,
        rep_warning=effect.rep_warning,
    )


def _answer(
    paths: Paths, stored: Corrections, activity_id: str, run: dict[str, Any]
) -> TrackLanesOut:
    lanes = stored.track_lanes.get(activity_id)
    official = stored.official_distances.get(activity_id)
    effect, reason = None, None
    try:
        if lanes is None:
            require_measured(queries.track_run_totals(run))
        else:
            effect = _effect(run, lanes)
    except CorrectionsError as error:
        reason = str(error)

    applied = None if run["rep_lane"] is None else (run["rep_lane"], run["rest_lane"])
    wanted = None if lanes is None else (lanes.rep_lane, lanes.rest_lane)
    # Built from the file as it was when its recompute started.
    built = paths.generation
    could_not_use_them = (
        lanes is not None
        and not run["is_corrected"]
        and built is not None
        and built != LEGACY_GENERATION
        and lanes.recorded_at < generation_started(built)
    )
    if official is not None:
        state = "overridden"
    elif wanted == applied:
        state = "none" if wanted is None else "applied"
    else:
        state = "not_applied" if could_not_use_them else "pending"
    return TrackLanesOut.model_validate(
        {
            "lanes": lanes,
            "state": state,
            "effect": effect,
            "official_distance_m": None if official is None else official.distance_m,
            "reason": reason,
        }
    )


@router.get("/api/activities/{activity_id}/track-lanes")
def track_lanes(activity_id: str, cur: CursorDep, paths: PathsDep) -> TrackLanesOut:
    """A track run's lanes and what they do. 404 for any other activity, 503 naming an
    unreadable corrections file."""
    run = _track_run(cur, activity_id)
    try:
        stored = corrections.read(paths)
    except CorrectionsUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return _answer(paths, stored, activity_id, run)


def _factors(run: dict[str, Any], lanes: tuple[float, float] | None) -> tuple[float, float]:
    """What the lanes multiply the reps' and the rest's recorded metres by; 1 with none given."""
    if lanes is None:
        return 1.0, 1.0
    totals = queries.track_run_totals(run)

    def factor(corrected_m: float, recorded_m: float) -> float:
        return corrected_m / recorded_m if recorded_m > 0.0 else 1.0

    return (
        factor(totals.rep_m(lanes[0]), totals.rep_recorded_m),
        factor(totals.rest_m(lanes[1]), totals.rest_recorded_m),
    )


@router.get("/api/activities/{activity_id}/track-lanes/records")
def track_lane_records(
    activity_id: str,
    cur: CursorDep,
    paths: PathsDep,
    rep_lane: Annotated[
        float | None, Query(description="The reps' lane to try; absent for removing the lanes.")
    ] = None,
    rest_lane: Annotated[float, Query()] = DEFAULT_REST_LANE,
) -> TrackLaneRecords:
    """The records that saving these lanes, or removing the lanes, would touch.

    Read before a save, so the app can warn. Judged from the stored records
    and the sums ``recompute`` stored in ``track_runs``: the exact new times
    are the next ``recompute``'s. 404 for an activity that is not a track run,
    422 for lanes ``PUT`` would refuse, 503 naming an unreadable corrections
    file.
    """
    run = _track_run(cur, activity_id)
    try:
        wanted = None
        if rep_lane is not None:
            lanes = Lanes(rep_lane=rep_lane, rest_lane=rest_lane)
            _effect(run, lanes)
            wanted = (lanes.rep_lane, lanes.rest_lane)
        official = activity_id in corrections.read(paths).official_distances
        applied = None if run["rep_lane"] is None else (run["rep_lane"], run["rest_lane"])
        if official or wanted == applied:
            return TrackLaneRecords(held=[], may_set=[])
        change = zip(_factors(run, wanted), _factors(run, applied), strict=True)
    except CorrectionsUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except (CorrectionsError, ValidationError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    # The road's metres never change, so the run is never read as slower throughout.
    speed_up = max(1.0, *(new / old for new, old in change))
    held, may_set = queries.held_and_open_records(cur, activity_id, speed_up)
    return TrackLaneRecords(held=held, may_set=may_set)


@router.put("/api/activities/{activity_id}/track-lanes")
def set_track_lanes(
    activity_id: str, body: Lanes, cur: CursorDep, paths: PathsDep
) -> TrackLanesOut:
    """Sets the average lane of a track run's reps, and of the rest between them.

    404 for an activity that is not a track run, 422 for a lane outside 1 to 8
    in halves or one the run cannot be corrected by, 503 naming an unreadable
    corrections file.
    """
    run = _track_run(cur, activity_id)
    now = datetime.now(UTC).replace(microsecond=0)
    try:
        _effect(run, body)
        stored = corrections.update(paths, lambda held: held.with_lanes(activity_id, body, now=now))
    except CorrectionsUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except CorrectionsError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return _answer(paths, stored, activity_id, run)


@router.delete("/api/activities/{activity_id}/track-lanes", status_code=204)
def clear_track_lanes(activity_id: str, paths: PathsDep) -> Response:
    """Removes a run's lanes, so the next ``recompute`` restores the watch's distance.

    404 when it has none, 503 naming an unreadable corrections file. Like
    ``correct lanes --clear``, it takes the id of a run no longer in the store.
    """
    try:
        corrections.update(paths, lambda held: held.without_lanes(activity_id))
    except CorrectionsUnreadable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except CorrectionsError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return Response(status_code=204)
