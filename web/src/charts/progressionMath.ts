/**
 * The pure logic behind `ProgressionScatter.tsx`, kept in its own module
 * for the reason every other `*Math.ts` here is: a file mixing a component
 * export with plain function exports cannot be Fast-Refreshed.
 */
import { clearestBox, labelBox, type LabelBox } from './planChartMath'
import { AGE_GRADE_BANDS, duration } from '../format'
import { CHART_HEIGHT_PX } from './chartHeights'

/**
 * One effort, reduced to what the layout needs. `t` is a fractional local
 * calendar day - see `format.localCalendarTime`.
 *
 * `valueS` is whatever the ladder is in: an elapsed time for an effort at
 * one distance, and a pace in seconds per kilometre for a run on a route.
 * Both are seconds, both read faster-is-smaller, and the axis below treats
 * them identically - which is what lets one chart draw both.
 */
export interface EffortDatum {
  t: number
  valueS: number
  isRecord: boolean
}

export interface Point {
  x: number
  y: number
}

/**
 * The panel the chart is laid out in, when nothing has been measured yet.
 *
 * **Everything in this module is in CSS pixels of the rendered panel, and
 * that is a change worth understanding before touching it.** The SVG's
 * `viewBox` is set from the panel's own measured `clientWidth` and
 * `clientHeight`, so one coordinate unit here is one CSS pixel on the
 * screen at every viewport width.
 *
 * It used to be a fixed 800x360 viewBox scaled to fit the panel, and that
 * quietly broke every size in the chart. The scale factor is
 * `panelWidth / 800`, which at the 412 px judging width is 0.455: an
 * `11px` axis label rendered at 5.0 px, a `1px` gridline at 0.45 px and a
 * 4-unit point radius at 1.8 px, while the same chart on a 1088 px desktop
 * column rendered all three at 1.36x instead. A chart cannot be designed at
 * a size it does not draw at, so the viewBox now follows the panel and a
 * radius of 4 is four pixels everywhere.
 *
 * These two numbers are only the fallback for the frame before the
 * measurement lands and for jsdom, which lays nothing out. They are the
 * former viewBox, so a test that renders without a layout engine gets the
 * geometry it always got.
 */
export const DEFAULT_PLOT_WIDTH = 800
export const DEFAULT_PLOT_HEIGHT = CHART_HEIGHT_PX.hero

/**
 * The chrome around the plot, in CSS pixels. The right-hand ladder is not
 * here: its width depends on what the ladder says, so it is `timeAxisGutter`
 * below.
 *
 * `left` is zero on purpose: the plot's left edge is then the panel's left
 * edge, which is the card's text edge, which is where the title and everything
 * above it start. The time ladder takes its room on the *right* instead,
 * the way the reference does it and the way `VolumeBars` already does -
 * see `charts/VolumeBars.tsx`, "the ladder's own right edge lands on the
 * card's right text edge".
 *
 * `bottom` holds two rows rather than one: the `Slower` line sits directly
 * under the plot in the ladder column, and the date labels sit under that.
 * They cannot share a row, because a date label is centred on its tick and
 * the last tick can sit close enough to the plot's right edge for its
 * label to reach into the ladder column.
 *
 * It grew by 6 px when the ticks became the bounds. The lowest rule used to
 * float well above the plot's floor; now it sits one overhang above it, so the
 * word under it was landing 18 px under a tick label where the one above the ladder sits 23 px
 * over one, and the two right-aligned lines read as one stack. The gap is
 * even at both ends now.
 */
export const PLOT_INSET = { top: 22, bottom: 44, left: 0 } as const

/** Baseline of the `Faster` line, measured from the panel's top edge. */
export const FASTER_LABEL_Y = 11
/** Baseline of the `Slower` line, measured from the plot's bottom edge. */
export const SLOWER_LABEL_DY = 20
/** Baseline of the date labels, measured from the plot's bottom edge. */
export const DATE_LABEL_DY = 37
/** Baseline of a ladder label below its own rule, which centres the label's digits on the rule. */
export const LADDER_LABEL_DY = 4

