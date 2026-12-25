import { useMemo, type ReactNode } from 'react'
import type { components } from '../../api/schema'
import { TrendChart } from '../../charts/TrendChart'
import { TrendLegend } from '../../charts/TrendLegend'
import {
  MIN_TREND_RUNS,
  cadenceLevelTrend,
  cadenceSlopeTrend,
  heartRateRecordStart,
  heartRateStepAgainstGap,
  runsWithCadenceSlope,
  type HeartRateRecordStart,
  type TrendFinding,
} from '../../charts/trendsFindings'
import {
  NO_VALUE,
  cadence,
  cadenceMeasure,
  heartRate,
  heartRateMeasure,
  localCalendarDay,
  runCount,
  signedAmount,
  slopeMeasure,
  trimmedNumber,
  wholeNumber,
} from '../../format'
import { Card } from '../Card'
import { Checkbox } from '../Checkbox'
import { Stat, StatGroup } from '../Stat'
import { aerobicFitness } from '../plan/aerobicFitnessMath'
import {
  CADENCE_FIELDS,
  HEART_RATE_FIELDS,
  effortKey,
  effortKeysPresent,
  effortLabel,
  paceLabels,
  paceSeries,
} from './samePaceSeries'
import styles from './trends.module.css'
import { dayOf, inWindow, latestWith, reachesLatestOf, type DayWindow } from './trendsWindow'

type Trends = components['schemas']['Trends']
type TrendPoint = components['schemas']['TrendPoint']

/** The units the two shared slopes are stated in. */
const SLOPE_UNIT = 'spm per m/s'
const HR_SLOPE_UNIT = 'bpm per m/s'

const NO_ITEMS: readonly TrendPoint[] = []

/** The check boxes drawn while the runs, and so their efforts, are still to come. */
const LOADING_EFFORTS = ['easy', 'steady', 'all_out', 'untagged'] as const

/** The comparison a heart rate usually has, whose lines are kept while it is on its way and without one. */
const CHANGE_ROOM = `${NO_VALUE} vs 12 weeks before, lower is fitter`

/** What a trend over the history does, in words that never call either direction an improvement. */
const TREND_WORDS: Record<Exclude<TrendFinding['direction'], 'constant'>, string> = {
  rises: 'rises over this history',
  falls: 'falls over this history',
  flat: 'does not trend',
}

/**
 * Why the heart rate chart begins after the history does, with the viewer's
 * own counts. Rendered only when some runs before the first with a heart rate
 * fit have none, which is when the chart's first ink falls after the cadence
 * chart's.
 */
function HeartRateStartNote({ start }: { start: HeartRateRecordStart }) {
  const { fitted, withoutHeartRateFit, beforeFirst, withCadence } = start
  const counted =
    withoutHeartRateFit === 1
      ? `1 of the ${wholeNumber(fitted)} runs the fit covers has too little heart rate that read right to fit`
      : `${wholeNumber(withoutHeartRateFit)} of the ${wholeNumber(fitted)} runs the fit covers have too little heart rate that read right to fit`
  const placed =
    beforeFirst === withoutHeartRateFit
      ? withoutHeartRateFit === 1
        ? 'it is the oldest'
        : `they are the oldest ${wholeNumber(beforeFirst)}`
      : beforeFirst === 1
        ? 'the oldest of them comes before the first with enough'
        : `the oldest ${wholeNumber(beforeFirst)} of them come before the first with enough`
  return (
    <p>
      The heart rate chart starts later than the history does: {counted}, and {placed}.
      {withCadence === fitted && ` The cadence chart covers all ${wholeNumber(fitted)} and so runs the full span.`}
    </p>
  )
}

/** The cadence slope's finding: its trend against its own standard error, or why there is none yet. */
function slopeFinding(trend: TrendFinding | null, withSlope: number): ReactNode {
  if (trend === null) {
    return (
      <>
        Whether this slope trends needs at least {trimmedNumber(MIN_TREND_RUNS)} runs with a fitted slope, and{' '}
        {runCount(withSlope)} {withSlope === 1 ? 'carries' : 'carry'} one so far.
      </>
    )
  }
  if (trend.direction === 'constant') {
    return (
      <>
        Every one of the {runCount(trend.runs)} that carry it takes the shared slope exactly, because their own slopes
        spread no further than their errors explain: it does not trend on this history.
      </>
    )
  }
  const measured = (
    <>
      Measured over the {runCount(trend.runs)} that carry it, the trend in this shrunk slope is{' '}
      <strong>{trimmedNumber(trend.standardErrors)} times its own standard error</strong>
    </>
  )
  if (trend.direction === 'flat') {
    return <>{measured}, which is not distinguishable from zero: it does not trend on this history.</>
  }
  return (
    <>
      {measured}: it {TREND_WORDS[trend.direction]}.
    </>
  )
}

