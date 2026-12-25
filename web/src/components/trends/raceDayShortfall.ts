import type { components } from '../../api/schema'
import { raceDistanceLabel } from '../../format'

type RaceDay = components['schemas']['RaceDay']

/**
 * What stays in the open under the table: there is no run to set race day by.
 * Null when there is one.
 */
export function raceDayShortfall({ run, max_distance_m: maxM }: RaceDay): string | null {
  if (run !== null) return null
  return `Up to ${raceDistanceLabel(maxM)}, race day is your best run of the last 90 days, and there is none.`
}
