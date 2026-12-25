import type { IconName } from '../components/Icon'
import { NO_VALUE } from '../format'
import type { PlanMoment } from '../components/plan/planLoadMath'
import type { ChartStatus } from './chartStatus'
import type { PlanChartStat } from './PlanChartStats'

/** A plan week as a weekly chart weighs it: planned and run in its unit, each null when not known. */
export interface WeighedWeek {
  start: string
  planned: number | null
  run: number | null
}

/**
 * The one figure a weekly chart leads with: what this week has against its
 * plan, and once the plan is over what was run in all. None before the
 * plan, none while `runsNote` says why no run is drawn, and none for a week
 * whose runs could not be weighed (`unknownWeekText`); while the runs load it holds `–`.
 */
export function weekStat(
  moment: PlanMoment,
  weeks: readonly WeighedWeek[],
  figure: (value: number) => string,
  unit: string,
  runsNote: ChartStatus | null,
  icon?: IconName,
): PlanChartStat[] {
  const marked = icon === undefined ? {} : { icon }
  const loading = runsNote?.loading === true
  if (moment.kind === 'before' || (runsNote !== null && !loading)) return []
  if (moment.kind === 'after') {
    const run = weeks.reduce((sum, w) => sum + (w.run ?? 0), 0)
    return [{ ...marked, label: 'In all', value: loading ? NO_VALUE : figure(run), unit }]
  }
  const week = weeks.find((w) => w.start === moment.start)
  if (week === undefined || (week.run === null && !loading)) return []
  return [
    {
      ...marked,
      label: 'This week',
      value: loading || week.run === null ? NO_VALUE : figure(week.run),
      unit: week.planned === null ? unit : `of ${figure(week.planned)} ${unit}`,
    },
  ]
}

/** Why this week has no figure and no run bar once the runs are in, or null when it has them. */
export function unknownWeekText(
  moment: PlanMoment,
  weeks: readonly { start: string; run: unknown }[],
  runsNote: ChartStatus | null,
  measure: 'load' | 'zones',
): string | null {
  if (runsNote !== null || moment.kind !== 'week') return null
  if (weeks.find((w) => w.start === moment.start)?.run !== null) return null
  return measure === 'load'
    ? 'No run this week has heart rate, so no running load is drawn for it.'
    : 'No run this week has heart-rate zones, so no zones are drawn for it.'
}

/** What a plan holds and its biggest week, `431.0 km planned, 53.0 km in the biggest week`, or null with nothing planned. */
export function plannedLine(planned: readonly number[], amount: (value: number) => string, unit: string): string | null {
  if (planned.length === 0) return null
  const total = planned.reduce((sum, v) => sum + v, 0)
  return `${amount(total)} ${unit} planned, ${amount(Math.max(...planned))} ${unit} in the biggest week`
}

/**
 * The week's figure with what the plan holds in all behind its mark, or that
 * sentence on a line of its own while there is no figure to put it by.
 */
export function withPlanned(stats: PlanChartStat[], planned: string | null): { stats: PlanChartStat[]; line: string | null } {
  if (stats.length === 0 || planned === null) return { stats, line: planned }
  return { stats: stats.map((stat) => ({ ...stat, about: planned })), line: null }
}