/**
 * The cadence slope, behind the card's mark: its two shared figures and how sure they are.
 *
 * There is deliberately no chart of it. A chart of a quantity that does not
 * trend, in a unit as abstract as steps per minute per metre per second, is
 * what the maintainer read as not making sense on 2026-09-12; the readable
 * form is the card's own cadence chart. The finding is the viewer's own, the
 * test `docs/reference/math/efficiency.md`'s "The cadence slope as its own
 * metric" makes, and is never called an improvement in either direction: a
 * lower slope describes running style rather than fitness.
 */
function CadenceSlope({ trends }: { trends: Trends }) {
  const { slope, level } = useMemo(
    () => ({ slope: cadenceSlopeTrend(trends.items), level: cadenceLevelTrend(trends.items) }),
    [trends],
  )
  return (
    <>
      <h3 className={styles.foldedHeading}>Cadence slope</h3>
      <StatGroup>
        <Stat
          label="Shared cadence slope"
          share="half"
          value={slopeMeasure(trends.cadence_slope_shared_spm_per_mps, SLOPE_UNIT)}
          detail="across the whole history"
        />
        <Stat
          label="Shared heart rate slope"
          share="half"
          value={slopeMeasure(trends.hr_slope_shared_bpm_per_mps, HR_SLOPE_UNIT)}
          detail="across the whole history"
        />
      </StatGroup>
      <p>{slopeFinding(slope, runsWithCadenceSlope(trends.items))}</p>
      <p>
        How many steps per minute each run added per metre per second of speed, shrunk towards the shared slope. A lower
        slope means gaining speed more by lengthening stride than by raising turnover, which describes running style and
        is not obviously better or worse.
        {level !== null &&
          level.direction !== 'constant' &&
          ` The readable form is the cadence chart above: at the median reference pace its level ${TREND_WORDS[level.direction]}, with a trend ${trimmedNumber(level.standardErrors)} times its own standard error over the ${runCount(level.runs)} that carry it.`}
      </p>
    </>
  )
}

export interface SamePaceCardProps {
  /** `GET /api/trends`, undefined while it is on its way. */
  trends: Trends | undefined
  window: DayWindow
  /** The effort tags whose runs are not drawn as points. */
  hidden: ReadonlySet<string>
  onToggle: (key: string) => void
}

/**
 * Heart rate and cadence at the same pace: what each would have been at
 * fixed reference paces, per run, so that a change in fitness is separable
 * from how fast the athlete happened to run that day. Plotting raw average
 * heart rate over time mostly measures pace.
 *
 * One card because they are one fit read on two channels, with one key over
 * the two charts. The first card of the page, at the maintainer's word of
 * 2026-12-23.
 *
 * The headlines are the latest stored value of the *median* line, the one
 * the marker on each chart picks out. One number a channel rather than
 * three: the three paces' whole-bpm readings sit close together and can
 * coincide, and `150 bpm 150 bpm 151 bpm` reads as broken software.
 *
 * The effort check boxes scope the per-run points of both charts and no
 * line: see `paceSeries`. A fieldset, since several may be on at once.
 */
