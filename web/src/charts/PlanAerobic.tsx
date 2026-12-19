import { Absent } from '../components/Absent'
import { DURABILITY_REFERENCE_PCT } from '../components/decouplingMath'
import type { Reading } from '../components/plan/aerobicFitnessMath'
import { calendarDayLabel, dayMonthLabel, formatDecoupling } from '../format'
import { ChartReadout, ReadoutGuide, type ReadoutRow } from './ChartReadout'
import {
  PLAN_CHART_FALLBACK_WIDTH_PX,
  decouplingLadder,
  heartRateLadder,
  hoverDays,
  linearScale,
  plotBox,
  pointOn,
  spanEndLabels,
} from './planChartMath'
import type { Ladder, Plot } from './planChartMath'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import styles from './PlanAerobic.module.css'

export interface PlanAerobicProps {
  /** From `aerobicSeries`: the 42-day mean heart rate at the median reference pace, in unbroken lines. */
  heartRate: Reading[][]
  /** From `aerobicSeries`: the long runs' 90-day mean decoupling, in unbroken lines. */
  decoupling: Reading[][]
  /** The date axis's ends, as day numbers: the trajectory's, from before the plan to the race. */
  firstDay: number
  lastDay: number
}

/** The heart rate panel's plot height; decoupling's is shorter, as the outlook's Garmin panel is. */
const HEART_RATE_PLOT_PX = 96
const DECOUPLING_PLOT_PX = 64
/** Above each plot: its caption and the top rule's label. */
const PANEL_TOP_PX = 22
/** Under the last plot: the date labels. */
const AXIS_PX = 24
/** Between the first plot's bottom and the second's caption. */
const PANEL_GAP_PX = 14
const DOT_RADIUS_PX = 3.5
const CAPTION_DY = -10
const REFERENCE_LABEL_DY = -6
const DATE_LABEL_DY = 16
const LADDER_LABEL_DX = 6

const NONE_HERE = 'No run over these weeks has heart rate at reference pace.'
const NO_DECOUPLING = 'No easy or steady run of 40 minutes or more over these weeks has a decoupling average.'

function bpmTick(t: number): string {
  return String(t)
}

/** A decoupling rule: whole where it is, else to half a point, as Trends labels its axis in whole percent. */
function decouplingTick(t: number): string {
  return `${Number.isInteger(t) ? String(t) : t.toFixed(1)}%`
}

/** `152 bpm on 1 Feb to 148 bpm on 18 Feb`: a series' first and last reading, for the text alternative. */
function spanWords(lines: Reading[][], unit: (v: number) => string): string {
  const all = lines.flat()
  const first = all[0]
  const last = all.at(-1)
  if (first === undefined || last === undefined) return ''
  const at = (r: Reading) => `${unit(r.value)} on ${dayMonthLabel(r.day)}`
  return first === last ? at(first) : `${at(first)} to ${at(last)}`
}

/**
 * The aerobic fitness card's chart, asked for by the maintainer on
 * 2026-12-18: the two series the card's figures read, over the weeks the
 * trajectory spans, so a reader sees the line the figures were picked from.
 *
 * Two panels on one date axis, each on its own ladder, as the VO2max
 * outlook sets VDOT over Garmin's number. The upper is heart rate at the
 * median reference pace, the 42-day mean, in the Trends view's colour for
 * that pace (`--pace-2`); lower is fitter. The lower is the long runs'
 * 90-day mean decoupling in ink, against the 5% durability line Trends
 * draws too, dashed. Each line breaks where two readings lie further apart
 * than its window, and a reading its neighbours do not join is a dot.
 *
 * Every value is one `/api/trends` serves as the analysis layer stored it;
 * the chart only places them.
 *
 * Plain SVG, its viewBox the panel's measured width, as `PlanOutlook`.
 */
