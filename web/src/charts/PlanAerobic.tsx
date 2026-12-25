import type { Reading } from '../components/plan/aerobicFitnessMath'
import { calendarDayLabel, dayMonthLabel, formatVo2max, formatWholeVo2max } from '../format'
import { CHART_HEIGHT_PX } from './chartHeights'
import { ChartReadout, ReadoutGuide, type ReadoutRow } from './ChartReadout'
import {
  PLAN_CHART_FALLBACK_WIDTH_PX,
  heartRateLadder,
  hoverDays,
  linearScale,
  plotBox,
  pointOn,
  vo2maxLadder,
} from './planChartMath'
import type { Ladder, Plot } from './planChartMath'
import type { ChartStatus } from './chartStatus'
import { PlotLoading } from './PlotLoading'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import styles from './PlanAerobic.module.css'

export interface PlanAerobicProps {
  /** From `aerobicSeries`: the 42-day mean heart rate at the median reference pace, in unbroken lines. */
  heartRate: Reading[][]
  /** From `aerobicSeries`: Garmin's VO2max as the watch shows it, in unbroken lines. */
  vo2max: Reading[][]
  /** From `vo2maxForecast`: what the plan expects of Garmin's VO2max, a value a week. */
  forecast: Reading[]
  /** The date axis's ends, as day numbers: `PlanFitness`' own first day, and the race. */
  firstDay: number
  raceDay: number
  /** Why there is no heart rate line, over the plot; null when there is one or it is on its way. */
  note?: string | null
  /** While a series loads: its panel keeps its place. */
  heartRateStatus?: ChartStatus | null
  vo2maxStatus?: ChartStatus | null
}

/** The heart rate plot's height over VO2max's, which takes the 56 px left of the chart. */
const HEART_RATE_PLOT_PX = 86
/** Above each plot: its caption and the top rule's label. */
const PANEL_TOP_PX = 22
/** Under the last plot: the date labels. */
const AXIS_PX = 24
/** Between the first plot's bottom and the second's caption. */
const PANEL_GAP_PX = 14
/** Where the last plot ends, one panel or two, so the chart is as tall while it loads as after. */
const PLOTS_BOTTOM_PX = CHART_HEIGHT_PX.tall - AXIS_PX
const DOT_RADIUS_PX = 3.5
const CAPTION_DY = -10
const DATE_LABEL_DY = 16
const LADDER_LABEL_DX = 6
const RACE_LABEL_DX = -4
const RACE_LABEL_DY = 10

function bpm(value: number): string {
  return `${String(Math.round(value))} bpm`
}

/** `152 bpm on 1 Feb to 148 bpm on 18 Feb`: a series' first and last reading, for the text alternative. */
function spanWords(series: Reading[], unit: (v: number) => string): string {
  const first = series[0]
  const last = series.at(-1)
  if (first === undefined || last === undefined) return ''
  const at = (r: Reading) => `${unit(r.value)} on ${dayMonthLabel(r.day)}`
  return first === last ? at(first) : `${at(first)} to ${at(last)}`
}

/**
 * The aerobic fitness card's chart: what was measured so far, solid, and
 * what the plan expects, dashed, on Fitness and fatigue's date axis, from
 * before the plan to the race.
 *
 * Two panels, each on its own ladder. The upper is heart rate at the median
 * reference pace, the 42-day mean, in the Trends view's colour for that pace
 * (`--pace-2`); lower is fitter. Nothing is expected of it, so its line ends
 * at the newest run and grows with the weeks. The lower, asked for by the
 * maintainer on 2026-12-23 in place of decoupling, is Garmin's VO2max in
 * whole numbers and the plan's forecast of it, one value a week, on a
 * ladder wide enough that a point's change looks like one (`vo2maxLadder`).
 * A measured line breaks where two readings lie more than 42 days apart, and
 * a reading its neighbours do not join is a dot. A panel with nothing to
 * draw leaves its room to the other.
 *
 * Every value is one the API serves as it was stored; the chart only places
 * them.
 *
 * Plain SVG, its viewBox the panel's measured width, as `PlanVolume`.
 */
