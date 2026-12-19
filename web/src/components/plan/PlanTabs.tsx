import { Link } from '@tanstack/react-router'
import type { PlanSearch } from '../../api/planSearch'
import { PLAN_TAB_LABEL, tabSearch } from './planTabNames'
import type { PlanTabName } from './planTabNames'
import styles from './PlanTabs.module.css'

export interface PlanTabsProps {
  /** The tab on screen, marked current. */
  current: PlanTabName
  /** The tabs offered, in order. */
  tabs: readonly PlanTabName[]
  /**
   * Where the bar stays while the page scrolls: at the top in the app,
   * whose bottom is its own tab bar, at the screen's bottom in the
   * snapshot.
   */
  placement?: PlanTabsPlacement
}

/** Where the plan's tab bar is pinned. */
export type PlanTabsPlacement = 'top' | 'bottom'

/**
 * The plan page's sub pages, asked for by the maintainer on 2026-12-18
 * because the one long page had become hard to read on a phone: Summary,
 * Progression, Schedule and, in the app only, every plan's versions.
 *
 * Links rather than buttons: each tab is a URL (`?tab=`), so reload, the
 * back button and a shared link all land on it, and a link names the page
 * it opens. The tab on screen carries `aria-current="page"`.
 *
 * One row of joined segments, the on-screen one filled in ink as the plan
 * page marks the version in force, so the bar reads without colour; each
 * segment is at least as wide as its own word, sharing the rest, so the
 * four fit a 320 px phone without scrolling. It stays on screen while the
 * page scrolls, at `placement`. Not on paper, which prints every tab.
 */
export function PlanTabs({ current, tabs, placement = 'top' }: PlanTabsProps) {
  return (
    <nav className={`${styles.tabs} ${styles[placement]}`} aria-label="Plan pages" data-placement={placement}>
      <ul className={styles.list}>
        {tabs.map((tab) => (
          <li key={tab} className={styles.item}>
            <Link
              to="."
              search={(prev: PlanSearch) => tabSearch(prev, tab)}
              // The router marks a link current by its own match, which
              // by default takes `?version=1` as matching `?version=1&tab=`
              // too; exact, it agrees with `current` but while a session's
              // `?session=` is open, when `current` alone says.
              activeOptions={{ exact: true }}
              className={tab === current ? `${styles.tab} ${styles.current}` : styles.tab}
              aria-current={tab === current ? 'page' : undefined}
              data-plan-tab={tab}
            >
              {PLAN_TAB_LABEL[tab]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
