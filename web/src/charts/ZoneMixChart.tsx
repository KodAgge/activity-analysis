import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type uPlot from 'uplot'
import type { components } from '../api/schema'
import { calendarDayOfDate, dayCount } from '../format'
import { CHART_HEIGHT_PX } from './chartHeights'
import { fillBarPath } from './barPath'
import { cssPixelRatio } from './canvasPixels'
import { dateTickLabels } from './trendChartMath'
import { HALF_WEEK_DAYS, loadAxisSplits, loadXRange } from './trainingLoadMath'
import { PlotLoading } from './PlotLoading'
import { UPlot } from './UPlot'
import { bucketHeading, clampReadoutLeft } from './volumeBarsMath'
import { bandShare, bandsTotal, zoneMixScale, zoneMixWeekAt, zoneMixWeeks, type ZoneMixWeek } from './zoneMixMath'
import { useCssVar } from '../theme/useTheme'
import styles from './ZoneMixChart.module.css'

type LoadDay = components['schemas']['LoadDay']
type LoadWeek = components['schemas']['LoadWeek']

export interface ZoneMixChartProps {
  /** The load chart's days, read only for its x range, so the two charts' weeks line up. */
  days: LoadDay[]
  /** The weekly series; each week's `zone_minutes` is stacked. */
  weeks: LoadWeek[]
  /** Names the chart for assistive technology, and its key as `<ariaLabel> legend`. */
  ariaLabel: string
  /** The local calendar date, `YYYY-MM-DD`: only the week holding it reads `so far`. */
  today: string
  /** What the chart is waiting for: the key and an empty panel at its height, under this line. */
  loading?: string
}

/**
 * The placeholder canvas height in CSS pixels, used only until `UPlot.tsx`
 * measures the box `ZoneMixChart.module.css` sizes.
 */
const ZONE_MIX_HEIGHT_PX = CHART_HEIGHT_PX.normal

/**
 * The three bands, bottom up, in the app's heart-rate zone ramp, the
 * colours the Plan view's heart-rate mix draws its run bars in.
 */
const BANDS = [
  { label: 'Zones 1-2', token: '--zone-1', index: 0 },
  { label: 'Zone 3', token: '--zone-3', index: 1 },
  { label: 'Zones 4-5', token: '--zone-5', index: 2 },
] as const

/** Bar geometry in CSS pixels, the load chart's: a week is one slot. */
const BAR_WIDTH_FACTOR = 0.62
const BAR_MAX_WIDTH_PX = 48
const BAR_RADIUS_FACTOR = 0.18
/** A bar is never narrower than this or its slot, so a whole history stays visible on a phone. */
const BAR_MIN_WIDTH_PX = 1
/** The page's hairline between two bands of one stack, as the Plan view's mix has it. */
const BAND_GAP_PX = 1

const RULE_WIDTH_PX = 1
const AXIS_FONT_PX = 11
const AXIS_FONT = `${String(AXIS_FONT_PX)}px "Schibsted Grotesk", system-ui, sans-serif`
const AXIS_LABEL_HALF_PX = 8
/** The load chart's label column, so the two plots are inset the same. */
const LOAD_AXIS_SIZE_PX = 34
const X_AXIS_SIZE_PX = 22

/** `120 min` or `2 h 05 min`. */
function minutesLabel(minutes: number): string {
  const whole = Math.round(minutes)
  if (whole < 60) return `${String(whole)} min`
  return `${String(Math.floor(whole / 60))} h ${String(whole % 60).padStart(2, '0')} min`
}

/** The readout's heading: the week, `so far` while it holds today, its days when it is otherwise short. */
function readoutHeading(week: LoadWeek, today: string): string {
  const heading = bucketHeading('week', week.week_start)
  const start = calendarDayOfDate(week.week_start)
  const todayDay = calendarDayOfDate(today)
  if (week.days < 7 && todayDay >= start && todayDay < start + 7) return `${heading}, so far`
  if (week.days < 7) return `${heading}, ${dayCount(week.days)}`
  return heading
}

/** The accessible summary: the period's minutes and the share of them in each band. */
function summary(weeks: readonly ZoneMixWeek[]): string {
  const sum = [0, 0, 0] as [number, number, number]
  for (const w of weeks) {
    if (w.bands === null) continue
    for (const b of BANDS) sum[b.index] += w.bands[b.index]
  }
  const shares = BANDS.map((b) => `${String(bandShare(sum, b.index) ?? 0)}% in ${b.label.toLowerCase()}`)
  return `${minutesLabel(bandsTotal(sum))} with heart rate over ${String(weeks.length)} weeks: ${shares.join(', ')}.`
}

