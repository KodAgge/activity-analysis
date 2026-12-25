import { Link } from '@tanstack/react-router'
import tabStyles from '../Tabs.module.css'
import planTabStyles from '../plan/PlanTabs.module.css'
import { ALL_TRENDS_TABS, TRENDS_TAB_LABEL, trendsTabSearch, type TrendsTabName } from './trendsTabNames'
import styles from './TrendsTabs.module.css'

/**
 * The Trends page's three tabs, chosen by the maintainer on 2026-12-23 over
 * one long page: Fitness, Race times and Load.
 *
 * The Plan's tab bar in look and behaviour (`plan/PlanTabs.tsx`): links, so
 * reload, the back button and a shared link land on a tab, the one on screen
 * marked `aria-current="page"`, the bar pinned to the top as the page
 * scrolls, from the same stylesheets. A tab's link keeps the period and
 * drops the hash, which names a card of the tab being left.
 */
export function TrendsTabs({ current }: { current: TrendsTabName }) {
  return (
    <nav className={`${planTabStyles.tabs} ${planTabStyles.top} ${styles.bar}`} aria-label="Trends pages">
      <ul className={tabStyles.track}>
        {ALL_TRENDS_TABS.map((tab) => (
          <li key={tab} className={planTabStyles.item}>
            <Link
              to="."
              search={(prev) => trendsTabSearch(prev, tab)}
              // Exact, or `?period=all` would match `?period=all&tab=load` too.
              activeOptions={{ exact: true }}
              className={tab === current ? `${tabStyles.tab} ${tabStyles.current}` : tabStyles.tab}
              aria-current={tab === current ? 'page' : undefined}
            >
              {TRENDS_TAB_LABEL[tab]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
