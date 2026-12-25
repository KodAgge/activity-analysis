import { SessionProfile } from '../../charts/SessionProfile'
import { NO_VALUE, outcomeLabel, stepAmount, weekdayDayMonthNear } from '../../format'
import { Card } from '../Card'
import { Icon } from '../Icon'
import { sessionLength } from './planDistance'
import { profileBasis, stateVerdict } from './planMath'
import type { PlanVersion } from './planMath'
import { kilometres, runOfPlanned } from './planProgressMath'
import { SessionMark } from './SessionMark'
import { KIND_MARK, kindSlotClass } from './sessionMarks'
import type { ThisWeek as Week, ThisWeekRow } from './thisWeekMath'
import styles from './ThisWeek.module.css'

export interface ThisWeekProps {
  version: PlanVersion
  /** `thisWeekMath.thisWeek`: null once the plan is over, when there is no card. */
  week: Week | null
  /** The session of the card above, marked `Next` here. */
  nextId: string | null
  /** Today, on the `calendarDayOfDate` axis. */
  todayDay: number
  /** Why the runs are missing, once they failed to load. */
  runsNote: string | null
  /** Opens a session's dialog, the one the calendar opens. */
  onOpenSession: (id: string) => void
}

/**
 * The week the athlete is in: a line per session with its day, what it is
 * and how far, and whether it is done. A session of today or later has its
 * profile under it, the calendar's small one, on the scale the whole plan
 * shares, so an easy run is a flat line beside an interval session's bars.
 *
 * The counts on the title's line are the plan's alone until the runs are
 * in. Every row stands on the list's own columns, so the lengths start at
 * one place; on a phone's width a length stands under its title instead,
 * which leaves the title the line. The day alone decides which sessions
 * have a profile, never whether they are run, and a row the runs may
 * change keeps the room of its longer texts, so the card is as tall before
 * the runs are in as after.
 *
 * The whole row is a native button that opens the session's dialog over
 * the page. `data-week-session-id` is how the dialog gives focus back to
 * it on closing.
 */
export function ThisWeek({ version, week, nextId, todayDay, runsNote, onOpenSession }: ThisWeekProps) {
  if (week === null) return null
  const profile = profileBasis(version)
  // Tomorrow's too: a run today may have done it a day early.
  const mayChange = (day: number) => week.begun && day <= todayDay + 1
  return (
    <Card
      title={week.begun ? 'This week' : 'The first week'}
      aside={<WeekCounts week={week} />}
    >
      {week.rows.length === 0 ? (
        <p className={styles.quiet}>
          {week.week.detailed ? 'No session this week.' : 'Its sessions are not written yet: they come with the next revision.'}
        </p>
      ) : (
        <div className={styles.table}>
          <ol className={styles.rows}>
            {week.rows.map((row) => (
              <li key={row.session.id} className={styles.row}>
                <button
                  type="button"
                  className={styles.open}
                  data-week-session-id={row.session.id}
                  onClick={() => onOpenSession(row.session.id)}
                >
                  {/* The spaces between the parts are text nodes, which the grid
                      ignores and a screen reader's name for the button keeps. */}
                  <DayName day={weekdayDayMonthNear(row.day, todayDay)} date={row.session.date} />{' '}
                  <span className={`${styles.title} ${kindSlotClass(row.session.kind)} ${KIND_MARK.bar}`}>
                    {row.session.title}
                  </span>{' '}
                  <span className={`${styles.length} ${styles.room}`} data-room={mayChange(row.day) ? runLengthRoom(row) : undefined}>
                    {rowLength(row)}
                  </span>{' '}
                  <span className={`${styles.state} ${styles.room}`} data-room={mayChange(row.day) ? STATE_ROOM : undefined}>
                    <SessionMark verdict={stateVerdict(row.state)} next={row.session.id === nextId} />
                  </span>
                  {row.day >= todayDay && (
                    <span className={`${styles.profile} ${kindSlotClass(row.session.kind)}`}>
                      <SessionProfile session={row.session} size="mini" {...profile} />
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {runsNote !== null && <p className={styles.quiet}>{runsNote}</p>}
    </Card>
  )
}

/** `Friday 5 February` drawn as `Fri 5`, the week's own card saying which one. */
function DayName({ day, date }: { day: string; date: string }) {
  const [weekday = '', number = ''] = day.split(' ')
  return (
    <time dateTime={date} className={styles.day} aria-label={day}>
      {weekday.slice(0, 3)} {number}
    </time>
  )
}

/**
 * `1 of 3 sessions` and `6.2 of 26.0 km`, each behind its icon, or
 * `3 sessions` and `26.0 km` before the runs are known or the week has
 * begun, at the end of the line. A begun week keeps the longer texts' room
 * from the start, so the counts wrap under the title, or do not, the same
 * before the runs are in as after.
 */
function WeekCounts({ week: { begun, rows, done, runM, plannedM } }: { week: Week }) {
  const total = `${String(rows.length)} ${rows.length === 1 ? 'session' : 'sessions'}`
  const distance = runOfPlanned(runM, plannedM)
  const room = [`${String(rows.length)} of ${total}`, plannedM === null ? '' : `${kilometres(plannedM)} of ${kilometres(plannedM)} km`]
  return (
    <span className={styles.counts} data-room={begun ? room.join(' ') : undefined}>
      {rows.length > 0 && (
        <span className={styles.count}>
          <Icon name="done" className={styles.icon} />
          {runM === null ? total : `${String(done)} of ${total}`}
        </span>
      )}{' '}
      {distance !== null && (
        <span className={styles.count}>
          <Icon name="distance" className={styles.icon} />
          {distance}
        </span>
      )}
    </span>
  )
}

/** What was run once it is done, `6.2 km run`, else what is planned: a distance, or a duration without one. */
function rowLength({ session, runM }: ThisWeekRow): string {
  if (runM !== null) return `${kilometres(runM)} km run`
  const { distanceM, durationS } = sessionLength(session)
  const length = stepAmount(1, distanceM, durationS)
  return length === NO_VALUE ? '' : length
}

/** The widest run under 100 km, which a run longer than planned still fits. */
const WIDE_RUN_M = 88_800

/** The widest `rowLength` may be once the runs are in. */
function runLengthRoom({ session }: ThisWeekRow): string {
  return `${kilometres(Math.max(WIDE_RUN_M, sessionLength(session).distanceM ?? 0))} km run`
}

/** The widest word the runs may give a row's mark, whose disc's room the stylesheet adds. */
const STATE_ROOM = outcomeLabel('missed')
