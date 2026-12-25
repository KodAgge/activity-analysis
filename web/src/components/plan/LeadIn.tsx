import { useQuery } from '@tanstack/react-query'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { PlanLeadIn } from '../../charts/PlanLeadIn'
import { LEAD_IN_WEEKS, leadInSpan, leadInSummary, leadInWeeks } from '../../charts/planShapeMath'
import type { LeadInWeek } from '../../charts/planShapeMath'
import { calendarDayOfLocalDate, trimmedNumber } from '../../format'
import { Card } from '../Card'
import styles from './LeadIn.module.css'
import type { PlanVersion } from './planMath'

/**
 * `43.7 km and 4 runs a week, longest 24.3 km, 4 quality sessions`: the
 * four figures a coach asks first, averaged over all the weeks, empty ones
 * included; null when no run was recorded in them.
 */
function summaryLine(weeks: LeadInWeek[]): string | null {
  const { avgWeeklyM, runsPerWeek, longestM, qualityCount } = leadInSummary(weeks)
  if (runsPerWeek === 0) return null
  const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`
  const runs = trimmedNumber(runsPerWeek)
  return [
    `${km(avgWeeklyM)} and ${runs} ${runs === '1' ? 'run' : 'runs'} a week`,
    ...(longestM === null ? [] : [`longest ${km(longestM)}`]),
    `${String(qualityCount)} quality ${qualityCount === 1 ? 'session' : 'sessions'}`,
  ].join(', ')
}

/**
 * The eight weeks before the plan's first week, the context it starts
 * from, on one line that opens to their chart. From `/api/activities` over
 * that span: each run's `effort_tags` and `pr_distance_keys` ride on the
 * list. While it loads and after it failed the line says so and there is
 * nothing to open; with no run in the weeks the card is not drawn.
 *
 * Titled for the athlete's last eight weeks while the plan has not begun,
 * and as the weeks before the plan once it has, since they are no longer
 * the last eight.
 */
export function LeadIn({ plan, today }: { plan: PlanVersion; today: Date }) {
  const span = leadInSpan(plan)
  const runsQuery = useQuery({
    ...queries.everyActivity({ sport: 'running', from: span?.from, to: span?.to }),
    enabled: span !== null,
  })
  if (span === null) return null

  const weeks = leadInWeeks(runsQuery.data ?? [], span.startDay)
  const line = summaryLine(weeks)
  if (runsQuery.isSuccess && line === null) return null
  const missing = runsQuery.isError
    ? `The runs before the plan could not be loaded: ${describeApiError(runsQuery.error)}.`
    : 'Loading the runs of the weeks before the plan.'
  const started = calendarDayOfLocalDate(today) >= span.startDay + LEAD_IN_WEEKS * 7
  return (
    <Card title={started ? `The ${String(LEAD_IN_WEEKS)} weeks before the plan` : `Your last ${String(LEAD_IN_WEEKS)} weeks`}>
      {line === null ? (
        <p className={styles.line} role="status">
          {missing}
        </p>
      ) : (
        <details className={styles.weeks}>
          <summary className={`${styles.line ?? ''} ${styles.summary ?? ''}`}>{line}</summary>
          <p className={styles.about}>
            Run distance per week before the plan's first week, by the effort the app tagged each run with.
          </p>
          <PlanLeadIn weeks={weeks} />
        </details>
      )}
    </Card>
  )
}
