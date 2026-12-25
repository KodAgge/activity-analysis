import { distance, duration } from '../format'
import { ChartReadout, ReadoutGuide, type ReadoutRow } from './ChartReadout'
import { linearScale, PLAN_CHART_FALLBACK_WIDTH_PX } from './planChartMath'
import { useChartKeys } from './useChartKeys'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import {
  distanceRules,
  HALO_RADIUS_PX,
  monthLabels,
  noRunsText,
  WEEKLY_DISTANCE_HEIGHT_PX,
  weeklyDistanceDescription,
  weeklyDistancePlot,
  weekPositions,
  type DistanceWeek,
} from './weeklyDistanceMath'
import { periodHeading } from './zoneAreaMath'
import styles from './WeeklyDistance.module.css'

export interface WeeklyDistanceProps {
  /**
   * The last `WEEKS_SHOWN` weeks, or fewer, of the dense weekly series,
   * oldest first and zeros included: a week without a run is a point on
   * zero, never a gap the line jumps over.
   */
  weeks: readonly DistanceWeek[]
  /** Today's local date, ISO: the week holding it reads `so far`. */
  today: string
}

const RING_RADIUS_PX = 4
const LATEST_RADIUS_PX = 5.5
/** The month names' baseline under the zero rule, clear of a halo on it. */
const MONTH_LABEL_DY = 26

/**
 * Distance run in each of the last weeks, the way Strava draws it, at the
 * maintainer's request of 2026-12-22: a line through one ring per week over
 * a tinted area, the latest week a solid dot in a halo with a line down to
 * the axis, three rules labelled on the right and month names underneath.
 *
 * A week reads out under the pointer, on a tap, or with the arrow keys,
 * Home and End once the chart has focus. A screen reader has every week in
 * the chart's name.
 */
export function WeeklyDistance({ weeks, today }: WeeklyDistanceProps) {
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()

  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX
  const plot = weeklyDistancePlot(width)
  const xs = weekPositions(weeks.length, plot.left, plot.right)
  const { max, rules } = distanceRules(weeks)
  const y = linearScale(0, max, plot.bottom, plot.top)
  const points = weeks.map((week, i) => ({ week, x: xs[i] ?? plot.right, y: y(week.distance_m) }))
  // Out to the halo's edge, so the whole of the outermost weeks' marks reads.
  const { hover, panelProps } = hoverAt(xs, plot.left - HALO_RADIUS_PX, plot.right + HALO_RADIUS_PX)
  const { active: activeIndex, release, keyProps } = useChartKeys(points.length, hover?.index ?? null)

  const first = points[0]
  const latest = points.at(-1)
  if (first === undefined || latest === undefined) return null

  const last = points.length - 1
  const active = activeIndex === null ? undefined : points[activeIndex]
  const line = points.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')

  return (
    <div
      className={styles.panel}
      ref={panelRef}
      role="group"
      aria-label="Weekly distance"
      {...keyProps}
      onMouseMove={(event) => {
        release()
        panelProps.onMouseMove(event)
      }}
      onMouseLeave={panelProps.onMouseLeave}
    >
      <svg
        className={styles.svg}
        viewBox={`0 0 ${String(width)} ${String(WEEKLY_DISTANCE_HEIGHT_PX)}`}
        role="img"
        aria-label={weeklyDistanceDescription(weeks, today)}
      >
        {rules.map((rule) => (
          <g key={rule.metres}>
            <line className={styles.rule} data-mark="rule" x1={plot.left} x2={plot.right} y1={y(rule.metres)} y2={y(rule.metres)} />
            <text className={styles.axisLabel} data-label="distance" x={width} y={y(rule.metres)} dy="0.35em" textAnchor="end">
              {rule.label}
            </text>
          </g>
        ))}
        <polygon
          className={styles.area}
          data-mark="area"
          points={`${String(first.x)},${String(plot.bottom)} ${line} ${String(latest.x)},${String(plot.bottom)}`}
        />
        {active !== undefined && <ReadoutGuide x={active.x} top={plot.top} bottom={plot.bottom} />}
        <polyline className={styles.line} data-mark="line" points={line} />
        <line className={styles.line} data-mark="drop" x1={latest.x} x2={latest.x} y1={latest.y} y2={plot.bottom} />
        <circle className={styles.halo} data-mark="halo" cx={latest.x} cy={latest.y} r={HALO_RADIUS_PX} />
        {points.map((p, i) => (
          <circle
            key={p.week.period_start}
            className={i === last || i === activeIndex ? styles.solid : styles.ring}
            data-mark={i === last ? 'latest' : 'week'}
            cx={p.x}
            cy={p.y}
            r={i === last ? LATEST_RADIUS_PX : RING_RADIUS_PX}
          />
        ))}
        {monthLabels(weeks, xs).map((month) => (
          <text key={month.key} className={`${styles.axisLabel} ${styles.month}`} data-label="month" x={month.x} y={plot.bottom + MONTH_LABEL_DY}>
            {month.text}
          </text>
        ))}
      </svg>
      {active !== undefined && (
        <ChartReadout
          heading={periodHeading('week', active.week.period_start, today)}
          rows={readoutRows(active.week)}
          notes={active.week.runs === 0 ? [noRunsText(active.week, today)] : []}
          anchorPx={active.x}
          panelWidthPx={width}
          testId="weekly-distance-readout"
        />
      )}
    </div>
  )
}

function readoutRows(week: DistanceWeek): ReadoutRow[] {
  if (week.runs === 0) return []
  return [
    { key: 'distance', name: 'Distance', value: distance(week.distance_m) },
    { key: 'moving-time', name: 'Moving time', value: duration(week.moving_time_s) },
    { key: 'runs', name: 'Runs', value: String(week.runs) },
  ]
}
