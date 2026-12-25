import { QUALITY_KINDS, RACE_KINDS } from '../../charts/planShapeMath'
import { calendarDayOfDate } from '../../format'
import { alignLaps, lapsRunId, repCounts } from './planActualMath'
import type { Lap } from './planActualMath'
import { calendarWeeks, checkpointSessions, countedRuns, isDone } from './planMath'
import type { ActivitySummary, PlanVersion, RaceResult, Session, SessionState, SpeedRange } from './planMath'
import { sessionMark } from './planProgressMath'

/** A quality session with a pace range for its reps to be held to. */
function hasPacedReps(session: Session): boolean {
  return QUALITY_KINDS.has(session.kind) && workRanges(session).length > 0
}

/** The speed range of each of the session's work steps that sets one, in step order. */
function workRanges(session: Session): SpeedRange[] {
  return session.steps.flatMap((s) => (s.role === 'work' && s.speed != null ? [s.speed] : []))
}

/** The ranges as one, from the slowest to the fastest; none for none. */
function overallRange(ranges: SpeedRange[]): SpeedRange[] {
  if (ranges.length === 0) return []
  return [
    {
      low_mps: Math.min(...ranges.map((r) => r.low_mps)),
      high_mps: Math.max(...ranges.map((r) => r.high_mps)),
    },
  ]
}

/** One run's laps as the card's query has them: still on their way, failed, or in. */
export type LapsResult = { status: 'pending' } | { status: 'error' } | { status: 'success'; laps: Lap[] }

/**
 * How many of a run quality session's work reps ran inside their pace
 * range. `unjudged` when the reps cannot be set against the run's laps,
 * which the session's dialog explains: never a miss, since they were run.
 */
export type RepsInRange =
  | { status: 'judged'; hits: number; reps: number }
  | { status: 'loading' | 'failed' | 'unjudged' }

/** A row of the Key sessions card. */
export interface KeySessionRow {
  /** The session's id, or `race` for a race no session is written for. */
  key: string
  /** Null for the race while its week is not written out. */
  session: Session | null
  kind: Session['kind']
  day: number
  /**
   * The work steps' speed ranges in step order, one each for a session whose
   * reps are judged; a trial or a race has one from its slowest pacing step to
   * its fastest. Empty when it is run to a time or on feel.
   */
  ranges: SpeedRange[]
  /** A checkpoint's target time, or the goal's for the race. */
  targetS: number | null
  /** The time it was run in: Claude's record on a checkpoint, or the goal's result for the race. */
  ranS: number | null
  /** The reps inside their range, for a run quality session that sets one. */
  inRange: RepsInRange | null
  /**
   * `ran`, `partial` or `missed`; `due`: its day has passed and no run is
   * known yet; `today`; `upcoming`.
   */
  status: 'ran' | 'partial' | 'missed' | 'due' | 'today' | 'upcoming'
}

/** The sessions the plan turns on: quality, time trials and races, in date order. */
function keySessions(version: PlanVersion): Session[] {
  const checkpoints = new Set(version.checkpoints.map((c) => c.session_id))
  return calendarWeeks(version, new Map())
    .flatMap((w) => w.days.flatMap((d) => d.sessions))
    .filter((s) => QUALITY_KINDS.has(s.kind) || RACE_KINDS.has(s.kind) || checkpoints.has(s.id))
}

/**
 * The runs whose laps the card needs, each once: the one run of each run
 * quality session that sets a pace, as the session dialog asks for it
 * (`lapsRunId`), so the snapshot, which holds the laps the dialog asks
 * for, holds these too.
 */
export function keyLapsIds(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
  runs: ActivitySummary[],
): string[] {
  const ids = keySessions(version)
    .filter((s) => hasPacedReps(s) && isDone(states.get(s.id)))
    .map((s) => lapsRunId(s, countedRuns(states.get(s.id), runs)))
    .filter((id): id is string => id !== null)
  return [...new Set(ids)]
}

/**
 * The card's rows: every interval, tempo and threshold session, time trial,
 * race and checkpoint written out, in date order, and the race itself while
 * no session is written for it. `laps` answers for each id `keyLapsIds`
 * gave. A rep is judged as the session's dialog judges it (`repCounts`), so
 * the two never disagree.
 */
export function keySessionRows(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
  runs: ActivitySummary[],
  laps: (activityId: string) => LapsResult,
  result: RaceResult | null,
  todayDay: number,
): KeySessionRow[] {
  const recorded = new Map(version.checkpoints.map((c) => [c.session_id, c.result_time_s ?? null]))
  const targets = new Map(checkpointSessions(version).map((c) => [c.sessionId, c.targetS]))
  const raceDay = calendarDayOfDate(version.goal.race_date)
  const isGoalRace = (s: Session) => s.kind === 'race' && calendarDayOfDate(s.date) === raceDay
  const ahead = (day: number) => (day < todayDay ? 'due' : day === todayDay ? 'today' : 'upcoming')

  const rows = keySessions(version).map((session): KeySessionRow => {
    const day = calendarDayOfDate(session.date)
    const goalRace = isGoalRace(session)
    const ranS = recorded.get(session.id) ?? (goalRace ? (result?.time_s ?? null) : null)
    const mark = sessionMark(states.get(session.id))
    return {
      key: session.id,
      session,
      kind: session.kind,
      day,
      ranges: QUALITY_KINDS.has(session.kind) ? workRanges(session) : overallRange(workRanges(session)),
      targetS: targets.get(session.id) ?? (goalRace ? version.goal.target_time_s : null),
      ranS,
      inRange:
        hasPacedReps(session) && isDone(states.get(session.id))
          ? repsInRange(session, countedRuns(states.get(session.id), runs), laps)
          : null,
      status:
        mark === 'missed' && ranS === null
          ? 'missed'
          : mark === 'partial'
            ? 'partial'
            : mark === 'done' || ranS !== null || (goalRace && result !== null)
              ? 'ran'
              : ahead(day),
    }
  })
  if (!rows.some((r) => r.session !== null && isGoalRace(r.session))) {
    rows.push({
      key: 'race',
      session: null,
      kind: 'race',
      day: raceDay,
      ranges: [],
      targetS: version.goal.target_time_s,
      ranS: result?.time_s ?? null,
      inRange: null,
      status: result !== null ? 'ran' : ahead(raceDay),
    })
  }
  return rows
}

function repsInRange(
  session: Session,
  runs: ActivitySummary[],
  laps: (activityId: string) => LapsResult,
): RepsInRange {
  const id = lapsRunId(session, runs)
  if (id === null) return { status: 'unjudged' }
  const result = laps(id)
  if (result.status === 'pending') return { status: 'loading' }
  if (result.status === 'error') return { status: 'failed' }
  const alignment = alignLaps(session, result.laps)
  if (!alignment.lined) return { status: 'unjudged' }
  const { onPace, paced } = repCounts(session, alignment.steps)
  return paced === 0 ? { status: 'unjudged' } : { status: 'judged', hits: onPace, reps: paced }
}
