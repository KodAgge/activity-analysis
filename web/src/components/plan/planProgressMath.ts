import { calendarDayOfDate, localCalendarDay } from '../../format'
import { isRunningSession, sessionDistance } from './planDistance'
import { plannedTrimp } from './planLoadMath'
import type { RunLoad } from './planLoadMath'
import { checkpointSessions } from './planMath'
import type {
  ActivitySummary,
  PlanDetail,
  PlanVersion,
  PredictionHistoryPoint,
  RaceResult,
  Session,
  SessionState,
} from './planMath'

/**
 * How far along the plan the athlete is: the header's gap to the expected
 * line and its sessions and kilometres, the phase strip's per-session
 * segments, the accumulated chart and the Checkpoints card. Pure, like
 * `planMath`, so every figure is testable without rendering.
 *
 * Every date is a local calendar day number, as in `planMath`.
 */

const DAYS_PER_WEEK = 7

/** One point of the trajectory's expected line, `planMath.expectedLine`. */
export interface ExpectedPoint {
  date: string
  valueS: number
}

/**
 * The expected line's value on a day, straight between its points as the
 * trajectory draws it; null before its first point or after its last.
 */
export function expectedAt(line: readonly ExpectedPoint[], day: number): number | null {
  for (let i = 0; i < line.length; i++) {
    const a = line[i]
    if (a === undefined) continue
    const aDay = calendarDayOfDate(a.date)
    if (day === aDay) return a.valueS
    const b = line[i + 1]
    if (b === undefined) continue
    const bDay = calendarDayOfDate(b.date)
    if (aDay < day && day < bDay) return a.valueS + ((b.valueS - a.valueS) * (day - aDay)) / (bDay - aDay)
  }
  return null
}

/** The newest measured prediction against the expected line on its day. */
export interface PlanGap {
  /** The newest history point's local day: the day the gap is read on. */
  day: number
  measuredS: number
  expectedS: number
  /** Measured less expected: positive is slower than the plan expected, behind it. */
  gapS: number
}

/**
 * Where the best-efforts series stands against the plan's expected line,
 * read on the newest run's day rather than today: the series moves only
 * when a run comes in, so a gap read on today would grow on every day
 * without a run although nothing was measured. Null when the newest point
 * has no best-efforts value, as `latestBestEffortsS` has it, or falls
 * outside the line, before a revision's start or after the race.
 */
export function planGap(line: readonly ExpectedPoint[], history: readonly PredictionHistoryPoint[]): PlanGap | null {
  const newest = history.at(-1)
  const measuredS = newest?.best_efforts_s ?? null
  if (newest === undefined || measuredS === null) return null
  const day = localCalendarDay(newest.start_time_utc, newest.utc_offset_s)
  const expectedS = expectedAt(line, day)
  if (expectedS === null) return null
  return { day, measuredS, expectedS, gapS: measuredS - expectedS }
}

/**
 * The seconds a week the expected line gains from `fromDay` to its last
 * point, the race: positive is faster. Null when no day is left between.
 */
export function expectedRate(line: readonly ExpectedPoint[], fromDay: number): number | null {
  const last = line.at(-1)
  const from = expectedAt(line, fromDay)
  if (last === undefined || from === null) return null
  const days = calendarDayOfDate(last.date) - fromDay
  if (days <= 0) return null
  return ((from - last.valueS) / days) * DAYS_PER_WEEK
}

/** The days back from the newest point the measured rate is fitted over. */
export const RATE_WINDOW_DAYS = 28

/** Fewer points than this, or a span shorter than `RATE_MIN_SPAN_DAYS`, fit no rate. */
export const RATE_MIN_POINTS = 3
export const RATE_MIN_SPAN_DAYS = 14

/**
 * How fast the best-efforts series has been improving: the least-squares
 * slope of `best_efforts_s` over the points in the `RATE_WINDOW_DAYS` up to
 * the newest one, in seconds a week, positive when getting faster. A line
 * through every point rather than the first and the last, so one run that
 * moved the series does not set the rate alone.
 * `docs/reference/math/predictions.md`, "The rate on the Plan view", has
 * why 28 days.
 */
