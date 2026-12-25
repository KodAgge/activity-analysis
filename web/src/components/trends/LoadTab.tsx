import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { describeApiError } from '../../api/errors'
import { inclusiveLastDay, type DateRange } from '../../api/period'
import { queries } from '../../api/queries'
import type { components } from '../../api/schema'
import { TrainingLoadChart } from '../../charts/TrainingLoadChart'
import { ZoneMixChart } from '../../charts/ZoneMixChart'
import { STATUS_ORDER, entriesWithin, statusesPresent, type EntryStatus } from '../../charts/athleteLogMarks'
import { latestMeasuredDay, loadXRange, weighsAnything } from '../../charts/trainingLoadMath'
import { anyZoneMinutes } from '../../charts/zoneMixMath'
import { NO_VALUE, calendarDate, calendarDayOfDate, dayMonthNear, formatLoadFigure } from '../../format'
import { Absent } from '../Absent'
import { Card, CardGrid } from '../Card'
import { Stat, StatGroup } from '../Stat'
import { Status } from '../Status'
import { estimatedLoadShare } from '../hrMisreadingMath'
import styles from './trends.module.css'

type BodyEntry = components['schemas']['BodyEntry']
type TrainingLoad = components['schemas']['TrainingLoad']

const NO_ENTRIES: readonly BodyEntry[] = []

/** Two cards to a row across a desktop's column, one on a phone. */
const CARD_MIN = '26rem'

function LoadAbout({ estimated, logged }: { estimated: string | null; logged: boolean }) {
  return (
    <>
      {estimated !== null && <p>{estimated}</p>}
      {logged && <p>A few logged niggles are an anecdote, not a finding.</p>}
      <p>
        TRIMP weighs each minute of a run or other cardio by where its heart rate sat between resting and maximum, more
        steeply towards the top, and a bar is a week&apos;s total. Rest days count as zero. It measures the heart, and
        distance measures the legs, so the two can disagree about a week. Fitness, kondition in Swedish, is a 42-day
        weighted mean of the daily TRIMP, and fatigue, trötthet, a 7-day one. Both are per day, so the lines show them
        times seven: fitness as the weekly load the athlete is used to, fatigue as the weekly load of late. Form is
        fitness less fatigue, below zero when the recent load is above what the athlete is used to.
      </p>
      <p>
        Other cardio is tennis and the other racket sports, cycling, rowing, swimming, cross-country skiing, HIIT, the
        cardio machines and Garmin&apos;s Cardio mode. It adds to fitness, fatigue and form as a run does. The gym, walks,
        hikes, golf, alpine skiing and climbing add nothing: heart rate says little about how hard lifting or climbing
        was, and hours of easy walking would weigh as much as a run. A sport not named here adds nothing either.
      </p>
      <p>
        A wrist sensor can read heart rate too low until it finds the pulse, minutes into a run. TRIMP then counts those
        minutes at an estimate: the heart rate it found, less the slow climb a run makes up to it.
      </p>
      <p>
        The figures are the last loaded day&apos;s in the period, per day. Fatigue and form are drawn as weekly means
        because at three runs a week their daily values jump on every run day and fall between them, a sawtooth that says
        more about the day of the week than about the training; a week&apos;s mean removes it.
      </p>
      <p>
        The series is stored up to the last loaded run or other cardio. The days from then to today, over the shaded band and dashed, are
        that day&apos;s fitness and fatigue decayed as if no training happened, which is what a break does to them:
        fatigue falls by about an eighth a day and fitness by about a fortieth. They are only as right as that assumption,
        so load every session first.
      </p>
      <p>
        A mark on a day is a niggle, an injury or its end that the athlete logged with{' '}
        <code>activity-analysis log</code>, usually through the training plan&apos;s weekly check-in: an injury solid, a
        niggle as a ring, a resolved site dimmest. Hover the day to read the entries. A previous injury is the most
        consistent risk factor for the next, so the weeks of load before each mark are worth reading, but a few episodes
        are too few to say what caused one.
      </p>
    </>
  )
}

function MixAbout() {
  return (
    <p>
      Minutes of runs and other cardio per week, in estimated zones. Each week&apos;s are stacked by the zone their
      heart rate sat in, zones 1-2, 3 and 4-5 as the training plan groups them. The zones are fractions of the
      threshold heart rate estimated from your all-out efforts, the one in force at each session, not the watch&apos;s
      zones, so a week before the first estimate or of sessions without heart rate has no stack. It shows the mix and
      does not judge it.
    </p>
  )
}

/** `5% of this load is estimated, ...`, or null when none of it is. */
function estimatedSentence(share: string | null): string | null {
  if (share === null) return null
  const opening = `${share.charAt(0).toUpperCase()}${share.slice(1)}`
  return `${opening} of this load is estimated, where the watch read heart rate too low.`
}

const NO_STATUSES: readonly EntryStatus[] = []

export interface LoadTabProps {
  dateRange: DateRange
  allTime: boolean
  /** The local calendar date, `YYYY-MM-DD`. */
  today: string
}

/**
 * How much training, and what it was made of: weekly heart-rate TRIMP with
 * fitness, fatigue and form, and the same weeks' minutes per zone group.
 *
 * The load is windowed by the request rather than here, since its weekly
 * means are stored and the endpoint serves exactly the weeks inside; it
 * takes both bounds inclusive where the period's `to` is exclusive. The
 * charts draw the daily and weekly series only, so the sessions are left out.
 *
 * The three figures are the last loaded day's inside the period, selected
 * by `latestMeasuredDay` and never computed, which is what the Plan page
 * shows as well.
 */
