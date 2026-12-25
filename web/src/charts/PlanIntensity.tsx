import { useId } from 'react'
import { Absent } from '../components/Absent'
import type { PlanMoment } from '../components/plan/planLoadMath'
import { kindSlotClass } from '../components/plan/sessionMarks'
import { calendarDayOfDate, distance } from '../format'
import { ChartReadout, ReadoutGuide, type ReadoutContent } from './ChartReadout'
import {
  PLAN_CHART_FALLBACK_WIDTH_PX,
  PLAN_CHART_HEIGHT_PX,
  distanceLadder,
  linearScale,
  planWeekHeading,
  plotBox,
  weekStride,
} from './planChartMath'
import { barSlots } from './planShapeMath'
import type { MixWeek } from './planShapeMath'
import { PlanChartStats } from './PlanChartStats'
import type { PlanChartStat } from './PlanChartStats'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import { shareOf } from './zoneAreaMath'
import styles from './PlanIntensity.module.css'

export interface PlanIntensityProps {
  /** From `planShapeMath.weeklyMix`, in date order; the first is `W1`. */
  weeks: MixWeek[]
  /** Where today falls in the plan, which picks the figure over the bars. */
  moment: PlanMoment
}

type Segment = 'easy' | 'quality' | 'race'

/**
 * The three intensities, bottom up, each in the calendar's palette slot
 * of the kind it stands for (`sessionMarks.kindSlotClass`): easy in the
 * easy slot, quality in the intervals slot, race or trial in the race slot.
 */
const SEGMENTS: readonly { segment: Segment; label: string; slot: string; of: (w: MixWeek) => number }[] = [
  { segment: 'easy', label: 'Easy', slot: kindSlotClass('easy'), of: (w) => w.easyM },
  { segment: 'quality', label: 'Quality', slot: kindSlotClass('intervals'), of: (w) => w.qualityM },
  { segment: 'race', label: 'Race or trial', slot: kindSlotClass('race'), of: (w) => w.raceM },
]

const WEEK_LABEL_DY = 16
const LADDER_LABEL_DX = 6

/** Kilometres to one decimal without the unit. */
function km(metres: number): string {
  return (metres / 1000).toFixed(1)
}

/** This week's planned distance and what kind of running it is; none outside the plan's weeks. */
function weekKind(weeks: MixWeek[], moment: PlanMoment): PlanChartStat[] {
  const week = moment.kind === 'week' ? weeks.find((w) => w.startDate === moment.start) : undefined
  if (week === undefined) return []
  const parts = SEGMENTS.filter((seg) => seg.of(week) > 0)
  const detail =
    week.outlineM !== null
      ? 'not yet detailed'
      : parts.length === 1
        ? `all ${parts[0]?.label.toLowerCase() ?? ''}`
        : parts.map((seg) => `${km(seg.of(week))} ${seg.label.toLowerCase()}`).join(', ')
  return [
    {
      label: 'This week',
      value: km(week.outlineM ?? SEGMENTS.reduce((sum, seg) => sum + seg.of(week), 0)),
      unit: 'km planned',
      ...(detail === '' ? {} : { detail }),
    },
  ]
}

/** The detailed weeks' kilometres of each intensity; an outline week has no split, so it counts in none. */
function writtenOut(weeks: MixWeek[]): string | null {
  const detailed = weeks.filter((w) => w.outlineM === null)
  if (detailed.length === 0) return null
  const parts = SEGMENTS.map((seg) => ({ label: seg.label.toLowerCase(), m: detailed.reduce((sum, w) => sum + seg.of(w), 0) }))
  const [easy, ...rest] = parts.map(({ label, m }, i) => `${km(m)} ${i === 0 ? 'km ' : ''}${label}`)
  return `Written out so far: ${[easy, ...rest].join(', ')}`
}

/**
 * A week's readout, as the time in zone chart's: each intensity top first
 * in the key's swatch with its distance and share of the week, and the
 * week's distance in all. An outline week is its one hatched bar.
 */
function mixReadout(week: MixWeek): Omit<ReadoutContent, 'heading'> {
  if (week.outlineM !== null) {
    return {
      rows: [
        {
          key: 'outline',
          name: 'Not yet detailed',
          swatch: <span className={`${styles.swatch} ${styles.swatchOutline}`} />,
          value: distance(week.outlineM, 1),
        },
      ],
    }
  }
  const all = SEGMENTS.reduce((sum, seg) => sum + seg.of(week), 0)
  return {
    rows: [...SEGMENTS].reverse().map((seg) => {
      const share = shareOf(seg.of(week), all)
      return {
        key: seg.segment,
        name: seg.label,
        swatch: <span className={`${styles.swatch} ${seg.slot}`} />,
        value: distance(seg.of(week), 1),
        extra: share === null ? '' : `${String(share)}%`,
      }
    }),
    total: { key: 'total', name: 'In all', value: distance(all, 1), extra: '' },
  }
}