export function bestEffortsRate(history: readonly PredictionHistoryPoint[]): number | null {
  const points = history.flatMap((p) =>
    p.best_efforts_s === null ? [] : [{ day: localCalendarDay(p.start_time_utc, p.utc_offset_s), s: p.best_efforts_s }],
  )
  const newest = points.at(-1)
  if (newest === undefined) return null
  const recent = points.filter((p) => newest.day - p.day <= RATE_WINDOW_DAYS)
  const first = recent[0]
  if (recent.length < RATE_MIN_POINTS || first === undefined || newest.day - first.day < RATE_MIN_SPAN_DAYS) return null
  const meanX = recent.reduce((n, p) => n + p.day, 0) / recent.length
  const meanY = recent.reduce((n, p) => n + p.s, 0) / recent.length
  const sxx = recent.reduce((n, p) => n + (p.day - meanX) ** 2, 0)
  const sxy = recent.reduce((n, p) => n + (p.day - meanX) * (p.s - meanY), 0)
  return (-sxy / sxx) * DAYS_PER_WEEK
}

/** `1 s behind plan`, `8 s ahead of plan`, `On plan` once it rounds to nothing. */
export function gapWords(gapS: number): string {
  const s = Math.round(Math.abs(gapS))
  if (s === 0) return 'On plan'
  return gapS > 0 ? `${secondsWords(s)} behind plan` : `${secondsWords(s)} ahead of plan`
}

/** `10 s`, or `1:05` past a minute. */
function secondsWords(s: number): string {
  if (s < 60) return `${String(s)} s`
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0')}`
}

/** A rate as the estimate card says it: `10 s a week`. */
export function rateWords(sPerWeek: number): string {
  return `${secondsWords(Math.round(Math.abs(sPerWeek)))} a week`
}

/** How the measured series moved, as a verb phrase: `improved 1 s a week`, `slowed 2 s a week`, `held level`. */
export function measuredMoveWords(sPerWeek: number): string {
  if (Math.round(Math.abs(sPerWeek)) === 0) return 'held level'
  return `${sPerWeek > 0 ? 'improved' : 'slowed'} ${rateWords(sPerWeek)}`
}

/**
 * One session as the strip's segment and the header's counts take it:
 * done (Claude's `done`, `moved` or `replaced`, or run before Claude has
 * judged it), partial (Claude's `partial`), missed, or still to come.
 * Partial is set apart from done here, where `planMath.isDone` counts it
 * done: the counts say how much of the plan was run as written.
 */
export type SessionMark = 'done' | 'partial' | 'missed' | 'todo'

export function sessionMark(state: SessionState | undefined): SessionMark {
  if (state === undefined || state.state === 'upcoming') return 'todo'
  if (state.state === 'ran') return 'done'
  if (state.state === 'missed') return 'missed'
  if (state.outcome.verdict === 'partial') return 'partial'
  return state.outcome.verdict === 'missed' ? 'missed' : 'done'
}

/**
 * The running sessions decided so far, each counted once. A session still
 * to come is not in `due`, nor is a past one the runs cannot yet call
 * missed (`planMath.sessionStates`), so the three counts add up to `due`.
 */
export interface SessionCounts {
  done: number
  partial: number
  missed: number
  due: number
}

export function sessionCounts(version: PlanVersion, states: ReadonlyMap<string, SessionState>): SessionCounts {
  const counts = { done: 0, partial: 0, missed: 0, due: 0 }
  for (const s of version.weeks.flatMap((w) => w.sessions)) {
    if (!isRunningSession(s)) continue
    const mark = sessionMark(states.get(s.id))
    if (mark === 'todo') continue
    counts[mark] += 1
    counts.due += 1
  }
  return counts
}

/**
 * The partial and missed sessions as the counts say them under `7 of 9`:
 * `1 partial, 2 missed`, `1 partial, none missed`, `2 missed`, or null
 * when every session decided was done.
 */
export function sessionDetailWords(counts: SessionCounts): string | null {
  const parts = [
    counts.partial > 0 ? `${String(counts.partial)} partial` : null,
    counts.missed > 0 ? `${String(counts.missed)} missed` : counts.partial > 0 ? 'none missed' : null,
  ].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join(', ')
}

