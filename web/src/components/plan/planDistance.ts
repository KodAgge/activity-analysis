import {
  DEFAULT_EASY_MPS,
  RECOVERY_FACTOR,
  STRIDE_GAP_S,
  interleaves,
  stepSpeed,
} from '../../charts/sessionProfileMath'
import type { Session, Week } from './planMath'

/**
 * How far a planned session and a planned week go, worked out from their
 * steps: the mirror of `activity_analysis.plan.distance`, which
 * `distanceContract.json` holds to the same answers. A session with steps
 * goes as far as its steps, counted as the workout profile draws them, the
 * walks between strides included; `docs/reference/plans.md`, "Distances",
 * states the rule and the run it was calibrated against.
 */

type Step = Session['steps'][number]

/** A stride builds up to its top speed and eases off, so it covers this share of what its duration at the top speed would. */
export const STRIDE_MEAN_FACTOR = 0.75

/** A session a run can do: every kind but a rest day and cross-training. */
export function isRunningSession(session: Session): boolean {
  return session.kind !== 'rest' && session.kind !== 'cross_training'
}

/**
 * How many times each step is run: its repeats, except a recovery that
 * `interleaves` with the work step before it, which is run once fewer than
 * that step's repeats, since no recovery follows the last rep.
 */
export function stepCounts(steps: Step[]): number[] {
  const counts = steps.map((s) => s.repeat)
  steps.forEach((step, i) => {
    if (i + 1 < steps.length && interleaves(step, steps[i + 1])) counts[i + 1] = step.repeat - 1
  })
  return counts
}

/**
 * One step's metres run `count` times: its distance, or its duration at the
 * speed the profile draws it at with no plan easy speed, `stepSpeed`. A
 * timed stride covers `STRIDE_MEAN_FACTOR` of that, and a strides step adds
 * the `STRIDE_GAP_S` walks between its strides at recovery speed.
 */
function stepMetres(session: Session, step: Step, count: number): number {
  const distance = step.distance_m ?? null
  const duration = step.duration_s ?? 0
  if (step.role === 'strides') {
    const stride = distance ?? duration * stepSpeed(session, step, null) * STRIDE_MEAN_FACTOR
    const walk = STRIDE_GAP_S * DEFAULT_EASY_MPS * RECOVERY_FACTOR
    return count * stride + Math.max(0, count - 1) * walk
  }
  if (distance !== null) return count * distance
  return count * duration * stepSpeed(session, step, null)
}

/** Each step's metres as run, by `stepCounts`. */
export function stepDistances(session: Session): number[] {
  const counts = stepCounts(session.steps)
  return session.steps.map((step, i) => stepMetres(session, step, counts[i] ?? step.repeat))
}

/** The metres a running session's steps add up to; null without steps or for a session that is not a run. */
export function stepsDistance(session: Session): number | null {
  if (!isRunningSession(session) || session.steps.length === 0) return null
  return stepDistances(session).reduce((a, b) => a + b, 0)
}

/** A session's planned distance: its steps', else the `planned_distance_m` it states, else null. */
export function sessionDistance(session: Session): number | null {
  return stepsDistance(session) ?? session.planned_distance_m ?? null
}

/**
 * A session's planned distance and duration, each its only step's own where
 * the session states none, as a cross-training session of one step may not.
 */
export function sessionLength(session: Session): { distanceM: number | null; durationS: number | null } {
  const [step, ...more] = session.steps
  const only = more.length === 0 && step?.repeat === 1 ? step : undefined
  return {
    distanceM: sessionDistance(session) ?? only?.distance_m ?? null,
    durationS: session.planned_duration_s ?? only?.duration_s ?? null,
  }
}

/**
 * A week's planned running distance: a detailed week's running sessions'
 * summed, an outline week's the `planned_distance_m` it states, else null.
 */
export function weekDistance(week: Week): number | null {
  if (!week.detailed) return week.planned_distance_m ?? null
  return week.sessions
    .filter(isRunningSession)
    .reduce((sum, s) => sum + (sessionDistance(s) ?? 0), 0)
}
