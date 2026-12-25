import type { components } from '../../api/schema'
import {
  ageGradeBand,
  ageGradePercent,
  distance,
  distanceKeyLabel,
  distanceKeyStatesTheDistance,
  duration,
  wholeNumber,
} from '../../format'

type AgeGrade = components['schemas']['AgeGrade']
type Progression = components['schemas']['Progression']
export type SeasonBest = components['schemas']['SeasonBest']
/** One row of the ladder: the all-time record at a distance, or one year's best. */
export type Effort = components['schemas']['Record'] | SeasonBest

/** `Age grade 55.0%`, and the band's name once it has one: `Age grade 61.2%, local class`. */
export function ageGradeText(grade: AgeGrade | null): string | null {
  if (grade === null) return null
  const band = ageGradeBand(grade.grade)
  const percent = ageGradePercent(grade.grade)
  return band === null ? `Age grade ${percent}` : `Age grade ${percent}, ${band.toLowerCase()}`
}

/**
 * `0:57 faster than 2024`, `1:37 slower than 2022` or `as fast as 2024`,
 * from the two times rounded to the second as `format.duration` prints
 * them, so it agrees with what the reader subtracts in their head. Null
 * without a year before to compare with, rather than reaching further back.
 */
export function comparedWith(best: SeasonBest, before: SeasonBest | undefined): string | null {
  if (before === undefined) return null
  const gap = Math.round(before.elapsed_time_s) - Math.round(best.elapsed_time_s)
  const label = String(before.year)
  if (gap === 0) return `as fast as ${label}`
  return `${duration(Math.abs(gap))} ${gap > 0 ? 'faster' : 'slower'} than ${label}`
}

/** `Half marathon is 21.10 km.`, for a distance whose name does not say how far it is. */
export function exactDistance(key: string, distanceM: number): string | null {
  return distanceKeyStatesTheDistance(key) ? null : `${distanceKeyLabel(key)} is ${distance(distanceM)}.`
}

/** `12 more distances, 2 km to 25 km`, the name of the group a phone folds away. */
export function moreDistances(keys: readonly string[]): string {
  const [first, last] = [keys[0], keys.at(-1)]
  if (first === undefined || last === undefined) return ''
  if (keys.length === 1) return `1 more distance, ${distanceKeyLabel(first)}`
  return `${String(keys.length)} more distances, ${distanceKeyLabel(first)} to ${distanceKeyLabel(last)}`
}

/** `120 efforts, 100 count, 8 were records. 5 slow ones are not drawn.` */
export function effortCounts(
  { effort_count, eligible_count, record_count }: Pick<Progression, 'effort_count' | 'eligible_count' | 'record_count'>,
  omitted: number,
): string {
  const efforts = `${wholeNumber(effort_count)} ${effort_count === 1 ? 'effort' : 'efforts'}`
  const counts =
    eligible_count === 0
      ? 'none of which counts'
      : `${wholeNumber(eligible_count)} ${eligible_count === 1 ? 'counts' : 'count'}, ` +
        `${wholeNumber(record_count)} ${record_count === 1 ? 'was a record' : 'were records'}`
  const slow =
    omitted === 0 ? '' : ` ${wholeNumber(omitted)} slow ${omitted === 1 ? 'one is' : 'ones are'} not drawn.`
  return `${efforts}, ${counts}.${slow}`
}
