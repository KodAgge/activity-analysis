import { useQueries } from '@tanstack/react-query'
import { queries } from '../../api/queries'
import {
  calendarDayOfDate,
  dateOfCalendarDay,
  dayMonthLabel,
  paceFromSpeed,
  phaseLabel,
  speedRangeAsPace,
} from '../../format'
import { PlanCard } from './PlanCard'
import { isQualitySession, qualityLapsIds, qualityWeeks, repsInRangeWords, unjudgedWords } from './planQualityMath'
import type { LapsResult, QualitySession, QualityWeek, RepMark, StepMarks } from './planQualityMath'
import type { ActivitySummary, PlanVersion, SessionState } from './planMath'
import type { SessionOrigin } from './SessionDetail'
import { KIND_MARK, kindSlotClass } from './sessionMarks'
import styles from './PlanQuality.module.css'

export interface PlanQualityProps {
  version: PlanVersion
  /** `planMath.sessionStates`, with the runs known or not. */
  states: ReadonlyMap<string, SessionState>
  /** The plan span's runs, which `planMath.countedRuns` takes a session's from. */
  runs: ActivitySummary[]
  /** Why the runs are not known yet, `planMath.RUNS_LOADING` or a failure; null once they are. */
  runsNote: string | null
  /** Opens a session's dialog, which sets every rep against its range in full, from this card. */
  onOpenSession: (id: string, origin: SessionOrigin) => void
}

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** `Thu 5 Mar`, a session's day in a row that already sits under its week. */
function shortDay(day: number): string {
  return `${SHORT_WEEKDAYS[dateOfCalendarDay(day).getUTCDay()] ?? ''} ${dayMonthLabel(day)}`
}

/**
 * The quality-session hit rate: week by week, how many of the interval,
 * tempo and threshold reps run landed inside their target pace range,
 * `7 of 10 reps in range`, so the card says whether the hard sessions are
 * pitched right and not only whether they happened.
 *
 * Each run quality session is a row under its week with one chip per rep,
 * its pace, solid inside the range and outlined outside it, beside the
 * range it was held to; the row opens the session's dialog, whose table
 * gives each rep in full. A session whose laps cannot be lined up with
 * its reps says why and counts toward nothing, so it never reads as a miss.
 *
 * Each run's laps come from `GET /api/activities/{id}/laps`, the same
 * request the session dialog makes, so the offline snapshot holds them.
 * Left off for a plan with no quality session.
 */
export function PlanQuality({ version, states, runs, runsNote, onOpenSession }: PlanQualityProps) {
  const ids = qualityLapsIds(version, states, runs)
  const lapsQueries = useQueries({ queries: ids.map((id) => queries.laps(id)) })
  if (!version.weeks.some((w) => w.sessions.some(isQualitySession))) return null

  const byId = new Map<string, LapsResult>(
    ids.map((id, i): [string, LapsResult] => {
      const q = lapsQueries[i]
      if (q === undefined || q.isPending) return [id, { status: 'pending' }]
      if (q.isError) return [id, { status: 'error' }]
      return [id, { status: 'success', laps: q.data.laps }]
    }),
  )
  const weeks = qualityWeeks(version, states, runs, (id) => byId.get(id) ?? { status: 'pending' })
  const hits = weeks.reduce((sum, w) => sum + w.hits, 0)
  const reps = weeks.reduce((sum, w) => sum + w.reps, 0)

  return (
    <PlanCard
      title="Quality reps"
      note="Each week's interval, tempo and threshold reps against their target pace range: solid in range, outlined outside it."
      aside={reps > 0 ? <span className={styles.total}>{repsInRangeWords(hits, reps)}</span> : undefined}
    >
      {runsNote !== null ? (
        <p className={styles.quiet}>{runsNote}</p>
      ) : weeks.length === 0 ? (
        <p className={styles.quiet}>No interval, tempo or threshold session has been run yet.</p>
      ) : (
        <ol className={styles.weeks}>
          {weeks.map((w) => (
            <WeekRow key={w.startDay} week={w} onOpenSession={onOpenSession} />
          ))}
        </ol>
      )}
    </PlanCard>
  )
}

