import type { ZoneGrouping, ZoneScale } from '../api/overviewSearch'
import type { components } from '../api/schema'
import { shortCalendarMonth, trimmedNumber } from '../format'
import { bucketHeading, volumeScale } from './volumeBarsMath'
import { zoneEdgesFromBoundaries, zoneEdgesLabel, zoneToken } from './zoneBoundaries'

/**
 * The pure logic behind `ZoneArea.tsx`, kept in its own module for the
 * reason `volumeBarsMath.ts` is: a file mixing a component export with
 * plain function exports cannot be Fast-Refreshed.
 */

export type ZonePeriod = components['schemas']['ZonePeriod']

/** The calendar period one point of the chart covers, and whether it stacks shares or time: the Overview's buttons. */
export type { ZoneGrouping, ZoneScale }

/** One band of the stack: a zone, its colour token and its bpm range under today's settings. */
export interface ZoneLayer {
  zoneIndex: number
  /** The CSS custom property it is drawn in, `zoneToken`'s. */
  token: string
  /** `Z1`, the name `ZoneBar` gives the same zone. */
  name: string
  /** `104-124`, `below 104`, from the boundaries configured today. */
  edges: string
}

/**
 * The bands to stack, bottom up: every zone index the series carries, each
 * with its edges under the boundaries configured today.
 *
 * The API serves the same indices in every period, ascending, and leaves
 * out the band above the last boundary (see `queries.zone_time_by_period`),
 * so the indices are read from the series rather than from the boundaries:
 * the series says which zones hold the seconds being drawn, and the
 * boundaries only label them. An index the boundaries do not reach is still
 * drawn, labelled with no range.
 */
export function zoneLayers(periods: readonly ZonePeriod[], boundariesBpm: readonly number[]): ZoneLayer[] {
  const indices = new Set<number>()
  for (const period of periods) for (const zone of period.zones) indices.add(zone.zone_index)
  const edges = new Map(zoneEdgesFromBoundaries([...boundariesBpm]).map((edge) => [edge.zone_index, edge]))
  return [...indices]
    .sort((a, b) => a - b)
    .map((zoneIndex) => ({
      zoneIndex,
      token: zoneToken(zoneIndex),
      name: `Z${String(zoneIndex)}`,
      edges: zoneEdgesLabel(edges.get(zoneIndex) ?? {}),
    }))
}

/** A period's seconds in one zone, 0 when the period carries no row for it. */
export function zoneSeconds(period: ZonePeriod, zoneIndex: number): number {
  return period.zones.find((zone) => zone.zone_index === zoneIndex)?.seconds_s ?? 0
}

/** A period's seconds across the given bands. */
export function periodSeconds(period: ZonePeriod, layers: readonly ZoneLayer[]): number {
  return layers.reduce((sum, layer) => sum + zoneSeconds(period, layer.zoneIndex), 0)
}

/**
 * The top edge of each band in each period, bottom band first: band `k`'s
 * top is the seconds in bands `0..k` summed, so the last array is each
 * period's total. A stacked area is these lines, each filled down to the
 * one below it.
 */
export function stackedTops(periods: readonly ZonePeriod[], layers: readonly ZoneLayer[]): number[][] {
  const running = periods.map(() => 0)
  return layers.map((layer) =>
    periods.map((period, i) => {
      running[i] = (running[i] ?? 0) + zoneSeconds(period, layer.zoneIndex)
      return running[i]
    }),
  )
}

/**
 * `stackedTops` as each period's percentage of its own total, so every
 * period with time in it reaches 100 and the split reads the same in a
 * light week as in a heavy one.
 *
 * A period with no zone time has no split at all, so it is null, bridged
 * by the area, rather than a 0 that would draw as a period of nothing in
 * every zone.
 */
export function shareTops(tops: readonly (readonly number[])[]): (number | null)[][] {
  const totals = tops.at(-1) ?? []
  return tops.map((row) =>
    row.map((seconds, i) => {
      const total = totals[i] ?? 0
      return total > 0 ? (seconds / total) * 100 : null
    }),
  )
}

/** The share scale's rules: quarters, so a zone near a quarter or a half of the time reads off a line. */
export const ZONE_SHARE_SPLITS: readonly number[] = [0, 25, 50, 75, 100]

/** The y axis: a round top, its rules, all in seconds, and the unit the ladder speaks. */
export interface ZoneTimeScale {
  unit: 'min' | 'h'
  max: number
  splits: number[]
}

/** Below this the ladder is in minutes: a top rule of `1 h` over a 40-minute stack says less than `40 min`. */
const MINUTES_BELOW_S = 2 * 3600

/**
 * The y scale for the tallest stack: `volumeScale`'s three rules, solved in
 * hours, or in minutes when the tallest stack is under two hours, so every
 * rule is a round number in the unit its label states.
 *
 * Measured on the real store on 2026-12-09, the tallest week is a few
 * hours, so every grouping reads in hours there; minutes are for a short
 * store, a new athlete's first weeks.
 */
