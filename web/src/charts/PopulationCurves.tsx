import { useMemo, useState, type CSSProperties } from 'react'
import type { components } from '../api/schema'
import type { Placement } from '../components/vo2maxPopulationsMath'
import { ageBandLabel, formatWholeVo2max, percentileLabel, sexGroupLabel } from '../format'
import {
  PERCENTILE_TICKS,
  bandCurve,
  percentileTick,
  shortPercentileLabel,
  spreadLabels,
  vo2maxAxis,
  type CurvePoint,
} from './populationCurvesMath'
import { usePanelWidth } from './usePanelWidth'
import styles from './PopulationCurves.module.css'

type Vo2maxBand = components['schemas']['Vo2maxBand']

/** One population as the chart draws it: where the reading sits, and the band it sits in. */
export interface PopulationCurve extends Placement {
  band: Vo2maxBand
}

export interface PopulationCurvesProps {
  /** In the order to key them, each in its own palette slot. */
  curves: readonly PopulationCurve[]
  /** Garmin's latest reading: `vo2max` places the line, `reported` labels it as the watch shows it. */
  reading: { vo2max: number; reported: number }
  /** Names the chart for assistive technology; the table beneath it carries every value. */
  ariaLabel: string
}

/** The panel's height in CSS px; the width is the column's, measured. */
const HEIGHT_PX = 260
/** The width laid out at before the panel is measured, and in jsdom. */
const FALLBACK_WIDTH_PX = 640

/** Room above the plot for the reading's label, below it for the VO2max ticks and their unit, right of it for the ladder. */
const TOP_PX = 22
const X_TICKS_PX = 20
const X_UNIT_PX = 16
const LADDER_PX = 44

/** Text sits on its rule's line: half the caption's cap height down. */
const LABEL_DY_PX = 4
/** Clear room between two percentile labels beside the line. */
const LABEL_GAP_PX = 15
/** From the line to a percentile label's near end. */
const LABEL_DX_PX = 9
/**
 * A percentile label is at most this wide at `--text-label`: `over 97.5th` measured 61 px at 1280 px,
 * and `under 2.5th` is as long. Labels sit left of the line, where every cumulative curve has already
 * passed below its own dot, and move right only when the plot has no room there.
 */
const LABEL_ROOM_PX = 72
/** How far a label's middle sits above (left of the line) or below (right of it) its dot. */
const LABEL_LIFT_PX = 7
/** Half a VO2max tick label, so one at the plot's edge is anchored to it rather than half off the panel. */
const X_LABEL_HALF_PX = 12

const DOT_RADIUS_PX = 4.5

/** The curve's stroke and its hit target, wider so a 2 px line can be hovered. */
const LINE_WIDTH_PX = 2
const HIT_WIDTH_PX = 14

/** The narrowest the readout is let shrink to beside the line before it moves under the plot, and the widest it grows. */
const READOUT_MIN_PX = 200
const READOUT_MAX_PX = 288
/** Clear room between the readout and the reading's line, which its dots and labels sit along. */
const READOUT_CLEAR_PX = 48

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * Where the readout goes: in the top left of the plot, which every
 * cumulative curve leaves empty since each rises left to right, when there
 * is room there clear of the reading's line and the labels left of it; else
 * in the top right, clear of the line on its other side; else, on a panel
 * too narrow for either, under the plot, over the VO2max axis, where it
 * covers no curve and no dot.
 */
function readoutPlacement(lineX: number, plot: Box): CSSProperties {
  const roomLeft = lineX - plot.left - READOUT_CLEAR_PX - LABEL_ROOM_PX
  const roomRight = plot.right - lineX - READOUT_CLEAR_PX
  if (roomLeft >= READOUT_MIN_PX) {
    return { top: plot.top, left: plot.left, maxWidth: Math.min(roomLeft, READOUT_MAX_PX) }
  }
  if (roomRight >= READOUT_MIN_PX) {
    return { top: plot.top, left: lineX + READOUT_CLEAR_PX, maxWidth: Math.min(roomRight, READOUT_MAX_PX) }
  }
  return { top: plot.bottom + 4, left: plot.left, maxWidth: '100%' }
}

