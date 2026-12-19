import type { components } from '../../api/schema'
import { localCalendarDay } from '../../format'

type TrendPoint = components['schemas']['TrendPoint']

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
 * "Now" is the newest run's reading rather than today's, since the series
 * moves only when a run comes in, and the comparisons count back from that
 * run's day, so a week without runs does not stretch them.
 */
export function aerobicFitness(items: TrendPoint[]): AerobicFitness {
  const hr = readings(items, 'hr_at_median_smoothed_bpm')
  const decouplingSeries = readings(items, 'decoupling_smoothed_pct')
  const now = hr.at(-1) ?? null
  return {
    now,
    earlier: now === null ? [] : COMPARISON_WEEKS.map((weeks) => comparison(hr, weeks, now.day)),
    decoupling: decouplingSeries.at(-1) ?? null,
  }
}

/**
 * How the newest heart rate stands against an earlier one, from the two as
 * they are shown, in whole beats, so the words never disagree with the
 * figures beside them: `5 bpm lower now`, `2 bpm higher now`, `Same as now`.
 */
export function changeWords(nowBpm: number, earlierBpm: number): string {
  const change = Math.round(nowBpm) - Math.round(earlierBpm)
  if (change === 0) return 'Same as now'
  return `${String(Math.abs(change))} bpm ${change < 0 ? 'lower' : 'higher'} now`
}

/**
 * How far apart two runs' readings may lie and still be joined by a line:
 * each series' own smoothing window, 42 days for heart rate and 90 for
 * decoupling. Across a longer gap the straight segment is not a value the
 * mean held day by day, as `progressionMath.breakAtGaps` says of the
 * predictions.
 */
export const HEART_RATE_WINDOW_DAYS = 42
export const DECOUPLING_WINDOW_DAYS = 90

/** The aerobic fitness chart's two series, each as the unbroken lines it is drawn in. */
export interface AerobicSeries {
  heartRate: Reading[][]
  decoupling: Reading[][]
}

/**
 * The card's two series over the chart's days, `[firstDay, lastDay]`, as
 * the stored smoothed values `aerobicFitness` reads its figures from, each
 * broken into lines at gaps longer than its window. Decoupling is the
 * long runs' alone, as the Trends view draws it: at any other run the
 * mean is not defined, not missing.
 */
export function aerobicSeries(items: TrendPoint[], firstDay: number, lastDay: number): AerobicSeries {
  const lines = (field: SmoothedField, windowDays: number): Reading[][] => {
    const inSpan = readings(items, field).filter((r) => r.day >= firstDay && r.day <= lastDay)
    const out: Reading[][] = []
    for (const reading of inSpan) {
      const line = out.at(-1)
      const last = line?.at(-1)
      if (line === undefined || last === undefined || reading.day - last.day > windowDays) out.push([reading])
      else line.push(reading)
    }
    return out
  }
  return {
    heartRate: lines('hr_at_median_smoothed_bpm', HEART_RATE_WINDOW_DAYS),
    decoupling: lines('decoupling_smoothed_pct', DECOUPLING_WINDOW_DAYS),
  }
}