export function PlanAerobic({
  heartRate,
  vo2max,
  forecast,
  firstDay,
  raceDay,
  note = null,
  heartRateStatus = null,
  vo2maxStatus = null,
}: PlanAerobicProps) {
  const [panelRef, measuredWidth] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  const width = measuredWidth > 0 ? measuredWidth : PLAN_CHART_FALLBACK_WIDTH_PX
  const { left, right } = plotBox(width, 0)
  const x = linearScale(firstDay, raceDay, left, right)

  const hrReadings = heartRate.flat()
  const vo2maxReadings = vo2max.flat()
  const withHr = hrReadings.length > 0 || heartRateStatus !== null
  const withVo2max = vo2maxReadings.length > 0 || forecast.length > 0 || vo2maxStatus !== null
  const hrPlot: Plot = {
    left,
    right,
    top: PANEL_TOP_PX,
    bottom: withVo2max ? PANEL_TOP_PX + HEART_RATE_PLOT_PX : PLOTS_BOTTOM_PX,
  }
  const vo2maxPlot: Plot = {
    left,
    right,
    top: withHr ? hrPlot.bottom + PANEL_GAP_PX + PANEL_TOP_PX : PANEL_TOP_PX,
    bottom: PLOTS_BOTTOM_PX,
  }

  const described = [
    hrReadings.length > 0
      ? `heart rate at the median reference pace, 42-day mean, ${spanWords(hrReadings, bpm)}`
      : null,
    vo2maxReadings.length > 0 ? `Garmin VO2max measured, ${spanWords(vo2maxReadings, formatWholeVo2max)}` : null,
    forecast.length > 0 ? `Garmin VO2max expected, ${spanWords(forecast, formatVo2max)}` : null,
  ].filter((d) => d !== null)
  const label = `Aerobic fitness from ${dayMonthLabel(firstDay)} to ${dayMonthLabel(raceDay)}${
    described.length === 0 ? '' : `: ${described.join('; ')}`
  }.`

  // A readout per day any series has a value on, measured before expected.
  const days = hoverDays([hrReadings, vo2maxReadings, forecast], firstDay, raceDay)
  const { hover, x: hoverX, panelProps } = hoverAt(days.map(x), left, right)
  const hoveredDay = hover === null ? undefined : days[hover.index]
  const readoutRows: ReadoutRow[] = []
  if (hoveredDay !== undefined) {
    const hr = pointOn(hrReadings, hoveredDay)
    const measured = pointOn(vo2maxReadings, hoveredDay)
    const expected = pointOn(forecast, hoveredDay)
    if (hr !== undefined) {
      readoutRows.push({
        key: 'heart-rate',
        name: 'Heart rate',
        swatch: <LineSwatch className={styles.heartRate} />,
        value: bpm(hr.value),
        extra: '42-day mean',
      })
    }
    if (measured !== undefined) {
      readoutRows.push({
        key: 'measured-vo2max',
        name: 'Garmin VO2max',
        swatch: <LineSwatch className={styles.vo2max} />,
        value: formatWholeVo2max(measured.value),
        extra: 'measured',
      })
    }
    if (expected !== undefined) {
      readoutRows.push({
        key: 'expected-vo2max',
        name: 'Garmin VO2max',
        swatch: <LineSwatch className={`${styles.vo2max} ${styles.expected}`} />,
        value: formatVo2max(expected.value),
        extra: 'expected',
      })
    }
  }

  const plotsTop = withHr ? hrPlot.top : vo2maxPlot.top
  const dateY = PLOTS_BOTTOM_PX + DATE_LABEL_DY
  return (
    <div data-chart="">
      {forecast.length > 0 && (
        <p className={styles.key} aria-hidden="true" data-part="key">
          <LineSwatch className={`${styles.neutral} ${styles.expected}`} />
          Expected
        </p>
      )}
      <div className={styles.body} data-part="panel">
        {note !== null && (
          <p className={styles.note} role="status">
            {note}
          </p>
        )}
        <div className={styles.panel} ref={panelRef} {...panelProps}>
          <svg
            className={styles.svg}
            viewBox={`0 0 ${String(width)} ${String(CHART_HEIGHT_PX.tall)}`}
            role="img"
            aria-label={label}
          >
            {withHr && (
              <Panel
                name="heart-rate"
                plot={hrPlot}
                ladder={hrReadings.length > 0 ? heartRateLadder(hrReadings.map((r) => r.value)) : null}
                caption="Heart rate, bpm"
                measured={heartRate}
                x={x}
                lineClass={styles.heartRate}
                dotClass={styles.heartRateDot}
              />
            )}
            {withVo2max && (
              <Panel
                name="vo2max"
                plot={vo2maxPlot}
                ladder={
                  vo2maxReadings.length + forecast.length > 0
                    ? vo2maxLadder([...vo2maxReadings, ...forecast].map((r) => r.value))
                    : null
                }
                caption="Garmin VO2max"
                measured={vo2max}
                expected={forecast}
                x={x}
                lineClass={styles.vo2max}
                dotClass={styles.vo2maxDot}
              />
            )}
            <line className={styles.race} data-mark="race" x1={x(raceDay)} x2={x(raceDay)} y1={plotsTop} y2={PLOTS_BOTTOM_PX} />
            <text className={styles.raceLabel} x={x(raceDay) + RACE_LABEL_DX} y={plotsTop + RACE_LABEL_DY} textAnchor="end">
              Race
            </text>
            <text className={styles.axisLabel} x={left} y={dateY} textAnchor="start">
              {dayMonthLabel(firstDay)}
            </text>
            <text className={styles.axisLabel} x={right} y={dateY} textAnchor="end">
              {dayMonthLabel(raceDay)}
            </text>
            {hoverX !== null && <ReadoutGuide x={hoverX} top={plotsTop} bottom={PLOTS_BOTTOM_PX} />}
          </svg>
          <PlotLoading statuses={[heartRateStatus, vo2maxStatus]} />
          {hover !== null && hoveredDay !== undefined && (
            <ChartReadout
              heading={calendarDayLabel(hoveredDay)}
              rows={readoutRows}
              notes={readoutRows.some((r) => r.key === 'heart-rate') ? ['At the median reference pace'] : []}
              anchorPx={hover.anchorPx}
              panelWidthPx={hover.panelWidthPx}
              testId="plan-aerobic-readout"
            />
          )}
        </div>
      </div>
    </div>
  )
}

