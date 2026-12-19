import { alignLaps, judgeStep, lapsRunId, repCounts } from './planActualMath'
import type { Alignment, Lap, PaceVerdict } from './planActualMath'
import { calendarDayOfDate } from '../../format'
import { calendarWeeks, countedRuns, isDone } from './planMath'
import type { ActivitySummary, PlanVersion, Session, SessionState, SpeedRange } from './planMath'

/**
 * The kinds whose work is the plan's quality: the reps the hit rate
 * judges. Strides are their own role inside an easy run and never work,
 * and a time trial or a race is run to a time, not a pace range.
 */
export const QUALITY_KINDS: ReadonlySet<Session['kind']> = new Set(['intervals', 'tempo', 'threshold'])

/** Whether a session is quality with at least one work step to judge. */
export function isQualitySession(session: Session): boolean {
  return QUALITY_KINDS.has(session.kind) && session.steps.some((s) => s.role === 'work')
}

/** Whether a session's work sets a pace range for any rep to be held to. */
function pacedWork(session: Session): boolean {
  return session.steps.some((s) => s.role === 'work' && s.speed != null)
}

/** One run's laps as the card's query has them: still on their way, failed, or in. */
export type LapsResult = { status: 'pending' } | { status: 'error' } | { status: 'success'; laps: Lap[] }

/** One rep of a work step with a pace range: its measured speed and its verdict, as the dialog judges it. */
export interface RepMark {
  rep: number
  speedMps: number | null
  /** Null when the rep's laps have no distance or time. */
  verdict: PaceVerdict | null
  /** Whole seconds per kilometre outside the range, 0 inside. */
  gapS: number
}

/** A work step with a pace range, and its reps in the order run. */
export interface StepMarks {
  stepIndex: number
  speed: SpeedRange
  reps: RepMark[]
}

/**
 * Why a run quality session's reps were not judged. Never a miss: the
 * reps were run, they only could not be set against their range.
 *
 * - `no-pace`: no work step sets a pace range.
 * - `several-runs`: the session counts more than one run, compared as a whole.
 * - `no-run`: Claude's verdict names a run the loaded runs do not hold.
 * - `laps-failed`: the run's laps could not be loaded.
 * - `unmeasured`: the reps' laps have no distance or time to take a pace from.
 * - the alignment's own reasons (`planActualMath.alignLaps`).
 */
export type UnjudgedReason =
  | 'no-pace'
  | 'several-runs'
  | 'no-run'
  | 'laps-failed'
  | 'unmeasured'
  | Extract<Alignment, { lined: false }>['reason']

export type QualitySession =
  | { session: Session; status: 'judged'; hits: number; reps: number; steps: StepMarks[] }
  | { session: Session; status: 'loading' }
  | { session: Session; status: 'unjudged'; reason: UnjudgedReason }

/** One plan week with a run quality session: its reps in range out of those judged. */
export interface QualityWeek {
  /** The calendar's week number, 1 for the plan's first week. */
  number: number
  /** The week's Monday, a calendar day. */
  startDay: number
  phase: string
  sessions: QualitySession[]
  /** Summed over the judged sessions. */
  hits: number
  reps: number
  /** A session's laps are still on their way, so the counts may yet grow. */
  loading: boolean
}

/** A run quality session, with the run its laps are asked for, or null when none can be. */
interface Candidate {
  session: Session
  runs: ActivitySummary[]
  lapsId: string | null
}

/**
 * Every quality session that was run, in date order with the plan week
 * it falls in: run in any form (`planMath.isDone`), Claude's partial
 * included, since its reps were still run. A missed session has no reps
 * to judge and is the session counts' business.
 */
function candidates(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
  runs: ActivitySummary[],
): { number: number; startDay: number; phase: string; sessions: Candidate[] }[] {
  return calendarWeeks(version, new Map())
    .map((w) => ({
      number: w.number,
      startDay: calendarDayOfDate(w.week.start_date),
      phase: w.week.phase,
      sessions: w.days
        .flatMap((d) => d.sessions)
        .filter((s) => isQualitySession(s) && isDone(states.get(s.id)))
        .map((session) => {
          const counted = countedRuns(states.get(session.id), runs)
          const lapsId = pacedWork(session) ? lapsRunId(session, counted) : null
          return { session, runs: counted, lapsId }
        }),
    }))
    .filter((w) => w.sessions.length > 0)
}

