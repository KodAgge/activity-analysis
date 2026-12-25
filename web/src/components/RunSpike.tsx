import { distance } from '../format'
import { Absent } from './Absent'
import {
  NO_PRIOR_RUN_SENTENCE,
  SPIKE_REFERENCE_RATIO,
  SPIKE_REFERENCE_SOURCE,
  spikePercent,
  spikeScale,
  spikeScaleLabel,
  spikeSentence,
} from './runSpikeMath'
import styles from './RunSpike.module.css'

export interface RunSpikeProps {
  /** The run's canonical distance over `longestPriorM`; null when there is none. */
  ratio: number | null
  /** The longest run of the 30 days before; 0 when there was none, null when not known. */
  longestPriorM: number | null
}

/**
 * The reference line's full caption, with the study behind it. It says
 * itself that the finding is observational and not a rule.
 */
const SPIKE_REFERENCE_CAPTION =
  `Dashed line: ${String(spikePercent(SPIKE_REFERENCE_RATIO))}% longer. In a cohort of 5,205 runners, ` +
  `overuse injuries were more frequent after single runs past it (${SPIKE_REFERENCE_SOURCE}). ` +
  'An association in an observational study, not a rule.'

/** What the scale's two lines are, for the mark by the section's title. */
export const SPIKE_ABOUT = (
  <>
    <p>Solid line: the longest run of the previous 30 days.</p>
    <p>{SPIKE_REFERENCE_CAPTION}</p>
  </>
)

/**
 * The track itself: the run's bar, a solid tick at the longest run of the 30
 * days before it and a dashed one at the reference. The Overview draws the
 * week's longest run on the same one.
 */
export function SpikeTrack({ ratio }: { ratio: number }) {
  const scale = spikeScale(ratio)
  return (
    <div className={styles.track}>
      <div className={styles.bar} style={{ width: `${String(scale.runPct)}%` }} />
      <div className={styles.longest} style={{ left: `${String(scale.longestPct)}%` }} />
      <div className={styles.reference} style={{ left: `${String(scale.referencePct)}%` }} />
    </div>
  )
}

/**
 * One run's distance against the longest run of the 30 days before it, with
 * the published 10% reference line drawn on the scale beside it.
 * docs/reference/frontend.md, "The single-run spike".
 */
export function RunSpike({ ratio, longestPriorM }: RunSpikeProps) {
  if (longestPriorM === null) {
    return <Absent reason="The longest run of the 30 days before it is not known." />
  }
  if (longestPriorM === 0) {
    return (
      <p className={styles.sentence}>
        {NO_PRIOR_RUN_SENTENCE}: the 30 days before it hold no run to measure it against.
      </p>
    )
  }
  if (ratio === null) {
    return <Absent reason="This run has no distance to measure against the previous 30 days." />
  }

  return (
    <div className={styles.spike}>
      <p className={styles.sentence}>{spikeSentence(ratio, distance(longestPriorM, 1))}</p>
      <div className={styles.scale} role="img" aria-label={spikeScaleLabel(ratio, longestPriorM)}>
        <SpikeTrack ratio={ratio} />
      </div>
    </div>
  )
}
