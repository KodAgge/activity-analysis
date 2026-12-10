import { deepEqual } from '@tanstack/react-router'

/** How the Overview's time in zone chart groups its seconds. */
export type ZoneGrouping = 'week' | 'month' | 'year'

/**
 * What the Overview's time in zone chart stacks: each zone's share of a
 * period's time, every period reaching 100%, or the time itself.
 */
export type ZoneScale = 'share' | 'time'

/**
 * The Overview's URL state: the time in zone chart's grouping and scale.
 *
 * Absent `zones` means `month`, so a bare `/` needs no redirect. Month is the
 * default because it reads best over the real store's span: about four
 * years is some 50 months, against over 200 weeks, a texture too dense for
 * a stack of six bands to be read, and five years, too few points for a
 * shape.
 *
 * Absent `zoneScale` means `share`, the maintainer's choice on 2026-12-10:
 * how the time splits across zones is what the chart is read for, and in
 * time the split of a light week is squeezed flat under a heavy one's.
 */
export interface OverviewSearch {
  zones?: ZoneGrouping
  zoneScale?: ZoneScale
}

export const DEFAULT_ZONE_GROUPING: ZoneGrouping = 'month'

export const DEFAULT_ZONE_SCALE: ZoneScale = 'share'

const GROUPINGS: readonly ZoneGrouping[] = ['week', 'month', 'year']

function isGrouping(value: unknown): value is ZoneGrouping {
  return typeof value === 'string' && (GROUPINGS as readonly string[]).includes(value)
}

const SCALES: readonly ZoneScale[] = ['share', 'time']

function isScale(value: unknown): value is ZoneScale {
  return typeof value === 'string' && (SCALES as readonly string[]).includes(value)
}

/**
 * Narrows the raw search to the two keys this view reads: an unknown
 * value, and a default written out, both fall back to absent.
 * Idempotent, which is what lets `router.tsx`'s `beforeLoad` redirect once
 * rather than loop.
 */
export function validateOverviewSearch(search: Record<string, unknown>): OverviewSearch {
  const zones = search.zones
  const zoneScale = search.zoneScale
  return {
    ...(isGrouping(zones) && zones !== DEFAULT_ZONE_GROUPING ? { zones } : {}),
    ...(isScale(zoneScale) && zoneScale !== DEFAULT_ZONE_SCALE ? { zoneScale } : {}),
  }
}

/** The validated search to redirect to, or `null` when the raw search is already that shape. */
export function overviewSearchRedirectTarget(rawSearch: Record<string, unknown>): OverviewSearch | null {
  const clean = validateOverviewSearch(rawSearch)
  return deepEqual(rawSearch, clean) ? null : clean
}
