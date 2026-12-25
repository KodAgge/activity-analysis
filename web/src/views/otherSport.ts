import type { components } from '../api/schema'

type ActivitySummary = components['schemas']['ActivitySummary']

/**
 * What the activity page says about a sport other than running, which has no
 * derived layer: which of the watch's figures mean something for it.
 */

/** Played on a court or a field, or done in a gym or standing still: a distance there is GPS drift or pacing about. */
const NO_DISTANCE: ReadonlySet<string> = new Set([
  'american_football',
  'baseball',
  'basketball',
  'boxing',
  'cricket',
  'dance',
  'fitness_equipment',
  'floor_climbing',
  'hiit',
  'hockey',
  'jump_rope',
  'lacrosse',
  'meditation',
  'mixed_martial_arts',
  'racket',
  'rock_climbing',
  'rugby',
  'soccer',
  'tennis',
  'training',
  'volleyball',
])

/** Covers ground, at a pace that is mostly waiting: between shots, or on a lift. */
const NO_PACE: ReadonlySet<string> = new Set(['alpine_skiing', 'disc_golf', 'golf', 'snowboarding'])

/** Moved by steps, which cadence counts. */
const ON_FOOT: ReadonlySet<string> = new Set(['hiking', 'running', 'walking'])

export interface MeaningfulFigures {
  distance: boolean
  pace: boolean
  cadence: boolean
}

export function meaningfulFigures({ sport, distance_m, avg_speed_mps }: ActivitySummary): MeaningfulFigures {
  const name = sport ?? ''
  const distance = distance_m !== null && distance_m > 0 && !NO_DISTANCE.has(name)
  return {
    distance,
    pace: distance && avg_speed_mps !== null && avg_speed_mps > 0 && !NO_PACE.has(name),
    cadence: ON_FOOT.has(name),
  }
}

/** Longer between two readings than this, and the line breaks: nothing was recorded. */
export const MAX_GAP_S = 120

/** Heart rate as recorded, with an empty reading put into each long gap so no line is drawn across it. */
export function withGaps(t: readonly number[], hr: readonly (number | null)[]): { t: number[]; hr: (number | null)[] } {
  const out: { t: number[]; hr: (number | null)[] } = { t: [], hr: [] }
  t.forEach((at, i) => {
    const before = t[i - 1]
    if (before !== undefined && at - before > MAX_GAP_S) {
      out.t.push((before + at) / 2)
      out.hr.push(null)
    }
    out.t.push(at)
    out.hr.push(hr[i] ?? null)
  })
  return out
}
