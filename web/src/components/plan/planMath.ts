import type { components } from '../../api/schema'
import { DEFAULT_SPORT } from '../../api/activitySearch'
import {
  NO_VALUE,
  calendarDayOfDate,
  calendarDayOfLocalDate,
  dateOfCalendarDay,
  distance,
  duration,
  heartRate,
  localCalendarDay,
  paceFromSpeed,
  sportLabel,
  stepAmount,
} from '../../format'
import { SMOOTHING_WINDOW_DAYS } from '../../charts/progressionMath'
import { planEasySpeed, planProfileScale } from '../../charts/sessionProfileMath'
import type { SessionProfileOptions } from '../../charts/sessionProfileMath'
import { isRunningSession, sessionDistance, weekDistance } from './planDistance'
import { exceptionsFor, sessionExceptions } from './planRules'
import type { RuleException } from './planRules'

/**
 * The pure logic behind the Plan view, kept apart from its components for
 * the reason `volumeBarsMath.ts` is: it is testable without rendering, and
 * a file mixing components with plain functions cannot be Fast-Refreshed.
 *
 * Session and week dates are the athlete's local calendar dates, so every
 * comparison with a run goes through the day number `localCalendarDay`
 * produces, never through a `Date` and the machine's timezone.
 */

type Schemas = components['schemas']
export type PlanSummary = Schemas['PlanSummary']
export type PlanDetail = Schemas['PlanDetail']
export type PlanVersion = Schemas['PlanVersion']
export type Session = Schemas['Session']
export type Week = Schemas['Week']
export type Outcome = Schemas['Outcome']
export type SpeedRange = Schemas['SpeedRange']
export type PlanVersionEntry = Schemas['PlanVersionEntry']
export type ChangeEntry = Schemas['ChangeEntry']
export type PredictionHistoryPoint = Schemas['PredictionHistoryPoint']
export type RaceResult = Schemas['RaceResult']
export type ActivitySummary = Schemas['ActivitySummary']

/**
 * The goal `/plan` opens on: the active goal, the plan being trained to,
 * even while another goal's proposal waits for a decision; else the first
 * goal with a pending version, so a first plan is seen before it is
 * accepted; else the newest, which is first because `/api/plans` is newest
 * first. The phone page (`snapshot.py`'s `displayed_goal`) holds the same
 * goal, and `displayedGoalContract.json` holds both to the same cases.
 */
export function displayedGoal(plans: PlanSummary[]): PlanSummary | null {
  return (
    plans.find((p) => p.status === 'active') ??
    plans.find((p) => p.pending_version !== null) ??
    plans[0] ??
    null
  )
}

/** The accepted version and the one awaiting a decision, either may be absent. */
export function currentAndPending(detail: PlanDetail): {
  accepted: PlanVersion | null
  pending: PlanVersion | null
} {
  const accepted = detail.versions.find((v) => v.status === 'accepted')
  const pending = detail.versions.find((v) => v.status === 'proposed')
  return { accepted: accepted?.plan ?? null, pending: pending?.plan ?? null }
}

/**
 * The version the page shows: the one `?version=N` names when the goal has
 * it, else the pending one, since a proposal is what awaits a decision,
 * else the accepted one, else the newest. A number no version has falls
 * back rather than failing, because a link to a version is still a link
 * to its goal.
 */
export function shownVersion(detail: PlanDetail, requested: number | undefined): PlanVersionEntry | null {
  const versions = detail.versions
  return (
    versions.find((v) => v.number === requested) ??
    versions.find((v) => v.status === 'proposed') ??
    versions.find((v) => v.status === 'accepted') ??
    versions.reduce<PlanVersionEntry | null>((newest, v) => (newest === null || v.number > newest.number ? v : newest), null)
  )
}

/**
 * A change summary with goal changes first and the rest in Claude's order:
 * a new target or race date changes what every other entry is for.
 */
export function goalChangesFirst(changes: ChangeEntry[]): ChangeEntry[] {
  return [...changes.filter((c) => c.goal_change), ...changes.filter((c) => !c.goal_change)]
}

/**
 * What the calendar and the weekly distance chart say while the runs are
 * on their way: neither may draw a day or a week as empty until they are
 * in.
 */
export const RUNS_LOADING = 'Loading the runs done on these days.'

/** Data older than this many days is flagged in the provenance line. */
export const STALE_AFTER_DAYS = 7

