import type { components } from '../../api/schema'
import { localCalendarTime } from '../../format'

type FitnessPoint = components['schemas']['FitnessPoint']

/** A fitness point's x, on the run's own wall clock through the offset joined in from `/api/trends`. */
export function fitnessTime(point: FitnessPoint, offsets: ReadonlyMap<string, number | null>): number {
  return localCalendarTime(point.start_time_utc, offsets.get(point.activity_id) ?? null)
}
