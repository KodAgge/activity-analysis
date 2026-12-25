import { dayMonthLabel, yearLabel } from '../format'
import { CHART_HEIGHT_PX } from './chartHeights'

/**
 * The scales behind the Plan view's two SVG charts, `PlanVolume` and
 * `PlanTrajectory`, kept apart from them for the reason
 * `progressionMath.ts` is: pure, testable without rendering, and a file
 * mixing components with plain functions cannot be Fast-Refreshed.
 *
 * Every length here is in CSS pixels. Both charts set their `viewBox` from
 * the panel's own measured width, so one coordinate unit is one CSS pixel
 * and a stated label size or bar width is what the reader sees; see
 * `ProgressionScatter.tsx` for what a fixed viewBox did to that.
 */

/** A y ladder whose bounds are its outermost ticks. */
export interface Ladder {
  min: number
  max: number
  /** Every rule, ascending, from `min` to `max`. */
  ticks: number[]
}

/** Both charts' drawn height. Wide enough a ladder at the phone's width, short enough to sit under the calendar. */
export const PLAN_CHART_HEIGHT_PX = CHART_HEIGHT_PX.normal

/** The width a chart lays out at before it has measured its panel, as in jsdom. */
export const PLAN_CHART_FALLBACK_WIDTH_PX = 600

/**
 * The ladder's gutter on the right, as `VolumeBars` and
 * `ProgressionScatter` carry theirs: wide enough for `40 km` or `24:00`
 * at `--text-caption`.
 */
const RIGHT_GUTTER_PX = 44
/** Room above the top rule for its label's upper half and a label over a point. */
const TOP_PX = 20
/** Room below the baseline for the week or date labels. */
const BOTTOM_PX = 24
/** The plot starts on its card's text edge, as Trends' charts do. */
const LEFT_PX = 0

/** The lead-in's plot top: room over its tallest bar for a record's pointer and label. */
export const LEAD_IN_TOP_PX = 34

/** The plotting area inside a chart of the given size. */
export interface Plot {
  left: number
  right: number
  top: number
  bottom: number
}

export function plotBox(widthPx: number, heightPx: number): Plot {
  return { left: LEFT_PX, right: widthPx - RIGHT_GUTTER_PX, top: TOP_PX, bottom: heightPx - BOTTOM_PX }
}

/**
 * The widest a chart draws compact: a phone's column.
 */
const TRAJECTORY_COMPACT_MAX_WIDTH_PX = 440
/** The most predictions the compact plot is drawn for: one dot and a target line need little height. */
const TRAJECTORY_COMPACT_POINTS = 3
/** The date labels' baseline under the plot's bottom rule. */
const TRAJECTORY_DATE_DY = 17
/** From the date labels' baseline to the middle of the checkpoint row's marks. */
const STRIP_MARK_DY = 20
/** Under the checkpoint row's marks, room for a diamond's lower half and air. */
const STRIP_FOOT_PX = 12

/** The trajectory's geometry: its plot, its date labels and its checkpoint row. */
export interface TrajectoryLayout {
  plot: Plot
  /** The date labels' baseline. */
  dateY: number
  /** The middle of the checkpoint row's marks, under the date labels; null without checkpoints. */
  stripY: number | null
  height: number
}

/**
 * The trajectory's plot, the date labels under it and, when it has
 * checkpoints, the checkpoint row under those.
 *
 * **A checkpoint never sits on the time ladder.** Its target is usually at
 * another distance - a 3 km time trial toward a 5 km goal - so any height
 * on the time axis would claim a time it does not have; drawn just under
 * the slowest rule, a diamond still read as a time slower than it. So the
 * checkpoints have a row of their own below the dates, where nothing
 * reads as a time on the ladder; each one's label says what it is.
 *
 * Three predictions or fewer at a phone's width get the compact chart, one
 * step down the chart heights: one dot and a target line spend no more
 * height than they need. The plot is what the labels and the checkpoint row
 * leave of the chart's height.
 */