function pathOf(points: readonly CurvePoint[], x: (v: number) => number, y: (p: number) => number): string {
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.vo2max).toFixed(1)},${y(p.percentile).toFixed(1)}`)
    .join(' ')
}

/**
 * Where Garmin's latest VO2max sits in each published population, drawn as
 * the populations themselves: each band's cumulative curve, VO2max along
 * the bottom and the share of the band below it up the side, and the one
 * reading as a vertical line crossing all of them. Where the line meets a
 * curve is that population's percentile, so one number reading as several
 * percentiles is the picture rather than a sentence about it.
 *
 * **Every percentile printed is the analysis layer's**, the dot placed at
 * the served value: the curves are drawn from the bundled band
 * (`populationCurvesMath.bandCurve`) and pass through the dots only
 * because both are read from the same table. A reading past what a band
 * resolves is a hollow dot at the bound the analysis reports, off the end
 * of its curve, labelled `over 90th`.
 *
 * Drawn in plain SVG at the measured width, one coordinate unit a CSS
 * pixel, for the reason `usePanelWidth` gives. The key above it names each
 * population with its test; hovering or focusing a key entry, or hovering
 * a curve, lifts that curve and shows who was tested and the band it was
 * compared within. The visually hidden table carries what the old list
 * said, for a reader who cannot see the picture.
 */
export function PopulationCurves({ curves, reading, ariaLabel }: PopulationCurvesProps) {
  const [panelRef, measuredWidth] = usePanelWidth<HTMLDivElement>()
  const [active, setActive] = useState<string | null>(null)
  const width = measuredWidth > 0 ? measuredWidth : FALLBACK_WIDTH_PX

  const drawn = useMemo(() => curves.map((curve) => ({ ...curve, points: bandCurve(curve.band) })), [curves])

  const plot = { left: 0, right: width - LADDER_PX, top: TOP_PX, bottom: HEIGHT_PX - X_TICKS_PX - X_UNIT_PX }
  const axis = vo2maxAxis(
    drawn.map((curve) => curve.points),
    reading.vo2max,
    plot.right - plot.left,
  )
  if (axis === null) return null
  const x = (v: number) => plot.left + ((v - axis.min) / (axis.max - axis.min)) * (plot.right - plot.left)
  const y = (p: number) => plot.bottom - (p / 100) * (plot.bottom - plot.top)

  const lineX = x(reading.vo2max)
  const dotYs = drawn.map((curve) => y(curve.placed.percentile))
  const labelsLeft = lineX - LABEL_DX_PX - LABEL_ROOM_PX >= plot.left
  // Up and to the left of the dot, or down and to the right: every curve
  // rises left to right, so that is the side its own line leaves clear.
  const labelLift = labelsLeft ? -LABEL_LIFT_PX : LABEL_LIFT_PX
  const labelYs = spreadLabels(
    dotYs.map((dotY) => dotY + labelLift),
    LABEL_GAP_PX,
    plot.top + LABEL_DY_PX,
    plot.bottom - LABEL_DY_PX,
  )
  const labelX = labelsLeft ? lineX - LABEL_DX_PX : lineX + LABEL_DX_PX
  const readingLabelX = Math.min(Math.max(lineX, plot.left + 40), plot.right - 40)

  const activeCurve = drawn.find((curve) => curve.population.population_id === active)

  return (
    <div className={styles.populationCurves}>
      <ul className={styles.legend} aria-label="Populations">
        {drawn.map((curve) => {
          const id = curve.population.population_id
          return (
            <li key={id} className={styles.legendItem}>
              <button
                type="button"
                className={styles.legendButton}
                data-population={id}
                onMouseEnter={() => setActive(id)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(id)}
                onBlur={() => setActive(null)}
              >
                <span
                  aria-hidden="true"
                  className={styles.swatch}
                  style={{ borderTopColor: `var(--series-${String(curve.slot)})` }}
                />
                <span className={styles.legendText}>
                  <span className={styles.legendName}>{curve.population.name}</span>
                  <span className={styles.legendTest}>{curve.population.test}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className={styles.panel} ref={panelRef}>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${String(width)} ${String(HEIGHT_PX)}`}
          role="img"
          aria-label={ariaLabel}
          data-testid="population-curves"
        >
          {PERCENTILE_TICKS.map((tick) => (
            <g key={`p${String(tick)}`}>
              <line className={styles.rule} x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} />
              <text className={styles.axisLabel} x={width} y={y(tick) + LABEL_DY_PX} textAnchor="end">
                {percentileTick(tick)}
              </text>
            </g>
          ))}
          {axis.splits.map((tick) => {
            const tickX = x(tick)
            const nearLeft = tickX < plot.left + X_LABEL_HALF_PX
            const nearRight = tickX > plot.right - X_LABEL_HALF_PX
            return (
              <text
                key={`v${String(tick)}`}
                className={styles.axisLabel}
                x={nearLeft ? plot.left : nearRight ? plot.right : tickX}
                y={plot.bottom + X_TICKS_PX - LABEL_DY_PX}
                textAnchor={nearLeft ? 'start' : nearRight ? 'end' : 'middle'}
              >
                {String(tick)}
              </text>
            )
          })}
          <text className={styles.axisUnit} x={plot.left} y={HEIGHT_PX - LABEL_DY_PX}>
            VO2max, ml/kg/min
          </text>
          {drawn.map((curve) => {
            const id = curve.population.population_id
            const d = pathOf(curve.points, x, y)
            return (
              <g
                key={id}
                className={active !== null && active !== id ? styles.curveMuted : undefined}
                data-population={id}
              >
                <path
                  className={styles.curve}
                  d={d}
                  stroke={`var(--series-${String(curve.slot)})`}
                  strokeWidth={LINE_WIDTH_PX}
                  data-testid="population-curve"
                />
                <path
                  className={styles.hit}
                  d={d}
                  strokeWidth={HIT_WIDTH_PX}
                  onMouseEnter={() => setActive(id)}
                  onMouseLeave={() => setActive(null)}
                />
              </g>
            )
          })}
          <line className={styles.reading} x1={lineX} x2={lineX} y1={plot.top - 4} y2={plot.bottom} />
          <text className={styles.readingLabel} x={readingLabelX} y={plot.top - 9} textAnchor="middle">
            {`Garmin ${formatWholeVo2max(reading.reported)}`}
          </text>
          {drawn.map((curve, i) => {
            const id = curve.population.population_id
            const dotY = dotYs[i] ?? 0
            const labelY = labelYs[i] ?? dotY
            const colour = `var(--series-${String(curve.slot)})`
            const hollow = curve.placed.beyond !== null
            return (
              <g
                key={id}
                className={active !== null && active !== id ? styles.curveMuted : undefined}
                data-population={id}
                data-testid="population-dot"
              >
                {Math.abs(labelY - dotY - labelLift) > 3 && (
                  <line
                    className={styles.leader}
                    stroke={colour}
                    x1={lineX + (labelsLeft ? -DOT_RADIUS_PX : DOT_RADIUS_PX)}
                    y1={dotY}
                    x2={labelX + (labelsLeft ? 2 : -2)}
                    y2={labelY - LABEL_DY_PX}
                  />
                )}
                <circle
                  className={styles.dot}
                  cx={lineX}
                  cy={dotY}
                  r={DOT_RADIUS_PX}
                  fill={hollow ? 'var(--page)' : colour}
                  stroke={hollow ? colour : 'var(--page)'}
                />
                <text
                  className={styles.dotLabel}
                  x={labelX}
                  y={labelY + LABEL_DY_PX}
                  textAnchor={labelsLeft ? 'end' : 'start'}
                >
                  {shortPercentileLabel(curve.placed.percentile, curve.placed.beyond)}
                </text>
              </g>
            )
          })}
        </svg>
        {activeCurve !== undefined && (
          <div
            className={styles.readout}
            style={readoutPlacement(lineX, plot)}
            // The table below is what assistive technology reads.
            aria-hidden="true"
            data-testid="population-readout"
          >
            <p className={styles.readoutName}>{activeCurve.population.name}</p>
            <p className={styles.readoutText}>{activeCurve.population.population}</p>
            <p className={styles.readoutText}>{activeCurve.population.test}</p>
            <p className={styles.readoutText}>
              {`Compared with ${sexGroupLabel(activeCurve.band.sex)} ${ageBandLabel(
                activeCurve.band.from_age,
                activeCurve.band.to_age,
              )}, ${activeCurve.band.n.toLocaleString('en-GB')} people`}
            </p>
            <p className={styles.readoutValue}>
              {`Garmin ${formatWholeVo2max(reading.reported)}: ${percentileLabel(
                activeCurve.placed.percentile,
                activeCurve.placed.beyond,
              )}`}
            </p>
          </div>
        )}
      </div>
      {/* A table sizes to its content whatever its own width says, so the clip is on a box around it. */}
      <div className={styles.srOnly}>
      <table>
        <caption>VO2max against published populations</caption>
        <thead>
          <tr>
            <th scope="col">Population</th>
            <th scope="col">Who was tested</th>
            <th scope="col">Test</th>
            <th scope="col">Compared with</th>
            <th scope="col">Percentile</th>
          </tr>
        </thead>
        <tbody>
          {drawn.map((curve) => (
            <tr key={curve.population.population_id}>
              <th scope="row">{curve.population.name}</th>
              <td>{curve.population.population}</td>
              <td>{curve.population.test}</td>
              <td>{`${sexGroupLabel(curve.band.sex)} ${ageBandLabel(curve.band.from_age, curve.band.to_age)}`}</td>
              <td>{percentileLabel(curve.placed.percentile, curve.placed.beyond)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}
