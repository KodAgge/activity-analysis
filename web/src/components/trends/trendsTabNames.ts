import { validateTrendsSearch, type TrendsRouteSearch, type TrendsTab } from '../../api/trendsSearch'

/*
 * The Trends page's tabs, in a module of their own so that `TrendsTabs.tsx`
 * exports only its component and stays Fast-Refreshable.
 */

/** A tab of the Trends page: Fitness, the absence of `?tab=`, or one the URL names. */
export type TrendsTabName = 'fitness' | TrendsTab

/** Every tab in the order the bar shows them. */
export const ALL_TRENDS_TABS: readonly TrendsTabName[] = ['fitness', 'race-times', 'load']

export const TRENDS_TAB_LABEL: Readonly<Record<TrendsTabName, string>> = {
  fitness: 'Fitness',
  'race-times': 'Race times',
  load: 'Load',
}

/** The search a tab's link goes to: the period on screen kept, since all three tabs share it. */
export function trendsTabSearch(prev: Record<string, unknown>, tab: TrendsTabName): TrendsRouteSearch {
  const next = validateTrendsSearch(prev)
  if (tab === 'fitness') delete next.tab
  else next.tab = tab
  return next
}