/** A line as a swatch, for the key and the readout. */
function LineSwatch({ className }: { className: string | undefined }) {
  return (
    <svg className={styles.swatch} viewBox="0 0 16 12" width="16" height="12" aria-hidden="true">
      <line className={className} x1="0" x2="16" y1="6" y2="6" />
    </svg>
  )
}

/** One panel: its caption, its rules once it has a value, and its series' lines or lone dots. */
function Panel({
  name,
  plot,
  ladder,
  caption,
  measured,
  expected = [],
  x,
  lineClass,
  dotClass,
}: {
  name: string
  plot: Plot
  ladder: Ladder | null
  caption: string
  measured: Reading[][]
  expected?: Reading[]
  x: (day: number) => number
  lineClass: string | undefined
  dotClass: string | undefined
}) {
  const y = ladder === null ? () => plot.bottom : linearScale(ladder.min, ladder.max, plot.bottom, plot.top)
  const line = (readings: Reading[], mark: 'measured' | 'expected') => {
    const only = readings.length === 1 ? readings[0] : undefined
    // A reading alone is a dot, since a polyline of one point draws nothing.
    return only === undefined ? (
      <polyline
        key={readings[0]?.day}
        className={mark === 'expected' ? `${lineClass} ${styles.expected}` : lineClass}
        data-mark={mark}
        points={readings.map((r) => `${String(x(r.day))},${String(y(r.value))}`).join(' ')}
      />
    ) : (
      <circle key={only.day} className={dotClass} data-mark={mark} cx={x(only.day)} cy={y(only.value)} r={DOT_RADIUS_PX} />
    )
  }
  return (
    <g data-panel={name}>
      <text className={styles.caption} x={plot.left} y={plot.top + CAPTION_DY}>
        {caption}
      </text>
      {ladder?.ticks.map((t) => (
        <g key={t}>
          <line className={styles.rule} data-rule="" x1={plot.left} x2={plot.right} y1={y(t)} y2={y(t)} />
          <text className={styles.axisLabel} x={plot.right + LADDER_LABEL_DX} y={y(t)} dominantBaseline="middle">
            {t}
          </text>
        </g>
      ))}
      {measured.map((readings) => line(readings, 'measured'))}
      {expected.length > 0 && line(expected, 'expected')}
    </g>
  )
}
