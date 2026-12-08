import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'

/**
 * Where the athlete's body entries sit on the training load chart, kept out
 * of `TrainingLoadChart.tsx` so it is testable with synthetic entries.
 *
 * The entries are what `activity-analysis log` stored, served as stored by
 * `GET /api/athlete-log`. Nothing here judges them: the chart marks each
 * day that holds one, so the athlete can read the weeks of load before it.
 * Code does not group entries into episodes either; a site's `resolved`
 * entry is marked like any other, only dimmer.
 */

export type BodyEntry = components['schemas']['BodyEntry']
export type EntryStatus = BodyEntry['status']

/** Most to least severe: a day's mark takes the first of these its entries hold. */
export const STATUS_ORDER: readonly EntryStatus[] = ['injury', 'niggle', 'resolved']

/** The key's and the readout's word for each status. */
export const STATUS_LABEL: Record<EntryStatus, string> = {
  injury: 'Injury',
  niggle: 'Niggle',
  resolved: 'Resolved',
}

/** A day's middle, `trainingLoadMath`'s, so a mark sits on the same x as the day's 7-day distance. */
const DAY_MIDDLE = 0.5

/** One mark: a day that holds entries, at its middle, with the most severe status among them. */
export interface EntryMark {
  x: number
  date: string
  status: EntryStatus
  entries: BodyEntry[]
}

function mostSevere(entries: readonly BodyEntry[]): EntryStatus {
  return STATUS_ORDER.find((s) => entries.some((e) => e.status === s)) ?? 'resolved'
}

/** One mark per day holding an entry, oldest first; several entries on one day share it. */
export function entryMarks(entries: readonly BodyEntry[]): EntryMark[] {
  const byDate = new Map<string, BodyEntry[]>()
  for (const entry of entries) byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry])
  return [...byDate.entries()]
    .map(([date, onDay]) => ({
      x: calendarDayOfDate(date) + DAY_MIDDLE,
      date,
      status: mostSevere(onDay),
      entries: onDay,
    }))
    .sort((a, b) => a.x - b.x)
}

/**
 * The entries dated inside the chart's x range, `loadXRange`'s `[start, end)`
 * in day numbers, so the key and the caveat speak only of marks drawn.
 */
export function entriesWithin(entries: readonly BodyEntry[], [start, end]: readonly [number, number]): BodyEntry[] {
  return entries.filter((e) => {
    const day = calendarDayOfDate(e.date)
    return day >= start && day < end
  })
}

/** The entries dated on a day, as the readout lists them. */
export function entriesOn(entries: readonly BodyEntry[], date: string): BodyEntry[] {
  return entries.filter((e) => e.date === date)
}

/** The statuses the entries hold, in `STATUS_ORDER`, for the key. */
export function statusesPresent(entries: readonly BodyEntry[]): EntryStatus[] {
  return STATUS_ORDER.filter((s) => entries.some((e) => e.status === s))
}

/** An entry as the readout states it: `Left calf, injury 6/10`. A resolved entry carries no severity. */
export function entryLabel(entry: BodyEntry): string {
  const site = entry.site.charAt(0).toUpperCase() + entry.site.slice(1)
  const status = STATUS_LABEL[entry.status].toLowerCase()
  return entry.status === 'resolved' ? `${site}, ${status}` : `${site}, ${status} ${String(entry.severity)}/10`
}
