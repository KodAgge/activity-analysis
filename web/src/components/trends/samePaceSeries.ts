import type { components } from '../../api/schema'
import type { TrendSeries } from '../../charts/trendChartMath'
import { effortTagLabel, pace, paceFromSpeed } from '../../format'
import { pointsFrom } from './trendsWindow'

type TrendPoint = components['schemas']['TrendPoint']
type ReferencePaces = components['schemas']['ReferencePacesOut']

/**
 * The classifier's effort tags in the order it ranks them, for the filter's
 * own ordering. The tag-to-word map is `format.effortTagLabel`, shared with
 * `components/Tag.tsx`; the tag set itself belongs to `analysis/tags.py`,
 * so an unknown tag passes through as itself rather than breaking the
 * filter.
 */
const EFFORT_ORDER = ['easy', 'steady', 'intervals', 'all_out'] as const

/** The filter's key for a run the classifier could not tag, most often one with no heart rate. */
const UNTAGGED = 'untagged'

export function effortKey(point: TrendPoint): string {
  return point.effort_tag ?? UNTAGGED
}

export function effortLabel(key: string): string {
  return key === UNTAGGED ? 'Untagged' : effortTagLabel(key)
}

/** The effort keys present in the payload, classifier order first, unknown tags after, untagged last. */
export function effortKeysPresent(items: readonly TrendPoint[]): string[] {
  const present = new Set(items.map(effortKey))
  const known = EFFORT_ORDER.filter((tag) => present.has(tag))
  const unknown = [...present].filter((key) => key !== UNTAGGED && !(EFFORT_ORDER as readonly string[]).includes(key)).sort()
  return [...known, ...unknown, ...(present.has(UNTAGGED) ? [UNTAGGED] : [])]
}

/**
 * The sequential ramp the three reference paces are drawn in, slow to fast.
 * They are ordinal, so they take a ramp rather than the categorical palette,
 * the same decision `theme/tokens.css` records for the heart rate zones.
 */
const PACE_RAMP = ['--pace-1', '--pace-2', '--pace-3'] as const

/** The three reference paces of the payload, slow to fast, as paces, and the range the outer two bound. */
export function paceLabels(references: ReferencePaces | undefined): {
  paces: [string, string, string]
  range: string
} {
  const paces: [string, string, string] = [
    pace(references?.slow_mps ?? null),
    pace(references?.median_mps ?? null),
    pace(references?.fast_mps ?? null),
  ]
  return { paces, range: `${paceFromSpeed(references?.fast_mps ?? null)} to ${paces[0]}` }
}

/** The stored columns one of the card's two charts reads: a mean per reference pace, and each run's own at the median. */
export interface PaceFields {
  smoothed: [keyof TrendPoint, keyof TrendPoint, keyof TrendPoint]
  raw: keyof TrendPoint
}

export const HEART_RATE_FIELDS: PaceFields = {
  smoothed: ['hr_at_slow_smoothed_bpm', 'hr_at_median_smoothed_bpm', 'hr_at_fast_smoothed_bpm'],
  raw: 'hr_at_median_bpm',
}

export const CADENCE_FIELDS: PaceFields = {
  smoothed: ['cadence_at_slow_smoothed_spm', 'cadence_at_median_smoothed_spm', 'cadence_at_fast_smoothed_spm'],
  raw: 'cadence_at_median_spm',
}

/**
 * The three reference-pace series, drawn from the analysis layer's
 * *smoothed* columns, with the raw per-run values for the median reference
 * faintly behind them.
 *
 * **The raw series are not plottable as three lines and no presentation
 * change makes them so.** On the history this was developed against, the
 * median difference between one run and the next at the median reference
 * is several times the median difference between the fast and slow series
 * on the same run, which is why the three lines read as one band. On the
 * stored trailing 42-day window the gap holds while the run-to-run step
 * shrinks, so the gap ends up larger than the noise rather than a fraction
 * of it. `docs/reference/math/efficiency.md` owns the figures behind these
 * ratios, and the card's own copy states the viewer's step against the gap
 * through `charts/trendsFindings.ts`.
 *
 * The smoothing is a stored column and never computed here: this view may
 * not recompute a metric the analysis layer owns, and a smoothed series is
 * named as exactly such a metric.
 *
 * One raw scatter, for the median reference only. Smoothing must not hide
 * its own inputs, but three scatters behind three lines rebuilds the band
 * this exists to remove.
 *
 * **Two populations, and the split is the whole point of the effort
 * filter.** The lines are drawn over `all`, the scatter over `filtered`.
 * Each smoothed value is a trailing 42-day mean ending at its own run, so
 * dropping a run does not filter the mean series, it deletes a sample of
 * it: `alignSeries` takes x from the union of the series it is given, the
 * dropped dates leave the axis, and uPlot draws a straight chord across a
 * stretch of consecutive runs the reader unticked. The line at those dates
 * would then no longer be the value the analysis layer computed. Decoupling
 * and VO2max are outside the filter for the same reason.
 *
 * What the filter is *for* survives the split intact. It exists because the
 * fit includes `all_out` sessions sitting several bpm higher at the same
 * speed and a reader must be able to see which points are which and take
 * them out, and those are per-run points, which is exactly the scatter.
 *
 * The two lists give the two kinds of series different x positions, which
 * `alignSeries` supports: at an instant the scatter no longer carries, its
 * y is undefined, `TrendChart` pins its cursor dot to that instant, and the
 * hover readout shows the no-value glyph there rather than a neighbour's
 * value. The effort tag in the readout comes from the lines, so it still
 * names the run at that date whether or not its point is currently shown.
 *
 * In the key the median line is the mean and the scatter each run, since
 * the card's title names the pace; the readout, which lists all three
 * paces, names every series by its own.
 */
export function paceSeries(
  all: readonly TrendPoint[],
  filtered: readonly TrendPoint[],
  { paces, range }: ReturnType<typeof paceLabels>,
  { smoothed, raw }: PaceFields,
  markLatest: boolean,
): TrendSeries[] {
  const note = (point: TrendPoint) => effortLabel(effortKey(point))
  const line = (i: 0 | 1 | 2): TrendSeries => ({
    label: paces[i],
    colorVar: PACE_RAMP[i],
    // The outer two bound an envelope around the middle one rather than
    // being three curves to read apart. They are ordered at essentially
    // every instant, which `docs/reference/frontend.md` measures, so the
    // band contains the median by construction, and the fill is between two
    // stored columns rather than anything computed here.
    edge: i !== 1,
    // The key names the band once, by the two paces that bound it.
    ...(i === 0 ? { band: { label: `At ${range}` } } : {}),
    ...(i === 1 ? { keyLabel: '42-day mean' } : {}),
    // Only the median line carries the latest-observation marker: the stat
    // names that exact value, and the other two have no stat of their own.
    markLatest: markLatest && i === 1,
    points: pointsFrom(all, smoothed[i], note),
  })
  return [
    line(0),
    line(1),
    line(2),
    {
      label: `${paces[1]}, per run`,
      keyLabel: 'Each run',
      scatter: true,
      // The quieter of the two scatter tones: these points sit beneath the
      // line they feed.
      faint: true,
      colorVar: PACE_RAMP[1],
      points: pointsFrom(filtered, raw),
    },
  ]
}