/**
 * The advances of a duration tick's glyphs, in CSS pixels at
 * `--text-caption` (11 px). `--font-figures` gives every digit one width,
 * 0.6348em, and leaves the colon its own, 0.2803em at the regular weight,
 * so `1:00:00` is 41.1 px and `5:00` is 24.1.
 */
const TICK_DIGIT_PX = 6.99
const TICK_COLON_PX = 3.09

/**
 * `Slower`, the wider of the two words that share the ladder column:
 * 35.83 px at `--text-caption` in the regular weight, where `Faster` in
 * bold is 34.76. The column can never be narrower than the words in it.
 */
const DIRECTION_WORD_PX = 35.9

function tickWidthPx(label: string): number {
  return [...label].reduce((width, glyph) => width + (glyph === ':' ? TICK_COLON_PX : TICK_DIGIT_PX), 0)
}

/**
 * Clearance between the longest thing in the ladder column and the plot's
 * right edge. `VolumeBars` leaves 10 CSS px at the same type size.
 */
const AXIS_CLEARANCE_PX = 10

/**
 * How much room the right-hand ladder needs, from what it actually says.
 *
 * **Reserved from the longest label, not from an average one.** The labels
 * are right-aligned so their right edges stack on the card's text edge - which
 * is the arrangement the Overview was specifically praised for, because a
 * column of times then lines up on its colons - and the consequence is that
 * a short label starts further from the plot than a long one. That is fine;
 * what was not fine was a fixed column, in which `1:00:00` all but touched
 * the gridline while `50:00` cleared it widely. The gutter is solved so the
 * *longest* label clears comfortably, and the shorter ones clear by more, which is what right-alignment means.
 */
export function timeAxisGutter(tickLabels: string[]): number {
  const longestTick = Math.max(0, ...tickLabels.map(tickWidthPx))
  return Math.ceil(Math.max(longestTick, DIRECTION_WORD_PX) + AXIS_CLEARANCE_PX)
}

/** The gap `ProgressionScatter.module.css` leaves between a point and its readout, in either direction. */
const READOUT_OFFSET_PX = 10

/**
 * Whether the hover readout must sit below its point rather than above it,
 * given the point's y and the panel and readout heights, all three in CSS
 * pixels of the rendered panel.
 *
 * **All three have to be in the same unit, and once they were not.** The
 * point's y arrived here as a fraction of a fixed viewBox while the
 * readout's height was measured in CSS pixels, so the rule could not tell
 * a desktop panel from a phone one: at a 390 px viewport the panel is about
 * 157 px tall and a point 30% down sits 47 px from the top, where a readout
 * of roughly 150 px still ran off above the panel and over the legend,
 * while the identical fraction on a 360 px panel is 108 px and had room.
 * The viewBox is measured now, so the y handed in is already the pixel the
 * point is drawn at and nothing has to be converted.
 *
 * `panelHeightPx` no longer enters the arithmetic; it is the *measured*
 * flag. Unmeasured is not a reason to flip: before the first measurement,
 * and in jsdom which measures nothing, the readout keeps the
 * above-the-point placement it has on a roomy panel.
 */
export function readoutFlipsBelow(pointYPx: number, panelHeightPx: number, readoutHeightPx: number): boolean {
  if (panelHeightPx <= 0 || readoutHeightPx <= 0) return false
  return pointYPx < readoutHeightPx + READOUT_OFFSET_PX
}

/** The narrowest time band shown, so a distance with one effort still has an axis. */
const MIN_Y_BAND_S = 60
/** Days added either side of the history, so the first and last efforts are not on the plot edge. */
const X_PAD_DAYS = 14

