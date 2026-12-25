"""The pace that is likely to keep heart rate under a ceiling.

A training plan's easy runs are written as a heart rate ceiling alone, `up to
150 bpm`, which does not say how fast that is. This module answers it from the
athlete's own recent easy and steady outdoor runs, for every whole bpm those
runs cover, so a ceiling can be looked up without this module knowing any plan.

It does not invert the fits of ``analysis.efficiency``: inside one run heart
rate barely follows speed, so their slopes run off to paces far too fast. Each
run is scaled by its heart rate reserve instead. See
docs/reference/math/ceiling-pace.md for the derivation and the backtest.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd

from activity_analysis.analysis.efficiency import (
    AEROBIC_TAGS,
    DECOUPLING_WARM_UP_S,
    MIN_FIT_SECONDS,
    MIN_FIT_SPEED_MPS,
    ActivitySample,
)
from activity_analysis.models import CEILING_PACE_SCHEMA, empty_frame

#: The share of a run's seconds after the warm-up that its level holds at or
#: above. "Under the ceiling for the whole run" cannot be the maximum, which
#: one hill or one bad reading sets, and the mean leaves half the run over it.
LEVEL_QUANTILE = 0.90

#: How far back the runs behind an estimate go, counted from the newest one.
WINDOW_DAYS = 90
#: Fewer runs than this in the window give no estimate at any ceiling.
MIN_RUNS = 5

#: A ceiling is covered when at least ``MIN_NEAR_RUNS`` of the runs had their
#: level within this many bpm of it. Further off, the figure would be the
#: scaling alone and no run would have shown it.
NEAR_BPM = 10.0
MIN_NEAR_RUNS = 3

#: A run of over an hour is slower at the same ceiling, because heart rate
#: drifts up, so it is estimated from runs of over an hour. There are fewer,
#: so they are looked for further back and fewer are asked for.
LONG_RUN_SECONDS = 3600
LONG_WINDOW_DAYS = 180
MIN_LONG_RUNS = 4
MIN_NEAR_LONG_RUNS = 2


@dataclass(frozen=True)
class CeilingRun:
    """One run as the estimate reads it."""

    #: The local day it was run.
    day: date
    #: Moving seconds, which decide whether it is a long run.
    moving_s: int
    #: Mean speed after the warm-up.
    speed_mps: float
    #: The heart rate it stayed at or under for ``LEVEL_QUANTILE`` of the
    #: seconds after the warm-up.
    level_bpm: float
    #: The resting heart rate in force on its day.
    rest_bpm: float

    def speed_at(self, ceiling_bpm: float) -> float:
        """The speed this run would have had with its level at ``ceiling_bpm``.

        Speed is taken as proportional to the heart rate above rest.
        """
        return self.speed_mps * (ceiling_bpm - self.rest_bpm) / (self.level_bpm - self.rest_bpm)


def ceiling_run(sample: ActivitySample, day: date, rest_bpm: float | None) -> CeilingRun | None:
    """The run the estimate reads, or None when it says nothing about easy running.

    ``sample`` holds moving seconds only. Left out: a run that is not easy or steady, one with under
    ``MIN_FIT_SECONDS`` of running with heart rate after the first
    ``DECOUPLING_WARM_UP_S`` moving seconds, over which heart rate is still
    climbing, and one without a resting heart rate under its level.
    """
    if sample.effort_tag not in AEROBIC_TAGS or rest_bpm is None or not math.isfinite(rest_bpm):
        return None
    speed, hr = sample.speed[DECOUPLING_WARM_UP_S:], sample.hr[DECOUPLING_WARM_UP_S:]
    usable = np.isfinite(speed) & np.isfinite(hr) & (speed > MIN_FIT_SPEED_MPS)
    if usable.sum() < MIN_FIT_SECONDS:
        return None
    level = float(np.quantile(hr[usable], LEVEL_QUANTILE))
    if level <= rest_bpm:
        return None
    return CeilingRun(day, len(sample.speed), float(speed[usable].mean()), level, rest_bpm)


def _estimate(runs: Sequence[CeilingRun], ceiling_bpm: int, near: int) -> float | None:
    """The median of the runs' speeds at the ceiling, or None where too few came near it."""
    if sum(abs(r.level_bpm - ceiling_bpm) <= NEAR_BPM for r in runs) < near:
        return None
    return float(np.median([r.speed_at(ceiling_bpm) for r in runs]))


def ceiling_paces(runs: Sequence[CeilingRun]) -> pd.DataFrame:
    """One row per whole bpm the recent runs cover; none with too few runs.

    ``long_speed_mps`` is null where too few runs of over an hour cover the
    ceiling, and never above ``speed_mps``. Speed rises with the ceiling in
    both columns, since every run's own speed does.
    """
    if len(runs) < MIN_RUNS:
        return empty_frame(CEILING_PACE_SCHEMA)
    newest = max(r.day for r in runs)
    recent = [r for r in runs if r.day >= newest - timedelta(days=WINDOW_DAYS)]
    if len(recent) < MIN_RUNS:
        return empty_frame(CEILING_PACE_SCHEMA)
    long_since = newest - timedelta(days=LONG_WINDOW_DAYS)
    long = [r for r in runs if r.moving_s > LONG_RUN_SECONDS and r.day >= long_since]
    levels = [r.level_bpm for r in recent]
    rows = []
    for bpm in range(math.ceil(min(levels) - NEAR_BPM), math.floor(max(levels) + NEAR_BPM) + 1):
        speed = _estimate(recent, bpm, MIN_NEAR_RUNS)
        if speed is None:
            continue
        slower = _estimate(long, bpm, MIN_NEAR_LONG_RUNS) if len(long) >= MIN_LONG_RUNS else None
        rows.append(
            {
                "ceiling_bpm": bpm,
                "speed_mps": speed,
                "long_speed_mps": None if slower is None else min(slower, speed),
                "runs": len(recent),
                "long_runs": len(long),
                "newest_run_date": newest,
            }
        )
    if not rows:
        return empty_frame(CEILING_PACE_SCHEMA)
    return pd.DataFrame(rows).astype({"long_speed_mps": "float64"})
