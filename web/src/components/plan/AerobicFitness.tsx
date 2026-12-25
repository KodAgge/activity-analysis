import { useQuery } from '@tanstack/react-query'
import type { components } from '../../api/schema'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import {
  NO_VALUE,
  calendarDayOfDate,
  calendarDayOfLocalDate,
  decouplingMeasure,
  heartRateMeasure,
  monthName,
  pace,
} from '../../format'
import { PlanAerobic } from '../../charts/PlanAerobic'
import chartCard from '../../charts/PlanChartCard.module.css'
import { PlanChartStats } from '../../charts/PlanChartStats'
import type { PlanChartStat } from '../../charts/PlanChartStats'
import type { ChartStatus } from '../../charts/chartStatus'
import { durabilitySide } from '../decouplingMath'
import { Card } from '../Card'
import {
  DECOUPLING_WINDOW_DAYS,
  HEART_RATE_WINDOW_DAYS,
  aerobicFitness,
  aerobicSeries,
  comparisonWords,
  staleWords,
} from './aerobicFitnessMath'
import type { Reading } from './aerobicFitnessMath'
import styles from './AerobicFitness.module.css'

type TrendPoint = components['schemas']['TrendPoint']

export interface AerobicFitnessProps {
  /** The question the card answers, its title. */
  question: string
  /** The page's today, where the measured lines end while the plan runs. */
  today: Date
  /** The first day of the chart's axis, `planLoadMath.fitnessSeries`' own, so it and Fitness and fatigue share one. */
  firstDay: number
  /** The race's day, where the chart ends. */
  raceDay: number
  /** The version's `aerobicFitnessMath.vo2maxForecast`; empty when it expects none. */
  forecast: Reading[]
}

const LOADING_HEART_RATE: ChartStatus = { text: 'Loading heart rate.', loading: true }
const LOADING_VO2MAX: ChartStatus = { text: 'Loading VO2max.', loading: true }
/** The longest detail the heart rate takes in the common case, whose room the card keeps while it loads. */
const DETAIL_ROOM = '0 lower than 4 weeks ago, 0 higher than 12'

/**
 * Whether the aerobic base is growing: heart rate at the median reference
 * pace against 4 and 12 weeks before, the long runs' decoupling, and
 * Garmin's VO2max beside what the plan expects of it by the race, over a
 * chart of the first and the last to race day.
 *
 * Every figure is a value the API serves as it was stored,
 * `aerobicFitnessMath` only picks which run's, and dates one too old to
 * read as today's (`staleWords`); the Trends view draws the
 * same series over the whole history, and decoupling's only there. A plan
 * whose race has passed reads them as of race day.
 *
 * A chart card (`PlanChartCard.module.css`). While a request is on its way
 * its figures hold `–` and the plot its height. With no reading and no
 * VO2max once both are in, the card is not drawn; with
 * a figure but nothing over the chart's days, a sentence stands in the
 * chart's place.
 */
export function AerobicFitness({ question, today, firstDay, raceDay, forecast }: AerobicFitnessProps) {
  const trendsQuery = useQuery(queries.trends())
  const fitnessQuery = useQuery(queries.fitness())
  const todayDay = calendarDayOfLocalDate(today)
  const lastDay = Math.min(todayDay, raceDay)
  const referenceMps = trendsQuery.data?.references.median_mps ?? null
  const items = trendsQuery.data?.items ?? []
  const vo2max = vo2maxStat(fitnessQuery, forecast.at(-1)?.value ?? null, lastDay, todayDay, raceDay)
  const noRun = trendsQuery.isSuccess && aerobicFitness(items, lastDay).now === null
  if (noRun && vo2max.length === 0) return null
  const series = aerobicSeries(items, fitnessQuery.data?.device ?? [], firstDay, lastDay)
  const heartRateNote = trendsQuery.isError
    ? `The heart rate at reference pace could not be loaded: ${describeApiError(trendsQuery.error)}.`
    : noRun
      ? 'No run has heart rate at reference pace yet.'
      : trendsQuery.isSuccess && series.heartRate.length === 0
        ? 'No run over these weeks has heart rate at reference pace.'
        : null
  const nothingToDraw =
    heartRateNote !== null && series.vo2max.length === 0 && forecast.length === 0 && !fitnessQuery.isPending
  const stats = [
    ...(trendsQuery.isPending
      ? [
          { ...HEART_RATE_ROOM, value: NO_VALUE },
          { label: DECOUPLING, value: NO_VALUE },
        ]
      : noRun
        ? []
        : trendStats(items, lastDay, todayDay, referenceMps)),
    ...vo2max,
  ]
  return (
    <Card
      className={chartCard.card}
      title={question}
      note="Aerobic fitness"
      about={
        <>
          <p>
            Lower heart rate at the same pace is fitter. The heart rate is a 42-day mean at the median reference pace.
          </p>
          <p>
            Decoupling is the heart rate's drift against pace over the long easy runs after their first 10 minutes, a 90-day
            mean. Trends draws it over time.
          </p>
          <p>
            Garmin's VO2max is the watch's own, a whole number. The dashed line is what this plan expects it to be at the
            end of each week, and in the last week on race day.
          </p>
        </>
      }
    >
      <PlanChartStats stats={stats} />
      {nothingToDraw ? (
        <p className={styles.state} role="status">
          {heartRateNote}
        </p>
      ) : (
        <PlanAerobic
          {...series}
          forecast={forecast}
          firstDay={firstDay}
          raceDay={raceDay}
          note={heartRateNote}
          heartRateStatus={trendsQuery.isPending ? LOADING_HEART_RATE : null}
          vo2maxStatus={fitnessQuery.isPending ? LOADING_VO2MAX : null}
        />
      )}
    </Card>
  )
}

