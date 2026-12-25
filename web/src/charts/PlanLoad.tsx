import { Absent } from '../components/Absent'
import type { PlanMoment } from '../components/plan/planLoadMath'
import { calendarDayOfDate, wholeNumber } from '../format'
import { ChartReadout, ReadoutGuide, type ReadoutRow } from './ChartReadout'
import {
  PLAN_CHART_FALLBACK_WIDTH_PX,
  PLAN_CHART_HEIGHT_PX,
  linearScale,
  planWeekHeading,
  plotBox,
  roundedTopBar,
  stackedBar,
  volumeSlots,
  weekStride,
  wholeLadder,
} from './planChartMath'
import { PlanChartStats } from './PlanChartStats'
import { plannedLine, unknownWeekText, weekStat, withPlanned } from './planWeekStat'
import { settledText } from './chartStatus'
import type { ChartStatus } from './chartStatus'
import { PlotLoading } from './PlotLoading'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import styles from './PlanLoad.module.css'

/** One plan week, as `planLoadMath.weeklyLoad` gives it. */
export interface PlanLoadWeek {
  start: string
  /** Null for a week the version has no planned TRIMP for. */
  planned: number | null
  /** Null for a week that has not begun, or whose runs all lack heart rate. */
  run: number | null
  /**
   * The other cardio's TRIMP, no part of `run` or of the plan. Null as `run`
   * is, and until the load has answered. Drawn whatever `runsNote` says.
   */
  other: number | null
}

export interface PlanLoadProps {
  /** In date order; the first is `W1`. */
  weeks: PlanLoadWeek[]
  /**
   * Why weeks lack a planned bar, as `planLoadMath.plannedLoadNote` gives
   * it, or null when every week the version planned has one.
   */
  plannedNote: string | null
  /**
   * Why the runs' TRIMP is not known, or null once it is: loading, failed,
   * or no run so far with heart rate. While it is set no run bar is drawn,
   * since an unknown week would read as a week with no load.
   */
  runsNote: ChartStatus | null
  /** Where today falls in the plan, which picks the figure over the bars. */
  moment: PlanMoment
}

const WEEK_LABEL_DY = 16
const LADDER_LABEL_DX = 6

/** A TRIMP total, whole, with thousands grouped as the rest of the app groups them. */
function trimp(value: number): string {
  return wholeNumber(value)
}

/**
 * A week's readout: its planned TRIMP, the TRIMP of its runs and that of
 * its other cardio, in the key's swatches, each only when known, with a note
 * saying why a run's is not.
 */
function loadReadout(week: PlanLoadWeek, showRuns: boolean): { rows: ReadoutRow[]; notes: string[] } {
  const rows: ReadoutRow[] = []
  const notes: string[] = []
  if (week.planned === null) notes.push('No planned TRIMP')
  else
    rows.push({
      key: 'planned',
      name: 'Planned',
      swatch: <span className={`${styles.swatch} ${styles.swatchPlanned}`} />,
      value: `${trimp(week.planned)} TRIMP`,
    })
  if (showRuns) {
    if (week.run === null) notes.push('No TRIMP run: not begun, or no heart rate')
    else
      rows.push({
        key: 'run',
        name: 'Run',
        swatch: <span className={`${styles.swatch} ${styles.swatchRun}`} />,
        value: `${trimp(week.run)} TRIMP`,
      })
  }
  if (week.other !== null && week.other > 0)
    rows.push({
      key: 'other',
      name: 'Other cardio',
      swatch: <span className={`${styles.swatch} ${styles.swatchOther}`} />,
      value: `${trimp(week.other)} TRIMP`,
    })
  return { rows, notes }
}

/**
 * Weekly TRIMP, planned against run, in `PlanVolume`'s grammar: per plan
 * week a pale bar for the planned TRIMP and an ink bar for the TRIMP of
 * the runs done that week, both as `planLoadMath.weeklyLoad` gives them.
 * The week's other cardio, tennis or a ride, stands on the run bar in a
 * colour of its own: it is load the athlete carries, and no running done
 * ahead of the plan. The figure over the chart counts the runs alone.
 *
 * TRIMP has no unit, so the ladder is `wholeLadder`'s plain numbers. A week
 * without a planned TRIMP has no planned bar, `plannedNote` says why, and
 * what was run is drawn regardless. A week whose runs all lack heart rate
 * has no run bar, since a zero would read as an effortless week.
 */
