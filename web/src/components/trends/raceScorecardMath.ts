import type { components } from '../../api/schema'
import { percentLabel } from '../../format'

type RaceScore = components['schemas']['RaceScore']

/**
 * The result less the prediction, in seconds and as a percentage of the
 * prediction: negative ran faster. Of the two times as printed, in whole
 * seconds, so the row adds up. Null without both.
 */
export function raceDifference(race: RaceScore): { seconds: number; pct: number } | null {
  if (race.predicted_time_s === null || race.result_s === null) return null
  const predicted = Math.round(race.predicted_time_s)
  const seconds = Math.round(race.result_s) - predicted
  return { seconds, pct: (100 * seconds) / predicted }
}

/** The difference as a share of the prediction, unsigned: `0.7%`, or `Under 0.1%` where one decimal would print zero. */
export function offByLabel(pct: number): string {
  const label = percentLabel(Math.abs(pct))
  return label === percentLabel(0) ? 'Under 0.1%' : label
}
