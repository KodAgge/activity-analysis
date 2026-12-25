import type { components } from '../../api/schema'
import { calendarDayOfDate, paceOfSeconds, paceSecondsPerKm } from '../../format'
import type { Session } from './planMath'

export type CeilingPaces = components['schemas']['CeilingPaces']
type Step = components['schemas']['Step']

/**
 * The pace an easy step's heart rate ceiling is likely to be run at, looked
 * up in what `recompute` stored. Every place that shows it reads this, so
 * the page never says two. An estimate: nothing here is a target, and the
 * verdicts of `planActualMath` never read it.
 */

/** A step's estimate: the pace in seconds a kilometre, or why there is none. */
export type CeilingPace =
  | { paceS: number; long: boolean }
  | { missing: 'loading' | 'failed' | 'few_runs' | 'old_runs' | 'outside' | 'few_long_runs' }

/** The stored paces, or where their request stands. */
export type CeilingPaceSource = CeilingPaces | 'loading' | 'failed'

/** The newest run read may be this old. After four weeks without one, the runs behind the estimate no longer say much. */
export const MAX_AGE_DAYS = 28

/** As `analysis/ceiling_pace.py`'s `LONG_RUN_SECONDS`: a run longer than this has an estimate of its own. */
const LONG_RUN_S = 3600

/** The estimate is within some 20 s/km of the run, so it is shown to 10, rounded to the slower. */
const ROUNDING_S = 10

/**
 * Whether a step is run by a heart rate ceiling alone: the work of an easy
 * or a long run, with a top and no floor to its heart rate and no speed of
 * its own.
 */
export function hasCeilingAlone(session: Session, step: Step): boolean {
  return (
    (session.kind === 'easy' || session.kind === 'long') &&
    step.role === 'work' &&
    step.speed == null &&
    step.heart_rate != null &&
    step.heart_rate.low_bpm == null
  )
}

/**
 * The step's estimate on `todayDay`, or null where a step is not run by a
 * ceiling alone. A ceiling between two whole bpm is read at the lower, the
 * slower one. A step of a session likely to take over an hour is read from
 * the runs that long, since heart rate drifts up during them.
 */
export function ceilingPace(session: Session, step: Step, source: CeilingPaceSource, todayDay: number): CeilingPace | null {
  if (!hasCeilingAlone(session, step)) return null
  if (source === 'loading' || source === 'failed') return { missing: source }
  if (source.newest_run_date === null) return { missing: 'few_runs' }
  if (todayDay - calendarDayOfDate(source.newest_run_date) > MAX_AGE_DAYS) return { missing: 'old_runs' }
  const row = ceilingRow(step, source)
  if (row === undefined) return { missing: 'outside' }
  const long = sessionSeconds(session, source) > LONG_RUN_S
  const speed = long ? row.long_speed_mps : row.speed_mps
  if (speed === null) return { missing: 'few_long_runs' }
  return { paceS: Math.ceil(paceSecondsPerKm(speed) / ROUNDING_S) * ROUNDING_S, long }
}

function ceilingRow(step: Step, paces: CeilingPaces): CeilingPaces['items'][number] | undefined {
  const ceiling = Math.floor(step.heart_rate?.high_bpm ?? 0)
  return paces.items.find((item) => item.ceiling_bpm === ceiling)
}

/**
 * How long the whole session is likely to take: its planned time, else its
 * steps' summed, a distance at the ordinary estimate, the slowest one where
 * the steps' ceilings differ.
 */
function sessionSeconds(session: Session, paces: CeilingPaces): number {
  if (session.planned_duration_s != null) return session.planned_duration_s
  const speeds = session.steps
    .filter((s) => hasCeilingAlone(session, s))
    .flatMap((s) => ceilingRow(s, paces)?.speed_mps ?? [])
  const speed = Math.min(...speeds)
  return session.steps.reduce((sum, s) => sum + s.repeat * (s.duration_s ?? (s.distance_m ?? 0) / speed), 0)
}

/** The estimate of the first of the session's steps run by a ceiling alone, or null for a session without one. */
export function sessionCeilingPace(session: Session, source: CeilingPaceSource, todayDay: number): CeilingPace | null {
  const step = session.steps.find((s) => hasCeilingAlone(session, s))
  return step === undefined ? null : ceilingPace(session, step, source, todayDay)
}

/** `about 6:40/km`, or null without an estimate. */
export function ceilingPaceText(estimate: CeilingPace | null): string | null {
  return estimate === null || 'missing' in estimate ? null : `about ${paceOfSeconds(estimate.paceS)}`
}