export function trajectoryLayout(widthPx: number, pointCount: number, withCheckpoints: boolean): TrajectoryLayout {
  const compact = pointCount <= TRAJECTORY_COMPACT_POINTS && widthPx <= TRAJECTORY_COMPACT_MAX_WIDTH_PX
  const heights = compact
    ? { plain: CHART_HEIGHT_PX.small, strip: CHART_HEIGHT_PX.normal }
    : { plain: CHART_HEIGHT_PX.normal, strip: CHART_HEIGHT_PX.tall }
  const height = withCheckpoints ? heights.strip : heights.plain
  const below = withCheckpoints ? TRAJECTORY_DATE_DY + STRIP_MARK_DY + STRIP_FOOT_PX : BOTTOM_PX
  const top = plotBox(widthPx, 0).top
  const plot = { left: LEFT_PX, right: widthPx - RIGHT_GUTTER_PX, top, bottom: height - below }
  const dateY = plot.bottom + TRAJECTORY_DATE_DY
  return { plot, dateY, stripY: withCheckpoints ? dateY + STRIP_MARK_DY : null, height }
}

/** A linear map from `[d0, d1]` onto `[r0, r1]`; a degenerate domain maps to the middle. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (value: number) => number {
  if (d1 === d0) return () => (r0 + r1) / 2
  const k = (r1 - r0) / (d1 - d0)
  return (value) => r0 + (value - d0) * k
}

/** Whole numbers a half step may take, per decade: a step of 2.5 km is not whole kilometres. */
const WHOLE_MANTISSAS = [1, 2, 3, 4, 5, 6, 8, 10]

function wholeNiceCeil(value: number): number {
  if (value <= 1) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const nice = WHOLE_MANTISSAS.find((m) => value / power <= m + 1e-9) ?? 10
  return nice * power
}

/**
 * Weekly distance's ladder: zero, a half step and its double, in whole
 * kilometres, the top at or above the largest week. Three rules, as
 * `VolumeBars` and `TerritoryGrowth` draw for the same kind of quantity.
 * A plan with no distance keeps a 1 km step rather than a ladder of
 * nothing.
 */
export function distanceLadder(maxM: number): Ladder {
  const half = wholeLadder(Math.max(0, maxM) / 1000).ticks[1] as number
  return { min: 0, max: 2 * half * 1000, ticks: [0, half * 1000, 2 * half * 1000] }
}

/**
 * The same three rules for a count with no unit of its own, the weekly
 * load and the heart-rate mix's minutes: zero, a whole half step and its
 * double, the top at or above `max`.
 */
export function wholeLadder(max: number): Ladder {
  const half = wholeNiceCeil(Math.max(0, max) / 2)
  return { min: 0, max: 2 * half, ticks: [0, half, 2 * half] }
}

/** Steps a time ladder may take: whole multiples of half a minute. */
const TIME_STEPS_S = [30, 60, 120, 300, 600, 900, 1800, 3600]
/** At most this many intervals, so the rules stay apart at `PLAN_CHART_HEIGHT_PX`. */
const MAX_TIME_INTERVALS = 4

/**
 * The trajectory's ladder, in seconds: rules on whole half minutes that
 * bracket every value strictly, so no point and no target line sits on the
 * plot's edge where its label would leave the chart. The step is the
 * smallest from `TIME_STEPS_S` that keeps to `MAX_TIME_INTERVALS`.
 *
 * Inverted when drawn, faster up: see `PlanTrajectory`.
 */
export function timeLadder(values: number[]): Ladder {
  return bracketLadder(values, TIME_STEPS_S, MAX_TIME_INTERVALS)
}

/** Steps the aerobic fitness chart's heart rate ladder may take, in whole beats. */
const HEART_RATE_STEPS = [1, 2, 5, 10, 20]
/** Steps its VO2max ladder may take: wide, since a point or two is all a block of training moves it. */
const VO2MAX_STEPS = [5, 10, 20]
/** Fewer intervals than the time ladder, since each of its two panels is shorter than a chart. */
const MAX_AEROBIC_INTERVALS = 3

/** The aerobic fitness chart's heart rate ladder, `timeLadder`'s rule on whole beats. */
export function heartRateLadder(values: number[]): Ladder {
  return bracketLadder(values, HEART_RATE_STEPS, MAX_AEROBIC_INTERVALS)
}

/**
 * Its VO2max ladder, the same rule on steps of 5 and up, and never fewer
 * than two of them: a change of one, the least the watch shows, is then at
 * most a tenth of the panel's height, however little the values differ.
 */
export function vo2maxLadder(values: number[]): Ladder {
  const ladder = bracketLadder(values, VO2MAX_STEPS, MAX_AEROBIC_INTERVALS)
  if (ladder.ticks.length > 2) return ladder
  const { min, max } = ladder
  const step = max - min
  // On the side the values lie nearer, so they sit towards the middle.
  return Math.min(...values) - min < max - Math.max(...values)
    ? { min: min - step, max, ticks: [min - step, min, max] }
    : { min, max: max + step, ticks: [min, max, max + step] }
}

