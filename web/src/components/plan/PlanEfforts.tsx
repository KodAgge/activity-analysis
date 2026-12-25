import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useContext } from 'react'
import { effortsByRun } from '../../api/efforts'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { WritesContext } from '../../api/writes'
import { calendarDayOfLocalDate, distance, localTimeLabel, weekdayDayMonthNear } from '../../format'
import { EffortPicker } from '../EffortPicker'
import { EFFORT_ABOUT, EFFORT_ABOUT_NAME } from '../RunEffort'
import { LanePrompt } from '../TrackLanes'
import { Card } from '../Card'
import { UNRATED_DAYS, firstDayToRate, lastRevision, runsToRate } from './planEffortMath'
import { isoDateOfDay } from './planMath'
import type { PlanDetail, PlanVersion } from './planMath'
import styles from './PlanEfforts.module.css'

export interface PlanEffortsProps {
  detail: PlanDetail
  /** The version on screen, whose session on each run's day names the run. */
  version: PlanVersion
  today: Date
}

/**
 * The runs since the goal's last revision, and each earlier run of the last
 * `UNRATED_DAYS` days, that still have no effort, set here in one place:
 * one row per run, oldest first, its day, the session planned that
 * day and the effort it was planned at, and the effort control. The
 * `/training-plan` check-in then asks only about the runs since the
 * revision still without one.
 *
 * A track run without a lane is asked for that too (`LanePrompt`), which
 * keeps no run here: rated without one, it leaves as any other does.
 *
 * A run leaves the card once it has an effort and comes back if that effort
 * is removed (`runsToRate`); a mistaken tap is put right on the run's own
 * page. The count on the title's line is the number of rows. Draws nothing
 * for a goal that is finished, while there is no run to list, or where the
 * page cannot write (`WritesContext`), the plan snapshot.
 */
export function PlanEfforts({ detail, version, today }: PlanEffortsProps) {
  const writes = useContext(WritesContext)
  const revision = lastRevision(detail)
  const todayDay = calendarDayOfLocalDate(today)
  const open = writes && revision !== null && detail.status !== 'closed' && detail.status !== 'archived'
  const runsQuery = useQuery({
    ...queries.everyActivity({
      sport: 'running',
      from: revision === null ? undefined : isoDateOfDay(firstDayToRate(revision, todayDay)),
      to: isoDateOfDay(todayDay + 1),
    }),
    enabled: open,
  })
  const effortsQuery = useQuery({ ...queries.efforts(), enabled: open })
  if (!open || revision === null) return null
  if (runsQuery.isError || effortsQuery.isError) {
    return (
      <Card title="How the runs felt">
        <p role="alert">
          Could not load the runs to rate: {describeApiError(runsQuery.error ?? effortsQuery.error)}
        </p>
      </Card>
    )
  }
  if (runsQuery.isPending || effortsQuery.isPending) return null

  const efforts = effortsByRun(effortsQuery.data.items)
  const rows = runsToRate(runsQuery.data, version, efforts, revision, todayDay)
  if (rows.length === 0) return null
  return (
    <Card
      title="How the runs felt"
      note={`The runs without an effort since the last revision, which read up to ${weekdayDayMonthNear(revision.day, todayDay)}, and earlier ones of the last ${String(UNRATED_DAYS)} days.`}
      about={EFFORT_ABOUT}
      aboutName={EFFORT_ABOUT_NAME}
      aside={<span className={styles.count}>{`${String(rows.length)} to rate`}</span>}
    >
      <ol className={styles.list}>
        {rows.map(({ run, day, session, planned }) => {
          const when = weekdayDayMonthNear(day, todayDay)
          return (
            <li key={run.activity_id} className={styles.row}>
              <p className={styles.head}>
                <Link to="/activities/$activityId" params={{ activityId: run.activity_id }} className={styles.run}>
                  {when}, {localTimeLabel(run.start_time_utc, run.utc_offset_s)} · {distance(run.distance_m, 1)}
                </Link>
                {session !== null && (
                  <span className={styles.session}>
                    {session.title}
                    {planned !== null && ` · planned ${planned}`}
                  </span>
                )}
              </p>
              {/* Before the effort, since the row leaves the card with it. */}
              <LanePrompt run={run} when={when} />
              <EffortPicker
                activityId={run.activity_id}
                effort={efforts.get(run.activity_id) ?? null}
                label={`How hard ${when} felt`}
              />
            </li>
          )
        })}
      </ol>
    </Card>
  )
}