export interface ScatterLayout {
  x: (day: number) => number
  y: (valueS: number) => number
  xDomain: [number, number]
  yDomain: [number, number]
  /** The plot's own box in panel pixels, so the component can draw its grid without redoing the inset arithmetic. */
  plot: { left: number; right: number; top: number; bottom: number; width: number; height: number }
  /**
   * Where the time ladder ticks, in seconds. Solved here rather than in the
   * component because the plot's width depends on it: the ladder's column is
   * reserved from the longest label it will hold, so the ticks have to be
   * known before the box is.
   */
  timeTicks: number[]
}

/**
 * Maps a day number and an elapsed time onto the panel, in CSS pixels.
 *
 * **A faster effort sits higher**, as on every chart of times in the app, so
 * improvement climbs (docs/reference/frontend.md, "A chart of times has the
 * fastest at the top"). SVG y grows downward, so a smaller elapsed time maps
 * to a smaller y. One continuous linear axis: no
 * break, no clip, so the chart never misrepresents the size of a gap.
 *
 * Not anchored at zero, for the reason the trend charts' axes are not: the
 * real 5 km ladder lives within about 7% of its best time, which from zero
 * is a few pixels of the panel.
 */
export function scatterLayout(
  efforts: EffortDatum[],
  panelWidthPx: number = DEFAULT_PLOT_WIDTH,
  panelHeightPx: number = DEFAULT_PLOT_HEIGHT,
  extraTimesS: readonly number[] = [],
  extraDays: readonly number[] = [],
): ScatterLayout {
  // `extraDays` widen the date axis only: an effort left off the panel still
  // dates the history, but it never stretches the ladder.
  const days = [...efforts.map((e) => e.t), ...extraDays]
  // `extraTimesS` widen the ladder only: lines drawn over the efforts must
  // sit inside a labelled band, but they never move the date axis.
  const times = [...efforts.map((e) => e.valueS), ...extraTimesS]
  const dayMin = (days.length === 0 ? 0 : Math.min(...days)) - X_PAD_DAYS
  const dayMax = (days.length === 0 ? 0 : Math.max(...days)) + X_PAD_DAYS

  const tMin = times.length === 0 ? 0 : Math.min(...times)
  const tMax = times.length === 0 ? 0 : Math.max(...times)

  // The ladder is solved before the box, because how wide its column has to
  // be is decided by the longest label in it. The domain does not depend on
  // the box, so there is no circularity here - only an order.
  //
  // And the ladder *is* the domain: `durationAxisScale` returns both, so the
  // scale cannot end up covering a range the ticks do not reach. See its
  // docstring for the 98%-below-the-lowest-rule measurement that forced it.
  const { ticks: timeTicks, range: yDomain } = durationAxisScale(tMin, tMax)
  const gutter = timeAxisGutter(timeTicks.map((seconds) => duration(seconds)))

  const plotWidth = panelWidthPx - PLOT_INSET.left - gutter
  const plotHeight = panelHeightPx - PLOT_INSET.top - PLOT_INSET.bottom

  return {
    timeTicks,
    x: (day) => PLOT_INSET.left + ((day - dayMin) / (dayMax - dayMin)) * plotWidth,
    // The fastest time in the domain lands at the top inset, the slowest at the bottom.
    y: (valueS) => PLOT_INSET.top + ((valueS - yDomain[0]) / (yDomain[1] - yDomain[0])) * plotHeight,
    xDomain: [dayMin, dayMax],
    yDomain,
    plot: {
      left: PLOT_INSET.left,
      right: PLOT_INSET.left + plotWidth,
      top: PLOT_INSET.top,
      bottom: PLOT_INSET.top + plotHeight,
      width: plotWidth,
      height: plotHeight,
    },
  }
}

