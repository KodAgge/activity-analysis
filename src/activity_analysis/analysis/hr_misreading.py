"""The start of a run whose heart rate the watch had not found, and why we say so.

A wrist sensor can report a heart rate 20 to 50 bpm under the true one for the
first minutes of a run and then lock on, and the recording shows it as a step:
heart rate rises by tens of beats within seconds while the runner does nothing
different. A heart does not do that. It follows a change of effort over a
minute or so, so a step at an even pace is the sensor's. A run has at most one
such stretch, from its start to the step.

The rule prefers missing a wrong stretch to discarding a right one. Everything
that raises a real heart rate that fast has to be absent before a step counts:
a faster pace, a quicker cadence, a climb, a restart after a walk or a stop,
and the rise of the first minutes. There is no chest strap to compare with, so
docs/reference/math/hr-misreadings.md measures the rule against its
mirror image, falls under the same conditions.
"""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np
import pandas as pd

from activity_analysis.analysis.reclassification import WALK_THRESHOLD_MPS

#: Heart rate is read through a running median this long, so that one odd
#: sample neither makes a step nor hides one.
SMOOTH_S = 7
#: A step is a rise of at least this much within ``RISE_WINDOW_S``.
RISE_WINDOW_S = 30
MIN_RISE_BPM = 20.0
#: And it stays: the mean after it lies at least this far over the mean before.
MIN_LEVEL_BPM = 15.0
#: The seconds each of those means is taken over, and the shortest stretch of
#: running after the step that can show it stayed.
LEVEL_S = 180
MIN_AFTER_S = 60
#: Running this long without a walk or a stop before the step. A heart rate
#: that is still climbing after the start or a restart is real.
SETTLED_S = 180
#: What would explain the rise: pace, cadence or altitude gained from
#: ``LEAD_S`` before the step to its end.
LEAD_S = 120
MAX_PICKUP_MPS = 0.4
MAX_CADENCE_RISE_SPM = 8.0
MAX_CLIMB_M = 6.0

#: Whether it read low all the way from the start is asked of blocks this long.
BLOCK_S = 60
#: The most a slower pace can lower a real heart rate, in bpm per m/s. From
#: standing at 60 bpm to a maximum of 190 at 4.5 m/s is 29, and the shared
#: slope the efficiency fit measures between runs is flatter.
MAX_HR_PER_SPEED = 30.0


@dataclass(frozen=True)
class Misreading:
    """Wrong heart rate from a run's first second up to ``end_t_s``, and its evidence.

    The step is the whole rise the rule judged: the ``rise_s`` seconds from
    ``step_t_s`` in which heart rate went from ``hr_before_bpm`` to
    ``hr_after_bpm``, at least ``MIN_RISE_BPM`` in at most ``RISE_WINDOW_S``.
    ``end_t_s`` lies inside it, where nine tenths of the rise was done. Speed
    and cadence are means over the minute before the step and the minute after
    it, cadence NaN on a run without one. ``level_bpm`` is the mean heart rate over the
    minutes from ``level_from_t_s`` to ``level_to_t_s``, after the step, which
    the training load is estimated from.
    """

    end_t_s: float
    step_t_s: float
    rise_s: float
    hr_before_bpm: float
    hr_after_bpm: float
    speed_before_mps: float
    speed_after_mps: float
    cadence_before_spm: float
    cadence_after_spm: float
    level_bpm: float
    level_from_t_s: float
    level_to_t_s: float


#: With less than this share of its recorded heart rate left, a run, a lap or a
#: best effort has no average: the rest of it would stand for a part nobody
#: measured. The share ``tags.classify_effort`` asks of a run too.
MIN_KEPT_SHARE = 0.5

#: How far under a later heart rate an earlier one lies in ordinary running, in
#: bpm for each factor of e in time: the heart rate of a run at an even effort
#: climbs with the logarithm of the time run. Measured by hiding the start of 104
#: real runs that read right; see "What the load counts instead" in
#: docs/reference/math/hr-misreadings.md.
LOG_RISE_BPM = 11.0


def _mean(values: np.ndarray) -> float:
    known = values[np.isfinite(values)]
    return float(known.mean()) if known.size else float("nan")


def _largest_gain(values: np.ndarray) -> float:
    """The most ``values`` rise from any second to a later one, 0 when unknown."""
    known = values[np.isfinite(values)]
    if known.size == 0:
        return 0.0
    return float((known - np.minimum.accumulate(known)).max())


