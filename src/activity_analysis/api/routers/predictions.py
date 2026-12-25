"""The predictions endpoint.

Two models are served together: one from the best efforts of the last
runs, with the band its error against the next four weeks was measured to
span, and one calibrated from ordinary running with its own residual band,
because a prediction from a run that was never a race is about 5% wide on a
5 km and is misleading without it.

Insufficient data is a real state with a reason, never an empty list.

Both VDOTs are stored on `fitness_series` at recompute, so the endpoint
reads the newest row and inverts each to a time with
`analysis.fitness.race_predictions`; times are never stored. The query
feeding it is `queries.latest_prediction_vdots`. This module only validates
what comes back.

Beside the two models stands the race-day number, what the athlete could race
today: the best run of the last 90 days up to 10 km, the best-efforts series
above it. `GET /api/predictions/races` sets it, as it was the day before,
against each race's result.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from typing import Annotated, Any

import duckdb
from fastapi import APIRouter, Query

from activity_analysis.analysis.best_efforts import VDOT_DISTANCES_M
from activity_analysis.analysis.fitness import (
    MIN_PREDICTION_DISTANCE_M,
    MIN_RANGE_RACES,
    RACE_DAY_MAX_DISTANCE_M,
    best_efforts_band_s,
    predict_from_ordinary_run,
    race_day_times,
    race_predictions,
    time_for_vdot,
)
from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep, TodayDep
from activity_analysis.api.models import CurrentPredictions, PredictionHistory, RaceScorecard

router = APIRouter(tags=["predictions"])

#: The longest distance the history is asked at: a round 100 km, past the
#: marathon so an ultra goal still gets a line, and finite so ``inf`` and
#: ``1e308`` are a 422 rather than a page of infinite times.
MAX_HISTORY_DISTANCE_M = 100_000.0


def _race_day(
    cur: duckdb.DuckDBPyConnection, distances_m: Iterable[float], today: date
) -> dict[str, Any]:
    """``RaceDay`` at ``distances_m``: today's best run, and the newest row of the series."""
    row = queries.latest_race_day(cur, today) or {}
    best, _, low, high = queries.latest_prediction_vdots(cur)
    return {
        "run": None if row.get("activity_id") is None else row,
        "max_distance_m": RACE_DAY_MAX_DISTANCE_M,
        "races": queries.races_the_best_run_predicted(cur),
        "races_needed": MIN_RANGE_RACES,
        "times": race_day_times(
            distances_m,
            (row.get("race_day_vdot"), row.get("race_day_low_vdot"), row.get("race_day_high_vdot")),
            (best, low, high),
        ),
    }


@router.get("/api/predictions")
def predictions(cur: CursorDep, today: TodayDep) -> CurrentPredictions:
    """Every model's prediction at each distance, or why there are none."""
    distances = [d for d in VDOT_DISTANCES_M.values() if d >= MIN_PREDICTION_DISTANCE_M]
    return CurrentPredictions.model_validate(
        {
            **race_predictions(*queries.latest_prediction_vdots(cur)),
            "race_day": _race_day(cur, distances, today),
        }
    )


@router.get("/api/predictions/races")
def prediction_scorecard(cur: CursorDep) -> RaceScorecard:
    """What the race-day number was the day before each race, against the result."""
    return RaceScorecard.model_validate(
        {
            "races": [
                {
                    **row,
                    "result_s": row["elapsed_time_s"],
                    "predicted_time_s": None
                    if row["predicted_vdot"] is None
                    else time_for_vdot(row["distance_m"], row["predicted_vdot"]),
                }
                for row in queries.race_scorecard(cur)
            ]
        }
    )


@router.get("/api/predictions/history")
def prediction_history(
    cur: CursorDep,
    today: TodayDep,
    distance_m: Annotated[
        float,
        Query(
            ge=MIN_PREDICTION_DISTANCE_M,
            le=MAX_HISTORY_DISTANCE_M,
            description="The race distance to predict, in metres.",
        ),
    ],
) -> PredictionHistory:
    """The prediction at ``distance_m`` after each run, from the stored VDOT series."""
    points = []
    for row in queries.prediction_vdot_history(cur):
        best = row["best_efforts_vdot"]
        low_s, high_s = (
            (None, None)
            if best is None
            else best_efforts_band_s(
                distance_m, row["best_efforts_low_vdot"], row["best_efforts_high_vdot"]
            )
        )
        ordinary = (
            None
            if row["ordinary_runs_vdot"] is None
            else predict_from_ordinary_run(float(row["ordinary_runs_vdot"]), distance_m)
        )
        points.append(
            {
                "activity_id": row["activity_id"],
                "start_time_utc": row["start_time_utc"],
                "utc_offset_s": row["utc_offset_s"],
                "best_efforts_vdot": best,
                "best_efforts_s": None if best is None else time_for_vdot(distance_m, float(best)),
                "best_efforts_low_s": low_s,
                "best_efforts_high_s": high_s,
                "ordinary_runs_s": None if ordinary is None else ordinary.predicted_s,
                "ordinary_runs_low_s": None if ordinary is None else ordinary.low_s,
                "ordinary_runs_high_s": None if ordinary is None else ordinary.high_s,
            }
        )
    return PredictionHistory.model_validate(
        {
            "distance_m": distance_m,
            "points": points,
            "race_day": _race_day(cur, [distance_m], today),
        }
    )
