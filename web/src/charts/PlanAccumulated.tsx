import { Absent } from '../components/Absent'
import { totalThrough, type Accumulated, type StepPoint } from '../components/plan/planProgressMath'
import { NO_VALUE, calendarDayLabel, dayMonthLabel, distance as distanceText, wholeNumber } from '../format'
import { ChartReadout, ReadoutGuide, type ReadoutRow } from './ChartReadout'
import {
  PLAN_CHART_FALLBACK_WIDTH_PX,
  PLAN_CHART_HEIGHT_PX,
  distanceLadder,
  linearScale,
  plotBox,
  spanEndLabels,
  wholeLadder,
} from './planChartMath'
import type { Ladder } from './planChartMath'
import { PlanChartStats } from './PlanChartStats'
import type { PlanChartStat } from './PlanChartStats'
import { settledText } from './chartStatus'
import type { ChartStatus } from './chartStatus'
import { PlotLoading } from './PlotLoading'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import styles from './PlanAccumulated.module.css'

export type AccumulatedUnit = 'distance' | 'load'

export interface PlanAccumulatedProps {
  unit: AccumulatedUnit
  /** `planProgressMath.accumulatedDistance` or `accumulatedLoad`, in `unit`'s own. */
  series: Accumulated
  /** Today's local calendar day, where the run line ends. */
  todayDay: number
  /** Why what was run is not drawn: it loads, it failed, or no run so far has a load; null when it is. */
  runsNote: ChartStatus | null
}

/** The rule the load's planned line rests on, for the card's `About`. */
export const LOAD_ASSUMPTION =
  "The plan prices its load by the week, so each week's planned TRIMP is shared over its sessions by their planned time."

const LADDER_LABEL_DX = 6
const DATE_LABEL_DY = 16
const TODAY_LABEL_DY = -6

interface Unit {
  name: AccumulatedUnit
  /** A total as the stat row writes it, without the unit. */
  figure: (value: number) => string
  /** A rule's label on the ladder. */
  tick: (value: number) => string
  unit: string
  ladder: (max: number) => Ladder
  /** The text alternative's figure, with its unit. */
  spoken: (value: number) => string
}

const DISTANCE: Unit = {
  name: 'distance',
  figure: (m) => (m / 1000).toFixed(1),
  tick: (m) => distanceText(m, 0),
  unit: 'km',
  ladder: distanceLadder,
  spoken: (m) => `${(m / 1000).toFixed(1)} km`,
}

const LOAD: Unit = {
  name: 'load',
  figure: wholeNumber,
  tick: wholeNumber,
  unit: 'TRIMP',
  ladder: wholeLadder,
  spoken: (t) => `${wholeNumber(t)} TRIMP`,
}

const UNITS = { distance: DISTANCE, load: LOAD } as const satisfies Record<AccumulatedUnit, Unit>

/**
 * The weeks the planned line leaves out, in the open: it says how the line
 * must be read now, where the assumption under it is method, behind the mark.
 */
function unplannedText(load: Accumulated): string | null {
  const n = load.unplannedWeeks
  if (n === 0) return null
  return `${n === 1 ? 'One week has' : `${String(n)} weeks have`} no planned TRIMP and add${n === 1 ? 's' : ''} none.`
}

/** A step line's points: flat until each step's day, where it rises. */
function stepPath(steps: readonly StepPoint[], fromDay: number, toDay: number, x: (d: number) => number, y: (v: number) => number): string {
  const points: [number, number][] = [[x(fromDay), y(0)]]
  let value = 0
  for (const s of steps) {
    if (s.day > toDay) break
    const day = Math.max(s.day, fromDay)
    points.push([x(day), y(value)], [x(day), y(s.value)])
    value = s.value
  }
  points.push([x(toDay), y(value)])
  return points.map(([px, py]) => `${String(px)},${String(py)}`).join(' ')
}