class _Run:
    """One run's grid, prepared for the rule."""

    def __init__(self, grid: pd.DataFrame) -> None:
        still = (grid["paused"] | grid["outage"]).to_numpy(dtype=bool)
        speed = grid["speed_mps"].where(~still)
        self.hr = (
            grid["hr_bpm"]
            .rolling(SMOOTH_S, center=True, min_periods=SMOOTH_S // 2 + 1)
            .median()
            .to_numpy(dtype=float)
        )
        self.speed = speed.to_numpy(dtype=float)
        self.cadence = grid["cadence_spm"].to_numpy(dtype=float)
        self.altitude = grid["altitude_m"].to_numpy(dtype=float)
        self.smooth_speed = (
            speed.rolling(30, center=True, min_periods=20).mean().to_numpy(dtype=float)
        )
        self.smooth_cadence = (
            grid["cadence_spm"]
            .rolling(30, center=True, min_periods=20)
            .median()
            .to_numpy(dtype=float)
        )
        # A second without a speed is not known to be running, so a run that
        # records none is never judged.
        pace = speed.rolling(10, center=True, min_periods=7).mean().to_numpy(dtype=float)
        self.running = np.nan_to_num(pace, nan=0.0) >= WALK_THRESHOLD_MPS

    def step_at(self, k: int) -> Misreading | None:
        """The misreading a rise starting at second ``k`` ends, or None."""
        n = len(self.hr)
        end = k + RISE_WINDOW_S
        if k < SETTLED_S or not self.running[k - SETTLED_S : end].all():
            return None
        after_end = min(n, end + LEVEL_S)
        broken = np.flatnonzero(~self.running[end:after_end])
        if broken.size:
            after_end = end + int(broken[0])
        if after_end - end < MIN_AFTER_S:
            return None
        level = _mean(self.hr[end:after_end])
        if not level - _mean(self.hr[k - LEVEL_S : k]) >= MIN_LEVEL_BPM:
            return None
        lead = slice(k - LEAD_S, end)
        if (
            _largest_gain(self.smooth_speed[lead]) >= MAX_PICKUP_MPS
            or _largest_gain(self.smooth_cadence[lead]) >= MAX_CADENCE_RISE_SPM
            or _largest_gain(self.altitude[lead]) >= MAX_CLIMB_M
        ):
            return None
        if not self._low_since_the_start(k, level):
            return None

        low, high = self.hr[k], self.hr[end]
        inside = self.hr[k : end + 1]
        found = k + int(np.flatnonzero(inside >= high - 0.1 * (high - low))[0])
        risen = int(np.flatnonzero(inside >= high)[0])
        first = k + int(np.flatnonzero(inside[: risen + 1] <= low)[-1])
        last = k + risen
        return Misreading(
            end_t_s=float(found),
            step_t_s=float(first),
            rise_s=float(last - first),
            hr_before_bpm=float(low),
            hr_after_bpm=float(high),
            speed_before_mps=_mean(self.speed[first - 60 : first]),
            speed_after_mps=_mean(self.speed[last : last + 60]),
            cadence_before_spm=_mean(self.cadence[first - 60 : first]),
            cadence_after_spm=_mean(self.cadence[last : last + 60]),
            level_bpm=level,
            level_from_t_s=float(end),
            level_to_t_s=float(after_end),
        )

    def _low_since_the_start(self, k: int, level: float) -> bool:
        """Whether every minute before the step at ``k`` read too low as well.

        Too low is further under the later level than the pace explains. One
        minute that read right means the watch had found the pulse, and the
        step is then something else: a sensor that lost it, or an easy warm-up
        before a faster stretch. A minute mostly walked, stopped or without
        heart rate says nothing either way, and neither do the first
        ``SETTLED_S`` seconds, whose heart rate is still climbing.
        """
        settled = k - SETTLED_S
        speed = _mean(self.speed[settled:k])
        for end in range(settled, SETTLED_S, -BLOCK_S):
            block = slice(max(SETTLED_S, end - BLOCK_S), end)
            running = self.running[block] & np.isfinite(self.hr[block])
            if running.sum() < BLOCK_S // 2:
                continue
            slower = max(0.0, speed - _mean(self.speed[block][running]))
            explained = MIN_LEVEL_BPM + MAX_HR_PER_SPEED * slower
            if _mean(self.hr[block][running]) > level - explained:
                return False
        return True


def find_misreading(grid: pd.DataFrame) -> Misreading | None:
    """The wrong heart rate at the start of a run's 1 Hz grid, None without one.

    With more than one step that qualifies the stretch ends at the last: the
    watch found the pulse in stages.
    """
    if len(grid) <= SETTLED_S + RISE_WINDOW_S or grid["hr_bpm"].notna().sum() < 2:
        return None
    run = _Run(grid)
    rise = run.hr[RISE_WINDOW_S:] - run.hr[:-RISE_WINDOW_S]
    steep = np.flatnonzero(np.nan_to_num(rise, nan=0.0) >= MIN_RISE_BPM)
    if steep.size == 0:
        return None
    # Each cluster of steep seconds is one step, judged where it is steepest.
    for cluster in reversed(np.split(steep, np.flatnonzero(np.diff(steep) > 1) + 1)):
        found = run.step_at(int(cluster[np.argmax(rise[cluster])]))
        if found is not None:
            return found
    return None


def leave_out(grid: pd.DataFrame, misreading: Misreading | None) -> pd.DataFrame:
    """The grid with ``hr_bpm`` null through the stretch, ``hr_recorded_bpm`` untouched."""
    if misreading is None:
        return grid
    out = grid.copy()
    out.loc[out["t_s"] < misreading.end_t_s, "hr_bpm"] = np.nan
    return out


def at_speeds_of(misreading: Misreading, grid: pd.DataFrame) -> Misreading:
    """The evidence with its speeds read from ``grid``, the run at its corrected distance."""
    speed = grid["speed_mps"].where(~(grid["paused"] | grid["outage"])).to_numpy(dtype=float)
    first = int(misreading.step_t_s)
    last = int(misreading.step_t_s + misreading.rise_s)
    return replace(
        misreading,
        speed_before_mps=_mean(speed[first - 60 : first]),
        speed_after_mps=_mean(speed[last : last + 60]),
    )


def misread_seconds(grid: pd.DataFrame) -> np.ndarray:
    """The seconds whose recorded heart rate was left out, as a mask.

    All False on a grid without the recorded column, such as a load-only session's.
    """
    if "hr_recorded_bpm" not in grid:
        return np.zeros(len(grid), dtype=bool)
    left_out: np.ndarray = (grid["hr_recorded_bpm"].notna() & grid["hr_bpm"].isna()).to_numpy()
    return left_out


def kept_mean(hr: np.ndarray, left_out: np.ndarray) -> float:
    """Mean heart rate, NaN when under ``MIN_KEPT_SHARE`` of what was recorded is left."""
    known = hr[np.isfinite(hr)]
    if known.size == 0 or known.size < MIN_KEPT_SHARE * (known.size + int(left_out.sum())):
        return float("nan")
    return float(known.mean())


def lap_heart_rates(laps: pd.DataFrame, grid: pd.DataFrame, misreading: Misreading) -> pd.DataFrame:
    """Average and highest heart rate of each lap that holds wrong seconds.

    Read from the seconds that are left, both null when too few are. A lap
    outside the stretch gets no row and keeps the device's own figures.
    """
    began = pd.Timestamp(grid["timestamp_utc"].iloc[0])
    starts = (pd.to_datetime(laps["start_time_utc"], utc=True) - began).dt.total_seconds()
    seconds = grid["t_s"].to_numpy(dtype=float)
    hr = grid["hr_bpm"].to_numpy(dtype=float)
    left_out = misread_seconds(grid)
    rows = []
    for lap_index, start, elapsed in zip(
        laps["lap_index"], starts, laps["elapsed_time_s"].astype(float), strict=True
    ):
        inside = (seconds >= start) & (seconds < start + elapsed)
        if start >= misreading.end_t_s or not left_out[inside].any():
            continue
        average = kept_mean(hr[inside], left_out[inside])
        highest = float(np.nanmax(hr[inside])) if np.isfinite(average) else float("nan")
        rows.append({"lap_index": lap_index, "avg_hr_bpm": average, "max_hr_bpm": highest})
    return pd.DataFrame(rows, columns=["lap_index", "avg_hr_bpm", "max_hr_bpm"])


def estimated_heart_rate(grid: pd.DataFrame, misreading: Misreading) -> pd.DataFrame:
    """The grid with an estimate in the wrong seconds, for the training load alone.

    The level after the step, less the climb an ordinary run makes between the
    second and the middle of the minutes the level was read over. It is an
    estimate of what was not measured, and nothing but the load reads it.
    """
    out = grid.copy()
    left_out = misread_seconds(grid)
    middle = (misreading.level_from_t_s + misreading.level_to_t_s) / 2.0
    t = np.maximum(grid["t_s"].to_numpy(dtype=float)[left_out], 1.0)
    out.loc[left_out, "hr_bpm"] = misreading.level_bpm - LOG_RISE_BPM * np.log(middle / t)
    return out