/** A week's head, `Week 3` with its phase and its count, over its run quality sessions. */
function WeekRow({ week, onOpenSession }: { week: QualityWeek; onOpenSession: (id: string, origin: SessionOrigin) => void }) {
  const unjudged = week.sessions.filter((s) => s.status === 'unjudged').length
  const count = week.reps > 0 ? repsInRangeWords(week.hits, week.reps) : week.loading ? 'Loading' : 'Not judged'
  return (
    <li className={styles.week} data-week={week.number}>
      <div className={styles.head}>
        <h3 className={styles.weekTitle}>
          <span className={styles.weekNumber}>Week {week.number}</span>{' '}
          <span className={styles.phase}>{phaseLabel(week.phase)}</span>
        </h3>
        <p className={styles.count}>
          <span className={week.reps > 0 ? styles.countValue : styles.quiet}>{count}</span>
          {week.reps > 0 && unjudged > 0 && (
            <span className={styles.unjudgedCount}>
              {unjudged} {unjudged === 1 ? 'session' : 'sessions'} not judged
            </span>
          )}
        </p>
      </div>
      <ul className={styles.sessions}>
        {week.sessions.map((s) => (
          <SessionRow
            key={s.session.id}
            quality={s}
            counted={week.sessions.length > 1}
            onOpenSession={onOpenSession}
          />
        ))}
      </ul>
    </li>
  )
}

/**
 * A run quality session: its day and title, which open its dialog, then
 * its reps or why they were not judged. Its own count only where the
 * week holds more than one session, since alone it would repeat the week's.
 */
function SessionRow({
  quality,
  counted,
  onOpenSession,
}: {
  quality: QualitySession
  counted: boolean
  onOpenSession: (id: string, origin: SessionOrigin) => void
}) {
  const { session } = quality
  return (
    <li className={`${styles.session} ${kindSlotClass(session.kind)} ${KIND_MARK.bar}`} data-session-quality={session.id}>
      <button
        type="button"
        className={styles.open}
        data-quality-session-id={session.id}
        onClick={() => onOpenSession(session.id, 'quality')}
      >
        <span className={styles.day}>{shortDay(calendarDayOfDate(session.date))}</span>{' '}
        <span className={styles.title}>{session.title}</span>
        {counted && quality.status === 'judged' && (
          <span className={styles.sessionCount}>{repsInRangeWords(quality.hits, quality.reps)}</span>
        )}
      </button>
      {quality.status === 'judged' && quality.steps.map((s) => <StepRow key={s.stepIndex} marks={s} />)}
      {quality.status === 'loading' && <p className={styles.quiet}>Loading the run&apos;s laps.</p>}
      {quality.status === 'unjudged' && (
        <p className={styles.unjudged}>Not judged: {unjudgedWords(quality.reason)}.</p>
      )}
    </li>
  )
}

/** One work step's range and its reps as chips, in the order run. */
function StepRow({ marks }: { marks: StepMarks }) {
  const range = speedRangeAsPace(marks.speed.low_mps, marks.speed.high_mps)
  return (
    <div className={styles.step}>
      <span className={styles.range}>{range}</span>
      <ol className={styles.reps} aria-label={`Reps against ${range}`}>
        {marks.reps.map((r) => (
          <RepChip key={r.rep} mark={r} />
        ))}
      </ol>
    </div>
  )
}

/** A rep's pace, solid in range and outlined outside it, its verdict read out in words. */
function RepChip({ mark }: { mark: RepMark }) {
  const look = mark.verdict === null ? styles.chipNone : mark.verdict === 'in' ? styles.chipIn : styles.chipOff
  const shown = paceFromSpeed(mark.speedMps)
  const words =
    mark.verdict === null
      ? 'no pace'
      : `${shown}/km, ${mark.verdict === 'in' ? 'in range' : `${mark.verdict} by ${String(mark.gapS)} s/km`}`
  return (
    <li className={`${styles.chip} ${look ?? ''}`} data-verdict={mark.verdict ?? 'none'}>
      <span aria-hidden="true">{shown}</span>
      <span className={styles.hidden}>
        Rep {mark.rep}: {words}
      </span>
    </li>
  )
}