/** Metres as kilometres to one decimal, as weekly distance's stat row has them. */
export function kilometres(metres: number): string {
  return (metres / 1000).toFixed(1)
}

/**
 * Where the goal stands against its race day, which the header and the
 * phone's glance card both state: given up for another goal (`archived`),
 * its result recorded (`result`), days still to go (`toGo`), race day
 * itself (`today`), passed with the result still to record (`askResult`),
 * or passed on a goal that asks for nothing (`none`), one never accepted.
 *
 * The countdown never goes below zero: once the race date has passed an
 * active goal asks for the result, which Claude records through
 * `/training-plan`. An archived goal says so before its race or after.
 */
export type RaceDayState =
  | { kind: 'archived' }
  | { kind: 'result'; result: RaceResult }
  | { kind: 'toGo'; days: number }
  | { kind: 'today' }
  | { kind: 'askResult' }
  | { kind: 'none' }

export function raceDayState(
  goalStatus: PlanDetail['status'],
  result: RaceResult | null,
  daysToRace: number,
): RaceDayState {
  if (goalStatus === 'archived') return { kind: 'archived' }
  if (result !== null) return { kind: 'result', result }
  if (daysToRace > 0) return { kind: 'toGo', days: daysToRace }
  if (daysToRace === 0) return { kind: 'today' }
  return goalStatus === 'active' ? { kind: 'askResult' } : { kind: 'none' }
}

/**
 * Each detailed week's running sessions in date order as marks, keyed by
 * the week's Monday: the phase strip draws one segment per session.
 * A week with no running session has no entry and is drawn whole.
 */
export function weekSessionMarks(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
): Map<number, SessionMark[]> {
  const marks = new Map<number, SessionMark[]>()
  for (const w of version.weeks) {
    if (!w.detailed) continue
    const sessions = [...w.sessions].filter(isRunningSession).sort(byDate)
    if (sessions.length === 0) continue
    marks.set(
      calendarDayOfDate(w.start_date),
      sessions.map((s) => sessionMark(states.get(s.id))),
    )
  }
  return marks
}

const byDate = (a: Session, b: Session) => calendarDayOfDate(a.date) - calendarDayOfDate(b.date)

/** One step of an accumulated line: its total once `day` is over. */
export interface StepPoint {
  day: number
  value: number
}

/**
 * Planned against run, added up day by day over the plan, in one unit.
 * `planned` steps on the days the plan puts its distance or load; `run`
 * steps on each run's local day up to today, null while the runs are not
 * known. `plannedByToday` is the figure `runSoFar` is read against: the
 * planned total through yesterday, and through today once today has a
 * run, so a session later today does not read as behind in the morning.
 */
export interface Accumulated {
  planned: StepPoint[]
  run: StepPoint[] | null
  plannedTotal: number
  plannedByToday: number
  runSoFar: number | null
  /** The first week's Monday and the race's day: the chart's span. */
  firstDay: number
  raceDay: number
  /**
   * Weeks whose planned figure is unknown and adds nothing: in load, a
   * week without zone minutes or a TRIMP per minute for one of its zones.
   */
  unplannedWeeks: number
}

function span(version: PlanVersion): { firstDay: number; raceDay: number } | null {
  const starts = version.weeks.map((w) => calendarDayOfDate(w.start_date))
  if (starts.length === 0) return null
  return { firstDay: Math.min(...starts), raceDay: calendarDayOfDate(version.goal.race_date) }
}

/** Points summed by day and added up, in day order. */
function accumulate(amounts: { day: number; value: number }[]): StepPoint[] {
  const byDay = new Map<number, number>()
  for (const a of amounts) byDay.set(a.day, (byDay.get(a.day) ?? 0) + a.value)
  let total = 0
  return [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, value]) => {
      total += value
      return { day, value: total }
    })
}

/** A step line's value on `day`: the last step on or before it, else none yet. */
export function totalThrough(points: readonly StepPoint[], day: number): number {
  let total = 0
  for (const p of points) if (p.day <= day) total = p.value
  return total
}

