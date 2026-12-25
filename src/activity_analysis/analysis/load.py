"""Training load: each day's TRIMP, smoothed into fitness, fatigue and form.

A session's TRIMP, a run's or other cardio's, comes from ``trimp.run_trimp``.
The daily series sums it per local day, keeps the runs' part beside the sum
because a training plan plans running alone, and carries two exponentially
weighted averages of it, the 42 day ``ctl`` (fitness) and the 7 day ``atl``
(fatigue), with ``form`` their difference. A day with neither is a zero, so
both decay across rest. Running distance rides beside them, because TRIMP
measures the heart and not the legs. The weekly series means the daily values
over each week, which removes the sawtooth a few runs a week cut into ``atl``
and ``form``.

The stored series ends at the last loaded day. ``decay_to`` carries it on to
a given day with no training, as the closed form of the last day's values,
for the API and the plan context to append; every day it gives assumes no
training, so it understates fatigue when a session since has not been loaded.

The heart-rate histogram keeps seconds at each whole bpm so that the
estimated zones can be recomputed under different boundaries without reading
the 1 Hz grids again. See docs/reference/math/threshold-and-load.md.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd

from activity_analysis.analysis.consistency import week_start
from activity_analysis.models import (
    TRAINING_LOAD_WEEKLY_SCHEMA,
    TRAINING_SERIES_SCHEMA,
    empty_frame,
)

ATL_TAU_DAYS = 7.0
CTL_TAU_DAYS = 42.0

#: The weekly columns the daily series gives. ``trimp_estimated`` is summed
#: from the runs instead, by ``weekly_estimated``.
_WEEK_COLUMNS = [
    f.name
    for f in TRAINING_LOAD_WEEKLY_SCHEMA
    if f.name not in ("trimp_estimated", "analysis_version")
]


def hr_histogram(grid: pd.DataFrame) -> pd.DataFrame:
    """Seconds at each whole bpm, over every second with a heart rate.

    The seconds ``zone_time`` counts. Each grid row is one second.
    """
    hr = grid["hr_bpm"].to_numpy(dtype=np.float64)
    usable = ~np.isnan(hr)
    rounded = np.rint(hr[usable]).astype(np.int16)
    values, counts = np.unique(rounded, return_counts=True)
    return pd.DataFrame({"hr_bpm": values.astype(np.int16), "seconds_s": counts.astype(np.float64)})


def _ewma(values: np.ndarray, tau: float, start: float = 0.0) -> np.ndarray:
    """``x_t = x_{t-1} + alpha * (v_t - x_{t-1})``, ``alpha = 1 - exp(-1 / tau)``.

    ``x`` is ``start`` before the first value.
    """
    alpha = 1.0 - math.exp(-1.0 / tau)
    value = start
    out = np.empty(len(values), dtype=np.float64)
    for i, x in enumerate(values):
        value += alpha * (x - value)
        out[i] = value
    return out


def carry_on(ctl: float, atl: float, trimp: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """``ctl`` and ``atl`` carried from one day's values through the next days' TRIMP.

    The same recursion ``daily_series`` runs, started from a stored day rather
    than from zero, which is how a training plan projects its planned load.
    """
    return _ewma(trimp, CTL_TAU_DAYS, ctl), _ewma(trimp, ATL_TAU_DAYS, atl)


def daily_series(sessions: pd.DataFrame) -> pd.DataFrame:
    """One row per day from the first session's day to the last's.

    ``sessions`` are the runs and the other cardio, with ``local_date``,
    ``trimp`` (nullable), ``trimp_running``, the same for a run and 0 for other
    cardio, and ``distance_m``, 0 for other cardio. A null TRIMP counts nothing
    but the run's distance still counts. ``ctl`` and ``atl`` are the 42 and 7
    day averages of the day's whole TRIMP, ``form`` is ``ctl - atl`` and
    ``distance_7d_m`` sums the 7 days ending that day.
    """
    columns = [f.name for f in TRAINING_SERIES_SCHEMA if f.name != "analysis_version"]
    if sessions.empty:
        return empty_frame(TRAINING_SERIES_SCHEMA)[columns]
    dates = pd.to_datetime(sessions["local_date"])
    days = pd.date_range(dates.min(), dates.max(), freq="D")

    def per_day(column: str) -> pd.Series:
        values = sessions[column].astype("float64")
        return values.groupby(dates).sum().reindex(days, fill_value=0.0)

    trimp = per_day("trimp")
    distance = per_day("distance_m")
    ctl = _ewma(trimp.to_numpy(), CTL_TAU_DAYS)
    atl = _ewma(trimp.to_numpy(), ATL_TAU_DAYS)
    return pd.DataFrame(
        {
            "local_date": [d.date() for d in days],
            "trimp": trimp.to_numpy(),
            "trimp_running": per_day("trimp_running").to_numpy(),
            "ctl": ctl,
            "atl": atl,
            "form": ctl - atl,
            "distance_m": distance.to_numpy(),
            "distance_7d_m": distance.rolling(7, min_periods=1).sum().to_numpy(),
        },
        columns=columns,
    )


def weekly_series(daily: pd.DataFrame) -> pd.DataFrame:
    """One row per ISO week of the daily series, with the means over its days."""
    if daily.empty:
        return empty_frame(TRAINING_LOAD_WEEKLY_SCHEMA)[_WEEK_COLUMNS]
    weeks = daily["local_date"].map(week_start)
    grouped = daily.groupby(weeks)
    out = pd.DataFrame(
        {
            "days": grouped.size().astype("int32"),
            "trimp": grouped["trimp"].sum(),
            "trimp_running": grouped["trimp_running"].sum(),
            "ctl_mean": grouped["ctl"].mean(),
            "atl_mean": grouped["atl"].mean(),
            "form_mean": grouped["form"].mean(),
            "distance_m": grouped["distance_m"].sum(),
        }
    )
    out.index.name = "week_start"
    return out.reset_index()[_WEEK_COLUMNS]


def weekly_estimated(runs: pd.DataFrame) -> pd.Series:
    """The TRIMP counted at an estimated heart rate per ISO week, by its Monday.

    ``runs`` has ``local_date`` and ``trimp_estimated``, null on a run without
    a TRIMP, which adds nothing.
    """
    return runs["trimp_estimated"].groupby(runs["local_date"].map(week_start)).sum()


#: How many stored days before the last one the decay reads: the 7-day
#: distance of a decayed day still counts the runs of the six days before it.
DECAY_TAIL_DAYS = 6


@dataclass(frozen=True)
class Decayed:
    """The days after the stored series' last day, assuming no training on them.

    ``days`` has the daily series' columns. ``weeks`` has ``weekly_series``'s
    columns plus ``decayed_days``, for every week holding a decayed day: the
    last stored day's week, its means taken again over its stored and its
    decayed days, and every week after it.
    """

    days: pd.DataFrame
    weeks: pd.DataFrame


def decay_tail_since(last: date) -> date:
    """The first stored day ``decay_to`` needs when the series ends on ``last``.

    The Monday of ``last``'s week, whose means take in the decayed days, or
    ``DECAY_TAIL_DAYS`` before ``last``, for the 7-day distance, whichever is
    earlier.
    """
    return min(week_start(last), last - timedelta(days=DECAY_TAIL_DAYS))


def decay_to(tail: pd.DataFrame, through: date) -> Decayed:
    """The stored series carried from its last day through ``through`` with no training.

    ``tail`` is the stored daily series from ``decay_tail_since(last)`` to its
    last day, or the whole of it when it is shorter. Each day after the last
    is the closed form of the last day's values, ``ctl`` times
    ``exp(-n / 42)`` and ``atl`` times ``exp(-n / 7)`` ``n`` days on: the
    recursion ``daily_series`` runs, fed zeros, solved. TRIMP and distance
    are zero, and the 7-day distance falls as the stored runs leave its days.

    Nothing here is a metric computed again from canonical data: every value
    is a stored value decayed, or a mean over stored and decayed values. That
    is an exception ``CLAUDE.md`` allows to the API computing nothing on read;
    ``docs/reference/math/threshold-and-load.md`` has why.
    """
    day_columns = [f.name for f in TRAINING_SERIES_SCHEMA if f.name != "analysis_version"]
    empty = Decayed(
        days=empty_frame(TRAINING_SERIES_SCHEMA)[day_columns],
        weeks=empty_frame(TRAINING_LOAD_WEEKLY_SCHEMA)[_WEEK_COLUMNS].assign(
            decayed_days=pd.Series(dtype="int32")
        ),
    )
    if tail.empty:
        return empty
    tail = tail.sort_values("local_date")
    last = tail.iloc[-1]
    last_day: date = last["local_date"]
    count = (through - last_day).days
    if count <= 0:
        return empty
    n = np.arange(1, count + 1, dtype=np.float64)
    ctl = float(last["ctl"]) * np.exp(-n / CTL_TAU_DAYS)
    atl = float(last["atl"]) * np.exp(-n / ATL_TAU_DAYS)
    dates = [last_day + timedelta(days=int(k)) for k in n]
    distance = pd.concat(
        [
            pd.Series(tail["distance_m"].astype("float64").to_numpy(), index=tail["local_date"]),
            pd.Series(np.zeros(count), index=dates),
        ]
    )
    distance_7d = distance.rolling(7, min_periods=1).sum().iloc[-count:].to_numpy()
    days = pd.DataFrame(
        {
            "local_date": dates,
            "trimp": np.zeros(count),
            "trimp_running": np.zeros(count),
            "ctl": ctl,
            "atl": atl,
            "form": ctl - atl,
            "distance_m": np.zeros(count),
            "distance_7d_m": distance_7d,
        },
        columns=day_columns,
    )
    # The last stored day's week takes in the decayed days only when one
    # falls in it: a series ending on a Sunday leaves its week whole.
    first_decayed_week = week_start(dates[0])
    stored_week = tail[tail["local_date"] >= first_decayed_week]
    weeks = weekly_series(pd.concat([stored_week[day_columns], days], ignore_index=True))
    decayed_per_week = pd.Series([week_start(d) for d in dates]).value_counts()
    weeks["decayed_days"] = weeks["week_start"].map(decayed_per_week).astype("int32")
    return Decayed(days=days, weeks=weeks)


def decay_warning(measured_through: date) -> str:
    """The plain warning every consumer of a decayed day passes on."""
    return (
        f"The days after {measured_through.isoformat()}, the day of the last loaded run or "
        "other cardio, assume no training: fitness, fatigue and form decay through them, "
        "and fatigue is understated if a session since then has not been loaded."
    )