interface HoverState {
  x: number
  leftPx: number
  panelWidthPx: number
}

/**
 * The Trends view's heart-rate mix: minutes of runs and other cardio per
 * week in the estimated zones 1-2, 3 and 4-5, stacked bottom up, on the training load
 * chart's date axis and label column, so the two read as a pair side by side
 * or one under the other.
 *
 * Every minute is `GET /api/training-load`'s `zone_minutes`, summed by the
 * API from the stored `zone_time_estimated`; the grouping is the Plan
 * view's (`zoneMixMath.zoneBands`). It shows the mix and nothing else: no
 * target band, no label saying a week was too hard or too easy.
 *
 * A week whose runs all lack estimated zones, no heart rate or before the
 * first threshold estimate, draws no stack, and the readout says so rather
 * than reading it as a rest week.
 */
export function ZoneMixChart({ days, weeks, ariaLabel, today, loading }: ZoneMixChartProps) {
  const [hover, setHover] = useState<HoverState | null>(null)
  const readoutRef = useRef<HTMLDivElement | null>(null)
  const [readoutWidthPx, setReadoutWidthPx] = useState(0)

  const placed = useMemo(() => zoneMixWeeks(weeks), [weeks])
  const scale = useMemo(() => zoneMixScale(placed), [placed])
  const xRange = useMemo(() => loadXRange(days, weeks), [days, weeks])
  const data = useMemo<uPlot.AlignedData>(
    () =>
      [
        placed.map((w) => w.x),
        placed.map((w) => (w.bands === null ? null : bandsTotal(w.bands))),
      ] as unknown as uPlot.AlignedData,
    [placed],
  )

  const cssVar = useCssVar()
  const options = useMemo<uPlot.Options>(() => {
    const inkDim = cssVar('--ink-dim')
    const grid = cssVar('--chart-rule')
    const colours = BANDS.map((b) => cssVar(b.token))
    return {
      width: 600,
      height: ZONE_MIX_HEIGHT_PX,
      padding: [AXIS_LABEL_HALF_PX, 0, 0, 0],
      legend: { show: false },
      scales: {
        x: { time: false, range: () => xRange },
        y: { range: () => [scale.min, scale.max] },
      },
      series: [
        {},
        {
          // Drawn by hand, see `drawAxes` below; uPlot paints nothing for it.
          label: 'Minutes with heart rate',
          scale: 'y',
          paths: () => null,
          points: { show: false },
        },
      ],
      axes: [
        {
          stroke: inkDim,
          font: AXIS_FONT,
          size: X_AXIS_SIZE_PX,
          gap: 6,
          grid: { show: false },
          ticks: { show: false },
          border: { show: false },
          splits: (u, _axisIdx, scaleMin, scaleMax) =>
            loadAxisSplits(scaleMin, scaleMax, u.bbox.width / cssPixelRatio()),
          values: (_u, splits) => dateTickLabels(splits),
        },
        {
          scale: 'y',
          side: 1,
          stroke: inkDim,
          font: AXIS_FONT,
          size: LOAD_AXIS_SIZE_PX,
          align: 2,
          alignTo: 2,
          gap: 0,
          grid: { stroke: grid, width: RULE_WIDTH_PX },
          ticks: { show: false },
          border: { show: false },
          splits: () => scale.splits,
          values: (_u, splits) => splits.map((s) => String(Math.round(s))),
        },
      ],
      hooks: {
        drawAxes: [
          (u: uPlot) => {
            const ctx = u.ctx
            const ratio = cssPixelRatio()
            ctx.save()
            ctx.beginPath()
            ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height)
            ctx.clip()
            const gap = BAND_GAP_PX * ratio
            for (const w of placed) {
              if (w.bands === null) continue
              const centre = u.valToPos(w.x, 'x', true)
              const slot = u.valToPos(w.x + HALF_WEEK_DAYS, 'x', true) - u.valToPos(w.x - HALF_WEEK_DAYS, 'x', true)
              const width = Math.max(
                Math.min(slot * BAR_WIDTH_FACTOR, BAR_MAX_WIDTH_PX * ratio),
                Math.min(slot, BAR_MIN_WIDTH_PX * ratio),
              )
              const left = centre - width / 2
              const topBand = BANDS.filter((b) => (w.bands?.[b.index] ?? 0) > 0).at(-1)?.index
              let base = 0
              for (const b of BANDS) {
                const m = w.bands[b.index]
                if (m <= 0) continue
                const bottom = u.valToPos(base, 'y', true)
                const top = u.valToPos(base + m, 'y', true)
                base += m
                ctx.fillStyle = colours[b.index] ?? ''
                if (b.index === topBand) {
                  const height = bottom - top
                  const radius = Math.min(BAR_RADIUS_FACTOR * width, width / 2, height / 2)
                  fillBarPath(ctx, { x: left, y: top, width, height, radius })
                } else {
                  // The band's top gives way to the page's hairline, so two bands read apart.
                  const height = bottom - top - gap
                  if (height > 0) ctx.fillRect(left, top + gap, width, height)
                }
              }
            }
            // The zero rule again, over the stacks that sit on it.
            const ruleWidth = RULE_WIDTH_PX * ratio
            const baselineY = u.valToPos(0, 'y', true)
            ctx.fillStyle = grid
            ctx.fillRect(u.bbox.left, Math.round(baselineY - ruleWidth / 2), u.bbox.width, ruleWidth)
            ctx.restore()
          },
        ],
        setCursor: [
          (u: uPlot) => {
            const leftPx = u.cursor.left
            if (leftPx === undefined || leftPx < 0) {
              setHover(null)
              return
            }
            setHover({ x: u.posToVal(leftPx, 'x'), leftPx: u.over.offsetLeft + leftPx, panelWidthPx: u.width })
          },
        ],
      },
    }
  }, [cssVar, placed, scale, xRange])

  const hovered = hover === null ? undefined : zoneMixWeekAt(placed, hover.x)

  useLayoutEffect(() => {
    const element = readoutRef.current
    if (element === null) return
    const width = element.offsetWidth
    setReadoutWidthPx((previous) => (previous === width ? previous : width))
  }, [hovered])

  return (
    <div className={styles.wrap}>
      <ul className={styles.legend} aria-label={`${ariaLabel} legend`}>
        {BANDS.map((b) => (
          <li key={b.label} className={styles.legendItem}>
            <span aria-hidden="true" className={styles.swatch} style={{ background: `var(${b.token})` }} />
            {b.label}
          </li>
        ))}
        {/* The ladder's unit, which its bare numbers do not say. */}
        <li className={styles.legendItem}>Minutes a week</li>
      </ul>
      <div
        className={styles.chart}
        {...(loading === undefined
          ? { role: 'img', 'aria-label': `${ariaLabel}. ${summary(placed)}` }
          : { 'data-loading': 'true' })}
      >
        {loading === undefined ? (
          <UPlot data={data} options={options} />
        ) : (
          <PlotLoading statuses={[{ text: loading, loading: true }]} />
        )}
        {hover !== null && hovered !== undefined && (
          <div
            ref={readoutRef}
            className={styles.readout}
            style={{ left: `${String(clampReadoutLeft(hover.leftPx, readoutWidthPx, hover.panelWidthPx))}px` }}
            // A pointer-only affordance, as the load chart's; the summary above is the accessible reading.
            aria-hidden="true"
            data-testid="zone-mix-readout"
          >
            <p className={styles.readoutWhen}>{readoutHeading(hovered.week, today)}</p>
            {hovered.bands === null ? (
              <p className={styles.readoutNote}>No estimated zones: no heart rate, or before the first threshold estimate</p>
            ) : (
              <>
                {[...BANDS].reverse().map((b) => {
                  const bands = hovered.bands
                  if (bands === null) return null
                  const share = bandShare(bands, b.index)
                  return (
                    <p key={b.label} className={styles.readoutRow}>
                      <span>{b.label}</span>
                      <span className={styles.readoutValue}>
                        {minutesLabel(bands[b.index])}
                        {share === null ? '' : `, ${String(share)}%`}
                      </span>
                    </p>
                  )
                })}
                <p className={styles.readoutRow}>
                  <span>In all</span>
                  <span className={styles.readoutValue}>{minutesLabel(bandsTotal(hovered.bands))}</span>
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
