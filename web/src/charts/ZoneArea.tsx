import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import uPlot from 'uplot'
import { Absent } from '../components/Absent'
import { runCount } from '../format'
import { cssPixelRatio } from './canvasPixels'
import { cssVar } from './cssVar'
import { UPlot } from './UPlot'
import { barScaleRange, periodTickIndices } from './volumeBarsMath'
import {
  periodHeading,
  periodSeconds,
  periodTickLabel,
  shareOf,
  shareTops,
  sideReadoutLeft,
  stackedTops,
  ZONE_SHARE_SPLITS,
  zoneAreaName,
  zoneAreaSummary,
  zoneLayers,
  zoneSeconds,
  zoneTimeLabel,
  zoneTimeScale,
  zoneTimeTick,
  type ZoneGrouping,
  type ZonePeriod,
  type ZoneScale,
} from './zoneAreaMath'
import styles from './ZoneArea.module.css'

export interface ZoneAreaProps {
  /**
   * One of `GET /api/overview`'s `zone_periods` series: dense, one entry
   * per period, every entry carrying the same zone indices.
   */
  periods: readonly ZonePeriod[]
  /** Which calendar period one point covers; the readout and the ticks name it. */
  grouping: ZoneGrouping
  /**
   * `share` stacks each zone's percentage of the period's time, every period
   * reaching 100%; `time` stacks the time itself. The readout gives both.
   */
  scale: ZoneScale
  /** `Overview.zone_boundaries_bpm`, the boundaries configured today, which only label the zones. */
  boundariesBpm: readonly number[]
  /** The local calendar date, `YYYY-MM-DD`: the period holding it reads `so far`. */
  today: string
}

/** `--chart-height` at the 16px root; the box is sized from outside, see `VolumeBars`' `VOLUME_BARS_HEIGHT_PX`. */
const ZONE_AREA_HEIGHT_PX = 176

/** The axis furniture every chart here shares - see `VolumeBars.tsx` for each figure. */
const AXIS_FONT = '11px "Schibsted Grotesk", system-ui, sans-serif'
const AXIS_LABEL_HALF_PX = 8
const Y_AXIS_SIZE_PX = 40
const X_AXIS_SIZE_PX = 22
const RULE_WIDTH_PX = 1
const X_TICKS = 5

/** The page's hairline between two bands, as the heart-rate mix on Trends separates its stacks. */
const BAND_EDGE_PX = 1

/** A period with no other to draw a line to is a stacked bar this share of its slot wide, at most this wide. */
const LONE_BAR_FACTOR = 0.62
const LONE_BAR_MAX_PX = 48

/** The space between the pointer and the readout beside it. */
const READOUT_GAP_PX = 12

interface HoverState {
  index: number
  /** Pointer offset from the panel's left edge, in CSS pixels. */
  leftPx: number
  panelWidthPx: number
}

/**
 * Time in each heart rate zone per week, month or year, as a stacked area:
 * zone 0 at the bottom, the highest zone on top, each in the zone colour
 * `ZoneBar` draws it in, so a zone reads the same here as on an activity.
 *
 * Every second is `zone_time` grouped by period in the API. The band above
 * the last boundary, time above the configured maximum, is not served, so
 * it is not drawn. The boundaries are today's: the legend says so, because
 * a sum across a change of maximum heart rate has no single set.
 *
 * **Why the stack is drawn top band first.** Each band is a line at the
 * running total up to and including its zone, filled down to zero in an
 * opaque colour. Drawn top first, each lower band paints over the part of
 * the one above it that belongs to the bands below, so what is left of each
 * fill is exactly its own zone. uPlot's `bands` option fills between two
 * series instead; it would do the same work with a second set of paths.
 *
 * The x axis is the period's index, over `barScaleRange`, so the first and
 * last period sit half a slot inside the plot and their tick labels are not
 * cut at the canvas edge; that matters for years, where every period is
 * labelled. One period has no line between two points, so it is drawn as a
 * stacked bar; so is the one period with zone time among shares, since the
 * others have no split to draw a line to.
 *
 * As shares, a period with no zone time is null and the area bridges it,
 * since such a period has no split: a period between two empty ones is still
 * drawn, and only empty periods at either end are left out.
 *
 * The hover readout sits beside the pointer rather than over it, so the
 * stack it describes stays in view; see `sideReadoutLeft`.
 */