/**
 * Planned against run, added up day by day over the plan, in distance or
 * in load: the planned line in the progress dashes' todo grey and the run
 * line in their done ink, both stepping on the days the plan puts its
 * amounts and the runs were run, over the plan's own days (`planBounds`). The run
 * line ends today, under a dotted rule. Over them stands what was run so
 * far against what was planned by today.
 *
 * Distance's planned line needs no assumption, since a plan dates every
 * session's distance. Load, Banister's TRIMP, rests on sharing each week's
 * planned TRIMP over its sessions (`LOAD_ASSUMPTION`), which the card puts
 * behind its mark. The other cardio's load is a line of its own from zero,
 * since the plan holds none of it, and is drawn also when no run could be
 * weighed; the weeks the plan priced no TRIMP for are said here, since they
 * change how the line must be read.
 */
export function PlanAccumulated({ unit: name, series, todayDay, runsNote }: PlanAccumulatedProps) {
  const unit = UNITS[name]
  const unplanned = name === 'load' ? unplannedText(series) : null
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX
  const height = PLAN_CHART_HEIGHT_PX
  const plot = plotBox(width, height)
  const { firstDay, lastDay } = series
  const run = runsNote === null ? series.run : null
  const runEnd = Math.min(todayDay, lastDay)
  const begun = todayDay >= firstDay
  const showRun = run !== null && begun
  const showOther = begun && series.other.length > 0
  const loading = runsNote?.loading === true && begun
  const note = settledText(runsNote)
  const anyPlanned = series.planned.length > 0
  if (!anyPlanned && !showRun && !showOther && !loading) {
    const reasons = [unplanned, note].filter((n) => n !== null)
    return <Absent reason={reasons.length > 0 ? reasons.join(' ') : 'Nothing planned or run yet.'} />
  }
  const otherSoFar = showOther ? (series.other.at(-1)?.value ?? 0) : 0
  const ladder = unit.ladder(Math.max(series.plannedTotal, showRun ? (series.runSoFar ?? 0) : 0, otherSoFar))
  const x = linearScale(firstDay, lastDay, plot.left, plot.right)
  const y = linearScale(ladder.min, ladder.max, plot.bottom, plot.top)
  const [firstLabel, lastLabel] = spanEndLabels(firstDay, lastDay)
  const todayShown = todayDay >= firstDay && todayDay <= lastDay

  // Against what was planned by today while the plan runs, and alone after it.
  const over = todayDay > lastDay
  const stats: PlanChartStat[] =
    !loading && (!showRun || series.runSoFar === null)
      ? []
      : [
          {
            ...(name === 'distance' ? { icon: 'distance' as const } : {}),
            label: over ? 'In all' : 'Run so far',
            value: loading ? NO_VALUE : unit.figure(series.runSoFar ?? 0),
            unit: over || !anyPlanned ? unit.unit : `of ${unit.figure(series.plannedByToday)} ${unit.unit} planned by today`,
          },
        ]
  const figures = [
    ...(anyPlanned ? [`${unit.spoken(series.plannedTotal)} planned in all`] : []),
    ...(anyPlanned && todayShown ? [`${unit.spoken(series.plannedByToday)} planned by today`] : []),
    ...(showRun && series.runSoFar !== null ? [`${unit.spoken(series.runSoFar)} run so far`] : []),
    ...(showOther ? [`${unit.spoken(otherSoFar)} of other cardio so far`] : []),
  ]
  // Every day of the span reads out: the lines step on any of them.
  const days = Array.from({ length: Math.max(0, lastDay - firstDay) + 1 }, (_, i) => firstDay + i)
  const { hover, x: hoverX, panelProps } = hoverAt(days.map(x), plot.left, plot.right)
  const hoveredDay = hover === null ? undefined : days[hover.index]
  const readoutRows: ReadoutRow[] =
    hoveredDay === undefined
      ? []
      : [
          ...(anyPlanned
            ? [
                {
                  key: 'planned',
                  name: 'Planned',
                  swatch: <span className={`${styles.swatch} ${styles.swatchPlanned}`} />,
                  value: unit.spoken(totalThrough(series.planned, hoveredDay)),
                },
              ]
            : []),
          ...(showRun && hoveredDay <= runEnd
            ? [
                {
                  key: 'run',
                  name: 'Run',
                  swatch: <span className={`${styles.swatch} ${styles.swatchRun}`} />,
                  value: unit.spoken(totalThrough(run, hoveredDay)),
                },
              ]
            : []),
          ...(showOther && hoveredDay <= runEnd
            ? [
                {
                  key: 'other',
                  name: 'Other cardio',
                  swatch: <span className={`${styles.swatch} ${styles.swatchOther}`} />,
                  value: unit.spoken(totalThrough(series.other, hoveredDay)),
                },
              ]
            : []),
        ]

  const label = [
    `Accumulated ${unit.name}, ${anyPlanned ? 'planned against run' : showRun || loading ? 'run' : 'other cardio'}, ${dayMonthLabel(firstDay)} to ${dayMonthLabel(lastDay)}${figures.length > 0 ? `: ${figures.join(', ')}` : ''}.`,
    runsNote?.text ?? '',
  ]
    .filter((s) => s !== '')
    .join(' ')

  return (
    <div className={styles.chart} data-chart="">
      <PlanChartStats stats={stats} line={anyPlanned ? `${unit.figure(series.plannedTotal)} ${unit.unit} planned in all` : null} />
      {unplanned !== null && <p className={styles.note}>{unplanned}</p>}
      {note !== null && (
        <p className={styles.note} role="status">
          {note}
        </p>
      )}
      <ul className={styles.key} aria-hidden="true" data-part="key">
        {anyPlanned && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchPlanned}`} />
            Planned
          </li>
        )}
        {(showRun || loading) && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchRun}`} />
            Run
          </li>
        )}
        {showOther && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchOther}`} />
            Other cardio
          </li>
        )}
      </ul>
      <div className={styles.panel} ref={panelRef} data-part="panel" {...panelProps}>
        <svg className={styles.svg} viewBox={`0 0 ${String(width)} ${String(height)}`} role="img" aria-label={label}>
          {ladder.ticks.map((t) => (
            <g key={t}>
              <line className={styles.rule} x1={plot.left} x2={plot.right} y1={y(t)} y2={y(t)} />
              <text className={styles.axisLabel} x={plot.right + LADDER_LABEL_DX} y={y(t)} dominantBaseline="middle">
                {unit.tick(t)}
              </text>
            </g>
          ))}
          {todayShown && (
            <g>
              <line
                className={styles.today}
                data-mark="today"
                x1={x(todayDay)}
                x2={x(todayDay)}
                y1={plot.top}
                y2={plot.bottom}
              />
              <text
                className={styles.todayLabel}
                x={x(todayDay)}
                y={plot.top + TODAY_LABEL_DY}
                textAnchor={x(todayDay) > (plot.left + plot.right) / 2 ? 'end' : 'start'}
              >
                Today
              </text>
            </g>
          )}
          {anyPlanned && (
            <polyline
              className={`${styles.line} ${styles.planned}`}
              data-series="planned"
              points={stepPath(series.planned, firstDay, lastDay, x, y)}
            />
          )}
          {showOther && (
            <polyline
              className={`${styles.line} ${styles.other}`}
              data-series="other"
              points={stepPath(series.other, firstDay, runEnd, x, y)}
            />
          )}
          {showRun && (
            <polyline
              className={`${styles.line} ${styles.run}`}
              data-series="run"
              points={stepPath(run, firstDay, runEnd, x, y)}
            />
          )}
          <text className={styles.axisLabel} x={plot.left} y={plot.bottom + DATE_LABEL_DY} textAnchor="start">
            {firstLabel}
          </text>
          <text className={styles.axisLabel} x={plot.right} y={plot.bottom + DATE_LABEL_DY} textAnchor="end">
            {lastLabel}
          </text>
          {hoverX !== null && <ReadoutGuide x={hoverX} top={plot.top} bottom={plot.bottom} />}
        </svg>
        <PlotLoading statuses={[runsNote]} />
        {hover !== null && hoveredDay !== undefined && (
          <ChartReadout
            heading={calendarDayLabel(hoveredDay)}
            rows={readoutRows}
            notes={anyPlanned ? [] : [`No planned ${unit.name}`]}
            anchorPx={hover.anchorPx}
            panelWidthPx={hover.panelWidthPx}
            testId={`accumulated-${unit.name}-readout`}
          />
        )}
      </div>
    </div>
  )
}
