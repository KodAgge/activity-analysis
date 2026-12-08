import type { CSSProperties } from 'react'
import { distance } from '../format'
import { Absent } from './Absent'
import { About } from './About'
import {
  labelSide,
  NO_PRIOR_RUN_SENTENCE,
  SPIKE_REFERENCE_RATIO,
  SPIKE_REFERENCE_SOURCE,
  spikePercent,
  spikeScale,
  spikeSentence,
} from './runSpikeMath'
import styles from './RunSpike.module.css'

export interface RunSpikeProps {
  /** The run's canonical distance over `longestPriorM`; null when there is none. */
  ratio: number | null
  /** The longest run of the 30 days before; 0 when there was none, null when not known. */
  longestPriorM: number | null
  /** The API's reason when `longestPriorM` is null, rendered verbatim. */
  absentReason: string | null
  /** The Overview's form: the sentence, the scale and a one-line caption, no figure. */
  compact?: boolean
}

/**
 * The reference line's full caption, with the study behind it. The
 * activity page folds it into `About` under the scale and keeps
 * `SPIKE_REFERENCE_CAPTION_COMPACT` in the open: the short line is what
 * keeps the dashed line a published reference rather than a verdict, so by
 * docs/reference/frontend.md's rule it may not fold, and the cohort behind
 * it is evidence, which does.
 */
export const SPIKE_REFERENCE_CAPTION =
  `Dashed line: ${String(spikePercent(SPIKE_REFERENCE_RATIO))}% longer. In a cohort of 5205 runners, ` +
  `overuse injuries were more frequent after single runs past it (${SPIKE_REFERENCE_SOURCE}). ` +
  'An association in an observational study, not a rule.'

/**
 * The one-line caption both forms show in the open. A dashed line with no
 * source would read as a limit, so the line names where it comes from and
 * what kind of finding it is.
 */
export const SPIKE_REFERENCE_CAPTION_COMPACT =
  `Dashed line: a published reference from an observational study (${SPIKE_REFERENCE_SOURCE}), not a rule.`

/**
 * One run's distance against the longest run of the 30 days before it, with
 * the published 10% reference line drawn on the scale beside it.
 * docs/reference/frontend.md, "The single-run spike".
 */
export function RunSpike({ ratio, longestPriorM, absentReason, compact = false }: RunSpikeProps) {
  if (longestPriorM === null) {
    return <Absent reason={absentReason ?? 'The longest run of the previous 30 days is not known.'} />
  }
  if (longestPriorM === 0) {
    return (
      <p className={styles.sentence}>
        {NO_PRIOR_RUN_SENTENCE}
        {!compact && ': the 30 days before it hold no run to measure it against.'}
      </p>
    )
  }
  if (ratio === null) {
    return <Absent reason="This run has no distance to measure against the previous 30 days." />
  }

  const scale = spikeScale(ratio)
  const percent = spikePercent(ratio)
  const longestLabel = `Longest, ${distance(longestPriorM, 1)}`
  // Not "+10%", which reads as a change of the run's own beside its figure.
  const referenceLabel = `${String(spikePercent(SPIKE_REFERENCE_RATIO))}% longer`
  return (
    <div className={compact ? `${styles.spike} ${styles.compact}` : styles.spike}>
      {!compact && (
        <p className={styles.headline}>
          <span className={styles.value}>{`${percent > 0 ? '+' : ''}${String(percent)}%`}</span>
          <span className={styles.sentence}>{spikeSentence(ratio)}</span>
        </p>
      )}
      {compact && <p className={styles.sentence}>{spikeSentence(ratio)}</p>}
      <div
        className={styles.scale}
        role="img"
        aria-label={
          `This run at ${String(100 + percent)}% of the longest run of the previous 30 days, ` +
          `${distance(longestPriorM, 1)}; the dashed line marks ${String(Math.round(SPIKE_REFERENCE_RATIO * 100))}%.`
        }
      >
        <span
          aria-hidden="true"
          className={`${styles.label} ${styles.above} ${styles[labelSide(scale.referencePct)]}`}
          style={{ '--at': `${String(scale.referencePct)}%` } as CSSProperties}
        >
          {referenceLabel}
        </span>
        <div className={styles.track}>
          <div className={styles.bar} style={{ width: `${String(scale.runPct)}%` }} />
          <div className={styles.longest} style={{ left: `${String(scale.longestPct)}%` }} />
          <div className={styles.reference} style={{ left: `${String(scale.referencePct)}%` }} />
        </div>
        <span
          aria-hidden="true"
          className={`${styles.label} ${styles.below} ${styles[labelSide(scale.longestPct)]}`}
          style={{ '--at': `${String(scale.longestPct)}%` } as CSSProperties}
        >
          {longestLabel}
        </span>
      </div>
      <p className={styles.caption}>{SPIKE_REFERENCE_CAPTION_COMPACT}</p>
      {!compact && (
        <About summary="About the dashed line">
          <p>{SPIKE_REFERENCE_CAPTION}</p>
        </About>
      )}
    </div>
  )
}
