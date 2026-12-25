import { deepEqual } from '@tanstack/react-router'

/**
 * The plan page's tabs past the first, as the URL names them. Summary, the
 * first, is the absence of `tab`, so a bare `/plan` opens it and an old
 * link, written before the page had tabs, still lands on the page's top.
 * `plans` is every goal's versions, which the snapshot leaves out.
 */
export const PLAN_TABS = ['progression', 'schedule', 'plans'] as const
export type PlanTab = (typeof PLAN_TABS)[number]

/** What the Training done card measures past distance, the default, as the URL names it. */
export const PLAN_MEASURES = ['load', 'zones', 'kind'] as const
export type PlanMeasure = (typeof PLAN_MEASURES)[number]

/**
 * The plan view's URL state: which version of the goal is shown, which
 * tab of it, which week of the calendar was opened last, what its Training
 * done card measures, and which of its sessions is open.
 *
 * Optional, like Territory's region: the default is the pending version,
 * else the accepted one, else the newest, which only the payload knows,
 * so a bare `/plan` is the default rather than a URL to redirect away
 * from. A number no version has falls back to that default in the view,
 * where the versions are known, rather than here.
 *
 * TanStack Router's default search parser hands `?version=2` over as the
 * number 2, but a hand-typed `?version="2"` arrives as a string, so both
 * are read.
 */
export interface PlanSearch {
  version?: number
  /**
   * The session whose detail is open, by its id. Pushed when a session is
   * opened, so the browser's back button closes it and a link to one
   * workout can be shared. An id the shown version has no session for
   * opens nothing; that is decided in the view, where the sessions are.
   */
  session?: string
  /**
   * The calendar week the reader opened last, by its Monday, `2026-08-24`,
   * so a link and the browser's back button from a run return to it open.
   * This week and the next are always open and need no naming; a date no
   * week of the shown version starts on opens nothing.
   */
  week?: string
  /**
   * The tab shown, absent for Summary. An unknown name, `summary` written
   * out included, is dropped, so the redirect leaves one URL per tab.
   */
  tab?: PlanTab
  /** What the Training done card on Progression measures, absent for distance. */
  training?: PlanMeasure
  /** That card's distance or load added up day by day, absent for the view per week. */
  view?: 'added'
}

/** A session id as `plan/models.py`'s `ID_PATTERN` allows it. */
const SESSION_ID = /^[a-z0-9][a-z0-9-]*$/

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function validatePlanSearch(search: Record<string, unknown>): PlanSearch {
  const clean: PlanSearch = {}
  const raw = search.version
  const parsed = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw
  if (typeof parsed === 'number' && Number.isInteger(parsed) && parsed >= 1) clean.version = parsed
  // The router's parser hands an all-digit id over as a number.
  const session = typeof search.session === 'number' ? String(search.session) : search.session
  if (typeof session === 'string' && SESSION_ID.test(session)) clean.session = session
  if (typeof search.week === 'string' && ISO_DATE.test(search.week)) clean.week = search.week
  const tab = PLAN_TABS.find((t) => t === search.tab)
  if (tab !== undefined) clean.tab = tab
  // The switches are Progression's own, and only distance and load add up,
  // so on any other page they would say nothing.
  if (tab !== 'progression') return clean
  const measure = PLAN_MEASURES.find((m) => m === search.training)
  if (measure !== undefined) clean.training = measure
  if (search.view === 'added' && (measure === undefined || measure === 'load')) clean.view = 'added'
  return clean
}

/**
 * The validated search when the raw one differs from it, so the route can
 * redirect an unknown key or a malformed version out of the address bar
 * the way `/territory` does; `null` when the URL already says what the
 * view shows.
 */
export function planSearchRedirectTarget(rawSearch: Record<string, unknown>): PlanSearch | null {
  const clean = validatePlanSearch(rawSearch)
  return deepEqual(rawSearch, clean) ? null : clean
}
