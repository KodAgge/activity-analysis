import type { components } from '../../api/schema'
import {
  calendarDayOfDate,
  calendarDayOfLocalDate,
  dayMonthLabel,
  zoneOf,
} from '../../format'
import { latestMeasuredDay } from '../../charts/trainingLoadMath'
import { zoneBands, type ZoneBands } from '../../charts/zoneMixMath'
import { planBounds } from './planMath'
import type { PlanVersion } from './planMath'

/**
 * The arithmetic behind the Plan view's TRIMP load, zone mix, ceiling and
 * fitness charts. Pure, like `planMath.ts`; runs are filed by their
 * `local_date`, which the API has already made a local calendar date.
 */

export type RunLoad = components['schemas']['RunLoad']
export { zoneOf }

/**
 * Whether a loaded session is a run. The rest are other cardio: tennis, a
 * ride, HIIT. A plan plans running alone, so only runs are held against it.
 */
export function isRunLoad(load: RunLoad): boolean {
  return load.sport === 'running'
}

/** The load and zone mix charts' line for a version written before plans carried zone minutes. */
export const PREDATES_HR_PLANNING = 'This version predates heart-rate planning.'

/** The load chart's line for a version with zone minutes but no `trimp_per_minute` stamp. */
export const PREDATES_PLANNED_TRIMP = 'This version predates planned TRIMP, so no planned load is drawn.'

/** The load chart's line when a week plans minutes in a zone the stamp has no TRIMP per minute for. */
export const UNFACTORED_ZONE =
  'A week planning minutes in a zone you have no recent TRIMP per minute for has no planned bar.'

/**
 * A week's planned TRIMP: its minutes in each zone times the athlete's
 * TRIMP per minute in that zone, `planned_trimp` in Python. Null when a
 * zone with minutes above 0 has no TRIMP per minute.
 */
export function plannedTrimp(minutes: readonly number[], perMinute: readonly (number | null)[]): number | null {
  let total = 0
  for (const [i, m] of minutes.entries()) {
    if (m > 0) {
      const p = perMinute[i] ?? null
      if (p === null) return null
      total += m * p
    }
  }
  return total
}

/** A week's planned TRIMP, or null without zone minutes or the version's stamp. */
function weekPlannedTrimp(plan: PlanVersion, week: PlanVersion['weeks'][number]): number | null {
  const perMinute = plan.provenance.trimp_per_minute
  if (week.planned_zone_minutes == null || perMinute == null) return null
  return plannedTrimp(week.planned_zone_minutes, perMinute)
}

/**
 * Why the weekly load chart draws fewer planned bars than the version has
 * weeks with zone minutes, or null when it draws them all.
 */
export function plannedLoadNote(plan: PlanVersion): string | null {
  const withMinutes = plan.weeks.filter((w) => w.planned_zone_minutes != null)
  if (withMinutes.length === 0) return PREDATES_HR_PLANNING
  if (plan.provenance.trimp_per_minute == null) return PREDATES_PLANNED_TRIMP
  if (withMinutes.some((w) => weekPlannedTrimp(plan, w) === null)) return UNFACTORED_ZONE
  return null
}

type Triple = ZoneBands

/** Minutes in zones 1-2, 3 and 4-5, the grouping the Trends view's mix shares. */
const mix = zoneBands

interface WeekRuns {
  start: string
  startDay: number
  runs: RunLoad[]
  others: RunLoad[]
  begun: boolean
  week: PlanVersion['weeks'][number]
}

function filedByWeek(plan: PlanVersion, loads: RunLoad[], today: Date): WeekRuns[] {
  const todayDay = calendarDayOfLocalDate(today)
  return [...plan.weeks]
    .sort((a, b) => calendarDayOfDate(a.start_date) - calendarDayOfDate(b.start_date))
    .map((week) => {
      const startDay = calendarDayOfDate(week.start_date)
      const inWeek = loads.filter((r) => {
        const d = calendarDayOfDate(r.local_date)
        return d >= startDay && d < startDay + 7
      })
      return {
        start: week.start_date,
        startDay,
        week,
        begun: startDay <= todayDay,
        runs: inWeek.filter(isRunLoad),
        others: inWeek.filter((r) => !isRunLoad(r)),
      }
    })
}

/** The sessions' summed TRIMP, or null when there are some and none has heart rate: unknown rather than effortless. */
function summedTrimp(loads: readonly RunLoad[]): number | null {
  const loaded = loads.flatMap((r) => (r.trimp === null ? [] : [r.trimp]))
  return loads.length > 0 && loaded.length === 0 ? null : loaded.reduce((sum, t) => sum + t, 0)
}

/**
 * Planned against the TRIMP of the runs per plan week, `trimp_running` in
 * Python's `weekly_load`, with the TRIMP of the week's other cardio beside
 * them: a plan plans running, so tennis is not running done ahead of it.
 * `planned` is null for a week without zone minutes, in a version
 * without the `trimp_per_minute` stamp, or with minutes in a zone the stamp
 * has no value for. `run` is null for a week that has not begun by `today`,
 * and for a begun week whose runs all lack heart rate; a begun week without
 * runs is 0. `other` has the same rule for the other cardio. Both are null
 * while `loads` is, before the load request has answered.
 */