/**
 * The plan's planned distance per week, split by intensity: one stacked
 * bar per week of easy running, the work of the quality sessions, and the
 * work of the time trials and the race, as `planShapeMath.sessionMix`
 * splits a session. An outline week has no sessions to split, so it is
 * one hatched bar of its planned distance, "not yet detailed". Over the
 * bars stand this week's kinds and the detailed weeks' kilometres of each.
 *
 * Plain SVG, its viewBox the panel's measured width, as `PlanVolume`, on
 * the same whole-kilometre ladder.
 */
export function PlanIntensity({ weeks, moment }: PlanIntensityProps) {
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hatchId = `plan-intensity-hatch-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`
  const hoverAt = useSvgHover()
  if (weeks.length === 0) return <Absent reason="This plan has no weeks to chart." />

  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX
  const height = PLAN_CHART_HEIGHT_PX
  const plot = plotBox(width, height)
  const totals = weeks.map((w) => w.outlineM ?? w.easyM + w.qualityM + w.raceM)
  const ladder = distanceLadder(Math.max(...totals))
  const y = linearScale(ladder.min, ladder.max, plot.bottom, plot.top)
  const slots = barSlots(weeks.length, plot.left, plot.right)
  const weekLabels = weekStride(slots.map((s) => s.centre))
  const hasOutline = weeks.some((w) => w.outlineM !== null)

  const described = weeks.map((w, i) => {
    const head = `W${String(i + 1)}: ${distance(totals[i] ?? 0, 1)}`
    if (w.outlineM !== null) return `${head}, not yet detailed.`
    const parts = SEGMENTS.filter((s) => s.segment === 'easy' || s.of(w) > 0).map(
      (s) => `${distance(s.of(w), 1)} ${s.label.toLowerCase()}`,
    )
    return `${head}, ${parts.join(', ')}.`
  })
  const { hover, x: hoverX, panelProps } = hoverAt(
    slots.map((s) => s.centre),
    plot.left,
    plot.right,
  )
  const hovered = hover === null ? undefined : weeks[hover.index]

  const label = `Weekly intensity mix, planned distance per week by intensity. ${described.join(' ')}`

  return (
    <div className={styles.chart} data-chart="">
      <PlanChartStats stats={weekKind(weeks, moment)} line={writtenOut(weeks)} />
      <ul className={styles.key} aria-hidden="true" data-part="key">
        {SEGMENTS.map((s) => (
          <li key={s.segment}>
            <span className={`${styles.swatch} ${s.slot}`} />
            {s.label}
          </li>
        ))}
        {hasOutline && (
          <li>
            <span className={`${styles.swatch} ${styles.swatchOutline}`} />
            Not yet detailed
          </li>
        )}
      </ul>
      <div className={styles.panel} ref={panelRef} data-part="panel" {...panelProps}>
        <svg className={styles.svg} viewBox={`0 0 ${String(width)} ${String(height)}`} role="img" aria-label={label}>
          <defs>
            <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line className={styles.hatch} x1="0" x2="0" y1="0" y2="6" />
            </pattern>
          </defs>
          {ladder.ticks.map((t) => (
            <g key={t}>
              <line className={styles.rule} x1={plot.left} x2={plot.right} y1={y(t)} y2={y(t)} />
              <text className={styles.axisLabel} x={plot.right + LADDER_LABEL_DX} y={y(t)} dominantBaseline="middle">
                {distance(t, 0)}
              </text>
            </g>
          ))}
          {weeks.map((w, i) => {
            const slot = slots[i]
            if (slot === undefined) return null
            const week = String(i + 1)
            let base = 0
            return (
              <g key={w.startDate}>
                {w.outlineM !== null ? (
                  <rect
                    className={styles.outline}
                    data-week={week}
                    data-segment="outline"
                    x={slot.x}
                    y={y(w.outlineM)}
                    width={slot.width}
                    height={plot.bottom - y(w.outlineM)}
                    fill={`url(#${hatchId})`}
                  />
                ) : (
                  SEGMENTS.map((s) => {
                    const metres = s.of(w)
                    if (metres <= 0) return null
                    const top = y(base + metres)
                    const bottom = y(base)
                    base += metres
                    return (
                      <rect
                        key={s.segment}
                        className={`${styles.segment} ${s.slot}`}
                        data-week={week}
                        data-segment={s.segment}
                        x={slot.x}
                        y={top}
                        width={slot.width}
                        height={bottom - top}
                      />
                    )
                  })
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
        {hover !== null && hovered !== undefined && (
          <ChartReadout
            heading={planWeekHeading(hover.index + 1, calendarDayOfDate(hovered.startDate))}
            {...mixReadout(hovered)}
            anchorPx={hover.anchorPx}
            panelWidthPx={hover.panelWidthPx}
            testId="plan-intensity-readout"
          />
        )}
      </div>
    </div>
  )
}