export function PlanAerobic({ heartRate, decoupling, firstDay, lastDay }: PlanAerobicProps) {
  const [panelRef, measuredWidth] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  const hrValues = heartRate.flat().map((r) => r.value)
  const decouplingValues = decoupling.flat().map((r) => r.value)
  if (hrValues.length === 0 && decouplingValues.length === 0) return <Absent reason={NONE_HERE} />

  const width = measuredWidth > 0 ? measuredWidth : PLAN_CHART_FALLBACK_WIDTH_PX
  const box = plotBox(width, 0)
  const x = linearScale(firstDay, lastDay, box.left, box.right)
  const [firstLabel, lastLabel] = spanEndLabels(firstDay, lastDay)

  const withHr = hrValues.length > 0
  const withDecoupling = decouplingValues.length > 0
  const hrPlot: Plot | null = withHr
    ? { left: box.left, right: box.right, top: PANEL_TOP_PX, bottom: PANEL_TOP_PX + HEART_RATE_PLOT_PX }
    : null
  const decouplingTop = (hrPlot === null ? 0 : hrPlot.bottom + PANEL_GAP_PX) + PANEL_TOP_PX
  const decouplingPlot: Plot | null = withDecoupling
    ? { left: box.left, right: box.right, top: decouplingTop, bottom: decouplingTop + DECOUPLING_PLOT_PX }
    : null
  const axisBottom = decouplingPlot?.bottom ?? hrPlot?.bottom ?? PANEL_TOP_PX
  const height = axisBottom + AXIS_PX

  const hrLadder = withHr ? heartRateLadder(hrValues) : null
  const dcLadder = withDecoupling ? decouplingLadder([...decouplingValues, DURABILITY_REFERENCE_PCT]) : null

  const notes = [withHr ? null : NONE_HERE, withDecoupling ? null : NO_DECOUPLING].filter((n) => n !== null)
  const described = [
    withHr ? `heart rate at the median reference pace, 42-day mean, ${spanWords(heartRate, (v) => `${String(Math.round(v))} bpm`)}` : null,
    withDecoupling ? `long-run decoupling, 90-day mean, ${spanWords(decoupling, formatDecoupling)}` : null,
  ].filter((d) => d !== null)
  const label = `Aerobic fitness from ${dayMonthLabel(firstDay)} to ${dayMonthLabel(lastDay)}: ${described.join('; ')}.`

  // A readout per day either series has a reading on, each under its
  // panel's caption with the window it is a mean over.
  const days = hoverDays([heartRate.flat(), decoupling.flat()], firstDay, lastDay)
  const { hover, x: hoverX, panelProps } = hoverAt(days.map(x), box.left, box.right)
  const hoveredDay = hover === null ? undefined : days[hover.index]
  const readoutRows: ReadoutRow[] = []
  if (hoveredDay !== undefined) {
    const hr = pointOn(heartRate.flat(), hoveredDay)
    const dc = pointOn(decoupling.flat(), hoveredDay)
    if (hr !== undefined) {
      readoutRows.push({
        key: 'heart-rate',
        name: 'Heart rate',
        swatch: <LineSwatch className={styles.heartRate} />,
        value: `${String(Math.round(hr.value))} bpm`,
        extra: '42-day mean',
      })
    }
    if (dc !== undefined) {
      readoutRows.push({
        key: 'decoupling',
        name: 'Decoupling, long runs',
        swatch: <LineSwatch className={styles.decoupling} />,
        value: formatDecoupling(dc.value),
        extra: '90-day mean',
      })
    }
  }

  return (
    <div className={styles.chart} data-chart="">
      {notes.length > 0 && (
        <p className={styles.note} role="status">
          {notes.join(' ')}
        </p>
      )}
      <div className={styles.panel} ref={panelRef} {...panelProps}>
        <svg className={styles.svg} viewBox={`0 0 ${String(width)} ${String(height)}`} role="img" aria-label={label}>
          {hrPlot !== null && hrLadder !== null && (
            <Panel
              name="heart-rate"
              plot={hrPlot}
              ladder={hrLadder}
              caption="Heart rate, bpm"
              tick={bpmTick}
              lines={heartRate}
              x={x}
              lineClass={styles.heartRate}
              dotClass={styles.heartRateDot}
            />
          )}
          {decouplingPlot !== null && dcLadder !== null && (
            <Panel
              name="decoupling"
              plot={decouplingPlot}
              ladder={dcLadder}
              caption="Decoupling, long runs"
              tick={decouplingTick}
              lines={decoupling}
              x={x}
              lineClass={styles.decoupling}
              dotClass={styles.decouplingDot}
              reference={{ value: DURABILITY_REFERENCE_PCT, label: '5% durability' }}
            />
          )}
          <text className={styles.axisLabel} x={box.left} y={axisBottom + DATE_LABEL_DY} textAnchor="start">
            {firstLabel}
          </text>
          <text className={styles.axisLabel} x={box.right} y={axisBottom + DATE_LABEL_DY} textAnchor="end">
            {lastLabel}
          </text>
          {hoverX !== null && <ReadoutGuide x={hoverX} top={(hrPlot ?? decouplingPlot)?.top ?? 0} bottom={axisBottom} />}
        </svg>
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
  )
}

/** A series' line as a swatch, for the readout: the chart has no key, its captions name the panels. */
function LineSwatch({ className }: { className: string | undefined }) {
  return (
    <svg viewBox="0 0 16 12" width="16" height="12" aria-hidden="true">
      <line className={className} x1="0" x2="16" y1="6" y2="6" />
    </svg>
  )
}

/** One panel: its caption and rules, an optional reference line, and its series' lines or lone dots. */
function Panel({
  name,
  plot,
  ladder,
  caption,
  tick,
  lines,
  x,
  lineClass,
  dotClass,
  reference,
}: {
  name: string
  plot: Plot
  ladder: Ladder
  caption: string
  tick: (t: number) => string
  lines: Reading[][]
  x: (day: number) => number
  lineClass: string | undefined
  dotClass: string | undefined
  reference?: { value: number; label: string }
}) {
  const y = linearScale(ladder.min, ladder.max, plot.bottom, plot.top)
  return (
    <g data-panel={name}>
      <text className={styles.caption} x={plot.left} y={plot.top + CAPTION_DY}>
        {caption}
      </text>
      {ladder.ticks.map((t) => (
        <g key={t}>
          <line className={styles.rule} data-rule="" x1={plot.left} x2={plot.right} y1={y(t)} y2={y(t)} />
          <text className={styles.axisLabel} x={plot.right + LADDER_LABEL_DX} y={y(t)} dominantBaseline="middle">
            {tick(t)}
          </text>
        </g>
      ))}
      {reference !== undefined && (
        <>
          <line
            className={styles.reference}
            data-mark="reference"
            x1={plot.left}
            x2={plot.right}
            y1={y(reference.value)}
            y2={y(reference.value)}
          />
          <text className={styles.referenceLabel} x={plot.right} y={y(reference.value) + REFERENCE_LABEL_DY} textAnchor="end">
            {reference.label}
          </text>
        </>
      )}
      {lines.map((line) =>
        line.length > 1 ? (
          <polyline
            key={line[0]?.day}
            className={lineClass}
            data-mark="measured"
            points={line.map((r) => `${String(x(r.day))},${String(y(r.value))}`).join(' ')}
          />
        ) : (
          <circle
            key={line[0]?.day}
            className={dotClass}
            data-mark="measured"
            cx={x(line[0]?.day ?? 0)}
            cy={y(line[0]?.value ?? ladder.min)}
            r={DOT_RADIUS_PX}
          />
        ),
      )}
    </g>
  )
}
