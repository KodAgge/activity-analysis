"""VO2max estimates and race predictions.

Two independent estimates of the same quantity are computed, because they
answer different questions and disagree widely on this athlete:
measured over the real store, the smoothed heart-rate series sits at a median
1.62 times VDOT, with a standard deviation of 0.08 in that ratio, and the two
correlate at r = 0.47.

**From performance (VDOT).** Daniels and Gilbert observed that race times
across distances are predicted jointly by maximal oxygen uptake and running
economy, and collapsed both into one number: the VO2max a runner of *average
economy* would need in order to run the times actually run. It is therefore
an inversion of performance rather than a measurement, which is why it is the
natural input to race prediction, and why an effort only estimates fitness if
it was run near maximally. A 5 km window inside an easy jog returns a 13.

**Heart rate based.** Oxygen cost estimated from speed, scaled by how hard
the heart was working. This is the family Garmin uses. It works on any
qualifying run rather than only on days the athlete ran hard, which is what
makes a smoothed series meaningful, and it is the headline number here.

Neither has ground truth in this project. See docs/reference/math/vo2max.md
for every constant's source, for the regression inversion this rests on and
the bias that carries, and for why the reported level is a model output while
only the trend is defensible.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from activity_analysis.analysis.best_efforts import VDOT_DISTANCES_M, distance_trusted
from activity_analysis.analysis.smoothing import trailing_mean


def vdot(distance_m: float, elapsed_time_s: float) -> float:
    """The Daniels and Gilbert pseudo VO2max implied by one performance.

    Two empirical curves, neither derived from physiology::

        v    = distance / time                        m/min
        VO2  = -4.60 + 0.182258 v + 0.000104 v^2      oxygen cost at v
        pct  = 0.8 + 0.1894393 exp(-0.012778 t)
                   + 0.2989558 exp(-0.1932605 t)      fraction sustainable for t
        VDOT = VO2 / pct

    The percentage curve carries the idea: a five-minute effort is run at
    about 97% of VO2max and a three-hour one at about 80%, so the same oxygen
    cost implies a very different VO2max depending on how long it was held.
    """
    if distance_m <= 0.0 or elapsed_time_s <= 0.0:
        return float("nan")
    minutes = elapsed_time_s / 60.0
    velocity = distance_m / minutes
    cost = -4.60 + 0.182258 * velocity + 0.000104 * velocity * velocity
    fraction = (
        0.8 + 0.1894393 * math.exp(-0.012778 * minutes) + 0.2989558 * math.exp(-0.1932605 * minutes)
    )
    if fraction <= 0.0:
        return float("nan")
    return cost / fraction


def time_for_vdot(distance_m: float, target_vdot: float) -> float:
    """Seconds to cover ``distance_m`` at fitness ``target_vdot``.

    ``vdot`` has no closed-form inverse, but it is strictly decreasing in time
    at a fixed distance, so a bisection converges. Sixty iterations take the
    bracket below a millisecond, which is far finer than any prediction here
    deserves to be read at.
    """
    if distance_m <= 0.0 or not math.isfinite(target_vdot) or target_vdot <= 0.0:
        return float("nan")
    low, high = 1.0, 200_000.0
    for _ in range(60):
        middle = (low + high) / 2.0
        if vdot(distance_m, middle) > target_vdot:
            low = middle
        else:
            high = middle
    return (low + high) / 2.0


#: Garmin compares internal against external workload over 20 to 30 second
#: windows. 30 s is the top of that range and divides a 1 Hz grid evenly.
SEGMENT_SECONDS = 30

#: Garmin's qualifying intensity. Below roughly this fraction of maximum the
#: heart rate to oxygen relation bends away from linear and the Swain map
#: stops holding, so a segment under it is not evidence about VO2max.
QUALIFYING_HR_FRACTION = 0.70

#: Ten minutes of qualifying data, which is Garmin's published requirement.
MIN_QUALIFYING_SEGMENTS = 20

#: A segment counts as steady below this within-segment speed standard
#: deviation. During an acceleration heart rate is still catching up to a
#: speed already reached, so the pair says nothing about aerobic capacity.
STEADY_SPEED_SD_MPS = 0.30

#: Below this the athlete is walking, and the ACSM running equation is for
#: running.
MIN_RUNNING_SPEED_MPS = 1.5

#: ACSM metabolic equation for running, level form: VO2 = 0.2 v + 3.5, with v
#: in m/min. 0.2 is the oxygen cost per metre of moving one kilogram
#: horizontally and 3.5 is resting metabolism, one MET. The full equation
#: carries a 0.9 v G vertical term; grade adjustment is shelved
#: (docs/reference/math/README.md, stage 9), and if it lands that term becomes
#: available from the same work.
_ACSM_HORIZONTAL = 0.2
_ACSM_REST = 3.5

#: The inverse of Swain et al. (1994), %HRmax = 0.64 %VO2max + 37, solved for
#: %VO2max. **Inverting a regression is not the same as fitting one in the
#: other direction**, and the bias that introduces is quantified in
#: docs/reference/math/vo2max.md. It is stated there rather than hidden here
#: because Swain's own paper exists to criticise exactly this class of error
#: in earlier work.
_SWAIN_SLOPE = 1.0 / 0.64
_SWAIN_INTERCEPT = 37.0 / 0.64

#: Below this fraction the division blows up and the linear map is far
#: outside the range it was fitted over.
_MIN_VO2_FRACTION = 0.35


def _qualifying_segments(
    speed: np.ndarray, hr: np.ndarray, max_hr_bpm: float
) -> tuple[np.ndarray, np.ndarray] | None:
    """The per-segment mean speed and heart rate of every qualifying segment.

    One gate, shared by the estimate and by the count the derived table
    stores beside it, so the two cannot disagree about which segments
    counted. ``None`` when there is no maximum heart rate to gate against or
    not even one whole segment of data.
    """
    if not math.isfinite(max_hr_bpm) or max_hr_bpm <= 0.0:
        return None
    usable = min(speed.size, hr.size)
    whole = (usable // SEGMENT_SECONDS) * SEGMENT_SECONDS
    if whole < SEGMENT_SECONDS:
        return None
    speed_blocks = speed[:whole].reshape(-1, SEGMENT_SECONDS)
    hr_blocks = hr[:whole].reshape(-1, SEGMENT_SECONDS)

    with np.errstate(invalid="ignore"):
        mean_speed = speed_blocks.mean(axis=1)
        mean_hr = hr_blocks.mean(axis=1)
        steady = speed_blocks.std(axis=1) < STEADY_SPEED_SD_MPS

    qualifying = (
        np.isfinite(mean_speed)
        & np.isfinite(mean_hr)
        & steady
        & (mean_speed > MIN_RUNNING_SPEED_MPS)
        & (mean_hr >= QUALIFYING_HR_FRACTION * max_hr_bpm)
    )
    return mean_speed[qualifying], mean_hr[qualifying]


def qualifying_segments(speed: np.ndarray, hr: np.ndarray, max_hr_bpm: float) -> int:
    """How many 30 s segments passed the gate, or 0 without a maximum heart rate.

    Stored beside the estimate so a consumer can tell one from 10 minutes of
    data from one from an hour. A count below ``MIN_QUALIFYING_SEGMENTS`` is
    a run that did not qualify, and its estimate is null.
    """
    segments = _qualifying_segments(speed, hr, max_hr_bpm)
    return 0 if segments is None else int(segments[0].size)


def hr_vo2max(speed: np.ndarray, hr: np.ndarray, max_hr_bpm: float) -> float:
    """VO2max implied by heart rate against speed, over qualifying segments.

    Returns ``nan`` for a run that does not qualify, which is the honest
    answer rather than an estimate from data the method does not apply to.
    Measured on the real store, 150 of the 225 outdoor runs qualify.

    The median over segments rather than the mean, because a single segment
    at an unusual heart rate should not carry the run.
    """
    segments = _qualifying_segments(speed, hr, max_hr_bpm)
    if segments is None:
        return float("nan")
    mean_speed, mean_hr = segments
    if mean_speed.size < MIN_QUALIFYING_SEGMENTS:
        return float("nan")

    metres_per_minute = mean_speed * 60.0
    cost = _ACSM_HORIZONTAL * metres_per_minute + _ACSM_REST
    fraction = (_SWAIN_SLOPE * (mean_hr / max_hr_bpm * 100.0) - _SWAIN_INTERCEPT) / 100.0
    estimates = cost / np.clip(fraction, _MIN_VO2_FRACTION, 1.0)
    return float(np.median(estimates))


#: The trailing window the reported series averages over.
#:
#: Measured on the real store, as a share of the median estimate, this takes
#: the median change between consecutive reported values from 8.8% to 0.7%,
#: and the 95th percentile from 29.3% to 3.5%. A rolling maximum was considered
#: and rejected: it steps by up to 32.6% when a peak ages out, which is
#: exactly the single-activity sensitivity the smoothing exists to avoid.
#:
#: A calendar window rather than a count of activities, so that a two-week
#: break shows as a gap rather than being invisibly bridged by whatever six
#: activities happened to come last. 42 days matches the window the
#: consistency metrics already use.
SMOOTHING_WINDOW_DAYS = 42


def smooth_series(when: pd.Series, value: pd.Series) -> pd.Series:
    """Trailing calendar-window mean of ``value``, indexed by ``when``.

    The window is `SMOOTHING_WINDOW_DAYS`; the mechanism is
    `analysis.smoothing.trailing_mean`, shared with the efficiency series,
    which needs the same trailing-calendar-window rule at a different width.
    """
    return trailing_mean(when, value, window_days=SMOOTHING_WINDOW_DAYS)


#: Calibration of the heart-rate VO2max onto the VDOT scale, fitted on
#: 2026-11-14 against the ``fitness_series`` this module writes, so on the
#: shipped ``hr_vo2max``. One least-squares regression of the VDOT of the
#: fastest eligible 5 km in the 42 days up to a run on that run's
#: ``hr_vo2max_smoothed``, over every run that has a smoothed estimate and at
#: least two eligible 5 km efforts in those 42 days: 188 points,
#: VDOT = 0.586 * VO2hr + 5.92, r = 0.597, residual SD 2.30 VDOT units.
#: docs/reference/math/predictions.md, "The calibration", has the selection
#: and the reproduction.
#:
#: It replaced a fit made during design on an exploratory estimator. Applied
#: to these points that fit put VDOT 1.64 units too high on average, so the
#: refit moved every ordinary-run prediction slower.
#:
#: **This is a different thing from calibrating the reported VO2max.** That
#: was considered and rejected: it would adjust a headline number using an
#: offset derived from our own two models with no external reference. This is
#: a regression of predicted performance on *observed* performance, fitted
#: against the athlete's own recorded efforts, and it reports its own
#: residual. The reported VO2max stays raw.
#:
#: The slope is not a scale factor between the two. It is r times the ratio
#: of their standard deviations, and over these points that ratio is 0.98,
#: so a slope below 1 is the scatter between the two series, not the
#: heart-rate estimate moving faster than performance.
ORDINARY_RUN_CALIBRATION_SLOPE = 0.586
ORDINARY_RUN_CALIBRATION_INTERCEPT = 5.92
ORDINARY_RUN_RESIDUAL_VDOT = 2.30


@dataclass(frozen=True)
class OrdinaryRunPrediction:
    """A race time predicted without a maximal effort, and its band.

    The band is one residual standard deviation either side, converted from
    VDOT units into times. It is wide - about 5% on a 25 minute 5 km - and
    every surface showing it must show the band too. Where a recent eligible
    best effort exists, the best-efforts series is the better prediction;
    this reads what typical training supports, so after a breakthrough
    effort it sits slower than it does.
    """

    predicted_s: float
    low_s: float
    high_s: float


def predict_from_ordinary_run(
    calibrated_vdot: float, distance_m: float
) -> OrdinaryRunPrediction | None:
    """Predict a race time from a calibrated ordinary-run VDOT.

    ``calibrated_vdot`` is the series' ``ordinary_runs_vdot``, which already
    carries the calibration of ``_prediction_vdots``; this adds the band.
    ``None`` when there is no finite VDOT to work from.

    The band is computed by inverting at ``vdot +/- residual`` rather than by
    adding seconds to the prediction, because time is a nonlinear function of
    VDOT and a symmetric band in one is asymmetric in the other. A higher
    VDOT is a lower time, so ``low_s`` comes from ``vdot + residual``.
    """
    if not math.isfinite(calibrated_vdot) or calibrated_vdot <= 0.0 or distance_m <= 0.0:
        return None
    return OrdinaryRunPrediction(
        predicted_s=time_for_vdot(distance_m, calibrated_vdot),
        low_s=time_for_vdot(distance_m, calibrated_vdot + ORDINARY_RUN_RESIDUAL_VDOT),
        high_s=time_for_vdot(distance_m, calibrated_vdot - ORDINARY_RUN_RESIDUAL_VDOT),
    )


#: How many runs the best-efforts series averages. Measured on the real store,
#: the single best run in 90 days sat 1.49 VDOT units above the best run of the
#: following four weeks on average and the mean of three 0.35, with half its
#: largest daily move; docs/reference/math/predictions.md, "What the
#: measurement showed", has the table.
PREDICTION_TOP_RUNS = 3

#: How far ahead the best-efforts series is scored: its error on a day is the
#: highest run VDOT in the 28 days after it, less the series' value that day.
#: Four weeks is the horizon "What the measurement showed" in
#: docs/reference/math/predictions.md chose the series by, so the band and the
#: table measure one error.
BAND_HORIZON_DAYS = 28

#: The quantiles of that error the band spans: the 16th to the 84th, which is
#: one standard deviation either side for a normal error, so the band covers
#: the share the ordinary-run band's one residual SD does and the two bands
#: drawn side by side say the same thing, about two days in three. Quantiles
#: rather than a standard deviation, because the error is not symmetric.
#: predictions.md, "The band on the best-efforts series", has the measurement.
BAND_QUANTILES = (0.16, 0.84)

#: The fewest scored days a band is drawn from. The quantiles settle slowly,
#: since neighbouring days share most of their window and their horizon: on
#: the real store the 16th percentile measured over the first 180 scored days
#: was 1.44 units narrower than over the whole history. A year of days also
#: holds a summer and a winter. Below it no band is stored and none is drawn.
MIN_BAND_SCORED_DAYS = 365


def best_efforts_errors(
    series: np.ndarray, day_best: np.ndarray, race_like: np.ndarray
) -> np.ndarray:
    """Each day's error of the best-efforts series, in VDOT units, NaN on a day not scored.

    ``series`` is ``best_efforts_vdot`` on every calendar day of the history
    and ``day_best`` the highest eligible run VDOT of at least
    ``MIN_PREDICTION_DISTANCE_M`` on each of the same days, NaN on a day
    without one. ``race_like`` marks the days that held a race-like effort,
    a run that gave a threshold reading or a race, marked with ``correct
    race`` or given an official distance. A day is scored when it has a
    series value and a race-like effort in the ``BAND_HORIZON_DAYS`` after it, and
    only when that whole horizon lies inside the history: the newest four
    weeks cannot have seen their best run yet. The error is the best run
    ahead, race-like or not, less the series, so a negative one is a horizon
    whose best run fell below the prediction.

    Only horizons with a race-like effort, because the band is read as what
    the athlete would run when trying: four weeks of easy running have a best
    run far below that, and scoring them drew the slow edge out to a time no
    race would show.
    """
    error = np.full(day_best.size, np.nan)
    count = day_best.size - BAND_HORIZON_DAYS
    if count <= 0:
        return error
    ahead = np.lib.stride_tricks.sliding_window_view(day_best[1:], BAND_HORIZON_DAYS)
    raced = np.lib.stride_tricks.sliding_window_view(race_like[1:], BAND_HORIZON_DAYS).any(axis=1)
    seen = np.isfinite(ahead).any(axis=1) & raced
    future = np.where(seen, np.where(np.isfinite(ahead), ahead, -np.inf).max(axis=1), np.nan)
    error[:count] = future - series[:count]
    return error


def best_efforts_band(errors: np.ndarray) -> tuple[float, float] | None:
    """The band's offsets from the best-efforts series, in VDOT units, or None.

    The ``BAND_QUANTILES`` of the scored days of ``best_efforts_errors``. None
    below ``MIN_BAND_SCORED_DAYS`` of them.

    One pair per history rather than one per number of runs in the window:
    measured on the real store, the error's size barely rises with how many
    runs fed the window (a rank correlation of 0.17).
    """
    scored = errors[np.isfinite(errors)]
    if scored.size < MIN_BAND_SCORED_DAYS:
        return None
    low, high = np.quantile(scored, BAND_QUANTILES)
    return float(low), float(high)


def _prediction_vdots(
    rows: pd.DataFrame, run_vdot_1k: pd.Series, race_like: pd.Series
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """The two smoothed prediction VDOTs on each row's local day, and the band's errors.

    ``rows`` carries ``local_date`` and ``hr_vo2max_smoothed``; ``run_vdot_1k``
    is each row's highest VDOT over its eligible efforts of at least
    ``MIN_PREDICTION_DISTANCE_M``, NaN where it has none, and ``race_like``
    whether the row's run gave a threshold reading or was a race, marked
    with ``correct race`` or given an official distance, which the band is
    scored around. Both series are
    computed per calendar day over ``PREDICTION_WINDOW_DAYS``, then averaged
    over ``SMOOTHING_WINDOW_DAYS`` days, so a day with no run still weighs in
    and a run's value is not counted again for each run that shares its week.
    ``best_efforts_low_vdot`` and ``best_efforts_high_vdot`` are the
    best-efforts value plus each offset of ``best_efforts_band``, measured
    over the same days, NaN on every row until a year of days has been
    scored around race-like efforts. The first frame is aligned to ``rows``'
    index. The second has ``best_efforts_errors``' scored days, ``local_date``
    and ``error_vdot``, oldest first, however few there are.
    """
    dates = pd.to_datetime(rows["local_date"])
    days = pd.date_range(dates.min(), dates.max(), freq="D")
    top = run_vdot_1k.to_numpy(dtype=float)
    hr = rows["hr_vo2max_smoothed"].to_numpy(dtype=float)
    best_raw = np.full(len(days), np.nan)
    ordinary_raw = np.full(len(days), np.nan)
    day_best = np.full(len(days), np.nan)
    raced = np.zeros(len(days), dtype=bool)
    raced_dates = dates[race_like.to_numpy(dtype=bool)]
    raced[(raced_dates - days[0]).dt.days.to_numpy()] = True
    for index, day in enumerate(days):
        inside = (
            (dates > day - pd.Timedelta(days=PREDICTION_WINDOW_DAYS)) & (dates <= day)
        ).to_numpy()
        values = np.sort(top[inside & np.isfinite(top)])[::-1][:PREDICTION_TOP_RUNS]
        if values.size:
            best_raw[index] = values.mean()
        today = top[(dates == day).to_numpy() & np.isfinite(top)]
        if today.size:
            day_best[index] = today.max()
        usable = np.flatnonzero(inside & np.isfinite(hr))
        if usable.size:
            ordinary_raw[index] = (
                ORDINARY_RUN_CALIBRATION_SLOPE * hr[usable[-1]] + ORDINARY_RUN_CALIBRATION_INTERCEPT
            )
    when = pd.Series(days)
    best = trailing_mean(when, pd.Series(best_raw), window_days=SMOOTHING_WINDOW_DAYS).to_numpy()
    errors = best_efforts_errors(best, day_best, raced)
    band = best_efforts_band(errors)
    low, high = (np.nan, np.nan) if band is None else band
    per_day = pd.DataFrame(
        {
            "best_efforts_vdot": best,
            "best_efforts_low_vdot": best + low,
            "best_efforts_high_vdot": best + high,
            "ordinary_runs_vdot": trailing_mean(
                when, pd.Series(ordinary_raw), window_days=SMOOTHING_WINDOW_DAYS
            ).to_numpy(),
        },
        index=days,
    )
    scored = np.isfinite(errors)
    return per_day.reindex(dates).set_axis(rows.index), pd.DataFrame(
        {"local_date": days[scored].date, "error_vdot": errors[scored]}
    )


def _race_day_spans(days: np.ndarray, top: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The first and last day each run is the best of the 90 days ending that day.

    ``days`` are the runs' local days and ``top`` their VDOTs, NaN where a run
    has none, both oldest first. A run is in the 90 days from its own day for
    ``PREDICTION_WINDOW_DAYS`` days, and is the best of them once every better
    earlier run has left and until a better one is run, so its days are one
    span. The spans do not overlap and leave out only the days whose 90 days
    hold no run with a VDOT, days after the newest run included. Of two runs
    with one VDOT the later is the better, as ``queries.effort_source`` has
    it. NaT for a run that is never the best.
    """
    window = np.timedelta64(PREDICTION_WINDOW_DAYS, "D")
    one = np.timedelta64(1, "D")
    first = np.full_like(days, np.datetime64("NaT", "ns"))
    last = first.copy()
    for index in np.flatnonzero(np.isfinite(top)):
        day = days[index]
        better = (top > top[index]) | ((top == top[index]) & (np.arange(top.size) > index))
        start = max([day, *(days[better & (days <= day)] + window)])
        end = min([day + window - one, *(days[better & (days > day)] - one)])
        if start <= end:
            first[index], last[index] = start, end
    return first, last


