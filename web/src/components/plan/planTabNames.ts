import type { PlanSearch, PlanTab } from '../../api/planSearch'

/*
 * The plan page's tabs, in a module of their own so that `PlanTabs.tsx`
 * exports only its component and stays Fast-Refreshable.
 */

/** A tab of the plan page: Summary, the absence of `?tab=`, or one the URL names. */
export type PlanTabName = 'summary' | PlanTab

/** Every tab in the order the bar shows them; the snapshot leaves `plans` out. */
export const ALL_PLAN_TABS: readonly PlanTabName[] = ['summary', 'progression', 'schedule', 'plans']

/**
 * The tab names. The second keeps the name Progression although the app's
 * own menu has a Progression view, at the maintainer's word on 2026-12-18:
 * inside the plan it is the plan's progression, and the menu's is behind
 * More on a phone.
 */
export const PLAN_TAB_LABEL: Readonly<Record<PlanTabName, string>> = {
  summary: 'Summary',
  progression: 'Progression',
  schedule: 'Schedule',
  plans: 'All plans',
}

/**
 * The search a tab's link goes to: the version on screen kept, so a tab
 * shows the same version, and no session, which a dialog over the page
 * would otherwise reopen on the next tab.
 */
export function tabSearch(prev: PlanSearch, tab: PlanTabName): PlanSearch {
  return {
    ...(prev.version === undefined ? {} : { version: prev.version }),
    ...(tab === 'summary' ? {} : { tab }),
  }
}
