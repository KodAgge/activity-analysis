import { deepEqual } from '@tanstack/react-router'

/**
 * The Records view's URL state: which period the best-efforts ladder shows,
 * and which distance is open.
 *
 * Both are optional, as Territory's region is: an absent year is the
 * all-time ladder, and an absent distance is `DEFAULT_DISTANCE_KEY` or the
 * ladder's shortest where it has no such row, so a bare `/records` is the
 * default rather than a URL to redirect away from. A distance that is named,
 * the default one included, is that distance whether the ladder holds it or
 * not.
 * In the URL rather than in component state so a distance can be linked to,
 * and so the way back from a run lands on the same year and the same open
 * distance. A year the store holds no eligible effort in is stated by the
 * view, which knows the years, rather than dropped here, which does not.
 */
export interface RecordsSearch {
  year?: number
  /**
   * A distance key, or `NO_DISTANCE` once the reader has closed the open one.
   *
   * A string and not a closed union, on purpose. The key set belongs to
   * `analysis/best_efforts.py`, and `/api/progression` already answers an
   * unknown key with a 404 that the view renders as a stated absence. A
   * closed list here would break the view the day a distance is added.
   */
  distance?: string
}

/** The distance open when the URL names none and the ladder holds it: the most run race distance. */
export const DEFAULT_DISTANCE_KEY = '5k'

/** What `distance` holds when no distance is open. */
export const NO_DISTANCE = 'none'

/** The open distance's id on the page, and so the hash a link scrolls to it with. */
export const OPEN_DISTANCE_ID = 'distance'

/**
 * A calendar year, four digits. The router parses `?year=2025` as the
 * number 2025, and a hand-typed `"2025"` arrives as a string; both are the
 * same year. Anything else - a fraction, a negative, a word - is not one.
 */
function parseYear(raw: unknown): number | null {
  const value = typeof raw === 'string' && /^\d{4}$/.test(raw.trim()) ? Number(raw.trim()) : raw
  return typeof value === 'number' && Number.isInteger(value) && value >= 1000 && value <= 9999 ? value : null
}

/** A distance key, or null for an empty one. */
function parseDistance(raw: unknown): string | null {
  const key = typeof raw === 'string' ? raw.trim() : ''
  return key === '' ? null : key
}

export function validateRecordsSearch(search: Record<string, unknown>): RecordsSearch {
  const year = parseYear(search.year)
  const distance = parseDistance(search.distance)
  return { ...(year === null ? {} : { year }), ...(distance === null ? {} : { distance }) }
}

/**
 * The validated search when the raw one differs from it, so the route can
 * redirect an unknown key or a malformed value out of the address bar the
 * way `/territory` does; `null` when the URL already says what the view
 * shows.
 */
export function recordsSearchRedirectTarget(rawSearch: Record<string, unknown>): RecordsSearch | null {
  const clean = validateRecordsSearch(rawSearch)
  return deepEqual(rawSearch, clean) ? null : clean
}