/**
 * Whole days from the newest run a version was written from to today, or
 * null for a version written before any run was stored.
 */
export function dataAgeDays(dataThrough: string | null, today: Date): number | null {
  if (dataThrough === null) return null
  return calendarDayOfLocalDate(today) - calendarDayOfDate(dataThrough)
}

/**
 * The active goal that accepting `goalId`'s proposal would archive, or
 * null. Only a goal that was never accepted replaces another: a revision
 * of the active goal archives nothing, and the store keeps one active goal.
 */
export function archivedByAccepting(plans: PlanSummary[], goalId: string): string | null {
  const goal = plans.find((p) => p.goal_id === goalId)
  if (goal === undefined || goal.accepted_version !== null) return null
  return plans.find((p) => p.status === 'active' && p.goal_id !== goalId)?.goal_id ?? null
}

/** Deep equality that ignores object key order, for JSON-shaped values. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameValue(x, b[i]))
  }
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  const rb = b as Record<string, unknown>
  return ka.every((k) => k in rb && sameValue((a as Record<string, unknown>)[k], rb[k]))
}

function sessionsById(version: PlanVersion): Map<string, Session> {
  return new Map(version.weeks.flatMap((w) => w.sessions).map((s) => [s.id, s]))
}

/**
 * Ids of sessions a proposal changes: edited ones, added ones and removed
 * ones. The training rules a session names are no part of the training, so a
 * change of those alone is none. Empty without an accepted version, since a
 * first proposal has nothing to differ from.
 */
export function changedSessionIds(accepted: PlanVersion | null, pending: PlanVersion): Set<string> {
  const changed = new Set<string>()
  if (accepted === null) return changed
  const before = sessionsById(accepted)
  const after = sessionsById(pending)
  for (const [id, s] of after) {
    const old = before.get(id)
    if (old === undefined || !sameValue({ ...old, rules: [] }, { ...s, rules: [] })) changed.add(id)
  }
  for (const id of before.keys()) if (!after.has(id)) changed.add(id)
  return changed
}

/** The sport a walk is served as, a run `recompute` counted as a walk included. */
const WALKING = 'walking'

/**
 * The activities of a plan's span split into its runs and everything else,
 * the gym, a ride or tennis. Only the runs count toward a session, a week's
 * distance or its load; the rest are drawn small on their day so the
 * calendar shows what else was done. Walks are left out of both, as the
 * athlete asked.
 */
export function splitRuns(activities: ActivitySummary[]): { runs: ActivitySummary[]; others: ActivitySummary[] } {
  const runs: ActivitySummary[] = []
  const others: ActivitySummary[] = []
  for (const a of activities) {
    if (a.sport === WALKING) continue
    ;(a.sport === DEFAULT_SPORT ? runs : others).push(a)
  }
  return { runs, others }
}

/** Which of the calendar's two other-sport colours an activity takes. */
export type OtherSportKind = 'cardio' | 'strength'

/** The gym, Garmin's strength training, else cardio: a ride, tennis, a walk or anything else. */
export function otherSportKind(activity: ActivitySummary): OtherSportKind {
  return activity.sub_sport === 'strength_training' ? 'strength' : 'cardio'
}

/**
 * An other-sport card's name: the sub-sport where the device names one,
 * `Strength training`, `Indoor cycling` or `Padel`, else the sport. A
 * sub-sport fitdecode could not name arrives as its raw number and names
 * nothing. A walk `recompute` counted from a run keeps its sport,
 * `Walking`, since its recorded sub-sport, a treadmill for one, describes
 * the run.
 */
export function otherSportName(activity: ActivitySummary): string {
  const sub = activity.sub_sport
  const named = sub !== null && sub !== '' && sub !== 'generic' && !/^\d+$/.test(sub) && activity.recorded_sport === activity.sport
  return sportLabel(named ? sub : activity.sport)
}

/**
 * The one or two numbers an other-sport card states. Cardio: its distance,
 * else its time, as an indoor ride records no distance, then its average
 * heart rate. The gym: its time and its average heart rate, since the
 * store keeps no sets or weight. The time is the device's timer, else the
 * elapsed time; a figure the activity did not record is left out.
 */
