import type { components } from '../api/schema'
import {
  ageBandLabel,
  calendarDate,
  formatWholeVo2max,
  percentileLabel,
  sexGroupLabel,
} from '../format'
import { ATHLETE_COMMAND } from './ageGradeCopy'
import { About } from './About'
import { latestPlacements } from './vo2maxPopulationsMath'
import styles from './Vo2maxPopulations.module.css'

type Fitness = components['schemas']['Fitness']
type Athlete = components['schemas']['Athlete']

/**
 * Garmin's latest VO2max against the openly licensed reference populations,
 * side by side, each named with who was tested and how.
 *
 * **No tier, no badge, no single verdict.** The populations disagree by tens
 * of percentile points for one reading, and the disagreement is the finding:
 * who was tested and how decides where a number lands, more than the number
 * does. So the block leads with the spread, lists every population with its
 * test, and says in the open to read the spread rather than any one line,
 * because that is what makes the percentiles beside it honest; why they
 * differ is evidence for it, and folds into `About`.
 *
 * Garmin's own rating on the watch comes from the Cooper Institute's table,
 * which, like the FRIEND registry's, is not openly licensed, so neither is
 * bundled or named as a line here. `docs/reference/math/vo2max-percentiles.md`
 * has the populations, the transcription and the reasons.
 *
 * Every percentile is the analysis layer's, read from `/api/fitness`.
 */
export function Vo2maxPopulations({ fitness, athlete }: { fitness: Fitness; athlete: Athlete | undefined }) {
  const latest = latestPlacements(fitness)
  if (latest === null) return null
  const { reading, group, placements, spread } = latest

  if (group === null) {
    const missing = athlete === undefined || athlete.sex === null || !athlete.has_birth_date
    return (
      <div className={styles.populations}>
        <h3 className={styles.title}>Against published populations</h3>
        <p className={styles.note}>
          {missing
            ? `Garmin's VO2max can be placed in published populations of your sex and age once both are known. A Garmin export's profile carries them; or set them with ${ATHLETE_COMMAND}.`
            : 'No bundled population covers your age on the day of Garmin’s latest reading: they span 20 to 69, and HUNT 3 also 70 and over.'}
        </p>
      </div>
    )
  }

  return (
    <div className={styles.populations}>
      <h3 className={styles.title}>Against published populations</h3>
      <p className={styles.lede}>
        Garmin&apos;s latest, {formatWholeVo2max(reading.vo2max_reported)} on {calendarDate(reading.calendar_date)},
        placed among {sexGroupLabel(group.sex)} aged {String(group.ageYears)}
        {spread === null
          ? '.'
          : `: from ${percentileLabel(spread.low.placed.percentile, spread.low.placed.beyond)} to ${percentileLabel(
              spread.high.placed.percentile,
              spread.high.placed.beyond,
            )}, depending on the population.`}
      </p>
      <ul className={styles.list} aria-label="VO2max against published populations">
        {placements.map(({ population, placed }) => (
          <li key={population.population_id} className={styles.item}>
            <span className={styles.name}>{population.name}</span>
            <span className={styles.value}>{percentileLabel(placed.percentile, placed.beyond)}</span>
            <span className={styles.meta}>
              {population.test}. {population.population}; compared with {sexGroupLabel(group.sex)}{' '}
              {ageBandLabel(placed.band_from_age, placed.band_to_age)}.
            </span>
          </li>
        ))}
      </ul>
      <p className={styles.note}>Read the spread, not any one line, and no line here is a rank.</p>
      <About summary="Why they disagree">
        <p>
          They disagree because they tested different people in different ways. HUNT 3 measured oxygen
          uptake directly, running on a treadmill to exhaustion, in volunteers, who are likely fitter than
          the people who declined. The Swedish norms estimate it from a gentle cycle test in employees at
          workplace health checks, and most people who are not cyclists reach a higher VO2max running than
          cycling, which flatters a runner against them. Garmin&apos;s number is an estimate as well, off by
          several percent for one person.
        </p>
      </About>
    </div>
  )
}