/**
 * Rules on whole multiples of a step that bracket every value strictly,
 * the step the smallest of `steps` that keeps to `maxIntervals`.
 */
function bracketLadder(values: number[], steps: readonly number[], maxIntervals: number): Ladder {
  const lowest = Math.min(...values)
  const highest = Math.max(...values)
  const bracket = (step: number) => {
    let min = Math.floor(lowest / step) * step
    if (min === lowest) min -= step
    let max = Math.ceil(highest / step) * step
    if (max === highest) max += step
    return { min, max }
  }
  const step =
    steps.find((s) => {
      const { min, max } = bracket(s)
      return (max - min) / s <= maxIntervals
    }) ?? (steps.at(-1) as number)
  const { min, max } = bracket(step)
  const ticks: number[] = []
  for (let t = min; t <= max; t += step) ticks.push(t)
  return { min, max, ticks }
}

/** The widest a bar may draw, so a short plan on a desktop column is not a row of slabs. */
const MAX_BAR_PX = 32
/** The gap between a week's planned and run bars. */
const PAIR_GAP_PX = 3

/** Where one week's two bars stand. */
export interface VolumeSlot {
  /** The middle of the week's slot, where its label goes. */
  centre: number
  plannedX: number
  runX: number
  barWidth: number
}

/**
 * One slot per week across `[left, right]`, the planned bar to the left
 * of the centre and the run bar to its right. Each bar takes at most a
 * third of its slot, which leaves a third of every slot as air between
 * weeks.
 */
export function volumeSlots(count: number, left: number, right: number): VolumeSlot[] {
  const slot = (right - left) / Math.max(count, 1)
  const barWidth = Math.min(MAX_BAR_PX, slot / 3)
  return Array.from({ length: count }, (_, i) => {
    const centre = left + slot * (i + 0.5)
    return { centre, plannedX: centre - PAIR_GAP_PX / 2 - barWidth, runX: centre + PAIR_GAP_PX / 2, barWidth }
  })
}

/** Days shown when nothing but the race is dated. */
const FALLBACK_SPAN_DAYS = 7

/**
 * The trajectory's x domain in day numbers: from the first point, or an
 * earlier checkpoint, to the race, which the chart draws nothing after. A
 * goal with nothing dated before its race shows the week before it.
 */
export function trajectoryDays(pointDays: number[], checkpointDays: number[], raceDay: number): [number, number] {
  const start = Math.min(raceDay, ...pointDays, ...checkpointDays)
  return [start < raceDay ? start : raceDay - FALLBACK_SPAN_DAYS, raceDay]
}

/**
 * A plan chart's two end dates, `5 Feb` and `13 Mar`, each with its year
 * when the span crosses one, `14 Nov 2026` and `5 Dec 2027`, since a
 * marathon block can run longer than a year.
 */
export function spanEndLabels(firstDay: number, lastDay: number): [string, string] {
  if (yearLabel(firstDay) === yearLabel(lastDay)) return [dayMonthLabel(firstDay), dayMonthLabel(lastDay)]
  return [`${dayMonthLabel(firstDay)} ${yearLabel(firstDay)}`, `${dayMonthLabel(lastDay)} ${yearLabel(lastDay)}`]
}

/**
 * Which labels to draw, given each label's x in drawing order: the last
 * always, then walking back, any label at least `minGapPx` left of the
 * last one kept, so no two print one over the other.
 */
export function thinLabels(xs: number[], minGapPx: number): boolean[] {
  const keep = xs.map(() => false)
  let lastKept = Number.POSITIVE_INFINITY
  for (let i = xs.length - 1; i >= 0; i--) {
    const x = xs[i] as number
    if (lastKept - x >= minGapPx) {
      keep[i] = true
      lastKept = x
    }
  }
  return keep
}

/**
 * Which way each checkpoint label reads from its diamond in the strip,
 * `start` (rightward) or `end` (leftward), or null where it fits neither
 * way and is left to the chart's text alternative.
 *
 * Every diamond is drawn, so every diamond is an obstacle: a label may
 * not cover another checkpoint's diamond, nor a label already placed, nor
 * run past `[left, right]`. Labels are placed from the last checkpoint
 * back, so the nearest to the race keeps its label when two compete, and
 * each tries rightward first, the way a reader's eye moves along the axis.
 * `width` is each label's estimated width; `dx` the gap from a diamond's
 * centre to its label, `r` a diamond's half width, `pad` the clear space
 * kept around both.
 */
