import { NO_VALUE, orList } from '../format'
import type { ZoneBucket } from './ZoneBar'

/** One zone's bpm edges, in the shape `ZoneBar`'s `buckets` prop expects. */
export interface ZoneEdge {
  zone_index: number
  low_bpm: number | null
  high_bpm: number | null
}

/**
 * Pairs a flat list of configured zone boundaries into per-zone
 * `{low, high}` edges, which `ZoneArea`'s legend labels its zones with.
 *
 * `Overview.zone_periods` carries no boundaries of its own - see
 * docs/reference/api.md, "GET /api/overview": a sum across a period during
 * which the athlete's maximum heart rate changed has no single pair.
 * `Overview.zone_boundaries_bpm` carries the *currently configured*
 * boundaries separately, as a flat `number[]`, leaving the pairing for a
 * consumer to do. Rather than have every caller re-derive it, it is done
 * once here: `n` boundaries define `n + 1` zones (see
 * docs/reference/derived-layer.md), zone 0 is everything below the first
 * boundary, zone `n` is everything at or above the last, and a sample
 * sitting exactly on a boundary belongs to the zone that boundary opens -
 * so boundary `i` is zone `i`'s high edge and zone `i + 1`'s low edge.
 *
 * A single activity's own `derived.zones` (`ZoneBucket`) needs none of
 * this: it already carries its own `low_bpm`/`high_bpm` per row, because
 * one profile was in force for that one activity.
 */
export function zoneEdgesFromBoundaries(boundariesBpm: number[]): ZoneEdge[] {
  const edges: ZoneEdge[] = []
  for (let zoneIndex = 0; zoneIndex <= boundariesBpm.length; zoneIndex++) {
    const low = zoneIndex === 0 ? null : (boundariesBpm[zoneIndex - 1] ?? null)
    const high = zoneIndex === boundariesBpm.length ? null : (boundariesBpm[zoneIndex] ?? null)
    edges.push({ zone_index: zoneIndex, low_bpm: low, high_bpm: high })
  }
  return edges
}

/**
 * The token each zone is drawn in, zone 0 first. One table for every zone
 * chart, so a zone reads in the same colour on the Overview's area chart
 * as in an activity's zone rows.
 */
const ZONE_TOKENS = ['--zone-below', '--zone-1', '--zone-2', '--zone-3', '--zone-4', '--zone-5'] as const

/**
 * The CSS custom property a zone is drawn in, as a name: wrap it in `var()`
 * for a style, or resolve it with `cssVar` for a canvas.
 *
 * A zone past the six the token set names is only reachable on a profile
 * with more boundaries than this device configures; it reuses the most
 * intense token, a deliberate saturation rather than an invented colour
 * outside the palette.
 */
export function zoneToken(zoneIndex: number): string {
  return ZONE_TOKENS[Math.min(Math.max(zoneIndex, 0), ZONE_TOKENS.length - 1)] ?? '--zone-below'
}

/**
 * A zone's bpm range as text: `104-124`, `below 104` for zone 0, `207+` for
 * the open band above the last boundary, or the project's `NO_VALUE` glyph
 * when there is no boundary at all.
 *
 * The last case is reachable by construction: a zone index the configured
 * boundaries stop short of has no edges. `ZoneBar` sizes its bpm column for
 * the nine glyphs of `below 104`, which is why this says no more than
 * `NO_VALUE` there; the zone's own `Z{n}` beside it says which zone it is.
 */
export function zoneEdgesLabel(edge: { low_bpm?: number | null; high_bpm?: number | null }): string {
  const low = edge.low_bpm ?? null
  const high = edge.high_bpm ?? null
  if (low === null && high === null) return NO_VALUE
  if (low === null) return `below ${String(high)}`
  if (high === null) return `${String(low)}+`
  return `${String(low)}-${String(high)}`
}

/**
 * True for the open-ended band above the last configured boundary: it has a
 * floor and no ceiling, which is what "everything at or above the last
 * boundary" looks like in a bucket. Zone 0 is open-ended at the *other* end
 * - a ceiling and no floor - and is an ordinary reachable zone that real
 * runs do spend time in, so the two are told apart by which edge is missing
 * rather than by index.
 */
function isAboveConfiguredRange(bucket: ZoneBucket): boolean {
  const low = bucket.low_bpm ?? null
  const high = bucket.high_bpm ?? null
  // Only while it is empty: with a profile whose top boundary is below the
  // maximum the band is reachable, and time measured in it is drawn.
  return low !== null && high === null && bucket.seconds_s === 0
}

/**
 * What one activity's zone rows leave out, for the mark by their title: the
 * zones it spent no time in, since zero seconds is a measurement, and which
 * limits the rows are read on. The band above the configured range is not a
 * zone the athlete can be in, so an empty one is not named.
 */
export function zoneNote(buckets: readonly ZoneBucket[]): string {
  const empty = buckets
    .filter((bucket) => bucket.seconds_s === 0 && !isAboveConfiguredRange(bucket))
    .sort((a, b) => a.zone_index - b.zone_index)
    .map((bucket) => `Z${String(bucket.zone_index)}`)
  return `${empty.length > 0 ? `Nothing in ${orList(empty)}. ` : ''}Limits as recorded for this activity.`
}
