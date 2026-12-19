import type { RunEffort } from '../../api/efforts'
import { calendarDayOfDate, calendarDayOfLocalDate, localCalendarDay } from '../../format'
import type { ActivitySummary, PlanDetail, PlanVersion, Session } from './planMath'

/**
 * Which runs the Plan view asks the athlete to rate, and what each was
 * planned at: pure, so the rules are tested on synthetic plans.
 */

/** How many days back, today included, a run still without an effort is listed, however long ago the last revision was. */
export const UNRATED_DAYS = 28

/** The goal's newest version, the last revision, whatever its status, since every version followed a check-in. */
export interface Revision {
  /**
   * The last day it was written from: its `data_through`, the newest run's
   * local date in the context it was proposed from, else the local day it
   * was written on. Every run after it is one the next revision will ask
   * about, which is the check-in's "since the last revision".
   */
  day: number
}

/** The goal's last revision, or null for a goal with no versions. */
export function lastRevision(detail: PlanDetail): Revision | null {
  const newest = detail.versions.reduce<PlanDetail['versions'][number] | null>(
    (best, v) => (best === null || v.number > best.number ? v : best),
    null,
  )
  if (newest === null) return null
  const { data_through: through, created_at: created } = newest.plan.provenance
  return {
    day: through === null || through === undefined ? calendarDayOfLocalDate(new Date(created)) : calendarDayOfDate(through),
  }
}

/** The first local day `runsToRate` can list a run from: the day after the revision, or `UNRATED_DAYS` back when that is earlier. */
export function firstDayToRate(revision: Revision, todayDay: number): number {
  return Math.min(revision.day + 1, todayDay - UNRATED_DAYS + 1)
}

/** One run the card asks about, with the plan's session on its day when it has one. */
export interface RunToRate {
  run: ActivitySummary
  /** The run's local calendar day. */
  day: number
  /** The version's first session on that day, or null for a run on a day it planned nothing. */
  session: Session | null
  /** That session's planned effort out of 10, such as `7-8/10`, or null when it states none. */
  planned: string | null
}

/**
 * The runs from `firstDayToRate` through `todayDay`, oldest first, each
 * with the session `version` planned on its day, of the runs with no
 * effort: the ones since the revision, and each earlier one. So a run
 * skipped at an earlier check-in is listed until it is rated or
 * `UNRATED_DAYS` have passed, and a run leaves the list once it has an
 * effort, whether set here or on its own page, and returns if that effort
 * is removed. Runs only: the caller asks for `sport=running`, so a run
 * counted as a walk is not here.
 */
export function runsToRate(
  runs: readonly ActivitySummary[],
  version: PlanVersion,
  efforts: ReadonlyMap<string, RunEffort>,
  revision: Revision,
  todayDay: number,
): RunToRate[] {
  const sessions = new Map<number, Session>()
  for (const week of version.weeks) {
    for (const session of week.sessions) {
      const day = calendarDayOfDate(session.date)
      if (!sessions.has(day)) sessions.set(day, session)
    }
  }
  const first = firstDayToRate(revision, todayDay)
  return runs
    .map((run) => ({ run, day: localCalendarDay(run.start_time_utc, run.utc_offset_s) }))
    .filter(({ run, day }) => day >= first && day <= todayDay && !efforts.has(run.activity_id))
    .sort((a, b) => a.day - b.day || a.run.start_time_utc.localeCompare(b.run.start_time_utc))
    .map(({ run, day }) => {
      const session = sessions.get(day) ?? null
      return { run, day, session, planned: session === null ? null : plannedEffort(session) }
    })
}

/** `7/10` or `7-8/10`, with any spaces around the dash or the slash. */
const OUT_OF_TEN = /\b(10|[1-9])(?:\s*[-–]\s*(10|[1-9]))?\s*\/\s*10\b/

/**
 * The effort out of 10 the session was planned at, as the skill writes it
 * into a work step's note, such as `7-8/10`: the first work step's that
 * states one, else the first step's that does, else the description's.
 * Work steps first because a quality session's warm-up states its own, lower
 * effort. Null when none states one.
 */
export function plannedEffort(session: Session): string | null {
  const work = session.steps.filter((s) => s.role === 'work')
  const rest = session.steps.filter((s) => s.role !== 'work')
  for (const text of [...work, ...rest].map((s) => s.note ?? '').concat(session.description)) {
    const match = OUT_OF_TEN.exec(text)
    if (match !== null) {
      const [, low, high] = match
      return high === undefined ? `${String(low)}/10` : `${String(low)}-${high}/10`
    }
  }
  return null
}