const DECOUPLING = 'Long-run decoupling'
const HEART_RATE_ROOM = {
  label: 'Heart rate',
  unit: 'bpm',
  room: { label: 'Heart rate at 0:00/km', detail: DETAIL_ROOM },
}

/** The heart rate and the decoupling, each a stored value with what it is read against. */
function trendStats(items: TrendPoint[], lastDay: number, todayDay: number, referenceMps: number | null): PlanChartStat[] {
  const { now, earlier, decoupling } = aerobicFitness(items, lastDay)
  if (now === null) return []
  const heartRate = heartRateMeasure(now.value)
  return [
    {
      ...HEART_RATE_ROOM,
      label: `Heart rate at ${referenceMps === null ? 'reference pace' : pace(referenceMps)}`,
      value: heartRate.value,
      detail: [...staleWords(now.day, HEART_RATE_WINDOW_DAYS, lastDay, todayDay), ...comparisonWords(now, earlier)],
    },
    decouplingStat(decoupling, lastDay, todayDay),
  ]
}

/** The long runs' smoothed decoupling against the durability line, or what would give one. */
function decouplingStat(decoupling: Reading | null, lastDay: number, todayDay: number): PlanChartStat {
  if (decoupling === null) {
    return {
      label: DECOUPLING,
      value: 'None yet',
      detail: 'needs an easy or steady run of 40 minutes or more with heart rate',
    }
  }
  const { value, unit } = decouplingMeasure(decoupling.value)
  return {
    label: DECOUPLING,
    value,
    ...(unit === null ? {} : { unit }),
    detail: [
      ...staleWords(decoupling.day, DECOUPLING_WINDOW_DAYS, lastDay, todayDay),
      `${durabilitySide(decoupling.value)} the 5% line`,
    ],
  }
}

/**
 * Garmin's newest VO2max by the chart's last day, whole as the watch shows
 * it, over what the plan expects of it by the race; no figure when there
 * is neither.
 */
function vo2maxStat(
  query: { isPending: boolean; isError: boolean; data?: components['schemas']['Fitness'] | undefined },
  expected: number | null,
  lastDay: number,
  todayDay: number,
  raceDay: number,
): PlanChartStat[] {
  const newest = query.data?.device.filter((d) => calendarDayOfDate(d.calendar_date) <= lastDay).at(-1)
  if (newest === undefined && expected === null && !query.isPending && !query.isError) return []
  return [
    {
      label: 'Garmin VO2max',
      value: newest === undefined ? NO_VALUE : String(newest.vo2max_reported),
      detail: [
        ...(newest === undefined
          ? []
          : staleWords(calendarDayOfDate(newest.calendar_date), HEART_RATE_WINDOW_DAYS, lastDay, todayDay)),
        ...(query.isError ? ['could not be loaded'] : []),
        ...(expected === null ? [] : [`${String(Math.round(expected))} expected in ${monthName(raceDay)}`]),
      ],
    },
  ]
}
