import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'
import { HALF_WEEK_DAYS } from './trainingLoadMath'
import { volumeScale } from './volumeBarsMath'

/**
 * The arithmetic behind the Trends view's heart-rate mix, kept out of
 * `ZoneMixChart.tsx` so it is testable with a synthetic payload.
 *
 * Nothing here computes a metric. Each week's minutes in the five estimated
 * zones are `GET /api/training-load`'s `zone_minutes`, summed from the
 * stored `zone_time_estimated` by the API; this groups them into three bands
 * and places them on the load chart's calendar axis.
 */

type LoadWeek = components['schemas']['LoadWeek']

/** Minutes in zones 1-2, 3 and 4-5. */
export type ZoneBands = [number, number, number]

/**
 * Five zone values grouped into zones 1-2, 3 and 4-5, the Plan view's
 * heart-rate mix's grouping, so the two read alike. A missing zone counts
 * as zero.
 */
export function zoneBands(minutes: readonly number[]): ZoneBands {
  const at = (i: number): number => minutes[i] ?? 0
  return [at(0) + at(1), at(2), at(3) + at(4)]
}

/** The bands' sum. */
export function bandsTotal(bands: ZoneBands): number {
  return bands[0] + bands[1] + bands[2]
}

/** One week on the chart: its Thursday's middle on the load chart's axis, and its bands. */
export interface ZoneMixWeek {
  x: number
  week: LoadWeek
  /** Null for a week whose runs all lack estimated zones: unknown, not zero. */
  bands: ZoneBands | null
}

/**
 * Every week at its Thursday's middle, `trainingLoadMath.loadPlot`'s x, so
 * a week's stack stands under its TRIMP bar. Ascending by date.
 */
export function zoneMixWeeks(weeks: readonly LoadWeek[]): ZoneMixWeek[] {
  return weeks
    .map((week) => ({
      x: calendarDayOfDate(week.week_start) + HALF_WEEK_DAYS,
      week,
      bands: week.zone_minutes === null ? null : zoneBands(week.zone_minutes),
    }))
    .sort((a, b) => a.x - b.x)
}

/** Whether any week has minutes in an estimated zone, so the chart has a bar to draw. */
export function anyZoneMinutes(weeks: readonly LoadWeek[]): boolean {
  return weeks.some((w) => w.zone_minutes !== null && w.zone_minutes.some((m) => m > 0))
}

/** The minutes ladder: `volumeScale`'s three rungs from zero, the load chart's own shape. */
export function zoneMixScale(weeks: readonly ZoneMixWeek[]): { min: number; max: number; splits: number[] } {
  const largest = Math.max(0, ...weeks.map((w) => (w.bands === null ? 0 : bandsTotal(w.bands))))
  const scale = volumeScale(largest)
  return { min: 0, max: scale.max, splits: scale.splits }
}

/** The week whose seven days hold the day number `x`, or undefined. */
export function zoneMixWeekAt(weeks: readonly ZoneMixWeek[], x: number): ZoneMixWeek | undefined {
  const day = Math.floor(x)
  return weeks.find((w) => {
    const start = w.x - HALF_WEEK_DAYS
    return day >= start && day < start + 2 * HALF_WEEK_DAYS
  })
}

/** A band's share of its week, as a whole percentage, or null for a week of no minutes. */
export function bandShare(bands: ZoneBands, index: 0 | 1 | 2): number | null {
  const all = bandsTotal(bands)
  return all > 0 ? Math.round((100 * bands[index]) / all) : null
}
