import { useQuery } from '@tanstack/react-query'
import type { components } from '../../api/schema'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { calendarDayOfLocalDate, dayMonthNear, formatDecoupling, heartRateMeasure, pace } from '../../format'
import { PlanAerobic } from '../../charts/PlanAerobic'
import chartCard from '../../charts/PlanChartCard.module.css'
import { durabilityReading } from '../decouplingMath'
import { PlanCard } from './PlanCard'
import { aerobicFitness, aerobicSeries, changeWords } from './aerobicFitnessMath'
import type { Comparison, Reading } from './aerobicFitnessMath'
import styles from './AerobicFitness.module.css'

type TrendPoint = components['schemas']['TrendPoint']

export interface AerobicFitnessProps {
  /** The page's today, which only decides whether a date carries its year. */
  today: Date
  /**
   * The chart's date axis as day numbers, from where the trajectory's
   * measured lines start to the race; the plan view passes
   * `planMath.measuredFrom` and the race date.
   */
  chartDays: { firstDay: number; lastDay: number }
}

interface Figure {
  key: string
  label: string
  value: string
  /** A unit after the value, dim and smaller, as the glance card sets `km`. */
  unit?: string | null
  details: string[]
}

/**
 * The headline aerobic fitness trend, heart rate at the median reference
 * pace and the long runs' decoupling, on the Plan view so the phone's
 * snapshot carries it: asked for by the maintainer on 2026-12-05 from the
 * app-gap scan, since the page drew load, fitness and fatigue but not the
 * signal the project exists for.
 *
 * Every figure is a value `/api/trends` serves as the analysis layer
 * stored it, `aerobicFitnessMath` only picks which run's; the Trends view
 * draws the same series over the whole history, and the card's chart,
 * asked for on 2026-12-18, draws them over the plan's weeks.
 *
 * A chart card (`PlanChartCard.module.css`), the figures in its stat row and
 * the chart over its plot and key rows, since it stands in a pair beside
 * the VO2max outlook.
 */
export function AerobicFitness({ today, chartDays }: AerobicFitnessProps) {
  const trendsQuery = useQuery(queries.trends())
  const referenceMps = trendsQuery.data?.references.median_mps ?? null
  const atPace = referenceMps === null ? 'the median reference pace' : `${pace(referenceMps)}, the median reference pace`
  const body = trendsQuery.isPending ? (
    <p className={styles.state}>Loading the heart rate at reference pace.</p>
  ) : trendsQuery.isError ? (
    <p className={styles.state}>The heart rate at reference pace could not be loaded: {describeApiError(trendsQuery.error)}.</p>
  ) : (
    <>
      <Figures items={trendsQuery.data.items} today={today} />
      <Chart items={trendsQuery.data.items} {...chartDays} />
    </>
  )
  return (
    <PlanCard
      className={chartCard.card}
      title="Aerobic fitness"
      note={`Heart rate at ${atPace}, a 42-day mean.`}
      about="Lower heart rate at the same pace is fitter. Decoupling is the heart rate's drift against pace over the long easy runs, a 90-day mean."
    >
      {body}
    </PlanCard>
  )
}

/**
 * The two series over the chart's days, under the figures; nothing when no
 * run anywhere has a reading, which the figures already say.
 */
function Chart({ items, firstDay, lastDay }: { items: TrendPoint[]; firstDay: number; lastDay: number }) {
  if (aerobicFitness(items).now === null) return null
  const series = aerobicSeries(items, firstDay, lastDay)
  return (
    <div className={styles.chart}>
      <PlanAerobic heartRate={series.heartRate} decoupling={series.decoupling} firstDay={firstDay} lastDay={lastDay} />
    </div>
  )
}

/** The figures, or that no run has a heart rate at reference pace to show. */
function Figures({ items, today }: { items: TrendPoint[]; today: Date }) {
  const fitness = aerobicFitness(items)
  if (fitness.now === null) {
    return <p className={styles.state}>No run has heart rate at reference pace yet.</p>
  }
  const todayDay = calendarDayOfLocalDate(today)
  const now = fitness.now
  const heartRate: Figure[] = [
    { key: 'now', label: 'Now', ...heartRateMeasure(now.value), details: [`Newest run ${dayMonthNear(now.day, todayDay)}`] },
    ...fitness.earlier.map((c) => comparisonFigure(c, now, todayDay)),
  ]
  return (
    <div className={styles.body} data-part="stats">
      <dl className={styles.heartRate} aria-label="Heart rate at the median reference pace">
        {heartRate.map((f) => (
          <FigureItem key={f.key} figure={f} />
        ))}
      </dl>
      <dl className={styles.decoupling}>
        <FigureItem figure={decouplingFigure(fitness.decoupling, todayDay)} />
      </dl>
    </div>
  )
}

function FigureItem({ figure }: { figure: Figure }) {
  return (
    <div className={styles.item} data-aerobic={figure.key}>
      <dt className={styles.label}>{figure.label}</dt>
      <dd className={styles.value}>
        {figure.value}
        {figure.unit !== undefined && figure.unit !== null && <span className={styles.unit}> {figure.unit}</span>}
      </dd>
      {figure.details.map((d) => (
        <dd key={d} className={styles.detail}>
          {d}
        </dd>
      ))}
    </div>
  )
}

/**
 * An earlier heart rate with how now stands against it, or, without one,
 * why: the history does not reach that far back, or no run fell near then.
 */
function comparisonFigure(comparison: Comparison, now: Reading, todayDay: number): Figure {
  const label = `${String(comparison.weeks)} weeks ago`
  switch (comparison.kind) {
    case 'reading':
      return {
        key: `weeks-${String(comparison.weeks)}`,
        label,
        ...heartRateMeasure(comparison.reading.value),
        details: [changeWords(now.value, comparison.reading.value), dayMonthNear(comparison.reading.day, todayDay)],
      }
    case 'short':
      return {
        key: `weeks-${String(comparison.weeks)}`,
        label,
        value: 'Not yet',
        details: [`Needs ${String(comparison.weeks)} weeks of runs with heart rate`],
      }
    case 'gap':
      return {
        key: `weeks-${String(comparison.weeks)}`,
        label,
        value: 'No run',
        details: ['No run with heart rate near then'],
      }
  }
}

/** The long runs' smoothed decoupling against the durability line, or what would give one. */
function decouplingFigure(decoupling: Reading | null, todayDay: number): Figure {
  const label = 'Long-run decoupling'
  if (decoupling === null) {
    return {
      key: 'decoupling',
      label,
      value: 'None yet',
      details: ['Needs an easy or steady run of 40 minutes or more with heart rate'],
    }
  }
  return {
    key: 'decoupling',
    label,
    value: formatDecoupling(decoupling.value),
    details: [durabilityReading(decoupling.value), `Newest long run ${dayMonthNear(decoupling.day, todayDay)}`],
  }
}
