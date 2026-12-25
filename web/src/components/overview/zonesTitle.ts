import type { ZoneGrouping, ZoneScale } from '../../api/overviewSearch'

/** `Time in zone, share per month` or `Time in zone per week`: what the card's buttons chose. */
export function zonesTitle(grouping: ZoneGrouping, scale: ZoneScale): string {
  return scale === 'share' ? `Time in zone, share per ${grouping}` : `Time in zone per ${grouping}`
}
