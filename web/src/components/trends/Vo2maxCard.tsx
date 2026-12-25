import { useMemo } from 'react'
import { describeApiError } from '../../api/errors'
import type { components } from '../../api/schema'
import { TrendChart, type TrendPointDatum, type TrendSeries } from '../../charts/TrendChart'
import {
  estimatesAgainstDevice,
  heartRateEstimateAgainstVdot,
  type AgainstDevice,
  type Side,
} from '../../charts/trendsFindings'
import {
  NO_VALUE,
  calendarDayOfDate,
  correlationLabel,
  formatVo2max,
  formatWholeVo2max,
  percentLabel,
  runCount,
  trimmedNumber,
} from '../../format'
import { Card } from '../Card'
import { Stat, StatGroup } from '../Stat'
import { Status } from '../Status'
import { fitnessTime } from './fitnessTime'
import { inWindow, latestWith, reachesLatest, type DayWindow } from './trendsWindow'

type Fitness = components['schemas']['Fitness']
type FitnessPoint = components['schemas']['FitnessPoint']

/** A request as a card reads it, the part of a query that says what to draw. */
export interface CardQuery<T> {
  data: T | undefined
  isPending: boolean
  isError: boolean
  error: unknown
}

/**
 * The two smoothed VO2max series and the raw heart-rate points beneath the
 * first.
 *
 * `FitnessPoint` carries no `utc_offset_s` of its own, unlike `TrendPoint`
 * and `ProgressionPoint`, so the offset is joined in by activity id from
 * the `/api/trends` payload. Without that join the same run is dated by its
 * UTC instant here and by its local wall clock on every other chart on the
 * page: a run at 00:30 local on 2 October is 22:30Z on the 1st, so the two
 * readouts named different days and the two points sat a day apart on a
 * shared axis. An activity the trends payload does not carry keeps the UTC
 * fallback, the same one `localWallClock` makes, rather than assuming home.
 *
 * `device` is Garmin's own VO2max by calendar day, drawn as a fourth series
 * when a Garmin export or `pull` has stored one. It is a reference beside the two
 * estimates rather than a third one, and a day carries no instant, so each
 * point sits at the start of its day on the same day-number axis.
 *
 * Each line takes its own `markLatest`, because each has its own latest
 * stored point: a run can carry one estimate and not the other.
 *
 * Every line here holds its last value for the readout, so hovering one of
 * Garmin's days reads both 42-day means as of that instant rather than as
 * missing; only the raw per-run points read at their own runs alone.
 */
function fitnessSeries(
  items: FitnessPoint[],
  offsets: ReadonlyMap<string, number | null>,
  device: TrendPointDatum[],
  markLatest: { hr: boolean; vdot: boolean; device: boolean },
): TrendSeries[] {
  const t = (point: FitnessPoint) => fitnessTime(point, offsets)
  return [
    {
      label: 'Heart rate based, 42-day mean',
      markLatest: markLatest.hr,
      holdsLastForReadout: true,
      points: items.map((p) => ({ t: t(p), v: p.hr_vo2max_smoothed })),
    },
    {
      label: 'Average run (VDOT), 42-day mean',
      markLatest: markLatest.vdot,
      holdsLastForReadout: true,
      points: items.map((p) => ({ t: t(p), v: p.vdot_smoothed })),
    },
    {
      label: 'Heart rate based, per run',
      scatter: true,
      faint: true,
      paletteSlot: 1,
      // The axis is fitted to the lines, not to these: they spread far wider
      // than the 42-day means and left the lines a fraction of the plot.
      // Points beyond the axis are not drawn, and the About copy says so.
      // See `TrendSeries.ignoredByScale`.
      ignoredByScale: true,
      points: items.map((p) => ({ t: t(p), v: p.hr_vo2max })),
    },
    // Garmin's own number, a reference beside the two estimates rather than
    // a third one; `docs/reference/math/vo2max.md`, "Against Garmin's own".
    // Slot 3 explicitly: by position it would default to slot 4.
    ...(device.length > 0 && items.length > 0
      ? [
          {
            label: 'Garmin (watch)',
            markLatest: markLatest.device,
            // The watch's VO2max on any day is its last update, so hovering a
            // run reads Garmin's value as of that day beside the estimates.
            holdsLastForReadout: true,
            paletteSlot: 3 as const,
            points: device,
          },
        ]
      : []),
  ]
}

