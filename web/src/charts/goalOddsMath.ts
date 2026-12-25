import type { components } from '../api/schema'
import { calendarDate, calendarDayOfDate, dayMonthLabel, duration } from '../format'
import { CHART_HEIGHT_PX } from './chartHeights'
import { LABEL_CHAR_PX, linearScale, plotBox, type Plot } from './planChartMath'

export type OddsPoint = components['schemas']['GoalOddsPoint']

export const GOAL_ODDS_HEIGHT_PX = CHART_HEIGHT_PX.small

/** The fewest days from the first point to the last that make a chart: under two weeks it is a dash. */
export const MIN_ODDS_CHART_DAYS = 14

/**
 * Past this many weeks to the race the card calls the chance rough: at 8 weeks
 * out it was off by twice what it is for the coming four, and at 16 by more;
 * `docs/reference/math/goal-odds.md`, "How well it holds".
 */
export const ROUGH_PAST_WEEKS = 8

/** Whether a race on `raceDay` is so far from `day` that a chance given on it is rough. */
export function isRoughBetween(day: number, raceDay: number): boolean {
  return raceDay - day > ROUGH_PAST_WEEKS * 7
}

/**
 * A chance as the card prints it: to the nearest 5 points, since a few
 * hundred overlapping four-week spans tell no finer, and never 0% or 100%.
 */
export function chanceLabel(probability: number): string {
  if (probability < 0.05) return 'Under 5%'
  if (probability > 0.95) return 'Over 95%'
  return `About ${String(Math.round(probability * 20) * 5)}%`
}

export function hasOddsChart(points: readonly OddsPoint[]): boolean {
  const first = points[0]
  const last = points.at(-1)
  if (first === undefined || last === undefined) return false
  return calendarDayOfDate(last.local_date) - calendarDayOfDate(first.local_date) >= MIN_ODDS_CHART_DAYS
}

export interface OddsMark {
  point: OddsPoint
  x: number
  y: number
}

/** A day the target time or the race date changed, with the new one as its label. */
export interface OddsChange {
  x: number
  text: string
  /** Where the label stands, null when a later label takes its room. */
  labelX: number | null
}

export interface OddsLayout {
  plot: Plot
  marks: OddsMark[]
  /** The line's pieces: it breaks at a change and at a day without odds. */
  runs: OddsMark[][]
  changes: OddsChange[]
}

function goalChanged(a: OddsPoint, b: OddsPoint): boolean {
  return a.target_time_s !== b.target_time_s || a.race_date !== b.race_date
}

/** `25:00` for a new target, `Race 29 May` for the same target on another day. */
function changeText(before: OddsPoint, after: OddsPoint): string {
  if (before.target_time_s !== after.target_time_s) return duration(after.target_time_s)
  return `Race ${dayMonthLabel(calendarDayOfDate(after.race_date))}`
}

const LABEL_GAP_PX = 6

export function layoutOdds(points: readonly OddsPoint[], widthPx: number): OddsLayout {
  const plot = plotBox(widthPx, GOAL_ODDS_HEIGHT_PX)
  const days = points.map((p) => calendarDayOfDate(p.local_date))
  const x = linearScale(days[0] ?? 0, days.at(-1) ?? 0, plot.left, plot.right)
  const y = linearScale(0, 1, plot.bottom, plot.top)
  const marks = points.map((point, i) => ({ point, x: x(days[i] ?? 0), y: y(point.probability) }))
  const runs: OddsMark[][] = []
  const changes: Omit<OddsChange, 'labelX'>[] = []
  marks.forEach((mark, i) => {
    const before = marks[i - 1]
    const changed = before !== undefined && goalChanged(before.point, mark.point)
    if (changed) changes.push({ x: mark.x, text: changeText(before.point, mark.point) })
    const joined = before !== undefined && !changed && (days[i] ?? 0) - (days[i - 1] ?? 0) === 1
    if (joined) runs.at(-1)?.push(mark)
    else runs.push([mark])
  })
  // The target the line starts on is named too once another follows it.
  const start = marks[0]
  if (start !== undefined && changes.length > 0) {
    changes.unshift({ x: start.x, text: duration(start.point.target_time_s) })
  }
  // From the newest back, so the target that counts now always has its label.
  let free = plot.right
  const placed = changes
    .toReversed()
    .map((change) => {
      const width = change.text.length * LABEL_CHAR_PX
      const labelX = Math.min(change.x, free - width)
      if (labelX < plot.left || (labelX < change.x && free < plot.right)) return { ...change, labelX: null }
      free = labelX - LABEL_GAP_PX
      return { ...change, labelX }
    })
    .toReversed()
  return { plot, marks, runs, changes: placed }
}

/** The chart in words: where it starts and ends, and every change of target between them. */
export function oddsDescription(points: readonly OddsPoint[]): string {
  const says = (p: OddsPoint) => `${chanceLabel(p.probability).toLowerCase()} on ${calendarDate(p.local_date)}`
  const goal = (p: OddsPoint) => `${duration(p.target_time_s)} on ${calendarDate(p.race_date)}`
  const first = points[0]
  const last = points.at(-1)
  if (first === undefined || last === undefined) return 'Chance of the target'
  const changes = points.flatMap((p, i) => {
    const before = points[i - 1]
    if (before === undefined || !goalChanged(before, p)) return []
    return [`the target became ${goal(p)}: ${says(before)}, ${says(p)}`]
  })
  return `Chance of the target per day. ${[`For ${goal(first)}: ${says(first)}`, ...changes, `latest ${says(last)}`].join('; ')}.`
}