export function otherSportFigures(activity: ActivitySummary): string[] {
  const seconds = activity.timer_time_s ?? activity.elapsed_time_s
  const time = seconds === null ? null : duration(seconds)
  const metres = activity.distance_m
  const far = otherSportKind(activity) === 'cardio' && metres !== null && metres > 0 ? distance(metres, 1) : null
  const hr = activity.avg_hr_bpm === null ? null : heartRate(activity.avg_hr_bpm)
  const figures = [far ?? time, hr ?? (far === null ? null : time)]
  return figures.filter((f): f is string => f !== null)
}

/**
 * Runs filed under the athlete's local calendar day, each day's runs in
 * start order. A day can hold several, and an unplanned run on a rest day
 * still shows.
 */
export function runsByLocalDay(runs: ActivitySummary[]): Map<number, ActivitySummary[]> {
  const sorted = [...runs].sort((a, b) => Date.parse(a.start_time_utc) - Date.parse(b.start_time_utc))
  const byDay = new Map<number, ActivitySummary[]>()
  for (const r of sorted) {
    const day = localCalendarDay(r.start_time_utc, r.utc_offset_s)
    const list = byDay.get(day)
    if (list === undefined) byDay.set(day, [r])
    else list.push(r)
  }
  return byDay
}

/** A version's outcomes keyed by the session they judge. */
export function outcomeBySession(version: PlanVersion): Map<string, Outcome> {
  return new Map(version.outcomes.map((o) => [o.session_id, o]))
}

/**
 * The days a plan covers, from its first week's Monday through its last
 * week's Sunday, which may lie after the race. Every total, of what was
 * planned and of what was run, covers these days. Null with no weeks.
 */
export function planBounds(version: PlanVersion): { firstDay: number; lastDay: number } | null {
  if (version.weeks.length === 0) return null
  const starts = version.weeks.map((w) => calendarDayOfDate(w.start_date))
  return { firstDay: Math.min(...starts), lastDay: Math.max(...starts) + 6 }
}

/**
 * Planned against run distance per plan week, in date order as the
 * calendar numbers them. `runM` is null for a week
 * that starts after today: zero would read as a missed week rather than
 * one that has not happened.
 */
export function weeklyDistance(
  version: PlanVersion,
  runsByDay: Map<number, ActivitySummary[]>,
  today: Date,
): { startDate: string; plannedM: number; runM: number | null }[] {
  const todayDay = calendarDayOfLocalDate(today)
  const weeks = [...version.weeks].sort((a, b) => calendarDayOfDate(a.start_date) - calendarDayOfDate(b.start_date))
  return weeks.map((w) => {
    const start = calendarDayOfDate(w.start_date)
    let runM: number | null = null
    if (start <= todayDay) {
      runM = 0
      for (let d = start; d < start + 7; d++) {
        for (const r of runsByDay.get(d) ?? []) runM += r.distance_m ?? 0
      }
    }
    return { startDate: w.start_date, plannedM: weekDistance(w) ?? 0, runM }
  })
}

/** A planned session with the phase of the week that lists it, as the session detail states it. */
export interface SessionEntry {
  session: Session
  phase: string
  /**
   * The plan's easy speed and profile scale, so the session's workout
   * profile is drawn on the scale every session of the plan shares. A
   * session's own scale without it.
   */
  profile?: SessionProfileOptions
  /** The week's exceptions to the training rules this session follows. */
  exceptions?: RuleException[]
}

/** One plan's basis for drawing its sessions' profiles: see `SessionEntry.profile`. */
export function profileBasis(version: PlanVersion): SessionProfileOptions {
  return { easyMps: planEasySpeed(version), scale: planProfileScale(version) }
}

/**
 * Every session of the version in date order, each with its week's phase:
 * the print appendix's order, and where the detail looks a session up.
 * Sessions on one day keep the order the file lists them in.
 */
export function sessionEntries(version: PlanVersion): SessionEntry[] {
  const profile = profileBasis(version)
  const entries = version.weeks.flatMap((w) => {
    const week = exceptionsFor(version, w.start_date)
    return w.sessions.map((session) => ({
      session,
      phase: w.phase,
      profile,
      exceptions: sessionExceptions(session, week),
    }))
  })
  return entries
    .map((entry, i) => ({ entry, i, day: calendarDayOfDate(entry.session.date) }))
    .sort((a, b) => a.day - b.day || a.i - b.i)
    .map(({ entry }) => entry)
}

/** The session the version has under `id`, or null for an id it has none for. */
export function sessionEntry(version: PlanVersion, id: string | undefined): SessionEntry | null {
  if (id === undefined) return null
  return sessionEntries(version).find((e) => e.session.id === id) ?? null
}