/**
 * The running-best staircase through the records: from each record,
 * across to the next record's day, then up to its time; and from the
 * last record across to the last effort's day, because the best still
 * stands until something beats it.
 *
 * Which efforts are records is the analysis layer's decision (`is_record`
 * from the API), never recomputed here from the times. The first eligible
 * effort at a distance counts as one, so a distance with a single record
 * draws one horizontal hold.
 */
export function staircase(efforts: EffortDatum[], layout: ScatterLayout): Point[] {
  const ordered = [...efforts].sort((a, b) => a.t - b.t)
  const records = ordered.filter((e) => e.isRecord)
  const last = ordered.at(-1)
  if (records.length === 0 || last === undefined) return []
  const points: Point[] = []
  records.forEach((record, i) => {
    const y = layout.y(record.valueS)
    points.push({ x: layout.x(record.t), y })
    const next = records[i + 1]
    const holdTo = next === undefined ? last.t : next.t
    if (holdTo !== record.t) points.push({ x: layout.x(holdTo), y })
  })
  return points
}

/** Round tick steps in seconds, finest first. */
const DURATION_STEPS_S = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
const TARGET_DURATION_TICKS = 6

/**
 * Beyond the outermost ticks, as a fraction of the labelled span, so an
 * extreme mark's disc is not sliced by the plot's edge. **The scale only,
 * never the ticks** - the whole point of this axis is that the ticks are the
 * bounds, and padding them would put marks back outside the ladder.
 *
 * In pixels it is a fixed share of the plot's height whatever the data:
 * 0.03 / 1.06 of it, since the scale spans the ticks plus two overhangs.
 * That is 7.2 px, since the 20rem panel leaves a 254 px plot at every
 * width. A record circle reaches 7 px from its centre - radius 6 plus half
 * its 2 px ring - so it stays inside the plot. A reverse record's diamond
 * does not quite: its vertex is 7.5 px out and the ring's mitred tip
 * 8.9 px, so an extreme one crosses the plot's edge by up to 1.7 px, into the
 * inset. Nothing clips it there, and the only labels in the plot's own
 * columns are the dates, about 29 px below the plot.
 */
const SCALE_OVERHANG = 0.03

export interface DurationAxis {
  /** Every labelled rule, in seconds, ascending. The first is at or below the data's minimum and the last at or above its maximum. */
  ticks: number[]
  /** What the scale maps: the tick range plus the overhang. */
  range: [number, number]
}

/**
 * The time ladder, and the scale it implies - **as one answer, because they
 * are one question.**
 *
 * This used to be two. A padded range was computed from the data, and the
 * ticks were then fitted *inside* it with `Math.ceil(min / step) * step`, so
 * "cover the data" and "fit inside the range" were separate and diverged
 * badly: measured on the round-3 capture of the real 5 km history, the chart
 * drew three rules and **98% of the mark ink sat below the lowest one**,
 * running 259 px past it with no rule and no label under it. The lowest
 * rule sat 29% above the fastest effort's time. `charts/trendChartMath.ts`
 * had the identical fault this round and `axisScale` there is the same fix;
 * the ticks here are round *times* rather than round numbers, so the code
 * cannot be shared, but the invariant is:
 *
 * **Every mark is inside a labelled band, by construction.** The minimum is
 * floored to a whole increment and the maximum ceiled to one, and those are
 * the ticks; the overhang that keeps an extreme disc off the plot edge is
 * applied to the scale afterwards.
 *
 * The step is the finest round one whose *rounded-outward* span still fits
 * about six ticks - so the count is solved against the bounds the ticks will
 * actually have, not against the raw data span, which is what let the old
 * version pick a step that could not reach the data.
 *
 * `MIN_Y_BAND_S` is applied before any of that, so a distance with a single
 * effort gets a readable band rather than an axis five seconds tall.
 */