export function placeStripLabels(
  items: { cx: number; width: number }[],
  left: number,
  right: number,
  dx: number,
  r: number,
  pad: number,
): ('start' | 'end' | null)[] {
  const diamonds = items.map((item): [number, number] => [item.cx - r, item.cx + r])
  const placed: [number, number][] = []
  const clear = ([from, to]: [number, number], own: number) =>
    from >= left &&
    to <= right &&
    diamonds.every(([a, b], j) => j === own || to + pad <= a || from >= b + pad) &&
    placed.every(([a, b]) => to + pad <= a || from >= b + pad)
  const sides: ('start' | 'end' | null)[] = items.map(() => null)
  for (let i = items.length - 1; i >= 0; i--) {
    const { cx, width } = items[i] as { cx: number; width: number }
    const rightward: [number, number] = [cx + dx, cx + dx + width]
    const leftward: [number, number] = [cx - dx - width, cx - dx]
    if (clear(rightward, i)) {
      sides[i] = 'start'
      placed.push(rightward)
    } else if (clear(leftward, i)) {
      sides[i] = 'end'
      placed.push(leftward)
    }
  }
  return sides
}

/** The corner radius of a bar's top, a quarter of its width up to this, as Runna rounds its weekly bars. */
const BAR_CORNER_MAX_PX = 4

/**
 * A bar standing on `bottom` with its top corners rounded, as an SVG path:
 * Runna's weekly bars end in a soft cap, not a square. The radius is a
 * quarter of the width, at most `BAR_CORNER_MAX_PX`, and never more than
 * the bar is tall, so a short bar stays a bar rather than a bump. A bar of
 * no height is a flat line on the baseline.
 */
export function roundedTopBar(x: number, top: number, width: number, bottom: number): string {
  const height = Math.max(0, bottom - top)
  const r = Math.min(width / 4, BAR_CORNER_MAX_PX, height)
  const right = x + width
  return [
    `M ${String(x)} ${String(bottom)}`,
    `V ${String(top + r)}`,
    `Q ${String(x)} ${String(top)} ${String(x + r)} ${String(top)}`,
    `H ${String(right - r)}`,
    `Q ${String(right)} ${String(top)} ${String(right)} ${String(top + r)}`,
    `V ${String(bottom)}`,
    'Z',
  ].join(' ')
}

/** Stacked bars' gap, so the parts read apart without colour. */
const STACK_GAP_PX = 1.5

/**
 * A bar in two parts, `lower` standing on `bottom` and `upper` on top of it:
 * the lower one square and shorter by the gap, the upper one with the bar's
 * rounded top. A part of no height gives the other the whole bar.
 */
export function stackedBar(
  x: number,
  lowerTop: number,
  upperTop: number,
  width: number,
  bottom: number,
): { lower: string | null; upper: string | null } {
  if (upperTop >= lowerTop) return { lower: roundedTopBar(x, lowerTop, width, bottom), upper: null }
  if (lowerTop >= bottom) return { lower: null, upper: roundedTopBar(x, upperTop, width, bottom) }
  const square = Math.min(bottom, lowerTop + STACK_GAP_PX)
  return {
    lower: `M ${String(x)} ${String(bottom)} V ${String(square)} H ${String(x + width)} V ${String(bottom)} Z`,
    upper: roundedTopBar(x, upperTop, width, lowerTop),
  }
}

/**
 * An estimate of one character's advance at `--text-label` (12 px) in the
 * sans, the size every plan chart's axis and annotation text is set at:
 * SVG text cannot be measured before it is drawn, and a generous estimate
 * only drops a label a little early.
 */
export const LABEL_CHAR_PX = 7
const WEEK_LABEL_PAD_PX = 10

/**
 * Which `W1`..`Wn` labels to draw under weeks centred at `centres`, evenly
 * spaced: `W1` and every `k`th week after it, `k` the smallest stride that
 * keeps the widest label, `Wn`, clear of the next. A plan of five weeks
 * labels all five; a 35-week plan on a phone every fourth or so, so the
 * axis reads as a scale rather than a row of numbers run together.
 */