function finish(
  planned: StepPoint[],
  runAmounts: { day: number; value: number }[] | null,
  todayDay: number,
  bounds: { firstDay: number; raceDay: number },
  unplannedWeeks: number,
  ranToday: boolean,
): Accumulated {
  const run =
    runAmounts === null
      ? null
      : accumulate(runAmounts.filter((a) => a.day >= bounds.firstDay && a.day <= Math.min(todayDay, bounds.raceDay)))
  return {
    planned,
    run,
    plannedTotal: planned.at(-1)?.value ?? 0,
    plannedByToday: totalThrough(planned, ranToday ? todayDay : todayDay - 1),
    runSoFar: run === null ? null : todayDay < bounds.firstDay ? 0 : (run.at(-1)?.value ?? 0),
    ...bounds,
    unplannedWeeks,
  }
}

/**
 * Distance, accumulated: each running session's planned distance on its
 * date (`planDistance.sessionDistance`, the calendar's), an outline week's
 * on its Sunday, against every run's distance on its local day, as weekly
 * distance counts them. A run's measured distance counts, whatever the
 * session it did planned.
 */
export function accumulatedDistance(
  version: PlanVersion,
  runsByDay: ReadonlyMap<number, readonly ActivitySummary[]> | null,
  todayDay: number,
): Accumulated | null {
  const bounds = span(version)
  if (bounds === null) return null
  const amounts: { day: number; value: number }[] = []
  for (const w of version.weeks) {
    if (!w.detailed) {
      const m = w.planned_distance_m ?? null
      if (m !== null) amounts.push({ day: calendarDayOfDate(w.start_date) + DAYS_PER_WEEK - 1, value: m })
      continue
    }
    for (const s of w.sessions) {
      if (!isRunningSession(s)) continue
      amounts.push({ day: calendarDayOfDate(s.date), value: sessionDistance(s) ?? 0 })
    }
  }
  const runAmounts =
    runsByDay === null
      ? null
      : [...runsByDay.entries()].map(([day, runs]) => ({ day, value: runs.reduce((n, r) => n + (r.distance_m ?? 0), 0) }))
  const ranToday = (runsByDay?.get(todayDay)?.length ?? 0) > 0
  return finish(accumulate(amounts), runAmounts, todayDay, bounds, 0, ranToday)
}

/**
 * Training load, accumulated, in TRIMP. A plan prices its load per week
 * only (`planLoadMath.plannedTrimp`), so each week's planned TRIMP is
 * shared over its running sessions by their `planned_duration_s`, the
 * durations check 19 holds the week's zone minutes to; evenly where none
 * of them states one, and on its Sunday for an outline week.
 * `docs/reference/plans.md`, "Planned load per session", has the rule.
 * Run TRIMP is each run's stored `trimp` on its local day; a run without
 * heart rate adds nothing.
 */
export function accumulatedLoad(
  version: PlanVersion,
  runLoads: readonly RunLoad[] | null,
  todayDay: number,
): Accumulated | null {
  const bounds = span(version)
  if (bounds === null) return null
  const perMinute = version.provenance.trimp_per_minute ?? null
  const amounts: { day: number; value: number }[] = []
  let unplanned = 0
  for (const w of version.weeks) {
    const minutes = w.planned_zone_minutes ?? null
    const trimp = minutes === null || perMinute === null ? null : plannedTrimp(minutes, perMinute)
    if (trimp === null) {
      unplanned += 1
      continue
    }
    const sessions = w.sessions.filter(isRunningSession)
    if (sessions.length === 0) {
      amounts.push({ day: calendarDayOfDate(w.start_date) + DAYS_PER_WEEK - 1, value: trimp })
      continue
    }
    const shares = plannedShares(sessions)
    sessions.forEach((s, i) => amounts.push({ day: calendarDayOfDate(s.date), value: trimp * (shares[i] ?? 0) }))
  }
  const runAmounts =
    runLoads === null
      ? null
      : runLoads.flatMap((r) => (r.trimp === null ? [] : [{ day: calendarDayOfDate(r.local_date), value: r.trimp }]))
  // A run today without heart rate adds no TRIMP, but today has a run.
  const ranToday = runLoads !== null && runLoads.some((r) => calendarDayOfDate(r.local_date) === todayDay)
  return finish(accumulate(amounts), runAmounts, todayDay, bounds, unplanned, ranToday)
}