export function durationAxisScale(minS: number, maxS: number): DurationAxis {
  const lo = Math.min(minS, maxS)
  const hi = Math.max(minS, maxS)
  const band = Math.max(hi - lo, MIN_Y_BAND_S)
  const mid = (lo + hi) / 2
  // Clamped at zero: an elapsed time is never negative, and a label of one
  // would be nonsense rather than merely unused.
  const loAdj = Math.max(0, mid - band / 2)
  const hiAdj = mid + band / 2

  const stepOf = (candidate: number) => ({
    first: Math.floor(loAdj / candidate) * candidate,
    last: Math.ceil(hiAdj / candidate) * candidate,
  })
  let step = DURATION_STEPS_S[DURATION_STEPS_S.length - 1] ?? 3600
  for (const candidate of DURATION_STEPS_S) {
    const { first, last } = stepOf(candidate)
    if (Math.round((last - first) / candidate) + 1 <= TARGET_DURATION_TICKS) {
      step = candidate
      break
    }
  }

  let { first, last } = stepOf(step)
  // Several efforts at exactly the same time, or a value that is itself a
  // whole increment, can collapse the two onto one tick. An axis needs a
  // band, and a band needs two ends.
  if (last <= first) {
    first = Math.max(0, first - step)
    last = first + 2 * step
  }

  const ticks: number[] = []
  // `<= last + step / 2` rather than `<= last`: the accumulator drifts on
  // non-integer steps and a strict bound silently drops the last tick, which
  // is the one this function exists to guarantee.
  for (let s = first; s <= last + step / 2; s += step) ticks.push(s)

  const overhang = (last - first) * SCALE_OVERHANG
  return { ticks, range: [first - overhang, last + overhang] }
}

/**
 * Which of three styles a point is drawn in, and the order the three are
 * painted in: ineligible first, then ordinary eligible efforts, then
 * records on top.
 *
 * The real 5 km history is 225 points in a panel 316 px wide, so points
 * overlap and paint order decides what a reader sees. Records are the
 * subject of the screen and there are nine of them; painting them in
 * payload order let an ordinary effort from the following week cover one.
 * This is presentation only - `is_record` and `is_eligible` are the
 * analysis layer's flags and nothing here re-decides either.
 */
export type PointStyle = 'ineligible' | 'eligible' | 'record'

export function pointStyle(isRecord: boolean, isEligible: boolean): PointStyle {
  if (isRecord) return 'record'
  return isEligible ? 'eligible' : 'ineligible'
}

const PAINT_ORDER: Record<PointStyle, number> = { ineligible: 0, eligible: 1, record: 2 }

/** `items` reordered so the three styles paint back to front. Stable within a style, so date order survives. */
export function inPaintOrder<T>(items: T[], styleOf: (item: T) => PointStyle): T[] {
  return [...items].sort((a, b) => PAINT_ORDER[styleOf(a)] - PAINT_ORDER[styleOf(b)])
}

/**
 * A diamond's half-diagonal per unit of the circle radius it stands in for,
 * so the two shapes carry **the same area of ink**: a circle of radius `r`
 * is `pi r^2` and a diamond of half-diagonal `a` is `2 a^2`, so
 * `a = r * sqrt(pi / 2)`, about 1.25 r.
 *
 * Equal area rather than equal radius because what a reader compares across
 * the two shapes is weight, not width. A diamond inscribed in the circle's
 * own radius has 64% of the circle's ink and reads as a lesser mark, which
 * on a route chart would say a reverse run counts for less - and it does
 * not: `analysis.routes` ranks both directions together.
 */
export const DIAMOND_HALF_DIAGONAL_PER_RADIUS = Math.sqrt(Math.PI / 2)

/**
 * The SVG path of a diamond centred on `(cx, cy)` with the area of a circle
 * of radius `r`: top, right, bottom, left, closed.
 */
export function diamondPath(cx: number, cy: number, r: number): string {
  const a = r * DIAMOND_HALF_DIAGONAL_PER_RADIUS
  const at = (x: number, y: number) => `${String(x)} ${String(y)}`
  return `M ${at(cx, cy - a)} L ${at(cx + a, cy)} L ${at(cx, cy + a)} L ${at(cx - a, cy)} Z`
}

