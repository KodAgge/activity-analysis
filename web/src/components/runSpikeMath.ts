/**
 * The single-run spike: a run's distance against the longest run of the 30
 * days before it, which the analysis layer stores as a ratio. See
 * docs/reference/math/single-run-spike.md.
 */

/**
 * The published reference the activity page and the Overview draw beside a
 * run's ratio: Frandsen et al. (Br J Sports Med 2025) found overuse injury
 * rates higher after a single run more than 10% longer than the longest run
 * of the previous 30 days. Drawn as a reference from an observational study,
 * at the maintainer's choice of 2026-11-16, and read as nothing more: no
 * colour, verdict or alarm turns on it. Shared by both views so they cannot
 * disagree about where the line is.
 */
export const SPIKE_REFERENCE_RATIO = 1.1

/** The reference's source, as the line's label names it. */
export const SPIKE_REFERENCE_SOURCE = 'Frandsen et al. 2025'

/** The ratio as the whole-percent change the sentence and the scale show. */
export function spikePercent(ratio: number): number {
  return Math.round((ratio - 1) * 100)
}

/**
 * The run against its 30 days, as a fact: "14% longer than any run in the
 * previous 30 days". A run within half a percent of the longest reads as
 * equal to it, since that is what the whole percent shows.
 */
export function spikeSentence(ratio: number): string {
  const percent = spikePercent(ratio)
  if (percent > 0) return `${String(percent)}% longer than any run in the previous 30 days`
  if (percent < 0) return `${String(-percent)}% shorter than the longest run of the previous 30 days`
  return 'As long as the longest run of the previous 30 days'
}

/** The sentence for a run whose 30 days held no run, so there is no ratio. */
export const NO_PRIOR_RUN_SENTENCE = 'The first run in 30 days'

/** Positions on the scale, each a percentage of its width. */
export interface SpikeScale {
  /** The end of this run's bar. */
  runPct: number
  /** The longest run of the previous 30 days, a ratio of 1. */
  longestPct: number
  /** The reference line, a ratio of `SPIKE_REFERENCE_RATIO`. */
  referencePct: number
}

/**
 * The smallest ratio the scale spans, so a run well inside its 30 days
 * still shows the longest run and the reference line with room after them.
 */
const MIN_SCALE_RATIO = 1.25

/** Room after the larger of the run and the line, as a share of it. */
const SCALE_PAD = 1.1

/**
 * The scale from zero to a little past the larger of the run and the
 * reference line, never shorter than `MIN_SCALE_RATIO`, so the line is
 * always on it and the run's bar never touches the end.
 */
export function spikeScale(ratio: number): SpikeScale {
  const end = Math.max(MIN_SCALE_RATIO, Math.max(ratio, SPIKE_REFERENCE_RATIO) * SCALE_PAD)
  const pct = (value: number) => (Math.max(0, value) / end) * 100
  return { runPct: pct(ratio), longestPct: pct(1), referencePct: pct(SPIKE_REFERENCE_RATIO) }
}

/**
 * Which side of its tick a scale label sits on: after it in the left half,
 * before it in the right half, so a label never runs off either end.
 */
export function labelSide(pct: number): 'after' | 'before' {
  return pct < 50 ? 'after' : 'before'
}
