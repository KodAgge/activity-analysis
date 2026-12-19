import { useState } from 'react'
import { About } from '../components/About'
import { Segmented } from '../components/Segmented'
import { PlanCard } from '../components/plan/PlanCard'
import { totalThrough, type Accumulated, type StepPoint } from '../components/plan/planProgressMath'
import { calendarDayLabel, dayMonthLabel, distance as distanceText } from '../format'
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
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import styles from './PlanAccumulated.module.css'

export type AccumulatedView = 'distance' | 'load'

export interface PlanAccumulatedProps {
  /** `planProgressMath.accumulatedDistance`. */
  distance: Accumulated
  /** `planProgressMath.accumulatedLoad`. */
  load: Accumulated
  /** Today's local calendar day, where the run line ends. */
  todayDay: number
  /** Why the runs' distances are not drawn, while they load or after they failed; null once in. */
  distanceNote: string | null
  /** The same for the runs' TRIMP. */
  loadNote: string | null
}

const VIEW_OPTIONS = [
  { value: 'distance', label: 'Distance' },
  { value: 'load', label: 'Load' },
] as const satisfies readonly { value: AccumulatedView; label: string }[]

/** The load view's statement of the rule its planned line rests on. */
export const LOAD_ASSUMPTION =
  "The plan prices its load by the week, so each week's planned TRIMP is shared over its sessions by their planned time."

const LADDER_LABEL_DX = 6
const DATE_LABEL_DY = 16
const TODAY_LABEL_DY = -6

interface Unit {
  name: AccumulatedView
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
  figure: (t) => Math.round(t).toLocaleString('en-GB'),
  tick: (t) => Math.round(t).toLocaleString('en-GB'),
  unit: 'TRIMP',
  ladder: wholeLadder,
  spoken: (t) => `${Math.round(t).toLocaleString('en-GB')} TRIMP`,
}

/**
 * Planned against run, added up day by day over the plan, in distance or
 * in load: a card of its own with a two-option switch on its title's line
 * that swaps one view for the other in place. Distance is the default:
 * its planned line needs no assumption, since a plan dates every
 * session's distance. Load, Banister's TRIMP, rests on sharing each
 * week's planned TRIMP over its sessions (`LOAD_ASSUMPTION`), which the
 * view states under its stat row.
 *
 * Both views are rendered and the one not chosen is hidden by CSS, so the
 * switch is React state alone and works in the offline snapshot; on paper
 * the switch is left off and distance shows, whichever is chosen.
 */
export function PlanAccumulated({ distance, load, todayDay, distanceNote, loadNote }: PlanAccumulatedProps) {
  const [view, setView] = useState<AccumulatedView>('distance')
  return (
    <PlanCard
      title="Accumulated"
      note="Planned against run, added up day by day over the plan."
      aside={
        <Segmented
          legend="Accumulate"
          legendHidden
          options={VIEW_OPTIONS}
          value={view}
          onChange={setView}
          className={styles.switch}
        />
      }
    >
      <div className={styles.views} data-view={view}>
        <div className={styles.distance} data-testid="accumulated-distance">
          <AccumulatedChart series={distance} unit={DISTANCE} todayDay={todayDay} runsNote={distanceNote} />
        </div>
        <div className={styles.load} data-testid="accumulated-load">
          <AccumulatedChart
            series={load}
            unit={LOAD}
            todayDay={todayDay}
            runsNote={loadNote}
            assumption={LOAD_ASSUMPTION}
            unplanned={unplannedText(load)}
          />
        </div>
      </div>
    </PlanCard>
  )
}

/**
 * The weeks the planned line leaves out, in the open: it says how the line
 * must be read now, where the assumption under it is method and folds.
 */
function unplannedText(load: Accumulated): string | null {
  const n = load.unplannedWeeks
  if (n === 0) return null
  return `${n === 1 ? 'One week has' : `${String(n)} weeks have`} no planned TRIMP and add${n === 1 ? 's' : ''} none.`
}