export function zoneTimeScale(maxSeconds: number): ZoneTimeScale {
  const unit = maxSeconds < MINUTES_BELOW_S ? 'min' : 'h'
  const perUnit = unit === 'h' ? 3600 : 60
  const scale = volumeScale(maxSeconds / perUnit)
  return { unit, max: scale.max * perUnit, splits: scale.splits.map((split) => split * perUnit) }
}

/** A rule's label in the scale's unit: `30 min`, `2.5 h`. */
export function zoneTimeTick(seconds: number, unit: ZoneTimeScale['unit']): string {
  return unit === 'h' ? `${trimmedNumber(seconds / 3600)} h` : `${trimmedNumber(seconds / 60)} min`
}

/**
 * A duration in whole minutes for the readout: `45 min`, `2 h 05 min`,
 * `118 h 00 min`. Seconds would be noise on a week's or a year's total.
 */
export function zoneTimeLabel(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${String(minutes)} min`
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, '0')} min`
}

/** A part's share of a whole as a whole percentage, or null when the whole is nothing. */
export function shareOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null
}

/** The first day after a period, as an ISO date. */
function periodEnd(grouping: ZoneGrouping, periodStart: string): string {
  const d = new Date(`${periodStart}T00:00:00Z`)
  if (grouping === 'week') d.setUTCDate(d.getUTCDate() + 7)
  else if (grouping === 'month') d.setUTCMonth(d.getUTCMonth() + 1)
  else d.setUTCFullYear(d.getUTCFullYear() + 1)
  return d.toISOString().slice(0, 10)
}

/** Whether the period holds `today`, so its total is still growing. ISO dates compare as strings. */
export function periodHoldsToday(grouping: ZoneGrouping, periodStart: string, today: string): boolean {
  return periodStart <= today && today < periodEnd(grouping, periodStart)
}

/**
 * The readout's heading: `Week of 18 August 2026` and `August 2026` as the
 * volume bars name them, `2026` for a year, and `, so far` on the period
 * holding today, whose stack is lower than a whole period's for that reason
 * alone.
 */
export function periodHeading(grouping: ZoneGrouping, periodStart: string, today: string): string {
  const heading = grouping === 'year' ? periodStart.slice(0, 4) : bucketHeading(grouping, periodStart)
  return periodHoldsToday(grouping, periodStart, today) ? `${heading}, so far` : heading
}

/**
 * An x tick's label: `Aug 2026` for a week or a month, as the full-history
 * strip has it, since a series of either spans years; `2026` for a year.
 */
export function periodTickLabel(grouping: ZoneGrouping, periodStart: string): string {
  return grouping === 'year' ? periodStart.slice(0, 4) : shortCalendarMonth(periodStart)
}

/**
 * Where the readout's left edge goes: beside the pointer, on whichever
 * side has room, so it never covers the period it describes.
 *
 * The volume bars centre theirs on the pointer, over a bar whose top is
 * the one number the readout restates. Here the readout restates every
 * band of the stack under the pointer, so covering the stack would hide
 * the shape being read. It goes right of the pointer when it fits, else
 * left, and is clamped into the panel when neither side has room.
 */
export function sideReadoutLeft(cursorLeftPx: number, readoutWidthPx: number, panelWidthPx: number, gapPx: number): number {
  const right = cursorLeftPx + gapPx
  if (right + readoutWidthPx <= panelWidthPx) return right
  const left = cursorLeftPx - gapPx - readoutWidthPx
  if (left >= 0) return left
  return Math.max(0, Math.min(right, panelWidthPx - readoutWidthPx))
}

/** The noun for a count of periods: `53 months`, `1 year`. */
export function periodCount(grouping: ZoneGrouping, count: number): string {
  return `${String(count)} ${grouping}${count === 1 ? '' : 's'}`
}

/** The chart's accessible name before its summary: what one point is, in the scale it is drawn in. */
export function zoneAreaName(grouping: ZoneGrouping, scale: ZoneScale): string {
  return scale === 'share'
    ? `Each heart rate zone's share of the time per ${grouping}.`
    : `Time in each heart rate zone per ${grouping}.`
}

/**
 * The accessible reading of the whole chart: the time over every period
 * and each zone's share of it, top zone first as the readout lists them.
 */
export function zoneAreaSummary(grouping: ZoneGrouping, periods: readonly ZonePeriod[], layers: readonly ZoneLayer[]): string {
  const perLayer = layers.map((layer) => periods.reduce((sum, period) => sum + zoneSeconds(period, layer.zoneIndex), 0))
  const total = perLayer.reduce((sum, seconds) => sum + seconds, 0)
  const shares = layers
    .map((layer, i) => `${String(shareOf(perLayer[i] ?? 0, total) ?? 0)}% in ${layer.name}`)
    .reverse()
  return `${zoneTimeLabel(total)} with heart rate over ${periodCount(grouping, periods.length)}: ${shares.join(', ')}.`
}
