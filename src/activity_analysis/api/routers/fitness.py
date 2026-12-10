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

`/api/fitness/populations` serves the same table for every day, and the
bundled band each population's latest placement was read in, so a chart can
draw the curves the percentiles come from. It is a separate route because
the plan snapshot embeds `/api/fitness`, and a dated band shows the day it
steps, which is a birthday.
"""

from __future__ import annotations

from fastapi import APIRouter

from activity_analysis.analysis.vo2max_norms import POPULATIONS, band_for
from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep
from activity_analysis.api.models import (
    DeviceVo2maxPercentileDay,
    DeviceVo2maxPercentiles,
    DeviceVo2maxPoint,
    DeviceVo2maxPopulations,
    Fitness,
    FitnessPoint,
    Vo2maxBand,
    Vo2maxBandAnchor,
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


@router.get("/api/fitness/populations")
def fitness_populations(cur: CursorDep) -> DeviceVo2maxPopulations:
    """Every Garmin reading's percentile in each population, and the latest one's bands.

    The bands are the bundled tables themselves, looked up at the sex and
    age the stored latest placement was read at, so a curve drawn from them
    passes through the percentile the analysis layer stored.
    """
    latest = queries.latest_device_percentiles(cur)
    bands: list[Vo2maxBand] = []
    if latest is not None:
        placed = {row["population_id"] for row in latest["items"]}
        for population in POPULATIONS:
            band = band_for(population.population_id, latest["sex"], latest["age_years"])
            if band is None or population.population_id not in placed:
                continue
            lowest, highest = band.resolved_percentiles
            bands.append(
                Vo2maxBand(
                    population_id=band.population_id,
                    sex=band.sex,
                    from_age=band.from_age,
                    to_age=band.to_age,
                    n=band.n,
                    mean=band.mean,
                    sd=band.sd,
                    anchors=[
                        Vo2maxBandAnchor(vo2max=value, percentile=percentile)
                        for value, percentile in band.anchors
                    ],
                    lowest_percentile=lowest,
                    highest_percentile=highest,
                )
            )
    return DeviceVo2maxPopulations(
        bands=bands,
        days=[
            DeviceVo2maxPercentileDay.model_validate(day)
            for day in queries.device_percentile_days(cur)
        ],
    )