/** A plan week with its sessions written out, in date order. */
export interface WeekEntry {
  week: Week
  sessions: SessionEntry[]
  /** The training rules the week breaks on purpose, each with its reason. */
  exceptions?: RuleException[]
}

/**
 * The week the athlete takes out of the plan on a Sunday: the first week
 * that starts after today, so on a Sunday the one starting the next day.
 * Null when that week is an outline, or when no week starts after today,
 * since either would print an empty page.
 *
 * Its sessions are those dated inside its seven days, placed by their own
 * date as `calendarWeeks` places them, whichever week the file lists them
 * under.
 */
export function nextWeek(version: PlanVersion, today: Date): WeekEntry | null {
  const todayDay = calendarDayOfLocalDate(today)
  const week = [...version.weeks]
    .sort((a, b) => calendarDayOfDate(a.start_date) - calendarDayOfDate(b.start_date))
    .find((w) => calendarDayOfDate(w.start_date) > todayDay)
  if (week === undefined || !week.detailed) return null
  const start = calendarDayOfDate(week.start_date)
  const sessions = sessionEntries(version).filter((e) => {
    const day = calendarDayOfDate(e.session.date)
    return day >= start && day < start + 7
  })
  return sessions.length === 0
    ? null
    : { week, sessions, exceptions: exceptionsFor(version, week.start_date) }
}

/**
 * The first session dated today or later that is not a rest day and that
 * `states` does not count as done: once today's session has a run, the
 * next one is the session after it. Without `states`, every session today
 * or later is still to come.
 */
export function nextSession(
  version: PlanVersion,
  today: Date,
  states: Map<string, SessionState> = new Map(),
): Session | null {
  const todayDay = calendarDayOfLocalDate(today)
  const upcoming = version.weeks
    .flatMap((w) => w.sessions)
    .filter((s) => s.kind !== 'rest' && calendarDayOfDate(s.date) >= todayDay)
    .filter((s) => !isDone(states.get(s.id)))
    .sort((a, b) => calendarDayOfDate(a.date) - calendarDayOfDate(b.date))
  return upcoming[0] ?? null
}

/**
 * Where a session stands against what was run, as the calendar, the header's
 * counts, the next session and the detail draw it.
 *
 * - `judged`: Claude has recorded an outcome, whichever verdict, and that
 *   verdict is what stands.
 * - `ran`: a running session with no outcome yet, with a run on its local
 *   day or one moved to it from the day before or after. It counts as
 *   done at once, since Claude judges a session only at the next revision
 *   and a run done today would otherwise read as nothing done for up to a
 *   week. `runs` are every run on that day, else the one run that did the
 *   session a day early or late (`movedRuns`).
 * - `missed`: a running session with no outcome, whose day has ended
 *   with no run on it or moved to it, while a later day has one. The later
 *   run is the evidence the runs of that day are in: without it the day
 *   may simply not be ingested yet, as on the phone's snapshot, whose runs
 *   stay as they were written while its today moves on.
 * - `upcoming`: everything else: a session today or later with no run yet,
 *   a rest day or cross-training with no outcome, and a past session while
 *   the runs are not known.
 */
export type SessionState =
  | { state: 'judged'; outcome: Outcome }
  | { state: 'ran'; runs: ActivitySummary[] }
  | { state: 'missed' }
  | { state: 'upcoming' }

/**
 * Every session's state, by id. `runsByDay` is null while the runs are
 * loading or failed: nothing then reads as run or missed, since a plan
 * drawn without its runs would otherwise read as every past session missed.
 */
export function sessionStates(
  version: PlanVersion,
  runsByDay: Map<number, ActivitySummary[]> | null,
  today: Date,
): Map<string, SessionState> {
  const todayDay = calendarDayOfLocalDate(today)
  const outcomes = outcomeBySession(version)
  const lastRunDay = runsByDay === null || runsByDay.size === 0 ? null : Math.max(...runsByDay.keys())
  const moved = runsByDay === null ? new Map<string, ActivitySummary>() : movedRuns(version, runsByDay)
  const states = new Map<string, SessionState>()
  for (const s of version.weeks.flatMap((w) => w.sessions)) {
    states.set(s.id, sessionState(s, outcomes.get(s.id), runsByDay, moved.get(s.id), todayDay, lastRunDay))
  }
  return states
}