/**
 * The runs whose laps the card needs, each once: the one run of each run
 * quality session that sets a pace, as the session dialog asks for it
 * (`lapsRunId`), so the phone's snapshot, which holds the laps the dialog
 * asks for, holds these too.
 */
export function qualityLapsIds(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
  runs: ActivitySummary[],
): string[] {
  const ids = candidates(version, states, runs)
    .flatMap((w) => w.sessions.map((s) => s.lapsId))
    .filter((id): id is string => id !== null)
  return [...new Set(ids)]
}

/**
 * One run quality session against its plan: its run's laps lined up
 * against its steps (`alignLaps`) and each work rep with a pace range
 * held to it as the session dialog holds it (`judgeStep`, `repCounts`),
 * so the card and the dialog never disagree on a rep.
 */
function judge(c: Candidate, laps: (activityId: string) => LapsResult): QualitySession {
  const { session } = c
  if (!pacedWork(session)) return { session, status: 'unjudged', reason: 'no-pace' }
  if (c.runs.length > 1) return { session, status: 'unjudged', reason: 'several-runs' }
  if (c.lapsId === null) return { session, status: 'unjudged', reason: 'no-run' }
  const result = laps(c.lapsId)
  if (result.status === 'pending') return { session, status: 'loading' }
  if (result.status === 'error') return { session, status: 'unjudged', reason: 'laps-failed' }
  const alignment = alignLaps(session, result.laps)
  if (!alignment.lined) return { session, status: 'unjudged', reason: alignment.reason }

  const counts = repCounts(session, alignment.steps)
  if (counts.paced === 0) return { session, status: 'unjudged', reason: 'unmeasured' }
  const byStep = new Map<number, StepMarks>()
  for (const actual of alignment.steps) {
    const step = session.steps[actual.stepIndex]
    if (actual.role !== 'work' || step === undefined || step.speed == null) continue
    const judged = judgeStep(step, actual.laps)
    const marks = byStep.get(actual.stepIndex) ?? { stepIndex: actual.stepIndex, speed: step.speed, reps: [] }
    marks.reps.push({
      rep: actual.rep,
      speedMps: judged.speedMps,
      verdict: judged.pace?.verdict ?? null,
      gapS: judged.pace?.gapS ?? 0,
    })
    byStep.set(actual.stepIndex, marks)
  }
  return { session, status: 'judged', hits: counts.onPace, reps: counts.paced, steps: [...byStep.values()] }
}

/**
 * The quality-session hit rate, week by week: every plan week holding a
 * run interval, tempo or threshold session, in date order, with how many
 * of its judged work reps ran inside their target pace range. A session
 * whose reps cannot be set against the laps is not judged and adds
 * nothing to either count, so it never reads as a miss.
 *
 * `laps` answers for each id `qualityLapsIds` gave.
 */
export function qualityWeeks(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
  runs: ActivitySummary[],
  laps: (activityId: string) => LapsResult,
): QualityWeek[] {
  return candidates(version, states, runs).map((w) => {
    const sessions = w.sessions.map((c) => judge(c, laps))
    let hits = 0
    let reps = 0
    for (const s of sessions) {
      if (s.status !== 'judged') continue
      hits += s.hits
      reps += s.reps
    }
    return { ...w, sessions, hits, reps, loading: sessions.some((s) => s.status === 'loading') }
  })
}

/** `7 of 10 reps in range`, `1 of 1 rep in range`: a count, as the plan's progress is said. */
export function repsInRangeWords(hits: number, reps: number): string {
  return `${String(hits)} of ${String(reps)} ${reps === 1 ? 'rep' : 'reps'} in range`
}

/** Why a session was not judged, as a short sentence after `Not judged:`. */
export function unjudgedWords(reason: UnjudgedReason): string {
  switch (reason) {
    case 'no-pace':
      return 'no pace range to hold the reps to'
    case 'several-runs':
      return 'run as several activities, compared as a whole'
    case 'no-run':
      return 'its run is not among the loaded runs'
    case 'laps-failed':
      return "the run's laps could not be loaded"
    case 'unmeasured':
      return "the reps' laps have no distance or time"
    case 'no-laps':
      return 'the run has no laps'
    case 'nothing-to-line-up':
      return 'no reps to line the laps up against'
    case 'no-fit':
      return 'its laps do not line up with the planned reps'
    case 'unmarked-change':
      return 'no lap was pressed between the planned steps'
    case 'ambiguous':
      return 'its laps fit the planned reps in more than one way'
  }
}
