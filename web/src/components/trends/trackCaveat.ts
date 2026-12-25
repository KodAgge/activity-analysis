import type { components } from '../../api/schema'

type RaceDay = components['schemas']['RaceDay']

/** Why the best run's time may be too fast, or null when it was not a track run at the watch's distance. */
export function trackCaveat({ run }: RaceDay): string | null {
  return run?.is_uncorrected_track === true
    ? 'Your best run was on a track at the watch’s own distance, which usually reads long, so its time may be too fast.'
    : null
}
