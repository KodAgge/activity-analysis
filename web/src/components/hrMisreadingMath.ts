/** A pace that moved less than this, in m/s, reads as the same: about 8 s/km at 5:00/km. */
const PACE_HELD_MPS = 0.13
/** The same for cadence, in steps a minute. */
const CADENCE_HELD_SPM = 3

function held(before: number | null, after: number | null, within: number): boolean {
  return before !== null && after !== null && Math.abs(after - before) <= within
}

export const paceHeld = (before: number | null, after: number | null) => held(before, after, PACE_HELD_MPS)
export const cadenceHeld = (before: number | null, after: number | null) => held(before, after, CADENCE_HELD_SPM)

/** What a run's or a session's load, or a period's, is read from here. */
export interface LoadParts {
  trimp: number | null
  trimp_estimated: number | null
}

/**
 * How much of the summed load is estimated because the watch read the heart
 * rate wrong at a run's start: `19%`, `under 1%`, or null when none of it is.
 */
export function estimatedLoadShare(loads: readonly LoadParts[]): string | null {
  const total = loads.reduce((sum, load) => sum + (load.trimp ?? 0), 0)
  const estimated = loads.reduce((sum, load) => sum + (load.trimp_estimated ?? 0), 0)
  if (total <= 0 || estimated <= 0) return null
  const percent = Math.round((100 * estimated) / total)
  return percent < 1 ? 'under 1%' : `${String(percent)}%`
}
