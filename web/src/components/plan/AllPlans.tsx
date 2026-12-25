import { useQueries } from '@tanstack/react-query'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { calendarDayOfDate, calendarDayOfLocalDate, dayMonthNear, goalTitle, planStatusLabel } from '../../format'
import { Card } from '../Card'
import { FoldedVersions, VersionLines } from './PlanHistory'
import { StatusPill } from './PlanRow'
import type { PlanSummary } from './planMath'
import styles from './AllPlans.module.css'

export interface AllPlansProps {
  /** `GET /api/plans`' goals, newest goal first, as the list orders them. */
  plans: PlanSummary[]
  /** The goal the page shows, and its version, which its row marks current. */
  shownGoalId: string
  shownNumber: number
  today: Date
}

/**
 * The plan page's last tab, on one card: a row per goal, the active one
 * first, with its race, the version in force and that version's first
 * change, a proposal waiting for an answer, and the other versions folded
 * (`PlanHistory`). The app only:
 * the snapshot holds one goal and leaves the tab out.
 *
 * Each goal's versions come from `GET /api/plans/{goal_id}`, the request
 * the page makes for the goal it shows, so that goal's row draws from the
 * same cache entry; while another goal's is on its way, or after it
 * failed, its row says so.
 */
export function AllPlans({ plans, shownGoalId, shownNumber, today }: AllPlansProps) {
  // A stable sort, so the goals after the active one keep the API's order.
  const goals = [...plans].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'))
  const details = useQueries({ queries: goals.map((p) => queries.plan(p.goal_id)) })
  const todayDay = calendarDayOfLocalDate(today)
  return (
    <Card title="All plans">
      <ul className={styles.goals}>
        {goals.map((goal, i) => {
          const detail = details[i]
          const versions = detail?.data?.versions
          const shared = {
            goalId: goal.goal_id,
            versions: versions ?? [],
            shownNumber: goal.goal_id === shownGoalId ? shownNumber : null,
            today,
          }
          return (
            <li key={goal.goal_id} className={styles.goal}>
              <div className={styles.name}>
                <h3 className={styles.title}>{goalTitle(goal.distance_m, goal.target_time_s)}</h3>
                <StatusPill status={goal.status} label={planStatusLabel(goal.status)} />
                <p className={styles.race}>Race on {dayMonthNear(calendarDayOfDate(goal.race_date), todayDay)}</p>
              </div>
              {versions !== undefined ? (
                <>
                  <VersionLines {...shared} />
                  <FoldedVersions {...shared} />
                </>
              ) : detail?.isError === true ? (
                <p className={styles.state} role="alert">
                  The versions of this plan could not be loaded: {describeApiError(detail.error)}.
                </p>
              ) : (
                <p className={styles.state}>Loading the versions of this plan.</p>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