function sessionState(
  session: Session,
  outcome: Outcome | undefined,
  runsByDay: Map<number, ActivitySummary[]> | null,
  moved: ActivitySummary | undefined,
  todayDay: number,
  lastRunDay: number | null,
): SessionState {
  if (outcome !== undefined) return { state: 'judged', outcome }
  if (runsByDay === null || !isRunningSession(session)) return { state: 'upcoming' }
  const day = calendarDayOfDate(session.date)
  const runs = runsByDay.get(day) ?? []
  if (runs.length > 0) return { state: 'ran', runs }
  if (moved !== undefined) return { state: 'ran', runs: [moved] }
  return day < todayDay && lastRunDay !== null && lastRunDay > day ? { state: 'missed' } : { state: 'upcoming' }
}

/**
 * How far a run may be from a session's planned length, as a fraction,
 * and still be that session run a day early or late: within 25% of its
 * planned time, else of its planned distance.
 *
 * Measured on the real store on 2026-11-27: the five runs that did a
 * session of the 5 km plan, four on its day and one a day late, moved
 * 2% under to 11% over the session's planned time. 25% holds them with
 * room and still tells a long run from an easy one: the plan's easy runs
 * are 34% to 42% shorter than its long runs.
 */
export const MOVED_TOLERANCE = 0.25

/** How far `actual` is from `planned`, as a fraction of `planned`; null without both. */
function lengthMiss(planned: number | null | undefined, actual: number | null | undefined): number | null {
  if (planned === null || planned === undefined || planned <= 0) return null
  if (actual === null || actual === undefined) return null
  return Math.abs(actual / planned - 1)
}

/**
 * How far a run is from a session's planned time, else its planned distance;
 * null with neither. The time is `session_time_s`, which counts a rest stood
 * with the watch recording, as the planned time does.
 */
function sessionMiss(session: Session, run: ActivitySummary): number | null {
  if (session.planned_duration_s !== null && session.planned_duration_s !== undefined) {
    return lengthMiss(session.planned_duration_s, run.session_time_s)
  }
  return lengthMiss(sessionDistance(session), run.distance_m)
}

/**
 * The run each session did a day early or late, by session id: the
 * sessions running ones with no outcome and no run on their own day, the
 * runs on the day before or after one, on a day with no running session
 * of its own and named by no outcome, within `MOVED_TOLERANCE` of the
 * session's planned length (`sessionMiss`). A run after its session
 * first, so a session run late is not taken by the next one, then the
 * nearest length, then the earlier session, then the earlier run, each
 * session taking one run and each run doing one session.
 *
 * `snapshot.counted_runs` in Python mirrors it, and
 * `countedRunsContract.json` holds both to the same answers.
 */
function movedRuns(version: PlanVersion, runsByDay: Map<number, ActivitySummary[]>): Map<string, ActivitySummary> {
  const sessions = version.weeks.flatMap((w) => w.sessions)
  const outcomes = outcomeBySession(version)
  const named = new Set(version.outcomes.flatMap((o) => o.activity_ids))
  const sessionDays = new Set(sessions.filter(isRunningSession).map((s) => calendarDayOfDate(s.date)))
  const pairs: { session: Session; day: number; run: ActivitySummary; late: boolean; miss: number }[] = []
  for (const session of sessions) {
    const day = calendarDayOfDate(session.date)
    if (!isRunningSession(session) || outcomes.has(session.id) || (runsByDay.get(day) ?? []).length > 0) continue
    for (const runDay of [day - 1, day + 1]) {
      if (sessionDays.has(runDay)) continue
      for (const run of runsByDay.get(runDay) ?? []) {
        const miss = sessionMiss(session, run)
        if (named.has(run.activity_id) || miss === null || miss > MOVED_TOLERANCE) continue
        pairs.push({ session, day, run, late: runDay > day, miss })
      }
    }
  }
  pairs.sort(
    (a, b) =>
      Number(b.late) - Number(a.late) ||
      a.miss - b.miss ||
      a.day - b.day ||
      Date.parse(a.run.start_time_utc) - Date.parse(b.run.start_time_utc),
  )
  const moved = new Map<string, ActivitySummary>()
  const taken = new Set<string>()
  for (const { session, run } of pairs) {
    if (moved.has(session.id) || taken.has(run.activity_id)) continue
    moved.set(session.id, run)
    taken.add(run.activity_id)
  }
  return moved
}