/**
 * How much slower than its slowest record an effort may be and still be
 * drawn, in seconds per kilometre. Without the cut the ladder stretches to
 * hold every slow run and the records, the fastest efforts, bunch at the
 * top of the panel.
 */
export const SLOWEST_RECORD_MARGIN_S_PER_KM = 30

/**
 * The efforts a distance's chart draws, and how many it leaves out.
 *
 * An effort is left out when it is more than `SLOWEST_RECORD_MARGIN_S_PER_KM`
 * slower than the slowest effort marked as a record at this distance. Every
 * effort here covers the same distance, so comparing elapsed times is
 * comparing paces, and the margin is turned into seconds once, with the
 * distance. An effort exactly at the margin is kept. Eligibility does not
 * matter to the cut: a slow ineligible effort goes too.
 *
 * With no record there is nothing to measure against and every effort is kept.
 * Which efforts are records is the analysis layer's decision, read here
 * from `is_record` and never re-decided.
 */
export function withinRecordRange<T extends { elapsed_time_s: number; is_record: boolean }>(
  efforts: readonly T[],
  distanceM: number,
): { kept: T[]; omitted: number } {
  const records = efforts.filter((e) => e.is_record)
  if (records.length === 0) return { kept: [...efforts], omitted: 0 }
  const slowestRecordS = Math.max(...records.map((e) => e.elapsed_time_s))
  const limitS = slowestRecordS + (SLOWEST_RECORD_MARGIN_S_PER_KM * distanceM) / 1000
  const kept = efforts.filter((e) => e.elapsed_time_s <= limitS)
  return { kept, omitted: efforts.length - kept.length }
}

/** `MIN_PREDICTION_DISTANCE_M` in the API: the shortest distance a prediction is made at. */
export const MIN_PREDICTION_DISTANCE_M = 1000

/** `MAX_HISTORY_DISTANCE_M` in the API: the longest distance the prediction history is asked at. */
export const MAX_HISTORY_DISTANCE_M = 100_000

/**
 * The two prediction models' colours on every chart that draws them:
 * Trends, Records and the plan's trajectory. Best efforts
 * take `--series-5`, apart from the records' `--accent`, which
 * `--series-1` shares, and from the efforts' `--series-4`.
 */
export const PREDICTION_COLOR_VAR = { best_efforts: '--series-5', ordinary_runs: '--series-2' } as const

/**
 * `SMOOTHING_WINDOW_DAYS` in the analysis layer: the trailing window each
 * prediction is a mean over. Between two runs more than one window apart,
 * the straight line between their values is not a value the series held
 * day by day, so a segment across the gap would invent one. Their windows
 * may still overlap through the raw values' longer reach, which is why
 * this is not a claim that the two values are independent.
 */
export const SMOOTHING_WINDOW_DAYS = 42

/**
 * A prediction series with a null put between any two values more than
 * `SMOOTHING_WINDOW_DAYS` apart, midway, so a chart breaks the line there
 * rather than drawing a straight segment across months without a run.
 * Measured from the last value, across any null already in the series.
 * `t` is a day number, as `splitAtNulls` takes it.
 */
export function breakAtGaps(
  points: readonly { t: number; v: number | null }[],
  maxGapDays: number = SMOOTHING_WINDOW_DAYS,
): { t: number; v: number | null }[] {
  const out: { t: number; v: number | null }[] = []
  let last: number | null = null
  for (const point of points) {
    if (point.v !== null) {
      if (last !== null && point.t - last > maxGapDays) out.push({ t: (last + point.t) / 2, v: null })
      last = point.t
    }
    out.push({ t: point.t, v: point.v })
  }
  return out
}

/**
 * A series as runs of consecutive points, broken at every null value: a
 * line must not join across a stretch where the model had no estimate.
 * `t` is the fractional local day, `v` the time in seconds or null.
 */
