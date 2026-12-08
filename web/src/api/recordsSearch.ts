import { deepEqual } from '@tanstack/react-router'

/**
 * The Records view's URL state: which period the best-efforts ladder shows.
 *
 * Optional, as Territory's region is: absent is the all-time ladder, so a
 * bare `/records` is the default rather than a URL to redirect away from.
 * In the URL rather than in component state so the way back from a run a
 * season best links to lands on the same year. A year the store holds no
 * eligible effort in is stated by the view, which knows the years, rather
 * than dropped here, which does not.
 */
export interface RecordsSearch {
  year?: number
}

/**
 * A calendar year, four digits. The router parses `?year=2025` as the
 * number 2025, and a hand-typed `"2025"` arrives as a string; both are the
 * same year. Anything else - a fraction, a negative, a word - is not one.
 */
function parseYear(raw: unknown): number | null {
  const value = typeof raw === 'string' && /^\d{4}$/.test(raw.trim()) ? Number(raw.trim()) : raw
  return typeof value === 'number' && Number.isInteger(value) && value >= 1000 && value <= 9999 ? value : null
}

export function validateRecordsSearch(search: Record<string, unknown>): RecordsSearch {
  const year = parseYear(search.year)
  return year === null ? {} : { year }
}

/**
 * The validated search when the raw one differs from it, so the route can
 * redirect an unknown key or a malformed year out of the address bar the
 * way `/territory` does; `null` when the URL already says what the view
 * shows.
 */
export function recordsSearchRedirectTarget(rawSearch: Record<string, unknown>): RecordsSearch | null {
  const clean = validateRecordsSearch(rawSearch)
  return deepEqual(rawSearch, clean) ? null : clean
}
