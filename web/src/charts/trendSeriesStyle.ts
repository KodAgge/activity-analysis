import type { TrendSeries } from './trendChartMath'

/**
 * How `TrendChart` draws a series and `TrendLegend` keys it: the line's
 * weight, a series' colour and the envelopes its edges pair into, in one
 * module so a swatch cannot drift from the mark it stands for.
 */

/** One envelope: its two edges as uPlot's one-based series indices, and its name and tint if it has one. */
export interface Envelope {
  hi: number
  lo: number
  band: TrendSeries['band']
}

/**
 * The envelopes `series` marks, pairing its edges in order: the first two
 * bound one, the next two another. The first of a pair is its low edge,
 * which carries its `band`. Empty for an odd count of edges, where a pair
 * would be guessed.
 */
export function envelopePairs(series: readonly TrendSeries[]): Envelope[] {
  const edges = series.flatMap((s, i) => (s.edge === true ? [i] : []))
  if (edges.length % 2 !== 0) return []
  const pairs: Envelope[] = []
  for (let k = 0; k + 1 < edges.length; k += 2) {
    const low = edges[k] ?? 0
    const high = edges[k + 1] ?? 0
    pairs.push({ hi: high + 1, lo: low + 1, band: series[low]?.band })
  }
  return pairs
}

/** A named band's fill: a light tint of its colour, so the lines over it stay the marks read. */
export const BAND_TINT_ALPHA = 0.16

/**
 * One width for every line, in CSS pixels. Colour is what separates series,
 * not weight: the three reference paces are ordinal and take the sequential
 * ramp in `theme/tokens.css`, and a second encoding of the same ordering in
 * line weight only made the thin one look unimportant rather than slow.
 *
 * **1.8 again.** It was cut to 1.2 to buy clear air between three lines
 * close together, and the envelope removed the problem that
 * measurement was solving: there is one line per pace chart now, so the
 * stroke can go back to the weight that reads. The measurement that took it
 * to 1.2 is kept below, because it is the reason the *three-line* encoding
 * could never have been made to work by stroke alone, and that is the
 * finding rather than the number.
 *
 * **Why three stroked lines could not work at any width.** Adjacent
 * reference-pace lines sat about a 67th of the raw scatter's whole spread
 * apart when measured on 2026-09-15 (a 54th on the store of 2026-10-16), and the heart
 * rate chart's y scale has to cover that spread because every mark must sit
 * inside a labelled band - so at 412px the plot put two neighbouring lines
 * 7.8 device px apart, centre to centre. At 1.8 CSS px each line was 5.4 device px wide and ate
 * nearly all of that: measured on the rendered canvas, only 22.1% of the
 * plot's columns showed three separate bands and 56.4% showed one fused
 * one, which a blind critic read as "a single braided smear".
 *
 * Width was the strongest lever the three-line encoding had, and it still
 * fell short. Measured, three separate bands against one fused band, on the
 * heart rate plot:
 *
 * ```
 *   14rem 1.8px  22.1% / 56.4%      18rem 1.8px  27.0% / 51.1%
 *   14rem 1.5px  30.5% / 48.7%      22rem 1.8px  31.1% / 47.8%
 *   14rem 1.2px  39.9% / 36.8%
 *   14rem 1.0px  46.2% / 30.9%
 * ```
 *
 * Eight extra rem of plot height bought less than six tenths of a
 * millimetre off the stroke did, and cost it on every chart on the scroll.
 * 1.0 was the floor and was refused: it is `RULE_WIDTH_PX` exactly, and a
 * data line may not be drawn at the weight of the grid it is read against.
 * So the best any stroke could do was 1.2, where more of the plot still
 * showed two or fewer bands than showed three - the encoding was the fault,
 * which is what the envelope replaced.
 *
 * This is not the old per-series weighting coming back. Every line still
 * shares one width, which is what `TrendChart.test.tsx` and
 * `tests/phase4.spec.ts` both pin, and colour still carries the ordering.
 */
export const LINE_WIDTH_PX = 1.8

/**
 * Which custom property a series is drawn in: its own `colorVar` if it names
 * one, otherwise its palette slot in the categorical set's fixed order.
 * Shared by the canvas and the HTML legend so the swatch cannot drift from
 * the line it stands for.
 */
export function seriesColorVar(s: TrendSeries, index: number): string {
  return s.colorVar ?? `--series-${String(s.paletteSlot ?? index + 1)}`
}
