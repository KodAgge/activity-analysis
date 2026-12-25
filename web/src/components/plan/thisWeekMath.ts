import { calendarDayOfDate, calendarDayOfLocalDate } from '../../format'
import { weekDistance } from './planDistance'
import { countedRuns, isDone } from './planMath'
import type { ActivitySummary, PlanVersion, Session, SessionState, Week } from './planMath'

/** One session of the week, with the runs it counts. */
export interface ThisWeekRow {
  session: Session
  day: number
  state: SessionState | undefined
  /** The distance of the runs that did it, null for one not done or whose runs are not loaded. */
  runM: number | null
}

export interface ThisWeek {
  week: Week
  /** Today is in it: false for the plan's first week while the plan has not begun. */
  begun: boolean
  /** Its sessions in date order, rest days left out; none for an outline week. */
  rows: ThisWeekRow[]
  done: number
  /** Every run of the week so far, a session's or not; null while the runs are unknown or before the week. */
  runM: number | null
  plannedM: number | null
}

/**
 * The plan week today is in, else the first week of a plan not yet begun,
 * else null once the plan is over. Sessions are placed by their own date,
 * as the calendar places them. `runsByDay` is null while the runs are not
 * known.
 */
export function thisWeek(
  version: PlanVersion,
  runsByDay: ReadonlyMap<number, ActivitySummary[]> | null,
  states: ReadonlyMap<string, SessionState>,
  today: Date,
): ThisWeek | null {
  const todayDay = calendarDayOfLocalDate(today)
  const starts = version.weeks
    .map((week) => ({ week, start: calendarDayOfDate(week.start_date) }))
    .sort((a, b) => a.start - b.start)
  const current = starts.find(({ start }) => todayDay < start + 7)
  if (current === undefined) return null
  const { week, start } = current
  const begun = todayDay >= start
  const inWeek = (day: number) => day >= start && day < start + 7
  const runs = runsByDay === null ? [] : [...runsByDay.values()].flat()
  const rows = version.weeks
    .flatMap((w) => w.sessions)
    .map((session) => ({ session, day: calendarDayOfDate(session.date) }))
    .filter(({ session, day }) => session.kind !== 'rest' && inWeek(day))
    .sort((a, b) => a.day - b.day)
    .map(({ session, day }): ThisWeekRow => {
      const state = states.get(session.id)
      const counted = countedRuns(state, runs)
      return { session, day, state, runM: counted.length === 0 ? null : distanceOf(counted) }
    })
  const weekRuns = runsByDay === null ? [] : [...runsByDay].flatMap(([day, there]) => (inWeek(day) ? there : []))
  return {
    week,
    begun,
    rows,
    done: rows.filter((r) => isDone(r.state)).length,
    runM: runsByDay === null || !begun ? null : distanceOf(weekRuns),
    plannedM: weekDistance(week),
  }
}

function distanceOf(runs: readonly ActivitySummary[]): number {
  return runs.reduce((sum, r) => sum + (r.distance_m ?? 0), 0)
}