/** Each session's share of its week's planned load: by planned time, else evenly. */
export function plannedShares(sessions: readonly Session[]): number[] {
  const durations = sessions.map((s) => Math.max(0, s.planned_duration_s ?? 0))
  const total = durations.reduce((a, b) => a + b, 0)
  if (total <= 0) return sessions.map(() => 1 / sessions.length)
  return durations.map((d) => d / total)
}

/** A row of the Checkpoints card. */
export interface CheckpointRow {
  key: string
  /** The session's day. */
  day: number
  kind: Session['kind']
  /** The distance the target is for, as `planMath.checkpointSessions` gives it. */
  distanceM: number | null
  targetS: number | null
  /** The time it was run in, null until known. */
  ranS: number | null
  /** Where `ranS` comes from: Claude's record or the goal's result. */
  source: 'recorded' | 'result' | null
  /**
   * `ran`: run, with or without a time; `missed`; `due`: its day has
   * passed and no run is known yet; `today`; `upcoming`.
   */
  status: 'ran' | 'missed' | 'due' | 'today' | 'upcoming'
  /** The race's own row, which closes the card. */
  race: boolean
}

/**
 * The Checkpoints card's rows: every checkpoint in date order, then the
 * race unless a checkpoint already names it. A checkpoint's time is the
 * one Claude recorded, `result_time_s`; the race's is the goal's result.
 */
export function checkpointRows(
  version: PlanVersion,
  states: ReadonlyMap<string, SessionState>,
  result: RaceResult | null,
  todayDay: number,
): CheckpointRow[] {
  const recorded = new Map(version.checkpoints.map((c) => [c.session_id, c.result_time_s ?? null]))
  const statusOf = (day: number, mark: SessionMark, known: boolean): CheckpointRow['status'] => {
    if (known || mark === 'done' || mark === 'partial') return 'ran'
    if (mark === 'missed') return 'missed'
    if (day < todayDay) return 'due'
    return day === todayDay ? 'today' : 'upcoming'
  }
  const rows: CheckpointRow[] = checkpointSessions(version).map((c) => {
    const day = calendarDayOfDate(c.date)
    const mark = sessionMark(states.get(c.sessionId))
    const own = recorded.get(c.sessionId) ?? null
    // A checkpoint that is the race itself takes the goal's result once
    // Claude records it, as the race's own row would.
    const raceResult = c.kind === 'race' && day === calendarDayOfDate(version.goal.race_date) ? (result?.time_s ?? null) : null
    const ranS = own ?? raceResult
    return {
      key: c.sessionId,
      day,
      kind: c.kind,
      distanceM: c.targetDistanceM,
      targetS: c.targetS,
      ranS,
      source: own !== null ? 'recorded' : raceResult !== null ? 'result' : null,
      status: statusOf(day, mark, ranS !== null),
      race: false,
    }
  })
  const raceDay = calendarDayOfDate(version.goal.race_date)
  const raceNamed = rows.some((r) => r.kind === 'race' && r.day === raceDay)
  if (!raceNamed) {
    const ranS = result?.time_s ?? null
    rows.push({
      key: 'race',
      day: raceDay,
      kind: 'race',
      distanceM: version.goal.distance_m,
      targetS: version.goal.target_time_s,
      ranS,
      source: ranS === null ? null : 'result',
      status: result !== null ? 'ran' : raceDay < todayDay ? 'due' : raceDay === todayDay ? 'today' : 'upcoming',
      race: true,
    })
  }
  return rows
}

/** The margin under a target: `5 s inside`, `12 s outside`, `On target`. */
export function marginWords(targetS: number, ranS: number): string {
  const s = Math.round(targetS - ranS)
  if (s === 0) return 'On target'
  return s > 0 ? `${secondsWords(s)} inside` : `${secondsWords(-s)} outside`
}
