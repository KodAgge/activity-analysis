import type { components } from '../api/schema'
import { ordinal, percentileBound } from '../format'
import { axisScale, type AxisScale } from './trendChartMath'

type Vo2maxBand = components['schemas']['Vo2maxBand']

/** One point on a population's curve: the share of the band below a VO2max, as a percentile. */
export interface CurvePoint {
  vo2max: number
  percentile: number
}

/**
 * The complementary error function, to a fractional error under 1.2e-7
 * everywhere (Numerical Recipes' Chebyshev fit, `erfcc`). JavaScript has no
 * `Math.erf`, and this only draws: every percentile the page states is the
 * analysis layer's, computed with Python's `math.erf`.
 */
function erfc(x: number): number {
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    )
  return x >= 0 ? r : 2 - r
}

/**
 * The percentile of `value` in a normal distribution, 0 to 100: the same
 * reading `analysis/vo2max_norms._normal_percentile` makes, without its
 * clamp, which `bandCurve` applies by where it stops the curve.
 */
export function normalPercentile(value: number, mean: number, sd: number): number {
  return 50 * erfc(-(value - mean) / (sd * Math.SQRT2))
}

/** The value at `percentile` in a normal distribution, by bisection on `normalPercentile`. */
export function normalQuantile(percentile: number, mean: number, sd: number): number {
  let lo = mean - 8 * sd
  let hi = mean + 8 * sd
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2
    if (normalPercentile(mid, mean, sd) < percentile) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** How many straight segments draw a normal band's curve: smooth at any panel width here. */
export const NORMAL_CURVE_SEGMENTS = 64

/**
 * A band's cumulative curve, ascending in VO2max, over exactly the range the
 * band resolves and no further.
 *
 * A normal band, HUNT 3's, runs from its `lowest_percentile` to its
 * `highest_percentile`, the 1st and the 99th, because the analysis reports a
 * reading past either as that bound rather than as a 99.97th. An anchored
 * band, the Swedish tables', is its anchors joined by straight lines - the
 * analysis reads between them exactly so - and stops at the first and last,
 * because the table says nothing about where in a tail a reading lies.
 *
 * Empty for a band that carries neither, which the API never serves.
 */
export function bandCurve(band: Vo2maxBand, segments: number = NORMAL_CURVE_SEGMENTS): CurvePoint[] {
  const { mean, sd } = band
  if (mean !== null && sd !== null) {
    const from = normalQuantile(band.lowest_percentile, mean, sd)
    const to = normalQuantile(band.highest_percentile, mean, sd)
    return Array.from({ length: segments + 1 }, (_, i) => {
      const vo2max = from + ((to - from) * i) / segments
      // The ends exactly, rather than bisection's last digit.
      const percentile =
        i === 0 ? band.lowest_percentile : i === segments ? band.highest_percentile : normalPercentile(vo2max, mean, sd)
      return { vo2max, percentile }
    })
  }
  return band.anchors.map((anchor) => ({ vo2max: anchor.vo2max, percentile: anchor.percentile }))
}

/** Room each VO2max label on the x axis is given, in CSS px, so `vo2maxAxis` never crowds them. */
export const X_LABEL_SLOT_PX = 48

/**
 * The most intervals the VO2max axis is cut into however wide the panel:
 * past ten a desktop panel labels every 2 units, which is a ruler rather
 * than an axis.
 */
export const X_MAX_INTERVALS = 10

/**
 * The VO2max axis: every curve and the reading inside it, on whole-number
 * ticks from `trendChartMath.axisScale`, as many as fit `plotWidthPx` at
 * `X_LABEL_SLOT_PX` each, up to `X_MAX_INTERVALS`. Null with nothing to draw.
 */
export function vo2maxAxis(curves: readonly CurvePoint[][], reading: number, plotWidthPx: number): AxisScale | null {
  const values = [reading, ...curves.flatMap((curve) => curve.map((p) => p.vo2max))].filter(Number.isFinite)
  if (values.length === 0) return null
  const intervals = Math.min(X_MAX_INTERVALS, Math.max(2, Math.floor(plotWidthPx / X_LABEL_SLOT_PX)))
  return axisScale(Math.min(...values), Math.max(...values), intervals)
}

/** The percentile axis is the whole scale, so a curve's position reads as a share of its population. */
export const PERCENTILE_TICKS: readonly number[] = [0, 25, 50, 75, 100]

/** `0`, `25th`, ... `100th`: a rung of the percentile ladder, spelled as the rank the curves are read in. */
export function percentileTick(value: number): string {
  return value === 0 ? '0' : ordinal(Math.round(value))
}

/**
 * Label positions, in the order given, moved apart until neighbours are at
 * least `gapPx` apart and all lie within `[top, bottom]`: the percentile
 * labels beside the reading's dots, which sit on one vertical line and can
 * land on top of each other when two populations place it close together.
 *
 * Each label keeps its rank: the lowest dot's label stays the lowest. A set
 * too tall for the room is spaced evenly across it.
 */
export function spreadLabels(ys: readonly number[], gapPx: number, top: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y)
  const placed = order.map((entry) => Math.min(Math.max(entry.y, top), bottom))
  if (placed.length > 1 && (placed.length - 1) * gapPx > bottom - top) {
    const step = (bottom - top) / (placed.length - 1)
    placed.forEach((_, k) => {
      placed[k] = top + k * step
    })
  } else {
    // Down from the top, pushing each clear of the one above it, then back
    // up from the bottom for any pushed past it.
    for (let k = 1; k < placed.length; k += 1) {
      placed[k] = Math.max(placed[k] ?? 0, (placed[k - 1] ?? 0) + gapPx)
    }
    const last = placed.length - 1
    if (last >= 0) placed[last] = Math.min(placed[last] ?? 0, bottom)
    for (let k = last - 1; k >= 0; k -= 1) {
      placed[k] = Math.min(placed[k] ?? 0, (placed[k + 1] ?? 0) - gapPx)
    }
  }
  const out = new Array<number>(ys.length)
  order.forEach((entry, k) => {
    out[entry.i] = placed[k] ?? entry.y
  })
  return out
}

/**
 * `38th`, `over 90th`, `under 2.5th`: a served percentile short enough to sit beside its dot. A bound
 * keeps its half, as `format.percentileBound` gives it.
 */
export function shortPercentileLabel(percentile: number, beyond: string | null): string {
  if (beyond === 'above') return `over ${percentileBound(percentile)}`
  if (beyond === 'below') return `under ${percentileBound(percentile)}`
  return ordinal(Math.round(percentile))
}
