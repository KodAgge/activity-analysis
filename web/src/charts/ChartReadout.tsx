import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { sideReadoutLeft } from './zoneAreaMath'
import styles from './ChartReadout.module.css'

/** The space between the pointer and the readout beside it. */
export const READOUT_GAP_PX = 12

/** One line of a readout: a series' name as the chart's key writes it, and its value with its unit. */
export interface ReadoutRow {
  /** Unique among the readout's rows; also its `data-row`, which tests read. */
  key: string
  name: string
  /** The series' swatch as the chart's key draws it, set before the name. */
  swatch?: ReactNode
  value: string
  /**
   * A third column: the same value restated, such as its share of the
   * total, set dim. When any row has one, every row has the column.
   */
  extra?: string
}

/** What a readout says: a heading naming the date or week, rows, an optional total and notes under them. */
export interface ReadoutContent {
  heading: string
  rows: readonly ReadoutRow[]
  /** A sum under the rows, a hairline above it. */
  total?: ReadoutRow
  /** Dim lines under the rows: a count, or why a value is missing. */
  notes?: readonly string[]
}

export interface ChartReadoutProps extends ReadoutContent {
  /** The pointer's, or the hovered point's, offset from the panel's left edge, in CSS pixels. */
  anchorPx: number
  /** The panel's width in CSS pixels, which the readout is kept inside. */
  panelWidthPx: number
  testId?: string
}

/**
 * The hover readout every chart here shares, the Overview time in zone
 * chart's: a raised box naming the date or week under the pointer, one row
 * per series with its key's swatch, name and value lined up in columns, an
 * optional total and dim notes.
 *
 * It stands beside the anchor rather than on it (`sideReadoutLeft`), so
 * what it describes stays in view, and never past the panel's edges, which
 * on a 360 px phone are the screen's. Its parent must be the chart's
 * `position: relative` panel; it is out of flow, so it adds no height.
 *
 * Pointer-only and `aria-hidden`, as every chart readout here: a screen
 * reader has the chart's accessible name, which states every value. A tap
 * on a touch screen shows it as a hover does, through the compatibility
 * mouse events the browser fires for a tap, and a tap elsewhere hides it.
 * It is never printed.
 */
export function ChartReadout({ heading, rows, total, notes = [], anchorPx, panelWidthPx, testId }: ChartReadoutProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [widthPx, setWidthPx] = useState(0)

  // The box's own width decides which side of the anchor it fits on, and
  // it changes with what it says. Callers build their rows on each render,
  // so this measures on most renders; the state is set only on a change.
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const width = element.offsetWidth
    setWidthPx((previous) => (previous === width ? previous : width))
  }, [heading, rows, total, notes])

  const all = total === undefined ? rows : [...rows, total]
  const columns = all.some((r) => r.extra !== undefined) ? 3 : 2
  return (
    <div
      ref={ref}
      className={styles.readout}
      style={{ left: `${String(sideReadoutLeft(anchorPx, widthPx, panelWidthPx, READOUT_GAP_PX))}px` }}
      aria-hidden="true"
      data-testid={testId}
      data-readout=""
    >
      <p className={styles.when}>{heading}</p>
      {all.length > 0 && (
        // One grid for every row, so the values line up in columns down the readout.
        <div className={styles.grid} data-columns={columns}>
          {rows.map((row) => (
            <Row key={row.key} row={row} columns={columns} />
          ))}
          {total !== undefined && <Row row={total} columns={columns} isTotal />}
        </div>
      )}
      {notes.map((note, i) => (
        <p key={i} className={styles.note}>
          {note}
        </p>
      ))}
    </div>
  )
}

function Row({ row, columns, isTotal = false }: { row: ReadoutRow; columns: number; isTotal?: boolean }) {
  return (
    <div className={isTotal ? `${styles.row} ${styles.total}` : styles.row} data-row={row.key}>
      <span className={styles.name}>
        {row.swatch}
        {row.name}
      </span>
      <span className={styles.value}>{row.value}</span>
      {columns === 3 && <span className={styles.extra}>{row.extra ?? ''}</span>}
    </div>
  )
}

/**
 * A dashed rule through the hovered position, top to bottom of the plot,
 * uPlot's cursor line in a hand-drawn SVG chart. Not printed.
 */
export function ReadoutGuide({ x, top, bottom }: { x: number; top: number; bottom: number }) {
  return <line className={styles.guide} data-mark="hover" x1={x} x2={x} y1={top} y2={bottom} />
}

/** A key's square swatch in a colour, as the time in zone chart draws its zones. */
export function ReadoutSwatch({ color, className }: { color?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className === undefined ? styles.swatch : `${styles.swatch} ${className}`}
      style={color === undefined ? undefined : { background: color }}
    />
  )
}
