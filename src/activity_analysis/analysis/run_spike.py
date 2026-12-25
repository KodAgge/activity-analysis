"""The single-run spike: each run against the longest run of the 30 days before it.

Frandsen et al. (Br J Sports Med 2025;59:1203-1210) followed 5205 runners
with Garmin devices for 18 months and found the rate of overuse injury higher
after a session whose distance exceeded the longest run of the previous 30
days by more than 10%, while week-to-week change in volume showed no
relationship. This module stores the two quantities that comparison needs,
per run, and nothing else: the longest run of the 30 days before it and its
own distance as a ratio of that. **No threshold lives here.** The 10%
reference line is drawn by the frontend, and a training plan's runs are held to
the same 10% by ``plan/rule_checks.py``; see
``docs/reference/math/single-run-spike.md`` for why, and for the measurements
behind each rule below.

Distance is the canonical session total, ``activities.distance_m``, on both
sides of the ratio and for treadmill runs too: indoors the 1 Hz grid's
odometer is a footpod estimate that differs from the session total by up to
17.6% on the real store, and the session total is the figure every other
distance in this project reads.

The window is the 30 x 24 hours before the run's start instant, closed at its
start and open at the run: ``[t - 30 d, t)``. A second run on the same day is
measured against the first. Runs only, over the whole history, like
``rest_days``: a run with no streams or a failed grid still happened, so it
can be the longest run another is measured against, and a walk reclassified
from a run is not one.

Two outcomes have no ratio, and they are kept apart:

- **No run in the window**: the longest prior run is 0.0 m, a fact the
  store holds, and the ratio is null since nothing divides by zero.
- **The history does not reach back 30 days**: both are null. A run less than
  30 days after the first run in the store may follow runs the store never
  saw, so its longest prior run is not known.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

#: The comparison window, from Frandsen et al. 2025's exposure definition.
LONGEST_PRIOR_WINDOW_DAYS = 30

_WINDOW_NS = LONGEST_PRIOR_WINDOW_DAYS * 24 * 60 * 60 * 1_000_000_000


def longest_prior_runs(runs: pd.DataFrame) -> pd.DataFrame:
    """The longest run of the 30 days before each run, and the run's distance over it.

    ``runs`` needs ``activity_id``, ``start_time_utc`` (tz-aware UTC) and
    ``distance_m`` (nullable). Returns a frame indexed by ``activity_id`` with
    ``longest_prior_30d_m`` and ``longest_prior_30d_ratio``, both float64,
    in no particular order relative to the input.

    ``longest_prior_30d_m`` is NaN when the history does not reach 30 days
    before the run, and 0.0 when it does and the window holds no run with a
    distance. ``longest_prior_30d_ratio`` is NaN whenever the longest prior
    run is NaN or 0.0, or the run's own distance is unknown.
    """
    columns = ["longest_prior_30d_m", "longest_prior_30d_ratio"]
    if runs.empty:
        return pd.DataFrame(columns=columns, index=pd.Index([], name="activity_id"), dtype=float)

    # Instant order, activity_id breaking ties, as `rest_days` orders: the
    # window is "before this run" in time, whatever order the rows came in.
    ordered = runs.sort_values(["start_time_utc", "activity_id"])
    when_ns = (
        pd.to_datetime(ordered["start_time_utc"], utc=True)
        .to_numpy(dtype="datetime64[ns]")
        .astype("int64")
    )
    distance = pd.to_numeric(ordered["distance_m"], errors="coerce").to_numpy(
        dtype=float, na_value=np.nan
    )

    # The history starts at the first run, with or without a distance: before
    # it the store knows nothing, which is not the same as knowing no run.
    history_start_ns = int(when_ns[0])
    window_start = np.searchsorted(when_ns, when_ns - _WINDOW_NS, side="left")
    # Strictly earlier instants only, so a run is never its own prior run.
    window_end = np.searchsorted(when_ns, when_ns, side="left")

    longest = np.full(len(when_ns), np.nan)
    for position in range(len(when_ns)):
        if when_ns[position] - _WINDOW_NS < history_start_ns:
            continue
        window = distance[window_start[position] : window_end[position]]
        window = window[np.isfinite(window)]
        longest[position] = float(window.max()) if window.size else 0.0

    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = np.where(longest > 0, distance / longest, np.nan)

    return pd.DataFrame(
        {"longest_prior_30d_m": longest, "longest_prior_30d_ratio": ratio},
        index=pd.Index(ordered["activity_id"].astype(str).to_numpy(), name="activity_id"),
    )
