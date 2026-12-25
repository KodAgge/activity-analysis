import { useMemo } from 'react'
import { describeApiError } from '../../api/errors'
import type { components } from '../../api/schema'
import { PlotLoading } from '../../charts/PlotLoading'
import { PopulationCurves, type PopulationCurve } from '../../charts/PopulationCurves'
import { NO_VALUE, calendarDate, formatWholeVo2max, percentileLabel, sexGroupLabel } from '../../format'
import { Card } from '../Card'
import { Status } from '../Status'
import { ATHLETE_COMMAND } from '../ageGradeCopy'
import { latestPlacements, type LatestPlacements } from '../vo2maxPopulationsMath'
import type { CardQuery } from './Vo2maxCard'
import styles from './trends.module.css'

type Fitness = components['schemas']['Fitness']
type Athlete = components['schemas']['Athlete']
type DeviceVo2maxPopulations = components['schemas']['DeviceVo2maxPopulations']

/**
 * What the curves are, which reading and age they were read at, how each
 * population was tested, and why they disagree.
 */
function PopulationsAbout({ latest, group }: { latest: LatestPlacements; group: { sex: string; ageYears: number } }) {
  const { reading, placements } = latest
  return (
    <>
      <p>
        Garmin&apos;s latest, {formatWholeVo2max(reading.vo2max_reported)} on {calendarDate(reading.calendar_date)},
        among {sexGroupLabel(group.sex)} aged {String(group.ageYears)}. Each curve is a population: the share of its
        people below each VO2max.
      </p>
      <dl className={styles.models}>
        {placements.map(({ population }) => (
          <div key={population.population_id}>
            <dt>{population.name}</dt>
            <dd>{population.test}</dd>
          </div>
        ))}
      </dl>
      <p>
        The published populations disagree because they tested different people in different ways. HUNT 3 measured
        oxygen uptake directly, on a treadmill to exhaustion, in volunteers, who are likely fitter than the people who
        declined. The Swedish norms estimate it from a gentle cycle test in employees, and most people who are not
        cyclists reach a higher VO2max running than cycling, which flatters a runner against them. NHANES estimates it
        from a gentle treadmill test in a random sample of the US population aged 20 to 49, tested 1999 to 2004 and
        weighted to stand for all of it. Garmin&apos;s number is an estimate too, off by several percent for one
        person.
      </p>
    </>
  )
}

export interface PopulationsCardProps {
  /** `GET /api/fitness`, whose latest Garmin reading the card is about; undefined while it is on its way. */
  fitness: Fitness | undefined
  /** `GET /api/athlete`, whose sex and birth date place the reading. */
  athlete: CardQuery<Athlete>
  /** `GET /api/fitness/populations`, the bands the curves are drawn from. */
  populations: CardQuery<DeviceVo2maxPopulations>
}

/**
 * Garmin's latest VO2max crossing the curve of each openly licensed
 * reference population. No card without a Garmin reading, or at an age no
 * population covers.
 *
 * **No tier, no badge, no single verdict.** The populations disagree by tens
 * of percentile points for one reading, and the disagreement is the
 * finding: who was tested and how decides where a number lands, more than
 * the number does. The curves show it, one vertical line meeting each
 * curve at its own height, so the card says it with the picture.
 *
 * Garmin's own rating on the watch comes from the Cooper Institute's table,
 * which, like the FRIEND registry's, is not openly licensed, so neither is
 * bundled or named as a line here. `docs/reference/math/vo2max-percentiles.md`
 * has the populations, the transcription and the reasons.
 *
 * Every percentile is the analysis layer's, served by `/api/fitness`.
 */
export function PopulationsCard({ fitness, athlete, populations }: PopulationsCardProps) {
  const latest = useMemo(() => (fitness === undefined ? undefined : latestPlacements(fitness)), [fitness])
  const bands = populations.data?.bands
  const curves = useMemo<PopulationCurve[]>(
    () =>
      (latest?.placements ?? []).flatMap((placement) => {
        const band = bands?.find((b) => b.population_id === placement.population.population_id)
        return band === undefined ? [] : [{ ...placement, band }]
      }),
    [latest, bands],
  )

  if (latest === null) return null
  const group = latest?.group ?? null
  const reported = latest === undefined ? NO_VALUE : formatWholeVo2max(latest.reading.vo2max_reported)
  const others = group === null ? 'others' : `other ${sexGroupLabel(group.sex)}`
  const title = `Garmin's ${reported} against ${others} your age`

  if (latest !== undefined && group === null && !athlete.isPending) {
    if (athlete.data === undefined) {
      return (
        <Card title={title}>
          <Status failed>Could not load your sex and birth date: {describeApiError(athlete.error)}</Status>
        </Card>
      )
    }
    // Both known, and at an age no bundled population covers.
    if (athlete.data.sex !== null && athlete.data.has_birth_date) return null
    return (
      <Card title={title}>
        <p className={styles.caveat}>
          Garmin&apos;s VO2max can be placed in published populations of your sex and age once both are known. A Garmin
          export&apos;s profile carries them; or set them with {ATHLETE_COMMAND}.
        </p>
      </Card>
    )
  }
  if (populations.isError) {
    return (
      <Card title={title}>
        <Status failed>Could not load the populations: {describeApiError(populations.error)}</Status>
      </Card>
    )
  }
  if (latest === undefined || group === null || populations.data === undefined) {
    return (
      <Card title={title}>
        <div className={styles.populationsLoading}>
          <PlotLoading statuses={[{ text: 'Loading the populations…', loading: true }]} />
        </div>
      </Card>
    )
  }
  if (curves.length === 0) return null
  const { reading, spread } = latest
  return (
    <Card title={title} about={<PopulationsAbout latest={latest} group={group} />}>
      <PopulationCurves
        curves={curves}
        reading={{ vo2max: reading.vo2max, reported: reading.vo2max_reported }}
        ariaLabel={`Garmin's latest VO2max, ${reported}, against ${String(curves.length)} populations${
          spread === null
            ? ''
            : `: from ${percentileLabel(spread.low.placed.percentile, spread.low.placed.beyond)} to ${percentileLabel(
                spread.high.placed.percentile,
                spread.high.placed.beyond,
              )}`
        }`}
      />
    </Card>
  )
}