/** The key while the readings are on their way: the lines to come, with no point. */
const LOADING_SERIES: TrendSeries[] = [
  { label: 'Heart rate based, 42-day mean', points: [] },
  { label: 'Average run (VDOT), 42-day mean', points: [] },
  { label: 'Heart rate based, per run', scatter: true, faint: true, paletteSlot: 1, points: [] },
  { label: 'Garmin (watch)', paletteSlot: 3, points: [] },
]

/** `61.6% above VDOT`, `level with VDOT`: an offset from a reference, unsigned, with its side in words. */
function offsetFrom(offsetPct: number, side: Side, reference: string): string {
  if (side === 'at') return `level with ${reference}`
  return `${percentLabel(Math.abs(offsetPct))} ${side} ${reference}`
}

/**
 * The two estimates against Garmin's own over the runs that pair with one of
 * its days, as a sentence that follows the paragraph's opening; nothing when
 * neither estimate has enough pairs.
 */
function GarminComparison({ against }: { against: AgainstDevice }) {
  const { heartRate, vdot } = against
  const clauses = [
    ...(heartRate === null
      ? []
      : [
          `the smoothed heart rate estimate sits ${offsetFrom(heartRate.meanOffsetPct, heartRate.side, 'it')} on average over ${runCount(heartRate.pairs)}` +
            (heartRate.correlation === null ? '' : ` and the two correlate at ${correlationLabel(heartRate.correlation)}`),
        ]),
    ...(vdot === null ? [] : [`VDOT sits ${offsetFrom(vdot.meanOffsetPct, vdot.side, 'it')} over ${runCount(vdot.pairs)}`]),
  ]
  if (clauses.length === 0) return null
  return <> Paired with Garmin&apos;s value for each run&apos;s day, or the latest day before it, {clauses.join('; ')}.</>
}

/**
 * The card's explanation. The figures are the viewer's own, by
 * `charts/trendsFindings.ts`, and each is left out where too few runs carry
 * it. `docs/reference/math/vo2max.md` owns the comparisons: "Why the level is
 * a model output" and "Against Garmin's own".
 */
function Vo2maxAbout({ fitness, offsets }: { fitness: Fitness | undefined; offsets: ReadonlyMap<string, number | null> }) {
  const items = fitness?.items
  const device = fitness?.device
  const againstVdot = useMemo(() => heartRateEstimateAgainstVdot(items ?? []), [items])
  const againstDevice = useMemo(() => estimatesAgainstDevice(items ?? [], offsets, device ?? []), [items, offsets, device])
  return (
    <>
      <p>Read the slope, not the number: the level is a model output.</p>
      <p>The average run counts easy runs too, so it is not what you could race.</p>
      <p>
        Two estimates from different evidence: the heart rate method reads sustained intensity from ordinary running,
        VDOT reads it from each run&apos;s own best effort, however easy the run was, so it falls in easy weeks. Each is
        a trailing 42-day mean, with the raw per-run heart rate estimates drawn faintly beneath so the smoothing never
        hides its inputs. The axis is fitted to the lines rather than to those points, so a run whose estimate lies
        beyond it is left off the plot.
      </p>
      <p>
        {againstVdot !== null &&
          `Over the ${runCount(againstVdot.pairs)} that carry both, the heart rate based estimate sits ${offsetFrom(againstVdot.medianOffsetPct, againstVdot.side, 'VDOT')} at the median, with a standard deviation of ${trimmedNumber(againstVdot.spreadPoints)} percentage points in that offset. `}
        The level also scales directly with the configured maximum heart rate, a device setting rather than a
        measurement.
      </p>
      {(device ?? []).length > 0 && (
        <p>
          Garmin&apos;s own VO2max is a model too: it reads heart rate against running speed, the family the heart rate
          estimate belongs to, so it is a reference rather than a measurement.
          <GarminComparison against={againstDevice} />
        </p>
      )}
    </>
  )
}