/** Run in some form: a run on its day or moved to it, or any verdict of Claude's but `missed`. */
export function isDone(state: SessionState | undefined): boolean {
  if (state === undefined) return false
  if (state.state === 'ran') return true
  return state.state === 'judged' && state.outcome.verdict !== 'missed'
}

/** Not run: a past day with no run, or Claude's `missed`. */
export function isMissed(state: SessionState | undefined): boolean {
  if (state === undefined) return false
  if (state.state === 'missed') return true
  return state.state === 'judged' && state.outcome.verdict === 'missed'
}

/** The verdict a session is marked with: Claude's, else done or missed by its runs, null while it is still to come. */
export function stateVerdict(state: SessionState | undefined): Outcome['verdict'] | null {
  if (state?.state === 'judged') return state.outcome.verdict
  if (isDone(state)) return 'done'
  return isMissed(state) ? 'missed' : null
}

/**
 * The runs a done session counts, for the calendar to fold into its block
 * rather than leave as chips under it: a `ran` session's runs on its day,
 * else the one run that did it a day early or late (`movedRuns`), or the
 * ones Claude's outcome names that `runs` holds. Empty for any other state.
 */
export function countedRuns(state: SessionState | undefined, runs: ActivitySummary[]): ActivitySummary[] {
  if (state === undefined) return []
  if (state.state === 'ran') return state.runs
  if (state.state === 'judged' && state.outcome.verdict !== 'missed') {
    return runs.filter((r) => state.outcome.activity_ids.includes(r.activity_id))
  }
  return []
}

/** Whole days from today to the race, negative once it has passed. */
export function daysToRace(raceDate: string, today: Date): number {
  return calendarDayOfDate(raceDate) - calendarDayOfLocalDate(today)
}

/**
 * The shown version's expected predicted time at the goal distance, the
 * trajectory's expected trend, oldest first: a first point at `data_through`,
 * then `expected_prediction`, each week's `expected_vdot` the server
 * inverted at its last day or the race.
 *
 * The first point is the best-efforts series' value at `data_through`, the
 * newest history point on that local day or before it, which `plan check`
 * starts a new version's curve on. With that start, the weeks ending on or
 * before `data_through` are left out: a revision keeps its ended weeks'
 * `expected_vdot`, and drawing them would run the line back from its start. Where that point has no best-efforts
 * value, or there is none, as for a version written before the series,
 * Claude's estimate stands in, the curve's start before the series
 * existed; with neither, the line starts at its first week. `history` is
 * null while it is not known, loading or failed, and then the line starts
 * at its first week too, rather than at an estimate the series would
 * replace once it arrives.
 *
 * Empty for a version without `expected_prediction`: a start alone is not
 * a line.
 */
export function expectedLine(
  entry: PlanVersionEntry,
  history: PredictionHistoryPoint[] | null,
): { date: string; valueS: number }[] {
  const weeks = entry.expected_prediction.map((p) => ({ date: p.local_date, valueS: p.time_s }))
  const dataThrough = entry.plan.provenance.data_through ?? null
  if (weeks.length === 0 || dataThrough === null || history === null) return weeks
  const through = calendarDayOfDate(dataThrough)
  const measured = history.filter((p) => localCalendarDay(p.start_time_utc, p.utc_offset_s) <= through).at(-1)
  const startS = measured?.best_efforts_s ?? entry.plan.assessment.estimate_s ?? null
  if (startS === null) return weeks
  return [{ date: dataThrough, valueS: startS }, ...weeks.filter((w) => calendarDayOfDate(w.date) > through)]
}

/**
 * The best-efforts series' newest time: the newest history point's
 * best-efforts value, null when that point has none. It is the row
 * `/api/predictions` serves, so the trajectory's "Trend" and the
 * trend in the Trends table cannot name two numbers; an older point's value does not stand in.
 */
export function latestBestEffortsS(history: PredictionHistoryPoint[]): number | null {
  return history.at(-1)?.best_efforts_s ?? null
}

/**
 * The band around `latestBestEffortsS`, from the same point: its fast and
 * slow edges in seconds, or null when that point has no prediction or the
 * history had not yet scored a year of days around race-like efforts.
 */