export function weeklyLoad(
  plan: PlanVersion,
  loads: RunLoad[] | null,
  today: Date,
): { start: string; planned: number | null; run: number | null; other: number | null }[] {
  return filedByWeek(plan, loads ?? [], today).map(({ start, week, runs, others, begun }) => ({
    start,
    planned: weekPlannedTrimp(plan, week),
    run: loads !== null && begun ? summedTrimp(runs) : null,
    other: loads !== null && begun ? summedTrimp(others) : null,
  }))
}

/**
 * Planned against run minutes per plan week, in zones 1-2, 3 and 4-5.
 * `run` is null for a week not begun and for a begun week whose runs all
 * lack estimated zones (no heart rate, or before the first threshold
 * estimate), and zeros for a begun week without runs. Python's
 * `weekly_load` has the same rule for its `zone_minutes_running`.
 */
export function weeklyZoneMix(
  plan: PlanVersion,
  loads: RunLoad[],
  today: Date,
): { start: string; planned: Triple | null; run: Triple | null }[] {
  return filedByWeek(plan, loads, today).map(({ start, week, runs: rs, begun }) => {
    const zoned = rs.filter((r) => r.zone_seconds.length > 0)
    let run: Triple | null = null
    if (begun && (rs.length === 0 || zoned.length > 0)) {
      const total = [0, 0, 0, 0, 0]
      for (const r of zoned) r.zone_seconds.forEach((s, i) => (total[i] = (total[i] ?? 0) + s / 60))
      run = mix(total)
    }
    return {
      start,
      planned: week.planned_zone_minutes == null ? null : mix(week.planned_zone_minutes),
      run,
    }
  })
}

/**
 * Why no run is drawn when no run of the plan so far could be
 * weighed, by its TRIMP or by its zone minutes; null when one could, or
 * when nothing was run.
 */
export function unweighedText(
  plan: PlanVersion,
  loads: readonly RunLoad[],
  todayDay: number,
  measure: 'load' | 'zones',
): string | null {
  const bounds = planBounds(plan)
  if (bounds === null) return null
  const counted = loads.filter(isRunLoad).filter((r) => {
    const day = calendarDayOfDate(r.local_date)
    return day >= bounds.firstDay && day <= Math.min(todayDay, bounds.lastDay)
  })
  const heartRate = counted.some((r) => r.trimp !== null)
  const weighed = measure === 'load' ? heartRate : counted.some((r) => r.zone_seconds.length > 0)
  if (counted.length === 0 || weighed) return null
  return `No run so far has ${heartRate ? 'heart-rate zones' : 'heart rate'}, so no ${measure === 'load' ? 'running load is' : 'zones are'} drawn.`
}

/**
 * The share of a run's heart rate seconds at or under `ceilingBpm`, the
 * bpm the version wrote rather than any zone, or null for a run with no
 * histogram seconds.
 */
export function ceilingShare(run: RunLoad, ceilingBpm: number): number | null {
  let all = 0
  let under = 0
  run.hr_bpm.forEach((bpm, i) => {
    const s = run.hr_seconds[i] ?? 0
    all += s
    if (bpm <= ceilingBpm) under += s
  })
  return all === 0 ? null : under / all
}

type LoadWeek = components['schemas']['LoadWeek']
type LoadDay = components['schemas']['LoadDay']
type LoadPoint = components['schemas']['LoadPoint']

/**
 * The runs' TRIMP, summed over those that have one, or null when none has:
 * their load is not loaded yet, or no run had heart rate. A run without
 * heart rate is left out rather than counted as no load.
 */
export function sessionTrimp(runs: readonly { activity_id: string }[], runLoads: RunLoad[]): number | null {
  const loads = runs.flatMap((run) => {
    const trimp = runLoads.find((r) => r.activity_id === run.activity_id)?.trimp ?? null
    return trimp === null ? [] : [trimp]
  })
  return loads.length === 0 ? null : loads.reduce((sum, t) => sum + t, 0)
}

/**
 * Where the athlete's load stands: the newest measured day on or before
 * `raceDay`, never one only decayed to, or null when none was measured.
 */
export function newestLoadDay(days: readonly LoadDay[], raceDay: number): LoadPoint | null {
  return latestMeasuredDay(days.filter((d) => calendarDayOfDate(d.local_date) <= raceDay)) ?? null
}

/** Where today falls in a plan: in one of its weeks, by that week's `start_date`, or outside them all. */
export type PlanMoment = { kind: 'before' } | { kind: 'week'; start: string } | { kind: 'after' }

