import { useMemo } from 'react'
import type { components } from '../../api/schema'
import { TrendChart, type TrendSeries } from '../../charts/TrendChart'
import {
  decouplingAcrossSessions,
  decouplingLeftOut,
  decouplingLevels,
  type Side,
} from '../../charts/trendsFindings'
import {
  NO_VALUE,
  decouplingMeasure,
  formatDecoupling,
  localCalendarDay,
  percentLabel,
  runCount,
  trimmedNumber,
  wholeNumber,
} from '../../format'
import { Card } from '../Card'
import { Stat, StatGroup } from '../Stat'
import { DURABILITY_REFERENCE_PCT } from '../decouplingMath'
import { effortKey, effortLabel } from './samePaceSeries'
import styles from './trends.module.css'
import { dayOf, inWindow, latestWith, pointsFrom, reachesLatestOf, type DayWindow } from './trendsWindow'

type TrendPoint = components['schemas']['TrendPoint']

const NO_ITEMS: readonly TrendPoint[] = []

// Hoisted rather than written inline at the chart, because `TrendChart`
// carries `referenceLine` in its `options` memo and `options` identity is
// the chart's recreation key (see UPlot.tsx). A fresh literal per render
// would destroy and rebuild the chart on any re-render - a focus refetch is
// enough - and take the reader's zoom with it.
const DURABILITY_REFERENCE_LINE = {
  value: DURABILITY_REFERENCE_PCT,
  label: `${String(DURABILITY_REFERENCE_PCT)}% durability`,
}

/**
 * The decoupling ladder. The default rung would set `20 %` from the axis
 * unit, where `format.formatDecoupling` - the same page's own reading of
 * the same quantity - sets `+13.1%` closed up. One quantity, one typography.
 * Unsigned, and whole on a whole rung, because a tick is a level on a scale rather than a
 * reading, and `+0.0%` on the zero rung reads as a measurement that is not
 * there. Hoisted, like every other formatter handed to a chart.
 */
const formatDecouplingTick = (value: number): string => percentLabel(value)

/** Where a value sits against a line, as the preposition the explanation uses. */
const ON_THE_LINE: Record<Side, string> = { above: 'above', below: 'below', at: 'on' }

/** `under the 5% line`: the headline against the durability line, compared at the one decimal it is shown at. */
function againstLine(pct: number): string {
  const shown = Number(pct.toFixed(1))
  const side = shown < DURABILITY_REFERENCE_PCT ? 'under' : shown > DURABILITY_REFERENCE_PCT ? 'over' : 'on'
  return `${side} the ${String(DURABILITY_REFERENCE_PCT)}% line`
}

/**
 * Aerobic decoupling over the runs it means something on, smoothed.
 *
 * **The population is the point.** Read across every session with a value,
 * decoupling measures the shape of the session rather than the athlete -
 * `efficiency.md`'s decoupling table has all-out sessions reading lower
 * than easy ones - which is what made the old chart say nothing. Restricted
 * to easy or steady runs of 40 fitted minutes or more, whose halves climb
 * alike, it is the conventional measure of durability.
 * `analysis/efficiency.py` owns the rule and `is_aerobic_long_run` carries
 * it; this view never re-decides it.
 *
 * **Only the population is plotted, and that is not gap-filling.**
 * `decoupling_smoothed_pct` is a trailing 90-day mean over that population,
 * so it is a property of the window ending at each qualifying run rather
 * than of every fitted activity: at a non-qualifying run the quantity is
 * undefined, not missing. Passing every fitted run through, with a null at
 * each one outside the population, would draw isolated dots and no line at
 * all, since `TrendChart` breaks at every null and never spans a gap.
 */
function decouplingSeries(items: readonly TrendPoint[], markLatest: boolean): TrendSeries[] {
  return [
    {
      label: 'Decoupling, 90-day mean',
      markLatest,
      points: pointsFrom(
        items.filter((point) => typeof point.decoupling_smoothed_pct === 'number'),
        'decoupling_smoothed_pct',
        (point) => effortLabel(effortKey(point)),
      ),
    },
  ]
}

