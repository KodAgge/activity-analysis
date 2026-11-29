"""The VO2max series, by both methods.

Two estimators live on one chart because they answer the same question from
different evidence: the heart rate method reads sustained intensity from
ordinary running, VDOT reads it from the best efforts the extractor found.
Each is smoothed over a trailing calendar window and only the trend is
claimed; the level is a model output, and the chart has to say so.

Nothing is computed here. `fitness_series` holds both estimates and both
smoothed columns per activity, written by `analysis/fitness.py` at recompute
time, and this route projects it; see `queries.fitness`. `device` is a
projection of the canonical `device_vo2max` table, Garmin's own VO2max by day.
`latest_device_percentiles` reads the derived `device_vo2max_percentiles`
table for the latest of those days alone, where it sits in each bundled
population, and `populations` names them from `analysis.vo2max_norms`.
"""

from __future__ import annotations

from fastapi import APIRouter

from activity_analysis.analysis.vo2max_norms import POPULATIONS
from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep
from activity_analysis.api.models import (
    DeviceVo2maxPercentiles,
    DeviceVo2maxPoint,
    Fitness,
    FitnessPoint,
    Vo2maxPopulation,
)

router = APIRouter(tags=["fitness"])


@router.get("/api/fitness")
def fitness(cur: CursorDep) -> Fitness:
    """Both VO2max estimates per contributing activity, oldest first."""
    latest = queries.latest_device_percentiles(cur)
    return Fitness(
        items=[FitnessPoint.model_validate(row) for row in queries.fitness(cur)],
        device=[DeviceVo2maxPoint.model_validate(row) for row in queries.device_vo2max(cur)],
        latest_device_percentiles=(
            None if latest is None else DeviceVo2maxPercentiles.model_validate(latest)
        ),
        populations=[
            Vo2maxPopulation.model_validate(population, from_attributes=True)
            for population in POPULATIONS
        ],
    )
