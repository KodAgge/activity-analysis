import { useQueries } from '@tanstack/react-query'
import { queries } from '../../api/queries'
import { NO_VALUE, dayCount, dayMonthLabel, duration, paceFromSpeed, paceOfSeconds, raceDistanceLabel } from '../../format'
import { usePlannerMounted } from '../../planner/plannerContext'
import { Card } from '../Card'
import { Icon } from '../Icon'
import { keyLapsIds, keySessionRows } from './keySessionMath'
import type { KeySessionRow, LapsResult } from './keySessionMath'
import type { ActivitySummary, Outcome, PlanVersion, RaceResult, SessionState, SpeedRange } from './planMath'
import { marginWords } from './planProgressMath'
import { KIND_MARK, kindSlotClass } from './sessionMarks'
import { VerdictGlyph } from './VerdictGlyph'
import styles from './KeySessions.module.css'

export interface KeySessionsProps {
  version: PlanVersion
  /** `planMath.sessionStates`, with the runs known or not. */
  states: ReadonlyMap<string, SessionState>
  /** The plan span's runs, which `planMath.countedRuns` takes a session's from. */
  runs: ActivitySummary[]
  /** Whether `runs` holds the runs yet: a past session's row says so, since none reads as run without them. */
  runsStatus: 'known' | 'loading' | 'failed'
  /** The race's result, as the goal line states it. */
  result: RaceResult | null
  goalPaceS: number
  todayDay: number
  /** Opens a session's dialog, which holds its steps, its text and every rep against its range. */
  onOpenSession: (id: string) => void
}

/**
 * What Ran holds, and why a run checkpoint can show no time: the time is
 * Claude's record, made at the next revision. `plan propose` refuses a
 * revision that judges a checkpoint done without recording it, and `plan
 * context` lists the checkpoints still owed one.
 */
function About({ hasReps, hasCheckpoints }: { hasReps: boolean; hasCheckpoints: boolean }) {
  const revising = usePlannerMounted() ? 'in Plan with Claude' : 'with /training-plan'
  return (
    <>
      {hasReps && (
        <p>
          After a threshold or interval session, Ran shows how many reps were in range, each judged against its own
          step&apos;s range. Reps that could not be set against the run&apos;s laps say not judged; open the session to
          see why.
        </p>
      )}
      {hasCheckpoints && (
        <p>
          A checkpoint&apos;s time is the one Claude records on the plan at the first revision after it is run: usually
          the time between the lap presses that bracket the effort, else the time the athlete reports, at the distance of
          its target. Until then the row says run, no time; revising the plan {revising} records it. A checkpoint run only
          in part need not carry a time, since it was not run at its distance.
        </p>
      )}
      <p>The race&apos;s time is the result Claude records when the plan closes.</p>
    </>
  )
}

/**
 * The sessions the plan turns on, in one table: each interval, tempo and
 * threshold session, time trial, checkpoint and the race, with the pace it
 * asks for, the time it aims at and what was run, a dash where there is
 * none. The goal's pace, which the paces are read against, stands at the
 * card's head. A row opens its session, as This week's does; its button is
 * the title, whose press area covers the row.
 *
 * Each run's laps come from `GET /api/activities/{id}/laps`, the same
 * request the session dialog makes, so the offline snapshot holds them.
 * What a row waits for is said in the row, so the card keeps its height.
 */