/** The card's explanation, whose figures are the viewer's own and each left out when its runs are too few to carry it. */
function DecouplingAbout({ items, leftOut }: { items: readonly TrendPoint[]; leftOut: number }) {
  const { levels, sessions } = useMemo(
    () => ({ levels: decouplingLevels(items, DURABILITY_REFERENCE_PCT), sessions: decouplingAcrossSessions(items) }),
    [items],
  )
  return (
    <>
      <p>
        Easy and steady runs of 40 minutes or more, after the first 10.
        {leftOut > 0 && ` ${wholeNumber(leftOut)} hilly ${leftOut === 1 ? 'run is' : 'runs are'} left out.`}
      </p>
      <p>
        How much heart rate drifted relative to pace between the first and second half of a run, averaged across the 90
        days ending at each run in the population. The first 10 minutes are not compared: heart rate is still climbing to
        the effort there, which would read as drift on nearly every run.
      </p>
      <p>
        Only easy and steady runs of 40 minutes or more are read, because across every session it measures the session
        rather than the athlete
        {sessions === null
          ? '.'
          : `: on this history the median all-out session and the median easy one are ${trimmedNumber(sessions.apartPoints)} percentage points apart.`}{' '}
        A run is left out when its halves differ by more than 15 m/km in slope, since hills move heart rate more than
        endurance does.
      </p>
      {levels !== null && (
        <p>
          Over the {runCount(levels.population.runs)} in the population the median reads{' '}
          <strong>{formatDecoupling(levels.population.medianPct)}</strong>, {ON_THE_LINE[levels.population.side]} the 5%
          line conventionally taken as good aerobic durability
          {levels.hourOrMore === null ? (
            '.'
          ) : (
            <>
              ; on the {wholeNumber(levels.hourOrMore.runs)} of them of an hour or more it reads{' '}
              <strong>{formatDecoupling(levels.hourOrMore.medianPct)}</strong>,{' '}
              {levels.hourOrMore.side === levels.population.side ? 'also ' : ''}
              {ON_THE_LINE[levels.hourOrMore.side]} it.
            </>
          )}
        </p>
      )}
    </>
  )
}

export interface DecouplingCardProps {
  /** `GET /api/trends`' runs, undefined while they are on their way. */
  items: readonly TrendPoint[] | undefined
  window: DayWindow
}

/** The long runs' aerobic decoupling against the 5% line, and no card before one has a mean. Its id is what the activity page links to. */
export function DecouplingCard({ items, window }: DecouplingCardProps) {
  const loading = items === undefined
  const all = items ?? NO_ITEMS
  const inPeriod = useMemo(
    () => all.filter((point) => inWindow(localCalendarDay(point.start_time_utc, point.utc_offset_s), window)),
    [all, window],
  )
  const series = useMemo(
    () => decouplingSeries(inPeriod, reachesLatestOf(all, 'decoupling_smoothed_pct', window)),
    [all, inPeriod, window],
  )
  const latest = latestWith(all, (point) => point.decoupling_smoothed_pct)
  if (!loading && latest === undefined) return null
  const value = latest?.decoupling_smoothed_pct ?? null
  const leftOut = decouplingLeftOut(inPeriod)
  return (
    <Card id="decoupling" title="Aerobic decoupling" about={<DecouplingAbout items={all} leftOut={leftOut} />}>
      <div className={styles.beside}>
        <div className={styles.besideText}>
          <StatGroup size="lg">
            <Stat
              label="90-day mean"
              share="full"
              value={decouplingMeasure(value)}
              detail={
                latest === undefined || value === null
                  ? `${NO_VALUE} the ${String(DURABILITY_REFERENCE_PCT)}% line, through ${NO_VALUE}`
                  : `${againstLine(value)}, through ${dayOf(latest)}`
              }
            />
          </StatGroup>
        </div>
        <TrendChart
          series={series}
          yLabel="%"
          formatValue={formatDecoupling}
          formatTick={formatDecouplingTick}
          referenceLine={DURABILITY_REFERENCE_LINE}
          emptyReason="No easy or steady run of 40 minutes or more in this period has a decoupling average."
          ariaLabel="Aerobic decoupling"
          height="normal"
          {...(loading ? { loading: 'Loading the trends…' } : {})}
        />
      </div>
    </Card>
  )
}