export function SamePaceCard({ trends, window, hidden, onToggle }: SamePaceCardProps) {
  const loading = trends === undefined
  const all = trends?.items ?? NO_ITEMS
  const labels = useMemo(() => paceLabels(trends?.references), [trends])
  const efforts = useMemo(() => effortKeysPresent(all), [all])

  /*
   * The runs inside the chosen period, which is all the charts draw.
   *
   * **Windowing is a viewport, not a filter on a mean's inputs**, so it is
   * free of the trap the effort filter documents: each smoothed value inside
   * the window is still the stored trailing mean over the whole history,
   * runs before the window included, and the window is one contiguous span,
   * so no stretch inside it is bridged by a chord.
   */
  const inPeriod = useMemo(
    () => all.filter((point) => inWindow(localCalendarDay(point.start_time_utc, point.utc_offset_s), window)),
    [all, window],
  )
  const shown = useMemo(() => inPeriod.filter((point) => !hidden.has(effortKey(point))), [inPeriod, hidden])

  const heartRateSeries = useMemo(
    () =>
      paceSeries(inPeriod, shown, labels, HEART_RATE_FIELDS, reachesLatestOf(all, HEART_RATE_FIELDS.smoothed[1], window)),
    [all, inPeriod, shown, labels, window],
  )
  const cadenceSeries = useMemo(
    () => paceSeries(inPeriod, shown, labels, CADENCE_FIELDS, reachesLatestOf(all, CADENCE_FIELDS.smoothed[1], window)),
    [all, inPeriod, shown, labels, window],
  )

  // The figures the explanation states, over the viewer's own history rather
  // than the reader's current selection of points. The late start alone is
  // read over the period: it explains why the drawn heart rate chart begins
  // later than the cadence chart.
  const stepAgainstGap = useMemo(() => heartRateStepAgainstGap(all), [all])
  const start = useMemo(() => heartRateRecordStart(inPeriod), [inPeriod])

  const latestHr = latestWith(all, (point) => point.hr_at_median_smoothed_bpm)
  const latestCadence = latestWith(all, (point) => point.cadence_at_median_smoothed_spm)
  // The Plan's aerobic fitness card's own 12-week comparison, so the two
  // pages cannot disagree.
  const { now, earlier } = useMemo(() => aerobicFitness([...all]), [all])
  const before = earlier.find((c) => c.weeks === 12)
  const change =
    now !== null && before?.kind === 'reading'
      ? {
          ...signedAmount(Math.round(now.value) - Math.round(before.reading.value), 0, ' bpm'),
          against: 'vs 12 weeks before, lower is fitter',
        }
      : undefined
  // Cadence always says through which day it is. Heart rate says it when it
  // has no comparison to show, and when its day is another one.
  const cadenceThrough = `through ${latestCadence === undefined ? NO_VALUE : dayOf(latestCadence)}`
  const hrThrough = `through ${latestHr === undefined ? NO_VALUE : dayOf(latestHr)}`
  // A channel no run has a fit in has neither its figure nor its chart.
  const hasHeartRate = loading || latestHr !== undefined
  const hasCadence = loading || latestCadence !== undefined
  const hrDetail = loading
    ? CHANGE_ROOM
    : change === undefined || hrThrough !== cadenceThrough
      ? hrThrough
      : undefined

  return (
    <Card
      title={loading ? 'At the same pace' : `At the same pace, ${labels.paces[1]}`}
      aboutName="What this measures, and the cadence slope"
      about={
        <>
          {/* The step against the gap is the viewer's own, measured the way
              `docs/reference/math/efficiency.md`'s smoothed-series table
              measures it; the clause is dropped when the raw step is not larger
              than the gap, where the raw lines would not cross. */}
          <p>
            What each run&apos;s heart rate and cadence would have been at three paces you actually run, from the run&apos;s
            own fitted heart rate and cadence against speed. The line and the band around it are trailing 42-day means of
            that, and the dots are each run at the middle pace
            {stepAgainstGap === null
              ? '.'
              : `: run to run the heart rate moves about ${trimmedNumber(stepAgainstGap.ratio)} times further than the three paces are apart, so the raw lines would cross each other and say nothing.`}{' '}
            The three paces are the 25th, 50th and 75th percentile of the history&apos;s per-run median speed.
          </p>
          <p>
            Lower heart rate over time at the same pace is the aerobic fitness signal this page exists for. Cadence moves
            with fatigue, with terrain and with shoes as well as with fitness, so it describes how you run rather than how
            fit you are.
          </p>
          {/* When the heart rate record starts after the history does, the
              chart starts later than the cadence chart beside it, and a reader
              is owed the reason rather than left to read the gap as a fault. */}
          {start !== null && <HeartRateStartNote start={start} />}
          <p>
            The effort check boxes change which runs are drawn as dots, never the lines: those are means over the whole
            history. The axis rescales as dots come and go. VO2max and aerobic decoupling are outside the check boxes.
          </p>
          {trends !== undefined && <CadenceSlope trends={trends} />}
        </>
      }
    >
      <div className={styles.pairedStats}>
        <StatGroup size="lg">
          {hasHeartRate && (
            <Stat
              label="Heart rate"
              share="half"
              icon="heartRate"
              value={heartRateMeasure(latestHr?.hr_at_median_smoothed_bpm ?? null)}
              {...(change === undefined ? { room: { detail: CHANGE_ROOM } } : { change })}
              {...(hrDetail === undefined ? {} : { detail: hrDetail })}
            />
          )}
          {hasCadence && (
            <Stat
              label="Cadence"
              share="half"
              icon="cadence"
              value={cadenceMeasure(latestCadence?.cadence_at_median_smoothed_spm ?? null)}
              detail={cadenceThrough}
            />
          )}
        </StatGroup>
      </div>
      <TrendLegend series={heartRateSeries} ariaLabel="At the same pace" />
      <div className={styles.pair}>
        {hasHeartRate && (
          <div className={styles.pairPart}>
            <h3 className={styles.partHeading}>Heart rate</h3>
            <TrendChart
              series={heartRateSeries}
              yLabel="bpm"
              formatValue={heartRate}
              emptyReason="No run in this period has a heart rate fit."
              ariaLabel="Heart rate at the reference paces"
              legend={false}
              {...(loading ? { loading: 'Loading the trends…' } : {})}
            />
          </div>
        )}
        {hasCadence && (
          <div className={styles.pairPart}>
            <h3 className={styles.partHeading}>Cadence</h3>
            <TrendChart
              series={cadenceSeries}
              yLabel="spm"
              formatValue={cadence}
              emptyReason="No run in this period has a cadence fit."
              ariaLabel="Cadence at the reference paces"
              height="tall-on-desktop"
              legend={false}
              {...(loading ? { loading: 'Loading the trends…' } : {})}
            />
          </div>
        )}
      </div>
      <fieldset className={styles.filter}>
        <legend className={styles.srOnly}>Efforts drawn as dots</legend>
        {(loading ? LOADING_EFFORTS : efforts).map((key) => (
          <Checkbox
            key={key}
            name={key}
            label={effortLabel(key)}
            checked={!hidden.has(key)}
            disabled={loading}
            onChange={() => onToggle(key)}
          />
        ))}
      </fieldset>
    </Card>
  )
}