export function KeySessions({
  version,
  states,
  runs,
  runsStatus,
  result,
  goalPaceS,
  todayDay,
  onOpenSession,
}: KeySessionsProps) {
  const ids = keyLapsIds(version, states, runs)
  const lapsQueries = useQueries({ queries: ids.map((id) => queries.laps(id)) })
  const byId = new Map<string, LapsResult>(
    ids.map((id, i): [string, LapsResult] => {
      const q = lapsQueries[i]
      if (q === undefined || q.isPending) return [id, { status: 'pending' }]
      if (q.isError) return [id, { status: 'error' }]
      return [id, { status: 'success', laps: q.data.laps }]
    }),
  )
  const rows = keySessionRows(version, states, runs, (id) => byId.get(id) ?? { status: 'pending' }, result, todayDay)
  const checkpoints = new Set(version.checkpoints.map((c) => c.session_id))

  return (
    <Card
      title="Key sessions"
      aside={
        <span className={styles.goalPace}>
          <Icon name="pace" className={styles.goalPaceIcon} />
          Target pace <strong>{paceOfSeconds(goalPaceS)}</strong>
        </span>
      }
      about={<About hasReps={rows.some((r) => r.ranges.length > 0)} hasCheckpoints={checkpoints.size > 0} />}
    >
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Session</th>
            <th scope="col" className={styles.figure}>
              Pace /km
            </th>
            <th scope="col" className={styles.figure}>
              Target
            </th>
            <th scope="col" className={`${styles.figure} ${styles.end}`}>
              Ran
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row
              key={row.key}
              row={row}
              title={row.session?.title ?? `Race, ${raceDistanceLabel(version.goal.distance_m)}`}
              verdict={rowVerdict(row, states.get(row.key))}
              detail={detailWords(row, checkpoints.has(row.key), runsStatus, todayDay)}
              onOpenSession={onOpenSession}
            />
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function Row({
  row,
  title,
  verdict,
  detail,
  onOpenSession,
}: {
  row: KeySessionRow
  title: string
  verdict: Outcome['verdict'] | null
  detail: string | null
  onOpenSession: (id: string) => void
}) {
  const { session, inRange } = row
  return (
    <tr data-key-session={row.key} className={styles.row}>
      <th scope="row" className={styles.cell}>
        <div className={`${styles.name} ${kindSlotClass(row.kind)} ${KIND_MARK.bar}`}>
          {session === null ? (
            <span className={styles.title}>{title}</span>
          ) : (
            <button
              type="button"
              className={`${styles.title} ${styles.open}`}
              data-key-session-id={session.id}
              onClick={() => onOpenSession(session.id)}
            >
              {title}
            </button>
          )}
          <span className={styles.detail}>
            {dayMonthLabel(row.day)}
            {(verdict !== null || detail !== null) && ', '}
            {verdict !== null && (
              <>
                <VerdictGlyph verdict={verdict} className={styles.glyph} />{' '}
                <span className={verdict === 'done' ? styles.hidden : verdict === 'missed' ? styles.missed : undefined}>
                  {verdict}
                  {detail !== null && ', '}
                </span>
              </>
            )}
            {detail !== null && <span>{detail}</span>}
          </span>
        </div>
      </th>
      <td className={`${styles.cell} ${styles.figure}`}>
        {row.ranges.length === 0
          ? NO_VALUE
          : [...new Set(row.ranges.map(paceWords))].map((words) => (
              <span key={words} className={styles.range}>
                {words}{' '}
              </span>
            ))}
      </td>
      <td className={`${styles.cell} ${styles.figure}`}>{row.targetS === null ? NO_VALUE : duration(row.targetS)}</td>
      <td className={`${styles.cell} ${styles.figure} ${styles.end} ${session === null ? '' : styles.chevron}`}>
        {row.ranS !== null ? (
          <span className={styles.ran}>{duration(row.ranS)}</span>
        ) : inRange?.status === 'judged' ? (
          <span className={styles.ran}>
            {inRange.hits} of {inRange.reps}
            <span className={styles.hidden}> {inRange.reps === 1 ? 'rep' : 'reps'} in range</span>
          </span>
        ) : (
          NO_VALUE
        )}
      </td>
    </tr>
  )
}

/** `5:01-5:14`, or one pace where the range is a single one. */
function paceWords({ low_mps, high_mps }: SpeedRange): string {
  const fast = paceFromSpeed(high_mps)
  const slow = paceFromSpeed(low_mps)
  return fast === slow ? fast : `${fast}-${slow}`
}

/**
 * The verdict a row is marked with, the calendar's own: Claude's once the
 * session is judged, else done or missed, and null while it is neither. A
 * recorded time or result says the session was run, whatever its state.
 */
function rowVerdict(row: KeySessionRow, state: SessionState | undefined): Outcome['verdict'] | null {
  if (row.status === 'missed' || row.status === 'partial') return row.status
  if (row.status !== 'ran') return null
  return state?.state === 'judged' && state.outcome.verdict !== 'missed' ? state.outcome.verdict : 'done'
}

/** What follows a row's day and its verdict: how far off it is, how it went, or what the row still waits for. */
function detailWords(
  row: KeySessionRow,
  checkpoint: boolean,
  runsStatus: KeySessionsProps['runsStatus'],
  todayDay: number,
): string | null {
  switch (row.status) {
    case 'upcoming':
      return `in ${dayCount(row.day - todayDay)}`
    case 'today':
      return 'today'
    case 'missed':
      return null
    case 'due':
      if (runsStatus === 'known') return 'no run yet'
      return runsStatus === 'loading' ? 'loading its run' : 'its run could not be loaded'
    case 'partial':
    case 'ran':
      break
  }
  if (row.ranS !== null) return row.targetS === null ? null : marginWords(row.targetS, row.ranS)
  if (row.status === 'ran' && (checkpoint || row.targetS !== null)) return 'run, no time'
  if (row.inRange === null || row.inRange.status === 'judged') return null
  if (runsStatus !== 'known') return runsStatus === 'loading' ? 'loading its run' : 'its run could not be loaded'
  return { loading: 'loading its laps', failed: 'its laps could not be loaded', unjudged: 'reps not judged' }[
    row.inRange.status
  ]
}