export function PlanLoad({ weeks, plannedNote, runsNote, moment }: PlanLoadProps) {
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  if (weeks.length === 0) return <Absent reason="This plan has no weeks to chart." />
  const anyPlanned = weeks.some((w) => w.planned !== null)
  const showRuns = runsNote === null
  const loading = runsNote?.loading === true
  const anyOther = weeks.some((w) => (w.other ?? 0) > 0)
  // Without a plan to measure against, a done bar is worth drawing only above zero.
  const anyDone = anyOther || (showRuns && weeks.some((w) => (w.run ?? 0) > 0))
  const unknownWeek = unknownWeekText(moment, weeks, runsNote, 'load')
  const reasons = [plannedNote, runsNote?.text ?? null, unknownWeek].filter((n) => n !== null)
  if (!anyPlanned && !anyDone) return <Absent reason={reasons.length > 0 ? reasons.join(' ') : 'Nothing planned or run yet.'} />
  const notes = [plannedNote, settledText(runsNote), unknownWeek].filter((n) => n !== null)

  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX
  const height = PLAN_CHART_HEIGHT_PX
  const plot = plotBox(width, height)
  const largest = Math.max(
    ...weeks.map((w) => Math.max(w.planned ?? 0, (showRuns ? (w.run ?? 0) : 0) + (w.other ?? 0))),
  )
  const ladder = wholeLadder(largest)
  const y = linearScale(ladder.min, ladder.max, plot.bottom, plot.top)
  const slots = volumeSlots(weeks.length, plot.left, plot.right)
  const weekLabels = weekStride(slots.map((s) => s.centre))

  const described = weeks.map((w, i) => {
    const parts = [
      w.planned === null ? null : `${trimp(w.planned)} planned`,
      showRuns && w.run !== null ? `${trimp(w.run)} run` : null,
      w.other !== null && w.other > 0 ? `${trimp(w.other)} other cardio` : null,
    ].filter((p) => p !== null)
    return `W${String(i + 1)}: ${parts.length === 0 ? 'nothing planned' : parts.join(', ')}.`
  })
  const { hover, x: hoverX, panelProps } = hoverAt(
    slots.map((s) => s.centre),
    plot.left,
    plot.right,
  )
  const hovered = hover === null ? undefined : weeks[hover.index]

  const label = ['Weekly load, planned against run.', ...reasons, ...described].join(' ')

  return (
    <div className={styles.chart} data-chart="">
      <PlanChartStats
        {...withPlanned(
          weekStat(moment, weeks, trimp, 'TRIMP', runsNote),
          plannedLine(weeks.flatMap((w) => (w.planned === null ? [] : [w.planned])), trimp, 'TRIMP'),
        )}
      />
      <ul className={styles.key} aria-hidden="true" data-part="key">
        {anyPlanned && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchPlanned}`} />
            Planned
          </li>
        )}
        {(showRuns || loading) && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchRun}`} />
            Run
          </li>
        )}
        {anyOther && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchOther}`} />
            Other cardio
          </li>
        )}
      </ul>
      {/* The status line rides with the plot, in the card's plot row. */}
      <div className={styles.body} data-part="panel">
      {notes.length > 0 && (
        <p className={styles.note} role="status">
          {notes.join(' ')}
        </p>
      )}
      <div className={styles.panel} ref={panelRef} {...panelProps}>
        <svg className={styles.svg} viewBox={`0 0 ${String(width)} ${String(height)}`} role="img" aria-label={label}>
          {ladder.ticks.map((t) => (
            <g key={t}>
              <line className={styles.rule} x1={plot.left} x2={plot.right} y1={y(t)} y2={y(t)} />
              <text className={styles.axisLabel} x={plot.right + LADDER_LABEL_DX} y={y(t)} dominantBaseline="middle">
                {trimp(t)}
              </text>
            </g>
          ))}
          {weeks.map((w, i) => {
            const slot = slots[i]
            if (slot === undefined) return null
            const week = String(i + 1)
            const run = showRuns ? (w.run ?? 0) : 0
            const other = w.other ?? 0
            const hasDone = (showRuns && w.run !== null) || other > 0
            // A bar without its partner stands on the week's label.
            const lone = slot.centre - slot.barWidth / 2
            const paired = w.planned !== null && hasDone
            const done = stackedBar(paired ? slot.runX : lone, y(run), y(run + other), slot.barWidth, plot.bottom)
            return (
              <g key={w.start}>
                {w.planned !== null && (
                  <path
                    className={styles.planned}
                    data-bar="planned"
                    data-week={week}
                    d={roundedTopBar(paired ? slot.plannedX : lone, y(w.planned), slot.barWidth, plot.bottom)}
                  />
                )}
                {hasDone && done.lower !== null && (
                  <path className={styles.run} data-bar="run" data-week={week} d={done.lower} />
                )}
                {hasDone && done.upper !== null && (
                  <path className={styles.other} data-bar="other" data-week={week} d={done.upper} />
                )}
                {weekLabels[i] === true && (
                  <text className={styles.axisLabel} x={slot.centre} y={plot.bottom + WEEK_LABEL_DY} textAnchor="middle">
                    W{week}
                  </text>
                )}
              </g>
            )
          })}
          {hoverX !== null && <ReadoutGuide x={hoverX} top={plot.top} bottom={plot.bottom} />}
        </svg>
        <PlotLoading statuses={[runsNote]} />
        {hover !== null && hovered !== undefined && (
          <ChartReadout
            heading={planWeekHeading(hover.index + 1, calendarDayOfDate(hovered.start))}
            {...loadReadout(hovered, showRuns)}
            anchorPx={hover.anchorPx}
            panelWidthPx={hover.panelWidthPx}
            testId="plan-load-readout"
          />
        )}
      </div>
      </div>
    </div>
  )
}
