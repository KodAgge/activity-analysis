import { useQueries } from '@tanstack/react-query'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { calendarDayOfDate, calendarDayOfLocalDate, dayMonthNear, goalTitle, planStatusLabel } from '../../format'
import { PlanCard } from './PlanCard'
import { PlanHistory } from './PlanHistory'
import type { PlanSummary } from './planMath'
import styles from './AllPlans.module.css'

export interface AllPlansProps {
  /** `GET /api/plans`' goals, newest goal first, as the list orders them. */
  plans: PlanSummary[]
  /** The goal the page shows, and its version, which its card marks current. */
  shownGoalId: string
  shownNumber: number
  today: Date
}

/**
 * The plan page's last tab: every goal, each on its card with its newest
 * version in the open and its older ones folded under it (`PlanHistory`).
 * It replaced the page's History card, one goal's versions, and its Other
 * goals card, a link to each other goal, at the maintainer's ask on
 * 2026-12-18. The app only: the snapshot holds one goal and leaves it out.
 *
 * Each goal's versions come from `GET /api/plans/{goal_id}`, the request
 * the page makes for the goal it shows, so that goal's card draws from the
 * same cache entry; while another goal's is on its way, or after it
 * failed, its card says so.
 */
export function AllPlans({ plans, shownGoalId, shownNumber, today }: AllPlansProps) {
  const details = useQueries({ queries: plans.map((p) => queries.plan(p.goal_id)) })
  const todayDay = calendarDayOfLocalDate(today)
  return (
    <>
      {plans.map((goal, i) => {
        const detail = details[i]
        const race = dayMonthNear(calendarDayOfDate(goal.race_date), todayDay)
        return (
          <PlanCard
            key={goal.goal_id}
            title={goalTitle(goal.distance_m, goal.target_time_s)}
            note={`Race on ${race} · ${planStatusLabel(goal.status)}`}
          >
            {detail === undefined || detail.isPending ? (
              <p className={styles.state}>Loading the versions of this plan.</p>
            ) : detail.isError ? (
              <p className={styles.state} role="alert">
                The versions of this plan could not be loaded: {describeApiError(detail.error)}.
              </p>
            ) : (
              <PlanHistory
                goalId={goal.goal_id}
                versions={detail.data.versions}
                shownNumber={goal.goal_id === shownGoalId ? shownNumber : null}
                today={today}
              />
            )}
          </PlanCard>
        )
      })}
    </>
  )
}
