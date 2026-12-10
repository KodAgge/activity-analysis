import { useMemo } from 'react'
import { describeApiError } from '../api/errors'
import type { components } from '../api/schema'
import { PopulationCurves, type PopulationCurve } from '../charts/PopulationCurves'
import { percentileTick } from '../charts/populationCurvesMath'
import { TrendChart } from '../charts/TrendChart'
import type { AxisScale } from '../charts/trendChartMath'
import { calendarDate, formatWholeVo2max, ordinal, percentileLabel, sexGroupLabel } from '../format'
import { ATHLETE_COMMAND } from './ageGradeCopy'
import { About } from './About'
import { latestPlacements, percentileHistory, type DayWindow } from './vo2maxPopulationsMath'
import styles from './Vo2maxPopulations.module.css'

type Fitness = components['schemas']['Fitness']
type Athlete = components['schemas']['Athlete']
type DeviceVo2maxPopulations = components['schemas']['DeviceVo2maxPopulations']

/** `/api/fitness/populations` as the view's query holds it. */
export interface PopulationsHistory {
  data: DeviceVo2maxPopulations | undefined
  isPending: boolean
  isError: boolean
  error: unknown
}

export interface Vo2maxPopulationsProps {
  fitness: Fitness
  athlete: Athlete | undefined
  history: PopulationsHistory
  /** The Trends period, which the chart over time is drawn within, as the VO2max chart above it is. */
  window: DayWindow
}

/** The whole percentile scale, so a line's height reads as a share of its population. */
function percentileScale(): AxisScale {
  return { min: 0, max: 100, splits: [0, 25, 50, 75, 100] }
}

function percentileValue(value: number): string {
  return ordinal(Math.round(value))
}

/**
 * Garmin's VO2max against the openly licensed reference populations, drawn
 * as two charts: the latest reading crossing each population's curve, and
 * every reading's percentile in each over time.
 *
 * **No tier, no badge, no single verdict.** The populations disagree by tens
 * of percentile points for one reading, and the disagreement is the
 * finding: who was tested and how decides where a number lands, more than
 * the number does. The curves show it - one vertical line meets each
 * curve at its own height - so the block says it with the picture rather
 * than a sentence, and keeps in the open only the sex and age the reading
 * was placed at, which the curves depend on.
 *
 * Garmin's own rating on the watch comes from the Cooper Institute's table,
 * which, like the FRIEND registry's, is not openly licensed, so neither is
 * bundled or named as a line here. `docs/reference/math/vo2max-percentiles.md`
 * has the populations, the transcription and the reasons.
 *
 * Every percentile is the analysis layer's: the latest from `/api/fitness`,
 * the history and the bands the curves are drawn from from
 * `/api/fitness/populations`.
 */
export function Vo2maxPopulations({ fitness, athlete, history, window }: Vo2maxPopulationsProps) {
  const latest = latestPlacements(fitness)
  const bands = history.data?.bands
  const curves = useMemo<PopulationCurve[]>(
    () =>
      (latest?.placements ?? []).flatMap((placement) => {
        const band = bands?.find((b) => b.population_id === placement.population.population_id)
        return band === undefined ? [] : [{ ...placement, band }]
      }),
    [latest, bands],
  )
  const days = history.data?.days
  const overTime = useMemo(
    () => (days === undefined ? null : percentileHistory(fitness.populations, days, window)),
    [fitness.populations, days, window],
  )

  if (latest === null) return null
  const { reading, group, spread } = latest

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

  const charts = (() => {
    if (history.isPending) return <p className={styles.note}>Loading the populations…</p>
    if (history.isError) {
      return (
        <p className={styles.note} role="alert">
          Could not load the populations: {describeApiError(history.error)}
        </p>
      )
    }
    return (
      <>
        {curves.length > 0 && (
          <PopulationCurves
            curves={curves}
            reading={{ vo2max: reading.vo2max, reported: reading.vo2max_reported }}
            ariaLabel={`Garmin's latest VO2max, ${formatWholeVo2max(reading.vo2max_reported)}, against ${String(
              curves.length,
            )} populations${
              spread === null
                ? ''
                : `: from ${percentileLabel(spread.low.placed.percentile, spread.low.placed.beyond)} to ${percentileLabel(
                    spread.high.placed.percentile,
                    spread.high.placed.beyond,
                  )}`
            }`}
          />
        )}
        {overTime !== null && overTime.series.length > 0 && (
          <>
            <h4 className={styles.subtitle}>Percentile over time</h4>
            <TrendChart
              series={overTime.series}
              yLabel="percentile"
              formatValue={percentileValue}
              formatTick={percentileTick}
              yScale={percentileScale}
              emptyReason="No Garmin reading in this period is placed in a population."
              ariaLabel="VO2max percentile over time"
            />
            {overTime.steps > 0 && (
              <p className={styles.note}>
                A step with no change in Garmin&apos;s number is a birthday: the reading moved into the next age
                band.
              </p>
            )}
          </>
        )}
      </>
    )
  })()

  return (
    <div className={styles.populations}>
      <h3 className={styles.title}>Against published populations</h3>
      <p className={styles.lede}>
        Garmin&apos;s latest, {formatWholeVo2max(reading.vo2max_reported)} on {calendarDate(reading.calendar_date)},
        among {sexGroupLabel(group.sex)} aged {String(group.ageYears)}. Each curve is a population: the share of its
        people below each VO2max.
      </p>
      {charts}
      <About summary="Why they disagree">
        <p>
          They tested different people in different ways. HUNT 3 measured oxygen uptake directly, on a treadmill to
          exhaustion, in volunteers, who are likely fitter than the people who declined. The Swedish norms estimate it
          from a gentle cycle test in employees, and most people who are not cyclists reach a higher VO2max running
          than cycling, which flatters a runner against them. NHANES estimates it from a gentle treadmill test in a
          random sample of the US population aged 20 to 49, tested 1999 to 2004 and weighted to stand for all of
          it. Garmin&apos;s number is an estimate too, off by several
          percent for one person.
        </p>
      </About>
    </div>
  )
}
