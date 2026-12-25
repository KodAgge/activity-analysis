import type { components } from '../../api/schema'
import { calendarDayOfDate, dayMonthNear, localCalendarDay } from '../../format'

type TrendPoint = components['schemas']['TrendPoint']
type DeviceVo2maxPoint = components['schemas']['DeviceVo2maxPoint']
type PlanVersion = components['schemas']['PlanVersion']

/** How many weeks before the newest reading the card compares it with. */
export const COMPARISON_WEEKS = [4, 12] as const

/**
 * How far before a comparison's day its reading may lie and still stand
 * for that day. The series is a trailing 42-day mean that moves only on a
 * run day, so a reading from a few days before is the mean that held on
 * the day; one from months before, across a break, is not.
 */
export const COMPARISON_WINDOW_DAYS = 14

/** One smoothed value as the analysis layer stored it, on the local day of its run. */
export interface Reading {
  day: number
  value: number
}

/**
 * The newest reading against one from `weeks` weeks before it, or why
 * there is none: `short`, the history starts after that day, and `gap`,
 * no run with a reading fell within `COMPARISON_WINDOW_DAYS` before it.
 */
export type Comparison =
  | { weeks: number; kind: 'reading'; reading: Reading }
  | { weeks: number; kind: 'short' }
  | { weeks: number; kind: 'gap' }

export interface AerobicFitness {
  /** The newest `hr_at_median_smoothed_bpm`; null when no run has one. */
  now: Reading | null
  /** One per `COMPARISON_WEEKS`, in its order; empty when `now` is null. */
  earlier: Comparison[]
  /** The newest `decoupling_smoothed_pct`, which only aerobic long runs carry; null when none has one. */
  decoupling: Reading | null
}

type SmoothedField = 'hr_at_median_smoothed_bpm' | 'decoupling_smoothed_pct'

/** Every run's value of `field` that is a number, oldest first, as `/api/trends` orders them. */
function readings(items: TrendPoint[], field: SmoothedField): Reading[] {
  const out: Reading[] = []
  for (const point of items) {
    const value = point[field]
    if (typeof value === 'number' && Number.isFinite(value)) {
      out.push({ day: localCalendarDay(point.start_time_utc, point.utc_offset_s), value })
    }
  }
  return out
}

/**
 * The newest reading on or before `day`, when it lies within
 * `COMPARISON_WINDOW_DAYS` of it. Of two runs on one day the later is
 * taken, as the series' last value of that day.
 */
function comparison(series: Reading[], weeks: number, nowDay: number): Comparison {
  const day = nowDay - weeks * 7
  const first = series[0]
  if (first === undefined || first.day > day) return { weeks, kind: 'short' }
  let found: Reading | null = null
  for (const reading of series) {
    if (reading.day > day) break
    found = reading
  }
  if (found === null || found.day < day - COMPARISON_WINDOW_DAYS) return { weeks, kind: 'gap' }
  return { weeks, kind: 'reading', reading: found }
}

/**
 * The Plan view's aerobic fitness card: heart rate at the median reference
 * pace now and 4 and 12 weeks before, and the long runs' decoupling, each
 * read from `/api/trends`' smoothed columns as the analysis layer stored
 * them. Nothing is averaged or fitted here: each figure is one stored
 * value, picked by its run's local day.
 *
 * Only runs through `lastDay` are read, every run where it is left out, as
 * the Trends view does. "Now" is the newest of their
 * readings rather than today's, since the series
 * moves only when a run comes in, and the comparisons count back from that
 * run's day, so a week without runs does not stretch them.
 */
export function aerobicFitness(items: TrendPoint[], lastDay = Number.POSITIVE_INFINITY): AerobicFitness {
  const upTo = (field: SmoothedField) => readings(items, field).filter((r) => r.day <= lastDay)
  const hr = upTo('hr_at_median_smoothed_bpm')
  const decouplingSeries = upTo('decoupling_smoothed_pct')
  const now = hr.at(-1) ?? null
  return {
    now,
    earlier: now === null ? [] : COMPARISON_WEEKS.map((weeks) => comparison(hr, weeks, now.day)),
    decoupling: decouplingSeries.at(-1) ?? null,
  }
}

