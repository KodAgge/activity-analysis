import { calendarDayOfDate, duration, localCalendarDay } from '../../format'
import { isRunningSession, sessionDistance } from './planDistance'
import { isRunLoad, plannedTrimp } from './planLoadMath'
import type { RunLoad } from './planLoadMath'
import { planBounds } from './planMath'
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
 * How far along the plan the athlete is: the trend's gap to the expected
 * line, the phase strip's per-session segments, the added up charts and a
 * checkpoint's margin. Pure, like `planMath`, so every figure is testable
 * without rendering.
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

/** A measured prediction against the expected line on its day. */
export interface PlanGap {
  /** The history point's local day: the day the gap is read on. */
  day: number
  measuredS: number
  expectedS: number
  /** Measured less expected: positive is slower than the plan expected, behind it. */
  gapS: number
}

const historyDay = (p: PredictionHistoryPoint) => localCalendarDay(p.start_time_utc, p.utc_offset_s)

/** The runs on the expected line, from its first day to its last, the race. */
export function onLine(line: readonly ExpectedPoint[], history: readonly PredictionHistoryPoint[]): PredictionHistoryPoint[] {
  const [first, last] = [line[0], line.at(-1)]
  if (first === undefined || last === undefined) return []
  const [from, to] = [calendarDayOfDate(first.date), calendarDayOfDate(last.date)]
  return history.filter((p) => historyDay(p) >= from && historyDay(p) <= to)
}

/**
 * Where the best-efforts series stands against the plan's expected line,
 * read on the day of the newest run on the line rather than today: the
 * series moves only when a run comes in, so a gap read on today would grow
 * on every day without a run although nothing was measured. A version just
 * written has the run its line starts from, and so is on plan. Null without
 * a run on the line, or when the newest has no best-efforts value, as
 * `latestBestEffortsS` has it.
 */
