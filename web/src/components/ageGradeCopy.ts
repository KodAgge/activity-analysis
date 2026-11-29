import type { components } from '../api/schema'
import { athleteSourceLabel, sexGroupLabel } from '../format'

type Athlete = components['schemas']['Athlete']

/** The command that sets what the files do not say, as the copy quotes it. */
export const ATHLETE_COMMAND = 'activity-analysis athlete --sex female|male --birth-date YYYY-MM-DD'

/**
 * What an age grade on this page was read against, or why there is none.
 *
 * Records and Progression both say it, so it is one sentence in one place.
 * The bands' names are said beside it because they are a convention of
 * masters athletics rather than anything the table itself defines, and a
 * reader who meets "local class" without that would take it for a ranking.
 * The sentence names where the sex and birth date came from, so a grade
 * read against the wrong table can be traced to the setting that chose it.
 */
export function ageGradeBasis(athlete: Athlete): string {
  const missing = [
    athlete.sex === null ? 'sex' : null,
    athlete.has_birth_date ? null : 'birth date',
  ].filter((part): part is string => part !== null)
  if (missing.length > 0) {
    return (
      `Age grades need your ${missing.join(' and ')}, which no file ingested so far states. ` +
      `A Garmin export's profile carries both; or set them with ${ATHLETE_COMMAND}.`
    )
  }
  const sources =
    athlete.sex_source === athlete.birth_date_source
      ? `Sex and birth date ${athleteSourceLabel(athlete.sex_source)}.`
      : `Sex ${athleteSourceLabel(athlete.sex_source)}, birth date ${athleteSourceLabel(athlete.birth_date_source)}.`
  return (
    `Age grades compare a time with the 2025 road standard for ${sexGroupLabel(athlete.sex ?? '')} ` +
    `of your age on the day it was run: 100% is the standard, which sits near the best ` +
    `time ever run at that age. ${sources} By convention 60% is called local class, ` +
    `70% regional, 80% national and 90% world class. Graded only at the distances the tables ` +
    `cover, from 1 mile up.`
  )
}
