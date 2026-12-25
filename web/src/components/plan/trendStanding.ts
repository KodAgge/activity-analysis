import type { PlanChartStat } from '../../charts/PlanChartStats'
import { NO_VALUE, calendarDayOfDate, duration, localCalendarDay } from '../../format'
import { latestBestEffortsBand, latestBestEffortsS } from './planMath'
import type { PredictionHistoryPoint } from './planMath'
import { gapAmount, onLine, planGap, raceAhead, secondsWords } from './planProgressMath'
import type { ExpectedPoint, PlanGap, RaceDayState } from './planProgressMath'

/**
 * Where the 42-day trend stands: against the plan's own trend on that day,
 * and against the race target. Summary's "Am I on track?" and Progression's
 * trajectory both state it, so its figures and their names are made here
 * once and the two tabs cannot disagree.
 */
export interface TrendStanding {
  /** Whether the prediction history is in; false while it loads and after it failed. */
  known: boolean
  /** Whether the version has a trend of its own to compare with. */
  hasLine: boolean
  /** Whether any run is on that trend's days, up to the race. */
  hasRunOnLine: boolean
  /** The newest trend up to the race, null when the newest run has none. */
  trendS: number | null
  /** The range around `trendS`. */
  range: { low: number; high: number } | null
  gap: PlanGap | null
  targetS: number
  /** The race date has passed: the trend is the one it was run on. */
  raceOver: boolean
  /** `planProgressMath.raceAhead`: without it there is nothing left to gain. */
  raceAhead: boolean
}

/** Why a figure is missing when the newest run has no trend. */
export const NO_BEST_RUN = 'no recent best run'

/** Why the trend can be ahead of the plan with time still to gain. */
const TWO_COMPARISONS = 'You can be ahead of plan today and still have time to gain by race day.'

/** The verdict reads the race week's plan trend: `docs/reference/math/plan-rules.md`, "The verdict". */
export const ASSESSED_BY_TREND = "The verdict goes by the trend, so the plan's race time can look more hopeful."

/** `line` is `planMath.expectedLine`; `history` is null while it is not known. */
export function trendStanding(
  line: readonly ExpectedPoint[],
  history: readonly PredictionHistoryPoint[] | null,
  goal: { target_time_s: number; race_date: string },
  todayDay: number,
  raceDayState: RaceDayState,
): TrendStanding {
  const raceDay = calendarDayOfDate(goal.race_date)
  // Nothing after the race, as the gap and the trajectory have it.
  const upToRace = (history ?? []).filter((p) => localCalendarDay(p.start_time_utc, p.utc_offset_s) <= raceDay)
  return {
    known: history !== null,
    hasLine: line.length > 0,
    hasRunOnLine: onLine(line, upToRace).length > 0,
    trendS: latestBestEffortsS(upToRace),
    range: latestBestEffortsBand(upToRace),
    gap: planGap(line, upToRace),
    targetS: goal.target_time_s,
    raceOver: todayDay > raceDay,
    raceAhead: raceAhead(raceDayState),
  }
}

/**
 * The figures in the one order both tabs have them: `Trend now`, `Against
 * plan` with the plan's trend that day, and `Still to gain` with the target.
 * "Ahead" and "behind" are said of the plan alone. A figure not known yet is
 * a dash that keeps its room, so nothing moves as the history arrives; every
 * caption is short enough for one line of a 390 px phone's column.
 *
 * `besideRaceTime` is for the trajectory, which draws the plan's race time
 * too: the mark by `Against plan` then also says which of the two the
 * verdict goes by.
 */
export function trendStandingStats(standing: TrendStanding, { besideRaceTime = false } = {}): PlanChartStat[] {
  const { known, hasLine, hasRunOnLine, trendS, gap, targetS } = standing
  const target = duration(targetS)
  const toGain = trendS === null ? null : Math.round(trendS - targetS)
  const about = [standing.raceAhead ? TWO_COMPARISONS : null, besideRaceTime ? ASSESSED_BY_TREND : null]
    .filter((line) => line !== null)
    .join(' ')
  return [
    {
      label: standing.raceOver ? 'Trend by race day' : 'Trend now',
      value: duration(trendS),
      ...(known && trendS === null ? { detail: NO_BEST_RUN } : {}),
    },
    ...(hasLine
      ? [
          {
            label: 'Against plan',
            value: gap === null ? NO_VALUE : gapAmount(gap.gapS),
            detail:
              known && gap === null
                ? hasRunOnLine
                  ? NO_BEST_RUN
                  : 'no run yet'
                : `plan's trend ${duration(gap?.expectedS ?? null)}`,
            room: { value: '00 s behind', detail: `plan's trend ${target}` },
            ...(about === '' ? {} : { about }),
          },
        ]
      : []),
    ...(standing.raceAhead
      ? [
          {
            label: 'Still to gain',
            value: toGain === null ? NO_VALUE : toGain > 0 ? secondsWords(toGain) : 'None',
            detail: toGain !== null && toGain < 0 ? `${secondsWords(-toGain)} to spare` : `target ${target}`,
          },
        ]
      : []),
  ]
}
