import { MAX_AGE_DAYS } from './ceilingPace'
import type { CeilingPace, CeilingPaceSource } from './ceilingPace'

export interface CeilingPaceAboutProps {
  /** From `sessionCeilingPace` or `ceilingPace`. */
  estimate: CeilingPace
  source: CeilingPaceSource
}

const WHY_NONE: Readonly<Record<Extract<CeilingPace, { missing: string }>['missing'], string>> = {
  loading: 'The pace is loading.',
  failed: 'The pace could not be loaded.',
  few_runs: 'No pace yet: it takes at least five easy or steady outdoor runs with heart rate within 90 days.',
  old_runs: `No pace: your last easy or steady outdoor run with heart rate is more than ${String(MAX_AGE_DAYS)} days old.`,
  outside: 'No pace: too few of your recent easy and steady runs came within 10 bpm of this ceiling.',
  few_long_runs: 'No pace: too few of your runs of over an hour came within 10 bpm of this ceiling.',
}

/** The name of the mark by an estimated pace. */
export const CEILING_PACE_ABOUT_NAME = 'About the pace'

/** What the estimated pace is and where it comes from, or why there is none, for the mark by the pace. */
export function CeilingPaceAbout({ estimate, source }: CeilingPaceAboutProps) {
  const runs = typeof source === 'string' ? null : source
  return (
    <>
      {'missing' in estimate ? (
        <p>{WHY_NONE[estimate.missing]}</p>
      ) : (
        <p>
          {estimate.long
            ? `Estimated from your ${String(runs?.long_runs ?? 0)} easy and steady outdoor runs of over an hour in 180 days, since heart rate drifts up on a long run.`
            : `Estimated from your ${String(runs?.runs ?? 0)} easy and steady outdoor runs in 90 days.`}{' '}
          Each run&apos;s pace is moved to what it would have been with heart rate under the ceiling for nine tenths of
          the time after the first ten minutes. The middle one is shown, rounded to the slower 10 seconds.
        </p>
      )}
      <p>The heart rate ceiling is the target, not the pace. Hills, heat and tired legs make the same heart rate slower.</p>
    </>
  )
}
