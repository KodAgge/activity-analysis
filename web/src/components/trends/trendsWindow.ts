import type { DateRange } from '../../api/period'
import type { components } from '../../api/schema'
import type { TrendPointDatum } from '../../charts/trendChartMath'
import { calendarDayLabel, calendarDayOfDate, localCalendarDay, localCalendarTime } from '../../format'

type TrendPoint = components['schemas']['TrendPoint']

/*
 * The Trends page's period and the picking of a stored value out of it,
 * shared by the cards of its three tabs.
 */

/**
 * The period's bounds as day numbers on the charts' own axis, `from`
 * inclusive and `to` exclusive, null for an open end.
 */
export interface DayWindow {
  from: number | null
  to: number | null
}

export function dayWindow(range: DateRange): DayWindow {
  return {
    from: range.from === null ? null : calendarDayOfDate(range.from),
    to: range.to === null ? null : calendarDayOfDate(range.to),
  }
}

/** Whether a day number falls inside the window. */
export function inWindow(day: number, window: DayWindow): boolean {
  if (window.from !== null && day < window.from) return false
  if (window.to !== null && day >= window.to) return false
  return true
}

/**
 * Whether the window holds the most recent of `days`, which is when a
 * chart's latest point inside it is also the latest stored one and so the
 * value the headline stat names. A window ending before it would put the
 * "current" marker on a point that is not current, and one starting after
 * it would put the marker on Garmin's value carried to the window's start.
 */
export function reachesLatest(days: readonly number[], window: DayWindow): boolean {
  return days.length > 0 && inWindow(Math.max(...days), window)
}

/**
 * Whether the window holds the latest run with a value in `field`, each
 * chart's own question: its latest stored point is the latest of those runs,
 * not the latest run.
 */
export function reachesLatestOf(items: readonly TrendPoint[], field: keyof TrendPoint, window: DayWindow): boolean {
  return reachesLatest(
    items
      .filter((point) => typeof point[field] === 'number')
      .map((point) => localCalendarDay(point.start_time_utc, point.utc_offset_s)),
    window,
  )
}

/** One point per activity from one field, dated on the athlete's own calendar, with `note` for the readout. */
export function pointsFrom(
  items: readonly TrendPoint[],
  field: keyof TrendPoint,
  note?: (point: TrendPoint) => string,
): TrendPointDatum[] {
  return items.map((point) => {
    const value = point[field]
    return {
      t: localCalendarTime(point.start_time_utc, point.utc_offset_s),
      v: typeof value === 'number' ? value : null,
      ...(note === undefined ? {} : { note: note(point) }),
    }
  })
}

/**
 * The most recent item that carries a value in `field`, or undefined.
 *
 * **Selection, not computation.** Every headline number on this page is one
 * stored column of one stored row, chosen by date; nothing here averages,
 * differences or extrapolates anything, which is the rule
 * `docs/reference/frontend.md` states as "the view converts units, dates
 * each point and filters, and computes nothing it draws".
 *
 * Ordered by the UTC instant rather than by position in the array, because
 * nothing in the payload's contract promises an order, and by the instant
 * rather than by the local calendar day because "most recent" is a fact
 * about when the run happened, not about whose midnight it fell before.
 */
export function latestWith<T extends { start_time_utc: string }>(
  items: readonly T[],
  field: (item: T) => number | null | undefined,
): T | undefined {
  let best: T | undefined
  for (const item of items) {
    const value = field(item)
    if (value === null || value === undefined || !Number.isFinite(value)) continue
    if (best === undefined || item.start_time_utc > best.start_time_utc) best = item
  }
  return best
}

/** The day a point sits on, written out, for the caption that dates a headline number. */
export function dayOf(point: { start_time_utc: string; utc_offset_s?: number | null }): string {
  return calendarDayLabel(localCalendarDay(point.start_time_utc, point.utc_offset_s ?? null))
}