export function weekStride(centres: number[]): boolean[] {
  const first = centres[0]
  const second = centres[1]
  if (first === undefined || second === undefined) return centres.map(() => true)
  const need = `W${String(centres.length)}`.length * LABEL_CHAR_PX + WEEK_LABEL_PAD_PX
  const stride = Math.max(1, Math.ceil(need / (second - first)))
  return centres.map((_, i) => i % stride === 0)
}

/** An axis-aligned box in CSS pixels, for label placement. */
export interface LabelBox {
  left: number
  right: number
  top: number
  bottom: number
}

/** A `--text-label` line split at its baseline: ascent above, descent below. */
const LABEL_ASCENT_PX = 12
const LABEL_DESCENT_PX = 3
/** From one label's baseline to the next's, so that their boxes do not meet. */
export const LABEL_LINE_PX = LABEL_ASCENT_PX + LABEL_DESCENT_PX

/** Whether two boxes share any area. */
export function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** The box of a `--text-label` line `width` wide from `left`, on `baseline`. */
export function labelBox(left: number, width: number, baseline: number): LabelBox {
  return { left, right: left + width, top: baseline - LABEL_ASCENT_PX, bottom: baseline + LABEL_DESCENT_PX }
}

/** Whether a line drawn through `points`, left to right, passes through `box`. */
function lineCrosses(points: readonly { x: number; y: number }[], box: LabelBox): boolean {
  return points.some((b, i) => {
    const a = points[i - 1]
    if (a === undefined || b.x < box.left || a.x > box.right) return false
    const at = (x: number) => (b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x))
    const from = at(Math.max(a.x, box.left))
    const to = at(Math.min(b.x, box.right))
    return Math.min(from, to) < box.bottom && Math.max(from, to) > box.top
  })
}

/**
 * Of the places a label may go, best first, the first that covers no line
 * and no label already placed; failing that, the one that covers fewest
 * labels, then fewest lines: text over a line can be read, over text it cannot.
 */
export function clearestBox<T extends LabelBox>(
  options: readonly [T, ...T[]],
  lines: readonly (readonly { x: number; y: number }[])[],
  taken: readonly LabelBox[],
): T {
  const covered = (box: T) =>
    lines.filter((line) => lineCrosses(line, box)).length +
    (lines.length + 1) * taken.filter((other) => boxesOverlap(box, other)).length
  return options.reduce((best, option) => (covered(option) < covered(best) ? option : best))
}

/**
 * Form's ladder: zero and a whole step either side of it, the step at or
 * above the largest swing, so positive and negative form read at the same
 * scale and zero, the line form is judged against, sits in the middle.
 */
export function signedLadder(values: number[]): Ladder {
  const step = wholeNiceCeil(Math.max(0, ...values.map((v) => Math.abs(v))))
  return { min: -step, max: step, ticks: [-step, 0, step] }
}

/** A plan week's readout heading, `W3 · week of 12 Jan`: its label on the axis and the Monday it starts on. */
export function planWeekHeading(weekNumber: number, startDay: number): string {
  return `W${String(weekNumber)} · week of ${dayMonthLabel(startDay)}`
}

/**
 * The days a date-axis chart reads out under the pointer: every day any of
 * its series has a point on, inside `[firstDay, lastDay]`, once each and in
 * order. The pointer snaps to the nearest, so a readout always names a day
 * something was measured or expected on, as uPlot's cursor snaps to a
 * point.
 */
export function hoverDays(series: readonly (readonly { day: number }[])[], firstDay: number, lastDay: number): number[] {
  const days = new Set<number>()
  for (const points of series) for (const p of points) if (p.day >= firstDay && p.day <= lastDay) days.add(p.day)
  return [...days].sort((a, b) => a - b)
}

/**
 * A series' point on `day` exactly, or undefined: a point series has no
 * value between its points. Of two points on one day, a double day's two
 * runs, the later is taken, as the series' last value of that day.
 */
export function pointOn<T extends { day: number }>(points: readonly T[], day: number): T | undefined {
  return points.findLast((p) => p.day === day)
}

/** Day 4 of the epoch, 5 January 1970, was a Monday. */
const EPOCH_MONDAY = 4

/** The Monday of the week `day` falls in, as a day number. */
export function mondayOf(day: number): number {
  const d = Math.floor(day)
  return d - ((((d - EPOCH_MONDAY) % 7) + 7) % 7)
}