export function splitAtNulls(points: readonly { t: number; v: number | null }[]): { t: number; v: number }[][] {
  const runs: { t: number; v: number }[][] = []
  let current: { t: number; v: number }[] = []
  for (const point of points) {
    if (point.v === null) {
      if (current.length > 0) runs.push(current)
      current = []
    } else {
      current.push({ t: point.t, v: point.v })
    }
  }
  if (current.length > 0) runs.push(current)
  return runs
}

/**
 * The tint a prediction band is filled at, `TrendChart`'s `BAND_TINT_ALPHA`,
 * so the best-efforts band reads the same on Trends, Records and the
 * Plan trajectory.
 */
export const PREDICTION_BAND_ALPHA = 0.16

/** One point of a prediction band: its fast edge `low` and slow edge `high`, in seconds. */
export interface BandPoint {
  t: number
  low: number
  high: number
}

/**
 * A prediction band as runs of consecutive points with both edges, broken
 * where either edge is null and where runs are more than
 * `SMOOTHING_WINDOW_DAYS` apart, exactly where `breakAtGaps` and
 * `splitAtNulls` break the line it surrounds.
 */
export function bandRuns(points: readonly { t: number; low: number | null; high: number | null }[]): BandPoint[][] {
  const both: BandPoint[] = []
  const marked = points.map((p) => {
    if (p.low === null || p.high === null) return { t: p.t, v: null }
    both.push({ t: p.t, low: p.low, high: p.high })
    return { t: p.t, v: both.length - 1 }
  })
  return splitAtNulls(breakAtGaps(marked)).map((run) => run.flatMap(({ v }) => both.slice(v, v + 1)))
}

/** A band run as an SVG polygon's points: along the fast edge, then back along the slow one. */
export function bandPolygon(run: readonly BandPoint[], x: (t: number) => number, y: (v: number) => number): string {
  const at = (t: number, v: number) => `${String(x(t))},${String(y(v))}`
  return [...run.map((p) => at(p.t, p.low)), ...[...run].reverse().map((p) => at(p.t, p.high))].join(' ')
}

/**
 * One eligible effort's age-grade standard: the time that would grade 100%
 * for the athlete's sex and age on its day, and the grade it got. From the
 * API's `age_grade`, verbatim; nothing here grades an effort.
 */
export interface AgeGradeStandard {
  t: number
  standardS: number
  grade: number
}

/** One age-grade band drawn across the chart: the time that grades `grade`, over time. */
export interface AgeGradeBandLine {
  grade: number
  name: string
  steps: { t: number; v: number }[]
}

/**
 * The age-grade bands to draw as reference lines, each the time that grades
 * the band's percentage, held across the efforts' span.
 *
 * A band's time is `standard / grade`. The standard moves only when the
 * athlete's age does, so the line is a step that changes at the first
 * graded effort after a birthday, held flat before the first graded effort
 * and after the last; between two efforts either side of a birthday the
 * step lands on the later one, a day error of at most the gap between them.
 * Under 30 or so the standard does not move at all.
 *
 * **Which bands.** Every band whose line crosses the efforts' own time
 * range, which never widens the ladder, plus the lowest band above the
 * athlete's best grade, which may: it is the next step up, and the one
 * line that says how far away it is. A band further than that would only
 * squash the efforts into a strip at the foot of the panel.
 */
