import { VolumeBars } from '../../charts/VolumeBars'
import { WeeklyDistance } from '../../charts/WeeklyDistance'
import { TREND_WINDOW_WEEKS, trendLastIndex } from '../../charts/volumeBarsMath'
import { WEEKS_SHOWN } from '../../charts/weeklyDistanceMath'
import type { components } from '../../api/schema'
import { Card } from '../Card'
import styles from './overview.module.css'

type Overview = components['schemas']['Overview']

export interface DistanceCardProps {
  weeks: Overview['weeks']
  firstRunDate: string | null
  lastActivityDate: string | null
  /** Today's local date, ISO. */
  today: string
}

/**
 * Distance run each week: the last 16 as a line with a point per week, and
 * under it every week on record, once there are more than those.
 *
 * The full history alone was rejected: at 148 weeks each bar is about four
 * pixels wide and cannot answer the question the application is opened with.
 */
export function DistanceCard({ weeks, firstRunDate, lastActivityDate, today }: DistanceCardProps) {
  const recent = weeks.slice(-WEEKS_SHOWN)
  // Its line stops at the last week the store knows about, finished and not
  // after the latest activity of any sport; `trendLastIndex` says why.
  const trend = {
    window: TREND_WINDOW_WEEKS,
    lastIndex: trendLastIndex(
      weeks.map((week) => week.period_start),
      lastActivityDate,
      today,
    ),
  }
  const since = (firstRunDate ?? weeks[0]?.period_start ?? '').slice(0, 4)
  return (
    <Card title="Distance per week">
      <h3 className={styles.partHeading}>
        {recent.length === 1 ? 'This week' : `Last ${String(recent.length)} weeks`}
      </h3>
      <WeeklyDistance weeks={recent} today={today} />
      {weeks.length > recent.length && (
        <>
          <h3 className={styles.partHeading}>
            Since {since}, with the {TREND_WINDOW_WEEKS}-week average
          </h3>
          <VolumeBars periods={weeks} metric="distance" bucket="week" markEmpty trend={trend} />
        </>
      )}
    </Card>
  )
}