export function LoadTab({ dateRange, allTime, today }: LoadTabProps) {
  const lastDay = dateRange.to === null ? undefined : inclusiveLastDay(dateRange.to)
  const bounds = {
    ...(dateRange.from === null ? {} : { from: dateRange.from }),
    ...(lastDay === undefined ? {} : { to: lastDay }),
  }
  const load = useQuery(queries.trainingLoad({ ...bounds, runs: false }))
  // The athlete's body entries over the same days, marked on the load chart.
  // Read from the file the `log` command writes, so a new entry shows with
  // no recompute; the chart draws without them while they load or fail.
  const log = useQuery(queries.athleteLog(bounds))
  const data = load.data
  const logged = log.data?.entries ?? NO_ENTRIES
  // Only the entries the load chart's x range holds: one dated before the
  // first loaded session would get a key item and the pop-up's caveat with no mark.
  const entries = useMemo(
    () => (data === undefined ? NO_ENTRIES : entriesWithin(logged, loadXRange(data.days, data.weeks))),
    [logged, data],
  )

  // What the card holds room for until both answers are in: the entries on
  // their way with the load, or any status while the log is.
  const awaited = log.isPending ? STATUS_ORDER : data === undefined ? statusesPresent(logged) : NO_STATUSES

  if (load.isError) {
    return (
      <Card title="Training load">
        <Status failed>Could not load the training load: {describeApiError(load.error)}</Status>
      </Card>
    )
  }
  if (data !== undefined && !weighsAnything(data.weeks, data.days)) {
    return (
      <Absent
        reason={
          allTime
            ? 'No run or other cardio has a heart rate and a resting and maximum heart rate to weigh it by yet.'
            : 'No run or other cardio in this period has a heart rate and a resting and maximum heart rate to weigh it by.'
        }
      />
    )
  }
  return (
    <CardGrid min={CARD_MIN}>
      <TrainingLoadCard
        data={data}
        today={today}
        entries={entries}
        awaited={awaited}
        logFailure={
          log.isError ? `Could not load the logged niggles and injuries: ${describeApiError(log.error)}` : null
        }
      />
      <ZoneMixCard data={data} today={today} />
    </CardGrid>
  )
}

interface TrainingLoadCardProps {
  /** Undefined while it is on its way. */
  data: TrainingLoad | undefined
  today: string
  entries: readonly BodyEntry[]
  /** The statuses still to come, whose key entries keep their room. */
  awaited: readonly EntryStatus[]
  logFailure: string | null
}

function TrainingLoadCard({ data, today, entries, awaited, logFailure }: TrainingLoadCardProps) {
  const latest = data === undefined ? undefined : latestMeasuredDay(data.days)
  const figure = (value: number | undefined, signed = false) =>
    value === undefined ? NO_VALUE : formatLoadFigure(value, signed)
  const perDay = `per day, ${
    data === undefined
      ? NO_VALUE
      : latest === undefined
        ? 'none loaded'
        : dayMonthNear(calendarDayOfDate(latest.local_date), calendarDayOfDate(today))
  }`
  const estimated = data === undefined ? null : estimatedSentence(estimatedLoadShare(data.weeks))
  return (
    <Card title="Training load" about={<LoadAbout estimated={estimated} logged={entries.length > 0} />}>
      <StatGroup size="lg">
        <Stat label="Fitness (CTL)" value={figure(latest?.ctl)} detail={perDay} />
        <Stat label="Fatigue (ATL)" value={figure(latest?.atl)} detail={perDay} />
        <Stat label="Form" value={figure(latest?.form, true)} detail="fitness less fatigue" />
      </StatGroup>
      {/* In the open, not behind the mark: a session the athlete has done and
          not loaded makes the days after the last loaded one read fatigue
          low. Its room is kept while the load is on its way. */}
      {data === undefined ? (
        <p className={`${styles.caveat ?? ''} ${styles.room ?? ''}`}>
          No run or other cardio loaded since 30 September 2026. The shaded days assume no training, so fatigue is too low
          if a session is missing.
        </p>
      ) : (
        data.decay_warning !== null &&
        data.measured_through !== null && (
          <p className={styles.caveat} role="note" data-testid="load-decay-warning">
            No run or other cardio loaded since <strong>{calendarDate(data.measured_through)}</strong>. The shaded days
            assume no training, so fatigue is too low if a session is missing.
          </p>
        )
      )}
      <TrainingLoadChart
        days={data?.days ?? []}
        weeks={data?.weeks ?? []}
        ariaLabel="Training load"
        today={today}
        measuredThrough={data?.measured_through ?? null}
        entries={entries}
        awaitedStatuses={awaited}
        {...(data === undefined ? { loading: 'Loading the training load…' } : {})}
      />
      {logFailure !== null && <Status failed>{logFailure}</Status>}
    </Card>
  )
}

/** No card when no week drawn has estimated zones. */
function ZoneMixCard({ data, today }: { data: TrainingLoad | undefined; today: string }) {
  if (data !== undefined && !anyZoneMinutes(data.weeks)) return null
  return (
    <Card title="Heart-rate mix" about={<MixAbout />}>
      <ZoneMixChart
        days={data?.days ?? []}
        weeks={data?.weeks ?? []}
        ariaLabel="Heart-rate mix"
        today={today}
        {...(data === undefined ? { loading: 'Loading the heart-rate mix…' } : {})}
      />
    </Card>
  )
}
