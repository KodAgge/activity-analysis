import { Link } from '@tanstack/react-router'
import { PlanPhases } from '../../charts/PlanPhases'
import { phaseBands, planDays, todayInPlan } from '../../charts/planShapeMath'
import { calendarDayOfDate, calendarDayOfLocalDate, dayCount, dayMonthNear, goalTitle } from '../../format'
import { Card } from '../Card'
import { STALE_AFTER_DAYS, checkpointSessions, dataAgeDays } from './planMath'
import type { PlanVersionEntry, SessionState, WeekEntry } from './planMath'
import type { SessionMark } from './planProgressMath'
import type { CeilingPaceSource } from './ceilingPace'
import { SaveMenu } from './SaveMenu'
import styles from './ThePlan.module.css'

export interface ThePlanProps {
  /** The version the page shows, which need not be the accepted one. */
  entry: PlanVersionEntry
  /** `planMath.nextWeek`: the week the menu saves on its own, or null to offer none. */
  week: WeekEntry | null
  /** From `sessionStates`, for the copied week. */
  states: Map<string, SessionState>
  today: Date
  /** The zone boundaries in bpm the copied week labels its heart rate targets with. */
  zoneBoundaries: readonly number[] | null
  ceilingPaces: CeilingPaceSource
  /** `planProgressMath.weekSessionMarks`: null while the runs are unknown or before the plan begins. */
  weekMarks: ReadonlyMap<number, readonly SessionMark[]> | null
}

/**
 * The plan as a whole: its phases to race day, the menu that saves or
 * prints it, and which version it is.
 *
 * **The version line is in the open only when it is a warning**, and
 * otherwise behind the mark by the title. A plan written from runs more than
 * `STALE_AFTER_DAYS` before today was written without the athlete's latest
 * week, and says so in days, in bold; one written before any run was stored
 * says that, and a version that is not the accepted one says what it is.
 */
export function ThePlan({ entry, week, states, today, zoneBoundaries, ceilingPaces, weekMarks }: ThePlanProps) {
  const { plan } = entry
  const { goal, provenance } = plan
  const todayDay = calendarDayOfLocalDate(today)
  const span = planDays(plan)
  const bands = phaseBands(plan.weeks)
  const age = dataAgeDays(provenance.data_through, today)
  // `created_at` is an instant; the day it names is the one on the
  // reader's own wall clock, as `today` is.
  const writtenOn = dayMonthNear(calendarDayOfLocalDate(new Date(provenance.created_at)), todayDay)
  const status = entry.status === 'accepted' ? '' : ` (${entry.status})`
  const stale = age !== null && age > STALE_AFTER_DAYS
  const warns = status !== '' || stale || provenance.data_through === null
  const version = (
    <>
      Version {entry.number}
      {status}, written {writtenOn}{' '}
      {provenance.data_through === null
        ? 'before any run was stored'
        : `from runs through ${dayMonthNear(calendarDayOfDate(provenance.data_through), todayDay)}`}
      {stale && <strong className={styles.stale}>, {dayCount(age)} before today</strong>}.
    </>
  )
  return (
    <Card
      title="The plan"
      className={styles.card}
      about={warns ? null : <p>{version}</p>}
      aboutName="Which version this is"
      aside={
        <SaveMenu
          version={plan}
          goal={goalTitle(goal.distance_m, goal.target_time_s)}
          week={week}
          states={states}
          today={today}
          zoneBoundaries={zoneBoundaries}
          ceilingPaces={ceilingPaces}
        />
      }
    >
      {bands.length > 0 && (
        <div className={styles.strip}>
          <PlanPhases
            bands={bands}
            span={span}
            today={todayInPlan(todayDay, span)}
            progressDay={todayDay}
            checkpoints={checkpointSessions(plan)}
            raceDate={goal.race_date}
            weekMarks={weekMarks}
          />
        </div>
      )}
      <p className={styles.version}>
        {warns && <>{version} </>}
        <Link to="/plan/method" className={styles.method}>
          How your plan is made
        </Link>
      </p>
    </Card>
  )
}