/** `PlanMoment` for `today`, which picks the one figure each weekly view leads with. */
export function planMoment(plan: PlanVersion, today: Date): PlanMoment {
  const todayDay = calendarDayOfLocalDate(today)
  const starts = plan.weeks.map((w) => ({ start: w.start_date, day: calendarDayOfDate(w.start_date) }))
  const week = starts.find(({ day }) => day <= todayDay && todayDay < day + 7)
  if (week !== undefined) return { kind: 'week', start: week.start }
  return starts.some(({ day }) => day <= todayDay) ? { kind: 'after' } : { kind: 'before' }
}

/** How far before the plan's first week the fitness chart reaches: one fitness time constant. */
export const FITNESS_LEAD_DAYS = 42

/** One week of fitness, fatigue and form means, at the week's middle day. */
export interface FitnessWeek {
  day: number
  ctl: number
  atl: number
  form: number
}

/**
 * The day a week's means are drawn at: the middle of the days they average,
 * counted from its Monday. A full week's is its Thursday; a race week that
 * ends on race day, or the week still running, sits earlier.
 */
function weekMiddle(week: { week_start: string; days: number }): number {
  return calendarDayOfDate(week.week_start) + (week.days - 1) / 2
}

/**
 * The fitness chart's first day: `FITNESS_LEAD_DAYS` before the plan's
 * first week, or the expected series' first week when that is earlier. The
 * measured weeks are asked for from this day too, so every expected week
 * has its measured one beside it once run.
 */
export function fitnessFirstDay(plan: PlanVersion): number {
  const raceDay = calendarDayOfDate(plan.goal.race_date)
  const planFirst = Math.min(raceDay, ...plan.weeks.map((w) => calendarDayOfDate(w.start_date)))
  const firstWeek = plan.provenance.expected_load?.weeks[0]
  return Math.min(
    planFirst - FITNESS_LEAD_DAYS,
    firstWeek === undefined ? Infinity : calendarDayOfDate(firstWeek.week_start),
  )
}

/**
 * The fitness chart's series: the version's stamped `expected_load` weeks,
 * and the measured weekly means from `GET /api/training-load` that fall in
 * the chart's span, from `fitnessFirstDay` to the race. A measured week
 * whose days run past race day is left out: its mean holds days after the
 * race, which the expected race week does not. Nothing is computed here but
 * where to draw.
 */
export function fitnessSeries(
  plan: PlanVersion,
  measuredWeeks: readonly LoadWeek[],
): {
  expected: FitnessWeek[]
  measured: FitnessWeek[]
  raceMorning: LoadPoint | null
  bridgedFrom: string[]
  firstDay: number
  raceDay: number
} {
  const stamp = plan.provenance.expected_load ?? null
  const raceDay = calendarDayOfDate(plan.goal.race_date)
  const expected = (stamp?.weeks ?? []).map((w) => ({
    day: weekMiddle(w),
    ctl: w.ctl_mean,
    atl: w.atl_mean,
    form: w.form_mean,
  }))
  const firstDay = fitnessFirstDay(plan)
  const measured = measuredWeeks
    .filter((w) => {
      const start = calendarDayOfDate(w.week_start)
      return start >= firstDay && start + w.days - 1 <= raceDay
    })
    .map((w) => ({
      day: weekMiddle(w),
      ctl: w.ctl_mean,
      atl: w.atl_mean,
      form: w.form_mean,
    }))
    .sort((a, b) => a.day - b.day)
  return {
    expected,
    measured,
    raceMorning: stamp?.race_morning ?? null,
    bridgedFrom: stamp?.bridged_from ?? [],
    firstDay,
    raceDay,
  }
}

/** A week's load as the week PDF and the copied text state it. */
export interface WeekLoadFigures {
  /** The stamped values at the end of the Sunday before the week, or null. */
  start: LoadPoint | null
  /** The stamped values at the end of the week's Sunday, or race morning in the race week, or null. */
  end: LoadPoint | null
  /** The day `start` is at, as `Sun 22 Nov`. */
  startLabel: string
  /** The day `end` is at: `Sun 29 Nov`, or `Race morning`. */
  endLabel: string
  /** Claude's note on running the week, or null. */
  note: string | null
}

/**
 * The week's stamped start and end and its note, read from the version.
 * Both points are null without an `expected_load` stamp, and on a stamp
 * written before weeks carried them.
 */
export function weekLoad(plan: PlanVersion, week: PlanVersion['weeks'][number]): WeekLoadFigures {
  const monday = calendarDayOfDate(week.start_date)
  const stamped = plan.provenance.expected_load?.weeks.find((w) => w.week_start === week.start_date)
  const raceDay = calendarDayOfDate(plan.goal.race_date)
  const raceWeek = raceDay >= monday && raceDay < monday + 7
  return {
    start: stamped?.start ?? null,
    end: stamped?.end ?? null,
    startLabel: `Sun ${dayMonthLabel(monday - 1)}`,
    endLabel: raceWeek ? 'Race morning' : `Sun ${dayMonthLabel(monday + 6)}`,
    note: week.load_note?.trim() || null,
  }
}