export function latestBestEffortsBand(history: PredictionHistoryPoint[]): { low: number; high: number } | null {
  const last = history.at(-1)
  if (
    last === undefined ||
    last.best_efforts_s === null ||
    last.best_efforts_low_s === null ||
    last.best_efforts_high_s === null
  ) {
    return null
  }
  return { low: last.best_efforts_low_s, high: last.best_efforts_high_s }
}

/**
 * Where a version's measured lines start: one smoothing window before its
 * first week or its `data_through`, whichever is earlier (the race for a
 * version with no weeks), so a plan that starts this week still shows the
 * line it starts from.
 */
export function measuredFrom(version: PlanVersion): string {
  const starts = version.weeks.map((w) => calendarDayOfDate(w.start_date))
  const dataThrough = version.provenance.data_through ?? null
  const from = Math.min(
    starts.length === 0 ? calendarDayOfDate(version.goal.race_date) : Math.min(...starts),
    dataThrough === null ? Infinity : calendarDayOfDate(dataThrough),
  )
  return isoDateOfDay(from - SMOOTHING_WINDOW_DAYS)
}

/** A checkpoint with the session it names resolved to that session's date and kind. */
export interface CheckpointSession {
  sessionId: string
  date: string
  kind: Session['kind']
  title: string
  /**
   * The distance the target is for. A time trial's, and a race's with steps,
   * is its work steps', one or several run on end as a trial paced in parts
   * is: the session's own distance also holds the warm-up and cool-down.
   * Null where that work is broken up, repeated or without a distance, and
   * for a session with no planned distance.
   */
  targetDistanceM: number | null
  description: string
  targetS: number | null
}

/** The distance a checkpoint's target is at: see `CheckpointSession.targetDistanceM`. */
function targetDistance(s: Session): number | null {
  if (s.kind !== 'time_trial' && !(s.kind === 'race' && s.steps.length > 0)) return sessionDistance(s)
  const isWork = s.steps.map((step) => step.role === 'work')
  const effort = s.steps.slice(isWork.indexOf(true), isWork.lastIndexOf(true) + 1)
  let total = 0
  for (const { role, repeat, distance_m: distanceM } of effort) {
    if (role !== 'work' || repeat !== 1 || distanceM == null) return null
    total += distanceM
  }
  return total === 0 ? null : total
}

/**
 * A version's checkpoints dated by their sessions, in date order. A
 * checkpoint naming a session the version does not have is left out, as
 * there is no day to put it on; `propose` refuses such a plan, so only a
 * hand-edited file, or a version stored before that check, holds one.
 */
export function checkpointSessions(version: PlanVersion): CheckpointSession[] {
  const sessions = sessionsById(version)
  return version.checkpoints
    .flatMap((c) => {
      const s = sessions.get(c.session_id)
      if (s === undefined) return []
      return [
        {
          sessionId: s.id,
          date: s.date,
          kind: s.kind,
          title: s.title,
          targetDistanceM: targetDistance(s),
          description: c.description,
          targetS: c.target_time_s ?? null,
        },
      ]
    })
    .sort((a, b) => calendarDayOfDate(a.date) - calendarDayOfDate(b.date))
}

/**
 * The date of the time trial a missing estimate points at, or null when no
 * checkpoint names one the version has yet to judge. A plan with no
 * estimate schedules a trial, and the revision after it sets the estimate
 * from its result, so the page names the first trial dated today or
 * later; once every trial has passed and no revision has followed, the
 * latest one. A trial on or before the version's `data_through` is left
 * out: the version was written knowing how it went, and kept no estimate.
 */
export function timeTrialDate(version: PlanVersion, today: Date): string | null {
  const todayDay = calendarDayOfLocalDate(today)
  const dataThrough = version.provenance.data_through ?? null
  const judgedTo = dataThrough === null ? -Infinity : calendarDayOfDate(dataThrough)
  const trials = checkpointSessions(version).filter(
    (c) => c.kind === 'time_trial' && calendarDayOfDate(c.date) > judgedTo,
  )
  const upcoming = trials.find((c) => calendarDayOfDate(c.date) >= todayDay)
  return (upcoming ?? trials[trials.length - 1])?.date ?? null
}

/**
 * Whether the race falls within two weeks of the version's start, the
 * window in which `plan propose` lets the race stand in for a time trial
 * when there is no estimate: from the first week's start, or the day
 * after `data_through` when that is later, to 13 days after it.
 */
