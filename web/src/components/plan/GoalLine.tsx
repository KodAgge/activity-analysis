import type { ReactNode } from 'react'
import { calendarDayOfDate, calendarDayOfLocalDate, dayCount, dayMonthNear, duration, goalTitle } from '../../format'
import { usePlannerMounted } from '../../planner/plannerContext'
import { Icon } from '../Icon'
import type { PlanVersion } from './planMath'
import type { RaceDayState } from './planProgressMath'
import { PLAN_TAB_LABEL } from './planTabNames'
import type { PlanTabName } from './planTabNames'
import styles from './GoalLine.module.css'

export interface PlanHeadProps {
  /** The page's `<h1>`. */
  title: ReactNode
  /** At the line's far end: the button that opens the planning chat, or nothing. */
  action?: ReactNode
  children?: ReactNode
}

/**
 * The page's title on its ground, over the tabs, with the way into the
 * planning chat beside it. The states without a plan open on it too, so
 * neither moves as the plan arrives.
 */
export function PlanHead({ title, action, children }: PlanHeadProps) {
  return (
    // `data-plan-week`: the week PDF keeps it (`Plan.module.css`).
    <header className={styles.head} data-plan-week="">
      <h1 className={styles.title}>{title}</h1>
      {children != null && <div className={styles.text}>{children}</div>}
      {action != null && <div className={styles.action}>{action}</div>}
    </header>
  )
}

export interface GoalLineProps {
  version: PlanVersion
  /** `planProgressMath.raceDayState`: the countdown, or what stands in its place. */
  raceDay: RaceDayState
  /** The tab on screen, which the title names to a screen reader. */
  tab: PlanTabName
  today: Date
  action?: ReactNode
}

/**
 * The goal over the tabs, on every one of them: `10 km under 52:00`, and
 * the race's date with the countdown under it.
 *
 * **The countdown never goes below zero.** Once the race date has passed the
 * line asks an active goal for the result instead, which Claude records,
 * through Plan with Claude where the server runs the planner and
 * `/training-plan` elsewhere; the result then stands where the countdown
 * was. An archived goal was given up for another, so it says `Archived`
 * and asks for nothing.
 */
export function GoalLine({ version, raceDay, tab, today, action }: GoalLineProps) {
  const plannerMounted = usePlannerMounted()
  const { goal } = version
  const date = dayMonthNear(calendarDayOfDate(goal.race_date), calendarDayOfLocalDate(today))
  const state = raceDayWords(raceDay)
  return (
    <PlanHead
      title={
        <>
          {goalTitle(goal.distance_m, goal.target_time_s)}
          {tab !== 'summary' && <span className={styles.srOnly}>: {PLAN_TAB_LABEL[tab]}</span>}
        </>
      }
      action={action}
    >
      <p className={styles.race}>
        <Icon name="flag" className={styles.icon} />
        {state === null ? date : `${date} · ${state}`}
      </p>
      {raceDay.kind === 'askResult' && (
        <p className={styles.passed}>
          {plannerMounted
            ? 'Race day has passed. Record the result in Plan with Claude.'
            : 'Race day has passed. Record the result with /training-plan in Claude Code.'}
        </p>
      )}
    </PlanHead>
  )
}

/** What stands after the race's date, or null for a passed race with nothing to state beside it. */
function raceDayWords(raceDay: RaceDayState): string | null {
  switch (raceDay.kind) {
    case 'archived':
      return 'Archived'
    case 'toGo':
      return `${dayCount(raceDay.days)} to go`
    case 'today':
      return 'Today'
    case 'result': {
      const time = raceDay.result.time_s ?? null
      const verdict = raceDay.result.achieved ? 'Achieved' : 'Missed'
      return time === null ? verdict : `Result ${duration(time)} · ${verdict}`
    }
    case 'askResult':
    case 'none':
      return null
  }
}