/**
 * How the newest heart rate stands against the earlier ones, in the whole
 * beats shown: `3 lower than 4 weeks ago, 2 higher than 12`, and on a line
 * each the comparisons that have no reading, with why.
 */
export function comparisonWords(now: Reading, earlier: readonly Comparison[]): string[] {
  const readings: string[] = []
  const without: string[] = []
  for (const c of earlier) {
    if (c.kind === 'reading') {
      const change = Math.round(now.value) - Math.round(c.reading.value)
      const words = change === 0 ? 'same as' : `${String(Math.abs(change))} ${change < 0 ? 'lower' : 'higher'} than`
      // The first says the unit of time, so the next need not.
      readings.push(`${words} ${String(c.weeks)}${readings.length === 0 ? ' weeks ago' : ''}`)
    } else {
      without.push(`${String(c.weeks)} weeks ago: ${c.kind === 'short' ? 'no runs that far back' : 'no run near then'}`)
    }
  }
  return [...(readings.length === 0 ? [] : [readings.join(', ')]), ...without]
}

/**
 * Each mean's own smoothing window, 42 days for heart rate and 90 for
 * decoupling: a figure older than it is dated (`staleWords`). Heart rate's
 * also dates Garmin's VO2max, and is how far apart two of either's readings
 * may lie and still be joined by a line. Across a longer gap the straight
 * segment is not a value that held day by day, as
 * `progressionMath.breakAtGaps` says of the predictions.
 */
export const HEART_RATE_WINDOW_DAYS = 42
export const DECOUPLING_WINDOW_DAYS = 90

/**
 * `from 22 November`, for a figure whose value is more than `windowDays`
 * older than `lastDay`, the day the card reads its figures as of; nothing
 * for a newer one.
 */
export function staleWords(day: number, windowDays: number, lastDay: number, todayDay: number): string[] {
  return lastDay - day > windowDays ? [`from ${dayMonthNear(day, todayDay)}`] : []
}

/** Readings as the unbroken lines they are drawn in, broken at gaps longer than `HEART_RATE_WINDOW_DAYS`. */
function unbrokenLines(series: readonly Reading[]): Reading[][] {
  const out: Reading[][] = []
  for (const reading of series) {
    const line = out.at(-1)
    const last = line?.at(-1)
    if (line === undefined || last === undefined || reading.day - last.day > HEART_RATE_WINDOW_DAYS) out.push([reading])
    else line.push(reading)
  }
  return out
}

/** The aerobic fitness chart's two measured series, each as the unbroken lines it is drawn in. */
export interface AerobicSeries {
  heartRate: Reading[][]
  vo2max: Reading[][]
}

/**
 * What the card's chart draws as measured over `[firstDay, lastDay]`: the
 * smoothed heart rate `aerobicFitness` reads its figure from, and Garmin's
 * VO2max in the whole numbers the watch shows, as the card's figure is.
 */
export function aerobicSeries(
  items: TrendPoint[],
  device: readonly DeviceVo2maxPoint[],
  firstDay: number,
  lastDay: number,
): AerobicSeries {
  const inSpan = (r: Reading) => r.day >= firstDay && r.day <= lastDay
  return {
    heartRate: unbrokenLines(readings(items, 'hr_at_median_smoothed_bpm').filter(inSpan)),
    vo2max: unbrokenLines(
      device.map((d) => ({ day: calendarDayOfDate(d.calendar_date), value: d.vo2max_reported })).filter(inSpan),
    ),
  }
}

/**
 * What the version expects Garmin's VO2max to be, oldest first: each week's
 * `expected_garmin_vo2max`, on the day it is expected for, the week's Sunday
 * or the race in the race's week. Empty for a version that expects none.
 */
export function vo2maxForecast(plan: PlanVersion): Reading[] {
  const raceDay = calendarDayOfDate(plan.goal.race_date)
  return plan.weeks
    .flatMap((w) =>
      w.expected_garmin_vo2max == null
        ? []
        : [{ day: Math.min(calendarDayOfDate(w.start_date) + 6, raceDay), value: w.expected_garmin_vo2max }],
    )
    .sort((a, b) => a.day - b.day)
}
