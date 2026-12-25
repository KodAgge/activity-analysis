import type { components } from '../api/schema'
import { cadence, duration, heartRate, pace } from '../format'
import { cadenceHeld, estimatedLoadShare, paceHeld } from './hrMisreadingMath'
import styles from './RecordNote.module.css'

type HrMisreading = components['schemas']['HrMisreading']

export interface HrMisreadingNoteProps {
  /** `ActivityDetail.derived.hr_misreading`, verbatim. */
  misreading: HrMisreading | null
  /** Whether enough heart rate is left for the header to show an average. */
  hasAverage: boolean
}

/** `pace stayed at 4:34 /km`, or where it went. */
function change(name: string, before: string, after: string): string {
  return before === after ? `${name} stayed at ${after}` : `${name} went from ${before} to ${after}`
}

/**
 * What pace and cadence did across the step, which is the evidence: nothing
 * that would lift a heart. Each keeps its own figures, so the reader can
 * judge it, and a pace that held within a few seconds is said to have held.
 */
function meanwhile(m: HrMisreading): string {
  const { speed_before_mps: v0, speed_after_mps: v1, cadence_before_spm: c0, cadence_after_spm: c1 } = m
  const paces: [string, string] = [pace(v0), pace(v1)]
  const cadences: [string, string] | null = c0 === null || c1 === null ? null : [cadence(c0), cadence(c1)]
  if (cadences === null) {
    return paceHeld(v0, v1)
      ? `pace stayed the same (${paces[0]} before, ${paces[1]} after)`
      : change('pace', ...paces)
  }
  if (paceHeld(v0, v1) && cadenceHeld(c0, c1)) {
    return `pace and cadence stayed the same (${paces[0]} and ${cadences[0]} before, ${paces[1]} and ${cadences[1]} after)`
  }
  return `${change('pace', ...paces)} and ${change('cadence', ...cadences)}`
}

/**
 * Says that a run's first minutes of heart rate were read wrong, how that
 * shows, and what the page does about it, under the header beside the notes
 * on a corrected distance: all explain why a number here is not the
 * device's. `analysis/hr_misreading.py` makes the judgement, once, and
 * docs/reference/math/hr-misreadings.md has the rule. Renders nothing for a
 * run without one.
 */
export function HrMisreadingNote({ misreading, hasAverage }: HrMisreadingNoteProps) {
  if (misreading === null) return null
  const { end_t_s: end, step_t_s: step, rise_s: rise, hr_before_bpm: before, hr_after_bpm: after } = misreading
  const share = estimatedLoadShare([misreading])
  return (
    <div className={styles.notes} data-testid="hr-misreading">
      <p className={styles.note}>
        {`The watch read heart rate too low for the first ${duration(end)}, so that part is left out` +
          (hasAverage ? '.' : ', and too little remains for an average.')}
      </p>
      <p className={styles.note}>
        {`At ${duration(step)} it rose ${heartRate(after - before)} in ${String(Math.round(rise))} seconds, from ` +
          `${String(Math.round(before))} to ${String(Math.round(after))}, while ${meanwhile(misreading)}. ` +
          'A heart takes a minute or more to climb that far, so the watch had only then found the pulse.'}
      </p>
      {share !== null && (
        <p className={styles.note}>
          {`Training load counts those minutes at an estimated heart rate, ${share} of this run's load.`}
        </p>
      )}
    </div>
  )
}
