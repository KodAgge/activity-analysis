import { calendarDate, distance, duration, runCount, shortCalendarMonth } from '../format'
import { CHART_HEIGHT_PX } from './chartHeights'
import { thinLabels, type Plot } from './planChartMath'
import { periodHoldsToday } from './zoneAreaMath'

/**
 * The pure logic behind `WeeklyDistance.tsx`, in its own module for the
 * reason `volumeBarsMath.ts` gives. Lengths are CSS pixels: the chart's
 * `viewBox` is its panel's measured width.
 */

/** How many weeks the chart covers, the current one included. */
export const WEEKS_SHOWN = 16

/** One week of `/api/overview`'s dense weekly series. */
export interface DistanceWeek {
  period_start: string
  runs: number
  distance_m: number
  moving_time_s: number
}

/** `--chart-normal` in `theme/tokens.css`. */
export const WEEKLY_DISTANCE_HEIGHT_PX = CHART_HEIGHT_PX.normal

/** The latest week's halo, the largest mark, which the plot leaves room for above and at the right. */
export const HALO_RADIUS_PX = 11
/** The ladder's column: the halo's right half, then room for `100.0 km` at `--text-caption`. */
const RIGHT_GUTTER_PX = 60
/** The halo of a latest week on the top rule, and a pixel of air. */
const TOP_PX = HALO_RADIUS_PX + 1
/** The halo of a latest week on the zero rule, then the month names. */
const BOTTOM_PX = 30

/** The plot starts at x 0, the card's text edge, as `VolumeBars`' does; a ring there overhangs into the card's padding. */
export function weeklyDistancePlot(widthPx: number): Plot {
  return {
    left: 0,
    right: widthPx - RIGHT_GUTTER_PX,
    top: TOP_PX,
    bottom: WEEKLY_DISTANCE_HEIGHT_PX - BOTTOM_PX,
  }
}

/**
 * Each week's x, the latest at `right` and each earlier one a step to its
 * left, the step that fits `WEEKS_SHOWN` weeks across. It does not depend on how many weeks there
 * are, so a history shorter than the window starts partway across it
 * rather than being stretched over weeks before the first run.
 */
export function weekPositions(count: number, left: number, right: number): number[] {
  const step = (right - left) / (WEEKS_SHOWN - 1)
  return Array.from({ length: count }, (_, i) => right - (count - 1 - i) * step)
}

/** One horizontal rule: its distance and its label. */
export interface DistanceRule {
  metres: number
  label: string
}

/**
 * The y scale's top and its rules: zero, half the highest week and the
 * highest week itself, as the reference draws them, rather than the round
 * numbers `volumeScale` solves for. A window with no distance has one rule,
 * zero, under a top of 1.
 */
export function distanceRules(weeks: readonly DistanceWeek[]): { max: number; rules: DistanceRule[] } {
  const highest = Math.max(0, ...weeks.map((w) => w.distance_m))
  const zero = { metres: 0, label: distance(0, 0) }
  if (highest === 0) return { max: 1, rules: [zero] }
  // Under a kilometre one decimal would write the half and the top alike.
  const digits = highest < 1000 ? 2 : 1
  return {
    max: highest,
    rules: [zero, ...[highest / 2, highest].map((metres) => ({ metres, label: distance(metres, digits) }))],
  }
}

/** The widest month name, `MAR` at `--text-caption`, and the air before the next. */
const MONTH_LABEL_GAP_PX = 32

/** A month's name on the x axis, and the x it starts at. */
export interface MonthLabel {
  key: string
  text: string
  x: number
}

/**
 * Each month's name at the first week that starts in it. The window's
 * first week names its month too, though the month may have begun before
 * the window; when the next month follows too closely to print both, it is
 * that first, cut-off month whose name is dropped.
 */
export function monthLabels(weeks: readonly DistanceWeek[], xs: readonly number[]): MonthLabel[] {
  const labels: MonthLabel[] = []
  weeks.forEach((week, i) => {
    const key = week.period_start.slice(0, 7)
    const x = xs[i]
    if (x === undefined || labels.at(-1)?.key === key) return
    labels.push({ key, text: shortCalendarMonth(week.period_start).slice(0, 3), x })
  })
  const kept = thinLabels(
    labels.map((l) => l.x),
    MONTH_LABEL_GAP_PX,
  )
  return labels.filter((_, i) => kept[i])
}

/** What a week without a run reads as: the week in progress may still get one. */
export function noRunsText(week: DistanceWeek, today: string): string {
  return periodHoldsToday('week', week.period_start, today) ? 'No runs yet' : 'No runs'
}

/** The chart in words, every week's figures in date order, for a screen reader. */
export function weeklyDistanceDescription(weeks: readonly DistanceWeek[], today: string): string {
  const spoken = weeks.map((week) => {
    const soFar = periodHoldsToday('week', week.period_start, today) ? ', so far' : ''
    const figures =
      week.runs === 0
        ? noRunsText(week, today).toLowerCase()
        : `${distance(week.distance_m)}, ${duration(week.moving_time_s)} moving, ${runCount(week.runs)}`
    return `week of ${calendarDate(week.period_start)}${soFar}: ${figures}`
  })
  return `Distance run each week: ${spoken.join('; ')}.`
}