#: The columns ``_prediction_vdots`` adds to each ``fitness_series`` row.
PREDICTION_COLUMNS = (
    "best_efforts_vdot",
    "best_efforts_low_vdot",
    "best_efforts_high_vdot",
    "ordinary_runs_vdot",
)


def local_date(start: pd.Timestamp, utc_offset_s: Any) -> date:
    """The run's calendar day where it was run, as ``queries.LOCAL_DATE_SQL`` has it.

    A run with no recorded offset, which is every GPX, is read in UTC there
    too, so the two agree on which day its load falls.
    """
    offset = 0 if utc_offset_s is None or pd.isna(utc_offset_s) else int(utc_offset_s)
    return (start + pd.Timedelta(seconds=offset)).date()


def fitness_rows(
    activities: pd.DataFrame,
    efforts: pd.DataFrame,
    grids: dict[str, tuple[np.ndarray, np.ndarray]],
    max_hr_by_activity: dict[str, float],
    excluded_activity_ids: set[str],
    race_like_ids: set[str],
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """One row per activity that produced at least one VO2max estimate, and the
    scored days of the best-efforts series as ``_prediction_vdots`` gives them.

    ``grids`` maps an activity id to its ``(speed, hr)`` arrays off the 1 Hz
    grid, with the sensor channels null across recording gaps, stop or outage,
    so that a segment containing one fails the gate by itself. A stop the watch
    recorded keeps its channels, and the gate's speed conditions reject it.
    ``max_hr_by_activity`` carries the maximum heart rate in force for each activity, ``nan`` where
    the profile has none. ``excluded_activity_ids`` are the treadmill and
    not-known-outdoors activities, and they are excluded from *both*
    estimates: their best efforts cannot count toward VDOT, and no heart-rate
    estimate is computed for them, so such an activity contributes no row.
    ``race_like_ids`` are the runs that gave a threshold reading
    (``threshold.run_readings``) and the races the athlete marked or gave an
    official distance (``corrections.Corrections.race_ids``), the race-like
    efforts the best-efforts band is scored around. The caller supplies all
    four because this module reads no store, the same arrangement
    ``analysis.tags`` uses.

    The exclusion holds on the heart-rate side for the same reason
    ``analysis.efficiency`` excludes indoor runs: a treadmill speed comes
    from an uncalibrated footpod and is not comparable with an outdoor
    run's, and ``hr_vo2max`` turns that speed into an oxygen cost. Garmin's
    own running VO2max requires outdoor GPS on the same grounds.

    VDOT is the best among the activity's *eligible* efforts at one of
    ``VDOT_DISTANCES_M``, the nine the project started with, rather than at
    every distance the extractor knows. The candidate set is a modelling
    choice here and a display choice in the records ladder, so the two are
    separate constants; see ``VDOT_DISTANCES_M``. Ineligible efforts
    are dropped rather than compared: a treadmill distance comes from an
    uncalibrated footpod and a jumped effort was credited metres nobody ran,
    and either would produce a fitness estimate from a number nobody measured.
    Eligible means ``best_efforts.distance_trusted``: a jump counts only
    where the measured speed confirms the recorded distance, and a null
    means not known and is dropped like a known jump, the rule the records
    list and the ``pr`` tag already apply.

    No distance floor is applied to ``vdot``, unlike the prediction series,
    which takes each run's best over efforts of at least
    ``MIN_PREDICTION_DISTANCE_M``. A noisy 400 m window there would be a third
    of every predicted time's input; ``vdot``'s series shows each raw point
    beneath a 42-day mean and names its distance in ``vdot_distance_key``,
    so a consumer can exclude the 400 m points without a recompute. Should
    they prove noisy, applying the same floor here is a one-constant change.
    """
    ordered = activities.sort_values("start_time_utc", kind="stable")
    clean = efforts[distance_trusted(efforts).to_numpy()]
    clean = clean[~clean["activity_id"].astype(str).isin(excluded_activity_ids)]
    clean = clean[clean["distance_key"].astype(str).isin(VDOT_DISTANCES_M)]
    efforts_by_activity = {
        str(activity_id): group
        for activity_id, group in clean.groupby(clean["activity_id"].astype(str))
    }

    rows: list[dict[str, object]] = []
    for _, activity in ordered.iterrows():
        activity_id = str(activity["activity_id"])
        speed, hr = grids.get(activity_id, (np.zeros(0), np.zeros(0)))
        if activity_id in excluded_activity_ids:
            speed, hr = np.zeros(0), np.zeros(0)
        max_hr = max_hr_by_activity.get(activity_id, float("nan"))
        estimate = hr_vo2max(speed, hr, max_hr) if speed.size else float("nan")

        best_vdot, best_key = float("nan"), None
        best_1k, best_1k_key = float("nan"), None
        mine = efforts_by_activity.get(activity_id)
        if mine is not None:
            for _, effort in mine.iterrows():
                candidate = vdot(float(effort["distance_m"]), float(effort["elapsed_time_s"]))
                if math.isfinite(candidate) and (math.isnan(best_vdot) or candidate > best_vdot):
                    best_vdot, best_key = candidate, str(effort["distance_key"])
                if (
                    float(effort["distance_m"]) >= MIN_PREDICTION_DISTANCE_M
                    and math.isfinite(candidate)
                    and (math.isnan(best_1k) or candidate > best_1k)
                ):
                    best_1k, best_1k_key = candidate, str(effort["distance_key"])

        if math.isnan(estimate) and math.isnan(best_vdot):
            continue
        rows.append(
            {
                "activity_id": activity_id,
                "start_time_utc": activity["start_time_utc"],
                "hr_vo2max": estimate,
                "vdot": best_vdot,
                "vdot_distance_key": best_key,
                "qualifying_segments": qualifying_segments(speed, hr, max_hr),
                "run_vdot_1k": best_1k,
                "run_vdot_1k_key": best_1k_key,
                "race_like": activity_id in race_like_ids,
                "local_date": local_date(activity["start_time_utc"], activity.get("utc_offset_s")),
            }
        )
    frame = pd.DataFrame(rows)
    if frame.empty:
        return frame, pd.DataFrame(columns=["local_date", "error_vdot"])
    frame = frame.sort_values("start_time_utc", kind="stable").reset_index(drop=True)
    frame["hr_vo2max_smoothed"] = smooth_series(frame["start_time_utc"], frame["hr_vo2max"])
    frame["vdot_smoothed"] = smooth_series(frame["start_time_utc"], frame["vdot"])
    predictions, errors = _prediction_vdots(frame, frame["run_vdot_1k"], frame["race_like"])
    frame[list(PREDICTION_COLUMNS)] = predictions[list(PREDICTION_COLUMNS)]
    # The race-day number, on the row of the run it is, with the days it holds:
    # one run's own best, not a mean. The range is added by
    # `with_race_day_range`, once the races have been scored against these rows.
    frame["race_day_from"], frame["race_day_until"] = _race_day_spans(
        pd.to_datetime(frame["local_date"]).to_numpy(),
        frame["run_vdot_1k"].to_numpy(dtype=float),
    )
    held = frame["race_day_from"].notna()
    frame["race_day_vdot"] = frame["run_vdot_1k"].where(held)
    frame["race_day_distance_key"] = frame["run_vdot_1k_key"].where(held)
    dropped = ["run_vdot_1k", "run_vdot_1k_key", "race_like", "local_date"]
    return frame.drop(columns=dropped), errors


#: The longest distance the best run of the last 90 days predicts. Decided by
#: the maintainer on 2026-12-22: a short fast run says little about holding a
#: pace for more than an hour, so a longer distance keeps the smoothed series.
RACE_DAY_MAX_DISTANCE_M = 10_000.0

#: The fewest races of up to ``RACE_DAY_MAX_DISTANCE_M`` a range is drawn
#: from. A round number, not a fitted one: at ten, one or two races fall
#: outside each edge of ``BAND_QUANTILES``, and below it the edges are little
#: more than the two most extreme races.
MIN_RANGE_RACES = 10

#: A marked run and a standard distance are the same race when the shorter is
#: at least this share of the longer. A watch reads a course a few percent long
#: or short, 3.2% short in one real race, and a warm-up recorded with the race
#: is a larger share of the run than this leaves.
RACE_COVERS_RUN = 0.95

#: How far, as a share of VDOT, a shorter effort may score above a longer one
#: and still be a part of the same race. Above it the longer one holds a
#: warm-up or a jog home, or the runner faded. A round number, not a fitted
#: one: over the 6 real races that fill their recording, the best shorter
#: effort is between 2.8% below the whole and 1.5% above it.
SHORTER_EFFORT_MARGIN = 0.05

#: One row per race: what it was, what it gave and what was predicted.
SCORECARD_COLUMNS = (
    "activity_id",
    "start_time_utc",
    "distance_m",
    "elapsed_time_s",
    "result_vdot",
    "predicted_vdot",
    "from_best_run",
    "trend_vdot",
    "has_much_faster_part",
)


def _whole_race_m(run_distance_m: float | None) -> float | None:
    """The longest standard distance within ``RACE_COVERS_RUN`` of the run's, or None."""
    distance = _finite(run_distance_m)
    if distance is None:
        return None
    return max(
        (
            d
            for d in VDOT_DISTANCES_M.values()
            if d >= MIN_PREDICTION_DISTANCE_M
            and min(d, distance) >= RACE_COVERS_RUN * max(d, distance)
        ),
        default=None,
    )


def _efforts_as_pairs(efforts: pd.DataFrame) -> list[tuple[float, float]]:
    return [
        (float(d), float(s))
        for d, s in zip(efforts["distance_m"], efforts["elapsed_time_s"], strict=True)
    ]


def has_much_faster_part(
    run_distance_m: float | None, run_elapsed_s: float | None, efforts: pd.DataFrame
) -> bool:
    """Whether a part of a run as long as a standard distance is much faster than the whole.

    Either a shorter race recorded with its warm-up, or a race of the whole
    distance where the runner faded: the two look alike, so the run has no
    result until an official distance says the whole of it was the race.

    True when an effort shorter than that distance scores more than
    ``SHORTER_EFFORT_MARGIN`` above the whole: the effort at the distance, or
    the run from start to stop where it holds none, as a run read short does
    not. ``efforts`` are ``race_result``'s.
    """
    whole_m = _whole_race_m(run_distance_m)
    distance, elapsed = _finite(run_distance_m), _finite(run_elapsed_s)
    if whole_m is None or distance is None:
        return False
    pairs = _efforts_as_pairs(efforts)
    whole = next((p for p in pairs if p[0] == whole_m), None)
    if whole is None:
        if elapsed is None:
            return False
        whole = distance, elapsed
    limit = (1.0 + SHORTER_EFFORT_MARGIN) * vdot(*whole)
    return any(vdot(*p) > limit for p in pairs if p[0] < whole_m)


def race_result(
    run_distance_m: float | None,
    run_elapsed_s: float | None,
    efforts: pd.DataFrame,
    *,
    official: bool,
) -> tuple[float, float] | None:
    """A race's distance and time, in metres and seconds, or None when neither is known.

    No recording says how long a race was, and a watch often records the
    warm-up with it. In order: a run the athlete gave an official distance is
    the race from start to stop; else the longest standard distance within
    ``RACE_COVERS_RUN`` of the run's, longer or shorter, and None when the run
    holds no eligible effort at it, as a run read short does not, since a part
    of a race is not its result, nor when the run ``has_much_faster_part``; else
    the longest effort whose VDOT is within ``SHORTER_EFFORT_MARGIN`` of the
    highest, which is the race when a warm-up or a jog home surrounds it: a
    split of a race often scores a little above the whole.
    ``efforts`` are the run's eligible efforts at ``VDOT_DISTANCES_M`` of at
    least ``MIN_PREDICTION_DISTANCE_M``.
    """
    distance = _finite(run_distance_m)
    if official:
        elapsed = _finite(run_elapsed_s)
        if distance is None or elapsed is None or distance < MIN_PREDICTION_DISTANCE_M:
            return None
        return distance, elapsed
    pairs = _efforts_as_pairs(efforts)
    whole_m = _whole_race_m(distance)
    if whole_m is not None:
        if has_much_faster_part(distance, run_elapsed_s, efforts):
            return None
        return next((p for p in pairs if p[0] == whole_m), None)
    best = max((vdot(*p) for p in pairs), default=float("nan"))
    return max((p for p in pairs if best <= (1.0 + SHORTER_EFFORT_MARGIN) * vdot(*p)), default=None)


def race_scorecard(
    fitness: pd.DataFrame,
    activities: pd.DataFrame,
    efforts: pd.DataFrame,
    race_ids: set[str],
    official_ids: set[str],
    excluded_activity_ids: set[str],
) -> pd.DataFrame:
    """What the race-day number was the day before each race, against its result.

    ``fitness`` is ``fitness_rows``' frame. Nothing run on race day or after
    it enters a prediction. Up to ``RACE_DAY_MAX_DISTANCE_M`` it is the
    ``race_day_vdot`` whose days hold the day before the race, the number the
    app served that day; above it, ``best_efforts_vdot`` on the newest row of
    ``fitness`` on a day before the race's local day, which is ``trend_vdot``
    at every distance. A race without
    a prediction, or whose distance no trusted effort gives, keeps its row
    with nulls. ``excluded_activity_ids`` are the runs not known to be
    outdoors, whose distances are not trusted. Oldest first.
    """
    dates = {
        str(row["activity_id"]): local_date(row["start_time_utc"], row.get("utc_offset_s"))
        for _, row in activities.iterrows()
    }
    eligible = efforts[distance_trusted(efforts).to_numpy()] if len(efforts) else efforts
    if len(eligible):
        eligible = eligible[
            eligible["distance_key"].astype(str).isin(VDOT_DISTANCES_M)
            & (eligible["distance_m"] >= MIN_PREDICTION_DISTANCE_M)
        ]
    rows: list[dict[str, object]] = []
    for _, activity in activities.sort_values("start_time_utc", kind="stable").iterrows():
        activity_id = str(activity["activity_id"])
        if activity_id not in race_ids:
            continue
        result = None
        shorter = False
        if activity_id not in excluded_activity_ids and len(eligible):
            official = activity_id in official_ids
            run = activity["distance_m"], activity["elapsed_time_s"]
            mine = eligible[eligible["activity_id"].astype(str) == activity_id]
            result = race_result(*run, mine, official=official)
            shorter = not official and has_much_faster_part(*run, mine)
        row: dict[str, object] = dict.fromkeys(SCORECARD_COLUMNS)
        row["activity_id"] = activity_id
        row["start_time_utc"] = activity["start_time_utc"]
        row["has_much_faster_part"] = shorter
        if result is not None:
            distance_m, elapsed_s = result
            from_best_run = distance_m <= RACE_DAY_MAX_DISTANCE_M
            row |= {
                "distance_m": distance_m,
                "elapsed_time_s": elapsed_s,
                "result_vdot": vdot(distance_m, elapsed_s),
                "from_best_run": from_best_run,
            }
            if len(fitness):
                before = [dates[str(i)] < dates[activity_id] for i in fitness["activity_id"]]
                trend = fitness[before]
                if len(trend):
                    row["trend_vdot"] = _finite(trend["best_efforts_vdot"].iloc[-1])
                if from_best_run:
                    eve = pd.Timestamp(dates[activity_id]) - pd.Timedelta(days=1)
                    source = fitness[
                        (fitness["race_day_from"] <= eve) & (fitness["race_day_until"] >= eve)
                    ]
                    if len(source):
                        row["predicted_vdot"] = _finite(source["race_day_vdot"].iloc[-1])
                else:
                    row["predicted_vdot"] = row["trend_vdot"]
        rows.append(row)
    return pd.DataFrame(rows, columns=list(SCORECARD_COLUMNS))


def with_race_day_range(fitness: pd.DataFrame, scorecard: pd.DataFrame) -> pd.DataFrame:
    """``fitness`` with ``race_day_low_vdot`` and ``race_day_high_vdot`` beside each number.

    Each is ``race_day_vdot`` plus one of ``BAND_QUANTILES`` of the races'
    errors, result less prediction, over the races the best run predicted, so
    two races in three fell inside. NaN below ``MIN_RANGE_RACES`` such races.
    """
    best_run = scorecard[scorecard["from_best_run"].eq(True)]
    error = (
        best_run["result_vdot"].astype(float) - best_run["predicted_vdot"].astype(float)
    ).dropna()
    low, high = (
        np.quantile(error, BAND_QUANTILES) if error.size >= MIN_RANGE_RACES else (np.nan, np.nan)
    )
    return fitness.assign(
        race_day_low_vdot=fitness["race_day_vdot"] + low,
        race_day_high_vdot=fitness["race_day_vdot"] + high,
    )


#: How far back "recent" reaches for a race prediction, measured from the
#: most recent run in the store rather than from today. Anchored on the
#: history so that the answer is a function of the store alone, and so an
#: athlete who stopped running still sees the prediction their last block
#: of training supports. 90 days is the window the long-run tag already
#: calls recent; 42 days, the smoothing window, leaves the 15 km and half
#: marathon almost never inside it on the real history, where those two
#: have 20 and 5 eligible efforts across three years.
PREDICTION_WINDOW_DAYS = 90

#: The shortest distance a prediction is made from or for. The Daniels
#: percentage curve exceeds 1.0 below about two minutes and his tables start
#: at 1500 m, and a 400 m window is short enough that one bad second dominates
#: it, which is why the five fastest 400 m efforts on the real store all carry
#: ``contains_jump``.
MIN_PREDICTION_DISTANCE_M = 1000.0


def _race_model(
    model: str, predicted_s: float, *, low_s: float | None = None, high_s: float | None = None
) -> dict[str, object]:
    return {
        "model": model,
        "predicted_time_s": predicted_s,
        "low_s": low_s,
        "high_s": high_s,
        "source": model,
    }


def race_predictions(
    best_efforts_vdot: float | None,
    ordinary_runs_vdot: float | None,
    best_efforts_low_vdot: float | None = None,
    best_efforts_high_vdot: float | None = None,
) -> dict[str, object]:
    """Every model's prediction at each distance of at least 1 km, or why there are none.

    The arguments are the newest ``fitness_series`` row's ``best_efforts_vdot``,
    ``ordinary_runs_vdot``, ``best_efforts_low_vdot`` and
    ``best_efforts_high_vdot``, each ``None`` where it has no value. Each is
    inverted to a time with ``time_for_vdot`` at every distance of
    ``VDOT_DISTANCES_M`` from ``MIN_PREDICTION_DISTANCE_M`` up, for the reason
    ``VDOT_DISTANCES_M`` records: the candidate set is a modelling choice here
    and a display one in the records ladder, so adding a rung to the ladder
    must not move a predicted time. The ordinary-run model carries a band of
    one residual SD either side; the best-efforts model carries its measured
    band, ``best_efforts_band``, when the history was long enough for one.
    A higher VDOT is a lower time, so ``low_s`` comes from the high VDOT.
    Returns the shape of ``api.models.Predictions`` as plain containers, so
    the router only validates.

    ``insufficient_data`` is true whenever either series could not produce a
    value, and ``reason`` says which, so an absence in ``models`` is never
    silent.
    """
    best = _finite(best_efforts_vdot)
    ordinary = _finite(ordinary_runs_vdot)
    missing: list[str] = []
    if best is None:
        missing.append(
            "no eligible best effort of at least 1 km in the last "
            f"{PREDICTION_WINDOW_DAYS} days of the history, so there is no "
            "prediction from best efforts"
        )
    if ordinary is None:
        missing.append(
            "no heart-rate VO2max estimate in the window, so there is no prediction "
            "from ordinary runs"
        )

    items: list[dict[str, object]] = []
    for key, distance_m in VDOT_DISTANCES_M.items():
        if distance_m < MIN_PREDICTION_DISTANCE_M:
            continue
        models: list[dict[str, object]] = []
        if best is not None:
            low_s, high_s = best_efforts_band_s(
                distance_m, best_efforts_low_vdot, best_efforts_high_vdot
            )
            models.append(
                _race_model(
                    "best_efforts", time_for_vdot(distance_m, best), low_s=low_s, high_s=high_s
                )
            )
        prediction = None if ordinary is None else predict_from_ordinary_run(ordinary, distance_m)
        if prediction is not None:
            models.append(
                _race_model(
                    "ordinary_runs",
                    prediction.predicted_s,
                    low_s=prediction.low_s,
                    high_s=prediction.high_s,
                )
            )
        if models:
            items.append({"distance_key": key, "distance_m": distance_m, "models": models})

    return {
        "items": items,
        "insufficient_data": bool(missing),
        "reason": "; ".join(missing) if missing else None,
    }


def race_day_times(
    distances_m: Iterable[float],
    race_day: tuple[float | None, float | None, float | None],
    best_efforts: tuple[float | None, float | None, float | None],
) -> list[dict[str, object]]:
    """What a race would take today at each distance, in ``api.models.RaceDayTime``'s shape.

    Each argument after the distances is a VDOT with the low and high ends of
    its range. Up to ``RACE_DAY_MAX_DISTANCE_M`` the time is the best recent
    run's, above it the smoothed best-efforts series'. A distance whose
    number has no value is left out: the series does not stand in for a
    missing run.
    """
    times: list[dict[str, object]] = []
    for distance_m in distances_m:
        from_best_run = distance_m <= RACE_DAY_MAX_DISTANCE_M
        value, low, high = race_day if from_best_run else best_efforts
        value = _finite(value)
        if value is None:
            continue
        low_s, high_s = best_efforts_band_s(distance_m, low, high)
        times.append(
            {
                "distance_m": distance_m,
                "predicted_time_s": time_for_vdot(distance_m, value),
                "low_s": low_s,
                "high_s": high_s,
                "from_best_run": from_best_run,
            }
        )
    return times


def best_efforts_band_s(
    distance_m: float, low_vdot: float | None, high_vdot: float | None
) -> tuple[float | None, float | None]:
    """A best-efforts or race-day band at ``distance_m``, as ``(low_s, high_s)``.

    ``(None, None)`` unless both edges are finite, so a band is never drawn
    with one edge. The edges are inverted rather than added in seconds, as
    ``predict_from_ordinary_run``'s are, and a higher VDOT is a lower time,
    so ``low_s`` is the time at ``high_vdot``.
    """
    low, high = _finite(low_vdot), _finite(high_vdot)
    if low is None or high is None:
        return None, None
    return time_for_vdot(distance_m, high), time_for_vdot(distance_m, low)


def _finite(value: float | None) -> float | None:
    return None if value is None or not math.isfinite(value) else float(value)