interface AccumulatedChartProps {
  series: Accumulated
  unit: Unit
  todayDay: number
  runsNote: string | null
  /** How the planned line is made, folded into `About` under the key. */
  assumption?: string
  /** What the planned line leaves out, stated in the open; null for nothing. */
  unplanned?: string | null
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
 * One view: its stat row, the planned line in the progress dashes' todo
 * grey and the run line in their done ink, both stepping on the days the
 * plan puts its amounts and the runs were run, from the first Monday to
 * the race. The run line ends today, under a dotted rule.
 */
function AccumulatedChart({ series, unit, todayDay, runsNote, assumption, unplanned = null }: AccumulatedChartProps) {
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX
  const height = PLAN_CHART_HEIGHT_PX
  const plot = plotBox(width, height)
  const { firstDay, raceDay } = series
  const run = runsNote === null ? series.run : null
  const runEnd = Math.min(todayDay, raceDay)
  const showRun = run !== null && todayDay >= firstDay
  const ladder = unit.ladder(Math.max(series.plannedTotal, showRun ? (series.runSoFar ?? 0) : 0))
  const x = linearScale(firstDay, raceDay, plot.left, plot.right)
  const y = linearScale(ladder.min, ladder.max, plot.bottom, plot.top)
  const [firstLabel, lastLabel] = spanEndLabels(firstDay, raceDay)
  const todayShown = todayDay >= firstDay && todayDay <= raceDay

  const stats: PlanChartStat[] = [
    ...(showRun && series.runSoFar !== null ? [{ label: 'Run so far', value: unit.figure(series.runSoFar), unit: unit.unit }] : []),
    ...(todayShown ? [{ label: 'Planned by today', value: unit.figure(series.plannedByToday), unit: unit.unit }] : []),
    { label: 'Planned in all', value: unit.figure(series.plannedTotal), unit: unit.unit },
  ]
  const figures = [
    `${unit.spoken(series.plannedTotal)} planned in all`,
    ...(todayShown ? [`${unit.spoken(series.plannedByToday)} planned by today`] : []),
    ...(showRun && series.runSoFar !== null ? [`${unit.spoken(series.runSoFar)} run so far`] : []),
  ]
  // Every day of the span reads out: the lines step on any of them.
  const days = Array.from({ length: Math.max(0, raceDay - firstDay) + 1 }, (_, i) => firstDay + i)
  const { hover, x: hoverX, panelProps } = hoverAt(days.map(x), plot.left, plot.right)
  const hoveredDay = hover === null ? undefined : days[hover.index]
  const readoutRows: ReadoutRow[] =
    hoveredDay === undefined
      ? []
      : [
          {
            key: 'planned',
            name: 'Planned',
            swatch: <span className={`${styles.swatch} ${styles.swatchPlanned}`} />,
            value: unit.spoken(totalThrough(series.planned, hoveredDay)),
          },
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
        ]

  const label = [
    `Accumulated ${unit.name}, planned against run, ${dayMonthLabel(firstDay)} to ${dayMonthLabel(raceDay)}: ${figures.join(', ')}.`,
    runsNote ?? '',
  ]
    .filter((s) => s !== '')
    .join(' ')

  return (
    <div className={styles.chart} data-chart="">
      <PlanChartStats stats={stats} />
      {unplanned !== null && <p className={styles.note}>{unplanned}</p>}
      {runsNote !== null && (
        <p className={styles.note} role="status">
          {runsNote}
        </p>
      )}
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
          <polyline
            className={`${styles.line} ${styles.planned}`}
            data-series="planned"
            points={stepPath(series.planned, firstDay, raceDay, x, y)}
          />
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
        {hover !== null && hoveredDay !== undefined && (
          <ChartReadout
            heading={calendarDayLabel(hoveredDay)}
            rows={readoutRows}
            anchorPx={hover.anchorPx}
            panelWidthPx={hover.panelWidthPx}
            testId={`accumulated-${unit.name}-readout`}
          />
        )}
      </div>
      <ul className={styles.key} aria-hidden="true" data-part="key">
        <li>
          <span className={`${styles.swatch} ${styles.swatchPlanned}`} />
          Planned
        </li>
        {showRun && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchRun}`} />
            Run
          </li>
        )}
      </ul>
      {assumption !== undefined && (
        <About className={styles.about}>
          <p>{assumption}</p>
        </About>
      )}
    </div>
  )
}