export function planGap(line: readonly ExpectedPoint[], history: readonly PredictionHistoryPoint[]): PlanGap | null {
  const newest = onLine(line, history).at(-1)
  const measuredS = newest?.best_efforts_s ?? null
  if (newest === undefined || measuredS === null) return null
  const day = historyDay(newest)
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

/** `1 s behind`, `8 s ahead`, `On plan` once it rounds to nothing: the gap under a label that names the plan. */
export function gapAmount(gapS: number): string {
  const s = Math.round(Math.abs(gapS))
  if (s === 0) return 'On plan'
  return `${secondsWords(s)} ${gapS > 0 ? 'behind' : 'ahead'}`
}

/** The gap standing alone: `1 s behind plan`, `8 s ahead of plan`, `On plan`. */
export function gapWords(gapS: number): string {
  const amount = gapAmount(gapS)
  if (amount === 'On plan') return amount
  return gapS > 0 ? `${amount} plan` : `${amount} of plan`
}

/** `10 s`, or `1:05` past a minute. */
export function secondsWords(s: number): string {
  return s < 60 ? `${String(s)} s` : duration(s)
}

/** `10 s a week`. */
function rateWords(sPerWeek: number): string {
  return `${secondsWords(Math.round(Math.abs(sPerWeek)))} a week`
}

/** How the measured series moved, as a verb phrase: `improved 1 s a week`, `slowed 2 s a week`, `held level`. */
function measuredMoveWords(sPerWeek: number): string {
  if (Math.round(Math.abs(sPerWeek)) === 0) return 'held level'
  return `${sPerWeek > 0 ? 'improved' : 'slowed'} ${rateWords(sPerWeek)}`
}

/**
 * What the trajectory's `What this measures` says of the trend: the
 * rate the plan expects from the newest run to the race beside the rate
 * the series moved at. Both are the one series',
 * so they compare. Empty where nothing of it is known.
 */
export function trendWords(planRate: number | null, measuredRate: number | null): string {
  const sentences: string[] = []
  if (planRate !== null) {
    const r = Math.round(planRate)
    sentences.push(
      r === 0
        ? 'The plan expects the trend to hold level from here to the race.'
        : r > 0
          ? `The plan expects the trend to improve ${rateWords(planRate)} from here to the race.`
          : `The plan expects the trend to slow ${rateWords(planRate)} from here to the race.`,
    )
  }
  if (measuredRate !== null) sentences.push(`The trend ${measuredMoveWords(measuredRate)} over the last ${String(RATE_WINDOW_DAYS / DAYS_PER_WEEK)} weeks.`)
  return sentences.join(' ')
}

/**
 * One session as the phase strip's segment takes it:
 * done (Claude's `done`, `moved` or `replaced`, or run before Claude has
 * judged it), partial (Claude's `partial`), missed, or still to come.
 * Partial is set apart from done here, where `planMath.isDone` counts it
 * done: the strip shows how much of the plan was run as written.
 */
export type SessionMark = 'done' | 'partial' | 'missed' | 'todo'

export function sessionMark(state: SessionState | undefined): SessionMark {
  if (state === undefined || state.state === 'upcoming') return 'todo'
  if (state.state === 'ran') return 'done'
  if (state.state === 'missed') return 'missed'
  if (state.outcome.verdict === 'partial') return 'partial'
  return state.outcome.verdict === 'missed' ? 'missed' : 'done'
}

/** Metres as kilometres to one decimal, as weekly distance's stat row has them. */
export function kilometres(metres: number): string {
  return (metres / 1000).toFixed(1)
}

/**
 * A week's distance, `6.2 of 26.0 km`: planned alone, `26.0 km`, while the
 * run is not known or not begun, and `6.2 km run` without a plan; null
 * without either.
 */
export function runOfPlanned(runM: number | null, plannedM: number | null): string | null {
  const planned = plannedM === null ? null : `${kilometres(plannedM)} km`
  if (runM === null) return planned
  return planned === null ? `${kilometres(runM)} km run` : `${kilometres(runM)} of ${planned}`
}

/**
 * Where the goal stands against its race day, as the goal line states it: given up for another goal (`archived`),
 * its result recorded (`result`), days still to go (`toGo`), race day
 * itself (`today`), passed with the result still to record (`askResult`),
 * or passed on a goal that asks for nothing (`none`), one never accepted.
 *
 * The countdown never goes below zero: once the race date has passed an
 * active goal asks for the result, which Claude records at a
 * revision. An archived goal says so before its race or after.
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

/** Whether the race is still to be run: not past, given up or with its result recorded. */
export function raceAhead(raceDay: RaceDayState): boolean {
  return raceDay.kind === 'toGo' || raceDay.kind === 'today'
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
  /**
   * The other cardio's load up to today, added up on its own: a plan plans
   * running alone, so it is no part of `run`. Empty without any, as distance
   * always is.
   */
  other: StepPoint[]
  /** The plan's first and last day (`planBounds`): the chart's span. */
  firstDay: number
  lastDay: number
  /**
   * Weeks whose planned figure is unknown and adds nothing: in load, a
   * week without zone minutes or a TRIMP per minute for one of its zones.
   */
  unplannedWeeks: number
}

type DayAmount = { day: number; value: number }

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
  runAmounts: DayAmount[] | null,
  otherAmounts: DayAmount[],
  todayDay: number,
  bounds: { firstDay: number; lastDay: number },
  unplannedWeeks: number,
  ranToday: boolean,
): Accumulated {
  const done = (amounts: DayAmount[]) =>
    accumulate(amounts.filter((a) => a.day >= bounds.firstDay && a.day <= Math.min(todayDay, bounds.lastDay)))
  const run = runAmounts === null ? null : done(runAmounts)
  return {
    planned,
    run,
    plannedTotal: planned.at(-1)?.value ?? 0,
    plannedByToday: totalThrough(planned, ranToday ? todayDay : todayDay - 1),
    runSoFar: run === null ? null : todayDay < bounds.firstDay ? 0 : (run.at(-1)?.value ?? 0),
    other: done(otherAmounts),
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
  const bounds = planBounds(version)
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
  return finish(accumulate(amounts), runAmounts, [], todayDay, bounds, 0, ranToday)
}

/**
 * Training load, accumulated, in TRIMP. A plan prices its load per week
 * only (`planLoadMath.plannedTrimp`), so each week's planned TRIMP is
 * shared over its running sessions by their `planned_duration_s`, the
 * durations check 19 holds the week's zone minutes to; evenly where none
 * of them states one, and on its Sunday for an outline week.
 * `docs/reference/plans.md`, "Planned load per session", has the rule.
 * Run TRIMP is each run's stored `trimp` on its local day, and `other` that
 * of the other cardio; a session without heart rate adds nothing.
 */
export function accumulatedLoad(
  version: PlanVersion,
  loads: readonly RunLoad[] | null,
  todayDay: number,
): Accumulated | null {
  const bounds = planBounds(version)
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
  const trimpByDay = (sessions: readonly RunLoad[]): DayAmount[] =>
    sessions.flatMap((r) => (r.trimp === null ? [] : [{ day: calendarDayOfDate(r.local_date), value: r.trimp }]))
  const runs = loads === null ? null : loads.filter(isRunLoad)
  const others = (loads ?? []).filter((r) => !isRunLoad(r))
  // A run today without heart rate adds no TRIMP, but today has a run. A match today does not.
  const ranToday = runs !== null && runs.some((r) => calendarDayOfDate(r.local_date) === todayDay)
  return finish(
    accumulate(amounts),
    runs === null ? null : trimpByDay(runs),
    trimpByDay(others),
    todayDay,
    bounds,
    unplanned,
    ranToday,
  )
}

/** Each session's share of its week's planned load: by planned time, else evenly. */
export function plannedShares(sessions: readonly Session[]): number[] {
  const durations = sessions.map((s) => Math.max(0, s.planned_duration_s ?? 0))
  const total = durations.reduce((a, b) => a + b, 0)
  if (total <= 0) return sessions.map(() => 1 / sessions.length)
  return durations.map((d) => d / total)
}

/** A session's time against its own target: `5 s inside target`, `12 s outside target`, `on target`. */
export function marginWords(targetS: number, ranS: number): string {
  const s = Math.round(targetS - ranS)
  if (s === 0) return 'on target'
  return s > 0 ? `${secondsWords(s)} inside target` : `${secondsWords(-s)} outside target`
}