export function ageGradeBandLines(
  standards: readonly AgeGradeStandard[],
  effortTimesS: readonly number[],
  span: readonly [number, number],
): AgeGradeBandLine[] {
  if (standards.length === 0 || effortTimesS.length === 0) return []
  const ordered = [...standards].sort((a, b) => a.t - b.t)
  const best = Math.max(...ordered.map((s) => s.grade))
  const fastest = Math.min(...effortTimesS)
  const slowest = Math.max(...effortTimesS)
  const ascending = [...AGE_GRADE_BANDS].sort((a, b) => a.grade - b.grade)
  const next = ascending.find((band) => band.grade > best)
  return ascending.flatMap((band) => {
    const values = ordered.map((s) => s.standardS / band.grade)
    const crosses = values.some((v) => v >= fastest && v <= slowest)
    if (!crosses && band !== next) return []
    const steps: { t: number; v: number }[] = []
    ordered.forEach((s, i) => {
      const v = values[i] ?? 0
      if (i === 0) {
        steps.push({ t: Math.min(span[0], s.t), v })
        return
      }
      const previous = steps[steps.length - 1]
      if (previous !== undefined && previous.v !== v) {
        steps.push({ t: s.t, v: previous.v }, { t: s.t, v })
      }
    })
    const last = steps[steps.length - 1]
    if (last !== undefined) steps.push({ t: Math.max(span[1], last.t), v: last.v })
    return [{ grade: band.grade, name: band.name, steps }]
  })
}

/** An age-grade band's label: how far it stands in from the plot's edges, and over and under its line, px. */
const BAND_LABEL_INSET_PX = 4
const BAND_LABEL_OVER_PX = 4
const BAND_LABEL_UNDER_PX = 13
/** An estimate of one character's advance at `--text-caption`, as `LABEL_CHAR_PX` is at `--text-label`. */
const BAND_LABEL_CHAR_PX = 5.7
/** How many places along its line a band's label is tried at, over and under each. */
const BAND_LABEL_PLACES = 9
/** Half a mark's box, a record's radius with its ring. */
const MARK_HALF_PX = 6

interface PlotPoint {
  x: number
  y: number
}

/**
 * Where each age-grade band is labelled: along its own line, from the left,
 * over the line before under it, at the first place that covers no mark, no
 * line and no other label, or else the one that covers least. The left end
 * alone stood on the first records, which a chart of an improving athlete
 * always has there.
 */
export function placeBandLabels(
  bands: readonly { text: string; line: readonly PlotPoint[] }[],
  plot: { left: number; right: number; top: number; bottom: number },
  lines: readonly (readonly PlotPoint[])[],
  marks: readonly PlotPoint[],
): { text: string; left: number; baseline: number }[] {
  const taken: LabelBox[] = marks.map(({ x, y }) => ({
    left: x - MARK_HALF_PX,
    right: x + MARK_HALF_PX,
    top: y - MARK_HALF_PX,
    bottom: y + MARK_HALF_PX,
  }))
  return bands.flatMap(({ text, line }) => {
    const width = text.length * BAND_LABEL_CHAR_PX
    const from = plot.left + BAND_LABEL_INSET_PX
    const room = Math.max(0, plot.right - BAND_LABEL_INSET_PX - width - from)
    const places = Array.from({ length: BAND_LABEL_PLACES }, (_, i) => {
      const left = from + (room * i) / (BAND_LABEL_PLACES - 1)
      // The line is level between its steps: its height over the label is
      // that of the step before it and of every one inside it.
      const before = line.findLast((p) => p.x <= left) ?? line[0]
      const inside = line.filter((p) => p.x > left && p.x < left + width)
      const ys = [...(before === undefined ? [] : [before]), ...inside].map((p) => p.y)
      const at = (baseline: number) => ({ ...labelBox(left, width, baseline), baseline })
      return [at(Math.min(...ys) - BAND_LABEL_OVER_PX), at(Math.max(...ys) + BAND_LABEL_UNDER_PX)]
    }).flat()
    const [first, ...rest] = places
    if (first === undefined || line.length === 0) return []
    const inPlot = rest.filter((place) => place.top >= 0 && place.bottom <= plot.bottom)
    const box = clearestBox([first, ...inPlot], lines, taken)
    taken.push(box)
    return [{ text, left: box.left, baseline: box.baseline }]
  })
}
