"""How often this runner's best run beat the prediction by as much as a goal needs.

The gap is the VDOT the target needs less the VDOT expected on race day, the
one the plan's verdict is read from (``plan.rule_checks.rules_verdict``), and
both take it from the functions here. The odds are the share of the past
errors of the best-efforts series, ``fitness.best_efforts_errors``, that are at
least the gap. The numbers the training rules own, such as the marathon's
correction, are passed in: this module reads neither the rules nor the store.

``docs/reference/math/goal-odds.md`` derives it and has its backtest.
"""

from __future__ import annotations

import numpy as np

from activity_analysis.analysis.fitness import MIN_BAND_SCORED_DAYS, time_for_vdot, vdot

#: The fewest past races the card counts against the series: under five, one
#: race more or less turns the tally around.
MIN_RACES_AGAINST_TREND = 5


def needed_vdot(distance_m: float, target_time_s: float, *, slower: float = 0.0) -> float:
    """The VDOT a target needs, from a time ``slower`` faster than it, as a fraction."""
    return vdot(distance_m, target_time_s / (1 + slower))


def expected_ceiling(
    distance_m: float, now: float, held: float | None, *, most_faster: float
) -> float:
    """The highest race-day VDOT a plan may count on.

    ``most_faster`` is the largest gain in time from ``now`` that counts, as a
    fraction, and ``held`` a level the runner has had, which counts whatever
    the gain back to it.
    """
    gained = vdot(distance_m, time_for_vdot(distance_m, now) * (1 - most_faster))
    return max(gained, held or 0.0)


def odds(errors: np.ndarray, gap: float) -> float | None:
    """The odds of a goal ``gap`` VDOT above the expected value, 0 to 1.

    ``errors`` are the scored days known by then. None below
    ``MIN_BAND_SCORED_DAYS`` of them, where there is no band either.
    """
    if errors.size < MIN_BAND_SCORED_DAYS:
        return None
    return float((errors >= gap).mean())