export function raceSetsEstimate(version: PlanVersion): boolean {
  const starts = version.weeks.map((w) => calendarDayOfDate(w.start_date))
  if (starts.length === 0) return false
  const dataThrough = version.provenance.data_through ?? null
  const start = Math.max(Math.min(...starts), dataThrough === null ? -Infinity : calendarDayOfDate(dataThrough) + 1)
  const race = calendarDayOfDate(version.goal.race_date)
  return start <= race && race <= start + 13
}

/** A target pace band as `4:15-4:20`, the faster end first. */
export function paceRange(speed: SpeedRange): string {
  return `${paceFromSpeed(speed.high_mps)}-${paceFromSpeed(speed.low_mps)}`
}

/** A day number as the `YYYY-MM-DD` the API's date parameters take. */
export function isoDateOfDay(day: number): string {
  return dateOfCalendarDay(day).toISOString().slice(0, 10)
}

/**
 * The dates to ask `/api/activities` for: the first week's Monday, and the
 * day after the last week's Sunday, because the endpoint's `to` is
 * exclusive. Null for a version with no weeks, which has no runs to show.
 */
export function planSpan(version: PlanVersion): { from: string; to: string } | null {
  const bounds = planBounds(version)
  return bounds === null ? null : { from: isoDateOfDay(bounds.firstDay), to: isoDateOfDay(bounds.lastDay + 1) }
}

/** One day of a detailed calendar week: what was planned on it and what was run. */
export interface CalendarDay {
  day: number
  sessions: Session[]
  runs: ActivitySummary[]
  /** The day's activities of other sports, which no session counts. */
  others: ActivitySummary[]
}

/** One row of the calendar. */
export interface CalendarWeek {
  /** 1 for the plan's first week, counted in date order. */
  number: number
  week: Week
  /** Monday to Sunday for a detailed week; empty for an outline week. */
  days: CalendarDay[]
  /**
   * The runs done in an outline week, in date order. An outline week has
   * no days to file them under, and a week left an outline after it began
   * still has to show what was run in it.
   */
  outlineRuns: ActivitySummary[]
  /** The activities of other sports done in an outline week, in date order. */
  outlineOthers: ActivitySummary[]
}

/**
 * The plan as calendar rows, Monday to Sunday. Sessions are placed by
 * their own date rather than by the week that lists them, so a session
 * the file lists under a neighbouring week still lands on its day.
 */
export function calendarWeeks(
  version: PlanVersion,
  runsByDay: Map<number, ActivitySummary[]>,
  othersByDay: Map<number, ActivitySummary[]> = new Map(),
): CalendarWeek[] {
  const sessionsByDay = new Map<number, Session[]>()
  for (const s of version.weeks.flatMap((w) => w.sessions)) {
    const day = calendarDayOfDate(s.date)
    sessionsByDay.set(day, [...(sessionsByDay.get(day) ?? []), s])
  }
  const weeks = [...version.weeks].sort((a, b) => calendarDayOfDate(a.start_date) - calendarDayOfDate(b.start_date))
  return weeks.map((week, i) => {
    const start = calendarDayOfDate(week.start_date)
    const span = [0, 1, 2, 3, 4, 5, 6].map((offset) => start + offset)
    if (!week.detailed) {
      return {
        number: i + 1,
        week,
        days: [],
        outlineRuns: span.flatMap((day) => runsByDay.get(day) ?? []),
        outlineOthers: span.flatMap((day) => othersByDay.get(day) ?? []),
      }
    }
    const days = span.map((day) => ({
      day,
      sessions: sessionsByDay.get(day) ?? [],
      runs: runsByDay.get(day) ?? [],
      others: othersByDay.get(day) ?? [],
    }))
    return { number: i + 1, week, days, outlineRuns: [], outlineOthers: [] }
  })
}

/**
 * What a calendar block says under a session's title when
 * `planDistance.sessionDistance` has no distance for it: the first work
 * step's pace range, else that step's length, else the session's own
 * planned distance or duration, else nothing, as for a rest day.
 */
export function sessionTarget(session: Session): string | null {
  const work = session.steps.find((s) => s.role === 'work')
  if (work !== undefined) {
    const speed = work.speed ?? null
    if (speed !== null) return paceRange(speed)
    const amount = stepAmount(work.repeat, work.distance_m ?? null, work.duration_s ?? null)
    if (amount !== NO_VALUE) return amount
  }
  const planned = stepAmount(1, sessionDistance(session), session.planned_duration_s ?? null)
  return planned === NO_VALUE ? null : planned
}