export interface Vo2maxCardProps {
  /** `GET /api/fitness`. */
  fitness: CardQuery<Fitness>
  offsets: ReadonlyMap<string, number | null>
  window: DayWindow
}

/**
 * The two VO2max estimates and Garmin's own over time. No card without an
 * estimate: Garmin's line alone is not this project's VO2max.
 */
export function Vo2maxCard({ fitness: query, offsets, window }: Vo2maxCardProps) {
  const fitness = query.data
  const series = useMemo(() => {
    const items = fitness?.items ?? []
    const days = items.map((point) => Math.floor(fitnessTime(point, offsets)))
    const reaches = (field: 'hr_vo2max_smoothed' | 'vdot_smoothed'): boolean =>
      reachesLatest(
        days.filter((_, i) => typeof items[i]?.[field] === 'number'),
        window,
      )
    const deviceAll = (fitness?.device ?? []).map((d) => ({ t: calendarDayOfDate(d.calendar_date), v: d.vo2max }))
    const deviceInWindow = deviceAll.filter((point) => inWindow(point.t, window))
    // The watch's value on the window's first day is its last update before
    // it, so the line runs from the window's start rather than from the
    // first update inside it, and a run before that update reads the value
    // the watch held. The rows arrive in date order.
    const from = window.from
    const carried = from === null ? undefined : deviceAll.filter((point) => point.t < from).at(-1)
    const carriedIn =
      from !== null && carried !== undefined && deviceInWindow[0]?.t !== from ? [{ t: from, v: carried.v }] : []
    return fitnessSeries(
      items.filter((_, i) => inWindow(days[i] ?? Number.NaN, window)),
      offsets,
      [...carriedIn, ...deviceInWindow],
      {
        hr: reaches('hr_vo2max_smoothed'),
        vdot: reaches('vdot_smoothed'),
        device: reachesLatest(
          deviceAll.map((point) => point.t),
          window,
        ),
      },
    )
  }, [fitness, offsets, window])

  if (query.isError) {
    return (
      <Card title="VO2max">
        <Status failed>Could not load the VO2max series: {describeApiError(query.error)}</Status>
      </Card>
    )
  }
  const loading = fitness === undefined
  const latestHr = latestWith(fitness?.items ?? [], (point) => point.hr_vo2max_smoothed)
  const latestVdot = latestWith(fitness?.items ?? [], (point) => point.vdot_smoothed)
  if (!loading && latestHr === undefined && latestVdot === undefined) return null
  // Oldest first, so the last day is Garmin's latest.
  const latestDevice = fitness?.device.at(-1)
  // Three across with Garmin's number, which is assumed until the answer says otherwise.
  const share = loading || latestDevice !== undefined ? 'third' : 'half'
  return (
    <Card title="VO2max" about={<Vo2maxAbout fitness={fitness} offsets={offsets} />}>
      <StatGroup size="lg">
        <Stat label="Heart rate based" share={share} value={formatVo2max(latestHr?.hr_vo2max_smoothed)} detail="42-day mean" />
        {share === 'third' && (
          <Stat
            label="Garmin"
            value={latestDevice === undefined ? NO_VALUE : formatWholeVo2max(latestDevice.vo2max_reported)}
            detail="as the watch shows it"
          />
        )}
        <Stat label="Average run (VDOT)" share={share} value={formatVo2max(latestVdot?.vdot_smoothed)} detail="42-day mean" />
      </StatGroup>
      <TrendChart
        series={loading ? LOADING_SERIES : series}
        yLabel="VO2max"
        formatValue={formatVo2max}
        formatTick={formatVo2max}
        emptyReason="No run in this period has a VO2max estimate."
        ariaLabel="VO2max"
        {...(loading ? { loading: 'Loading the VO2max series…' } : {})}
      />
    </Card>
  )
}