export function ZoneArea({ periods, grouping, scale, boundariesBpm, today }: ZoneAreaProps) {
  const [hover, setHover] = useState<HoverState | null>(null)
  const readoutRef = useRef<HTMLDivElement | null>(null)
  const [readoutWidthPx, setReadoutWidthPx] = useState(0)

  const layers = useMemo(() => zoneLayers(periods, boundariesBpm), [periods, boundariesBpm])
  const tops = useMemo(() => stackedTops(periods, layers), [periods, layers])
  const totals = tops.at(-1) ?? []
  const maxSeconds = Math.max(0, ...totals)
  const periodsWithTime = totals.filter((seconds) => seconds > 0).length

  // Top band first, see the component doc.
  const data = useMemo<uPlot.AlignedData>(() => {
    const drawn = scale === 'share' ? shareTops(tops) : tops
    return [periods.map((_, i) => i), ...[...drawn].reverse()] as uPlot.AlignedData
  }, [periods, tops, scale])

  const options = useMemo<uPlot.Options>(() => {
    const inkDim = cssVar('--ink-dim')
    const rule = cssVar('--chart-rule')
    const page = cssVar('--page')
    const timeScale = zoneTimeScale(maxSeconds)
    const yMax = scale === 'share' ? 100 : timeScale.max
    const ySplits = scale === 'share' ? [...ZONE_SHARE_SPLITS] : timeScale.splits
    const xRange = barScaleRange(periods.length)
    const tickIndices = periodTickIndices(periods.length, X_TICKS)
    const share = scale === 'share'
    const asBars = periods.length === 1 || (share && periodsWithTime === 1)
    return {
      width: 600,
      height: ZONE_AREA_HEIGHT_PX,
      padding: [AXIS_LABEL_HALF_PX, 0, 0, 0],
      scales: {
        x: { time: false, range: () => xRange },
        y: { range: () => [0, yMax] as [number, number] },
      },
      series: [
        {},
        ...[...layers].reverse().map((layer) => ({
          label: layer.name,
          stroke: page,
          width: BAND_EDGE_PX,
          fill: cssVar(layer.token),
          points: { show: false },
          spanGaps: share,
          ...(asBars ? { paths: uPlot.paths.bars?.({ size: [LONE_BAR_FACTOR, LONE_BAR_MAX_PX] }) } : {}),
        })),
      ],
      cursor: {
        y: false,
        points: { show: false },
        drag: { x: false, y: false, setScale: false },
      },
      axes: [
        {
          stroke: inkDim,
          font: AXIS_FONT,
          size: X_AXIS_SIZE_PX,
          gap: 6,
          grid: { show: false },
          ticks: { show: false },
          border: { show: false },
          splits: () => tickIndices,
          values: (_u, splits) =>
            splits.map((s) => {
              const period = periods[Math.round(s)]
              return period === undefined ? '' : periodTickLabel(grouping, period.period_start)
            }),
        },
        {
          side: 1,
          stroke: inkDim,
          font: AXIS_FONT,
          size: Y_AXIS_SIZE_PX,
          align: 2,
          alignTo: 2,
          gap: 0,
          grid: { stroke: rule, width: RULE_WIDTH_PX },
          ticks: { show: false },
          border: { show: false },
          splits: () => ySplits,
          values: (_u, splits) =>
            splits.map((s) => (scale === 'share' ? `${String(s)}%` : zoneTimeTick(s, timeScale.unit))),
        },
      ],
      hooks: {
        draw: [
          (u: uPlot) => {
            // The zero rule again, over the bands that sit on it, as the
            // volume bars draw theirs.
            const ruleWidth = RULE_WIDTH_PX * cssPixelRatio()
            const baselineY = u.valToPos(0, 'y', true)
            u.ctx.save()
            u.ctx.fillStyle = rule
            u.ctx.fillRect(u.bbox.left, Math.round(baselineY - ruleWidth / 2), u.bbox.width, ruleWidth)
            u.ctx.restore()
          },
        ],
        setCursor: [
          (u: uPlot) => {
            const index = u.cursor.idx
            const leftPx = u.cursor.left
            if (index === null || index === undefined || leftPx === undefined || leftPx < 0) {
              setHover(null)
              return
            }
            setHover({ index, leftPx: u.over.offsetLeft + u.valToPos(index, 'x'), panelWidthPx: u.width })
          },
        ],
      },
    }
  }, [periods, layers, grouping, maxSeconds, periodsWithTime, scale])

  const hovered = hover === null ? undefined : periods[hover.index]

  useLayoutEffect(() => {
    const element = readoutRef.current
    if (element === null) return
    const width = element.offsetWidth
    setReadoutWidthPx((previous) => (previous === width ? previous : width))
  }, [hovered])

  // No period holds a second in a served zone: nothing to stack. An empty
  // series, a store with no zone data, reads the same, as `ZoneBar` says it.
  if (maxSeconds === 0) {
    return <Absent reason="No heart rate zone data recorded." />
  }

  const hoveredTotal = hovered === undefined ? 0 : periodSeconds(hovered, layers)
  const withoutZones = hovered === undefined ? 0 : hovered.runs - hovered.runs_with_zone_time

  return (
    <figure className={styles.figure}>
      <ul className={styles.legend} aria-label="Zones">
        {layers.map((layer) => (
          <li key={layer.zoneIndex} className={styles.legendItem}>
            <span aria-hidden="true" className={styles.swatch} style={{ background: `var(${layer.token})` }} />
            <span className={styles.legendName}>{layer.name}</span>
            <span className={`${styles.legendEdges} mono`}>{layer.edges}</span>
          </li>
        ))}
      </ul>
      <div
        className={styles.chart}
        role="img"
        aria-label={`${zoneAreaName(grouping, scale)} ${zoneAreaSummary(grouping, periods, layers)}`}
      >
        <UPlot data={data} options={options} />
        {hover !== null && hovered !== undefined && (
          <div
            ref={readoutRef}
            className={styles.readout}
            style={{
              left: `${String(sideReadoutLeft(hover.leftPx, readoutWidthPx, hover.panelWidthPx, READOUT_GAP_PX))}px`,
            }}
            // Pointer-only, like every chart readout here: see `VolumeBars`.
            aria-hidden="true"
            data-testid="zone-area-readout"
          >
            <p className={styles.readoutWhen}>{periodHeading(grouping, hovered.period_start, today)}</p>
            {hovered.runs === 0 ? (
              <p className={styles.readoutNote}>No runs</p>
            ) : (
              <>
                {/* One grid for every row, so the times and the shares
                    line up in columns down the readout. */}
                <div className={styles.readoutGrid}>
                  {[...layers].reverse().map((layer) => {
                    const seconds = zoneSeconds(hovered, layer.zoneIndex)
                    const share = shareOf(seconds, hoveredTotal)
                    return (
                      <div key={layer.zoneIndex} className={styles.readoutRow} data-row={layer.name}>
                        <span className={styles.readoutName}>
                          <span aria-hidden="true" className={styles.swatch} style={{ background: `var(${layer.token})` }} />
                          {layer.name}
                        </span>
                        <span className={styles.readoutValue}>{zoneTimeLabel(seconds)}</span>
                        <span className={styles.readoutShare}>{share === null ? '' : `${String(share)}%`}</span>
                      </div>
                    )
                  })}
                  <div className={`${styles.readoutRow} ${styles.readoutTotal}`} data-row="total">
                    <span>In all</span>
                    <span className={styles.readoutValue}>{zoneTimeLabel(hoveredTotal)}</span>
                    <span />
                  </div>
                </div>
                <p className={styles.readoutNote}>
                  {runCount(hovered.runs)}
                  {withoutZones > 0 && `, ${String(withoutZones)} without heart rate zones`}
                </p>
              </>
            )}
          </div>
        )}
      </div>
      <figcaption className={styles.caption}>
        Boundaries as configured today, not necessarily what was in force when these seconds were recorded. Time
        above the configured maximum is left out.
      </figcaption>
    </figure>
  )
}
