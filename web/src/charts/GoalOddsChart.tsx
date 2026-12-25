import { calendarDate, calendarDayOfDate, duration } from '../format'
import { ChartReadout, ReadoutGuide } from './ChartReadout'
import { chanceLabel, GOAL_ODDS_HEIGHT_PX, layoutOdds, oddsDescription, type OddsPoint } from './goalOddsMath'
import { linearScale, PLAN_CHART_FALLBACK_WIDTH_PX, spanEndLabels } from './planChartMath'
import { useChartKeys } from './useChartKeys'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import styles from './GoalOddsChart.module.css'

const DOT_RADIUS_PX = 4
/** As wide as the line. */
const LONE_DAY_RADIUS_PX = 2.5
const DATE_LABEL_DY = 17
const CHANGE_LABEL_DY = -7
const RULES = [0, 0.5, 1]

/**
 * The chance of the target on each day, 0 to 100%, small enough to sit in
 * the on-track card's fold. The line breaks where the target or the race date
 * changed, at a dashed rule named with the new one, so a harder target is
 * not read as lost fitness. A day reads out under the pointer, on a tap or
 * with the arrow keys; a screen reader has the ends and every change in
 * the chart's name.
 */
export function GoalOddsChart({ points }: { points: readonly OddsPoint[] }) {
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX
  const { plot, marks, runs, changes } = layoutOdds(points, width)
  const { hover, panelProps } = hoverAt(
    marks.map((m) => m.x),
    plot.left - DOT_RADIUS_PX,
    plot.right + DOT_RADIUS_PX,
  )
  const { active: activeIndex, release, keyProps } = useChartKeys(marks.length, hover?.index ?? null)

  const first = marks[0]
  const last = marks.at(-1)
  if (first === undefined || last === undefined) return null
  const active = activeIndex === null ? undefined : marks[activeIndex]
  const y = linearScale(0, 1, plot.bottom, plot.top)
  const [from, to] = spanEndLabels(calendarDayOfDate(first.point.local_date), calendarDayOfDate(last.point.local_date))

  return (
    <div
      className={styles.panel}
      ref={panelRef}
      role="group"
      aria-label="Chance over time"
      {...keyProps}
      onMouseMove={(event) => {
        release()
        panelProps.onMouseMove(event)
      }}
      onMouseLeave={panelProps.onMouseLeave}
    >
      <svg
        className={styles.svg}
        viewBox={`0 0 ${String(width)} ${String(GOAL_ODDS_HEIGHT_PX)}`}
        role="img"
        aria-label={oddsDescription(points)}
      >
        {RULES.map((share) => (
          <g key={share}>
            <line className={styles.rule} x1={plot.left} x2={plot.right} y1={y(share)} y2={y(share)} />
            <text className={styles.axisLabel} data-label="chance" x={width} y={y(share)} dy="0.35em" textAnchor="end">
              {`${String(share * 100)}%`}
            </text>
          </g>
        ))}
        {changes.map((change, i) => (
          <g key={change.x}>
            {i > 0 && (
              <line className={styles.change} data-mark="change" x1={change.x} x2={change.x} y1={plot.top} y2={plot.bottom} />
            )}
            {change.labelX !== null && (
              <text className={styles.axisLabel} data-label="change" x={change.labelX} y={plot.top + CHANGE_LABEL_DY}>
                {change.text}
              </text>
            )}
          </g>
        ))}
        {active !== undefined && <ReadoutGuide x={active.x} top={plot.top} bottom={plot.bottom} />}
        {runs.map((run) => {
          const [start, next] = run
          if (start === undefined) return null
          // One day alone has no segment to stroke, so it is a dot.
          if (next === undefined) {
            return <circle key={start.point.local_date} className={styles.dot} data-mark="lone-day" cx={start.x} cy={start.y} r={LONE_DAY_RADIUS_PX} />
          }
          return (
            <polyline
              key={start.point.local_date}
              className={styles.line}
              data-mark="line"
              points={run.map((m) => `${String(m.x)},${String(m.y)}`).join(' ')}
            />
          )
        })}
        <circle className={styles.dot} data-mark="latest" cx={last.x} cy={last.y} r={DOT_RADIUS_PX} />
        {active !== undefined && <circle className={styles.dot} data-mark="active" cx={active.x} cy={active.y} r={DOT_RADIUS_PX} />}
        <text className={styles.axisLabel} data-label="date" x={plot.left} y={plot.bottom + DATE_LABEL_DY}>
          {from}
        </text>
        <text className={styles.axisLabel} data-label="date" x={plot.right} y={plot.bottom + DATE_LABEL_DY} textAnchor="end">
          {to}
        </text>
      </svg>
      {active !== undefined && (
        <ChartReadout
          heading={calendarDate(active.point.local_date)}
          rows={[
            { key: 'chance', name: 'Chance', value: chanceLabel(active.point.probability) },
            { key: 'target', name: 'Target', value: duration(active.point.target_time_s) },
            { key: 'race', name: 'Race', value: calendarDate(active.point.race_date) },
          ]}
          anchorPx={active.x}
          panelWidthPx={width}
          testId="goal-odds-readout"
        />
      )}
    </div>
  )
}
