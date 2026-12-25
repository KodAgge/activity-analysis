import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  NO_VALUE,
  calendarDayOfDate,
  calendarDayOfLocalDate,
  dayMonthLabel,
  dayOfMonthLabel,
  distance,
  duration,
  localCalendarDay,
  outcomeLabel,
  phaseLabel,
  sessionKindLabel,
  stepAmount,
  weekdayDayMonthNear,
} from '../../format'
import { SessionProfile } from '../../charts/SessionProfile'
import type { SessionProfileOptions } from '../../charts/sessionProfileMath'
import { About } from '../About'
import { Card } from '../Card'
import { sessionDistance, weekDistance } from './planDistance'
import {
  calendarWeeks,
  countedRuns,
  isDone,
  isMissed,
  isoDateOfDay,
  otherSportFigures,
  otherSportKind,
  otherSportName,
  paceRange,
  profileBasis,
  sessionStates,
  sessionTarget,
  stateVerdict,
  weeklyDistance,
} from './planMath'
import type { ActivitySummary, CalendarDay, CalendarWeek, Outcome, PlanVersion, Session, SessionState } from './planMath'
import { runOfPlanned } from './planProgressMath'
import { exceptionsFor, explainedRules } from './planRules'
import type { RuleException } from './planRules'
import { RuleExceptions, RuleReasons } from './RuleReasons'
import { KIND_MARK, OTHER_SLOT_KEY, SLOT_KEY, kindSlotClass, otherSlotClass } from './sessionMarks'
import { SessionMark } from './SessionMark'
import { VerdictGlyph } from './VerdictGlyph'
import styles from './PlanCalendar.module.css'

export interface PlanCalendarProps {
  version: PlanVersion
  /** From `runsByLocalDay`: every run in the plan's span, under its local day. */
  runsByDay: Map<number, ActivitySummary[]>
  /**
   * The activities of other sports in the plan's span, the gym, a ride or
   * tennis, under their local day: drawn as small cards that no session
   * counts.
   */
  othersByDay?: Map<number, ActivitySummary[]>
  /** From `changedSessionIds`: the sessions the shown proposal changes. */
  changed: Set<string>
  today: Date
  /** Why the runs could not be loaded, stated above a calendar drawn without them. */
  runsError?: string | null
  /**
   * The runs have not arrived yet. Said on the title's line, because a plan
   * drawn without its runs otherwise reads as nothing done; the sessions
   * are drawn meanwhile, since they do not wait on the runs.
   */
  runsLoading?: boolean
  /** The Monday of the week the URL names, opened when it is folded. */
  openWeek?: string
  /** The session the URL names, whose week is opened when it is folded. */
  openSession?: string
  /** A week was opened or folded by the reader: its Monday, and which. */
  onToggleWeek?: (startDate: string, open: boolean) => void
  /** Opens a session's detail; every planned session is a button that calls it with its id. */
  onOpenSession: (id: string) => void
}

const NO_OTHERS = new Map<number, ActivitySummary[]>()

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const DAYS_PER_WEEK = 7

/** How many weeks stand open: this one and the next. */
const OPEN_WEEKS = 2

const CHANGED = 'Changed in this proposal'

/**
 * The plan as a calendar, beside the runs done: a list of weeks with this
 * week and the next open and the final one as a row. The weeks before them
 * and the weeks between are behind one row each, `Weeks 3 to 18`
 * (`WeekGroup`), unless that is a single week. Every week but the open two
 * is one row that opens: its number, phase, dates and distance over its
 * sessions by title, or over its focus while it is not written out. What is
 * out of the ordinary is never folded: a closed row says which session was
 * missed, moved, cut short, replaced or changed by the proposal, and any
 * training rule the week breaks on purpose. A closed group counts its missed
 * sessions, its sessions changed by the proposal and its rules broken on
 * purpose. On paper every week prints open, in no group.
 *
 * An open week lists the days that hold a session, a run or another sport.
 * The runs are filed by the athlete's local calendar day. A running
 * session with a run on its day, or one that did it a day early or late,
 * is done until Claude's outcome says otherwise (`sessionStates`): its
 * block is filled in its kind's deep colour with a tick and the run in place
 * of its target. A past session with no run and no outcome is missed: no
 * fill, a dashed edge, its title struck and the word. A run no session
 * counts, one on a rest day for one, is a chip under the day's sessions.
 * An activity of another sport, the gym, a ride or tennis, is a smaller
 * card under those: it counts toward no session, distance or load.
 */
export function PlanCalendar({
  version,
  runsByDay,
  othersByDay = NO_OTHERS,
  changed,
  today,
  runsError = null,
  runsLoading = false,
  openWeek,
  openSession,
  onToggleWeek,
  onOpenSession,
}: PlanCalendarProps) {
  const weeks = calendarWeeks(version, runsByDay, othersByDay)
  if (weeks.length === 0) return null
  const runsKnown = !runsLoading && runsError === null
  const runM = new Map(runsKnown ? weeklyDistance(version, runsByDay, today).map((w) => [w.startDate, w.runM]) : [])
  const states = sessionStates(version, runsKnown ? runsByDay : null, today)
  const todayDay = calendarDayOfLocalDate(today)
  const counted = countedBySession(version, states, runsByDay)
  const shared: Shared = {
    states,
    counted,
    countedIds: new Set([...counted.values()].flat().map((r) => r.activity_id)),
    changed,
    todayDay,
    onOpenSession,
    profile: profileBasis(version),
    next: nextSessionId(weeks, states, todayDay),
  }
  // Before the plan begins there is no this week, and its first two are open.
  const current = weeks.filter((w) => calendarDayOfDate(w.week.start_date) + DAYS_PER_WEEK > todayDay).slice(0, OPEN_WEEKS)
  const firstOutline = weeks.find((w) => w.days.length === 0)
  const named = new Set(
    weeks
      .filter((w) => w.week.start_date === openWeek || (openSession !== undefined && holdsSession(w, openSession)))
      .map((w) => w.week.start_date),
  )
  const weekItem = (w: CalendarWeek) => {
    const start = w.week.start_date
    const exceptions = exceptionsFor(version, start)
    const rules = explainedRules(w.week.rules, exceptions)
    const props = { week: w, runM: runM.get(start) ?? null, rules, exceptions, shared }
    return (
      <li key={start}>
        {w === firstOutline && (
          <p className={styles.outlineNote}>Sessions are written out when the week comes within three weeks.</p>
        )}
        <div className={styles.week} data-week={w.number}>
          {current.includes(w) ? (
            <OpenWeek {...props} />
          ) : (
            <FoldedWeek
              {...props}
              named={named.has(start)}
              onToggle={(open) => onToggleWeek?.(start, open)}
            />
          )}
        </div>
      </li>
    )
  }
  return (
    <Card
      title="Calendar"
      aside={
        // Always there, so the title is not redrawn when the runs arrive.
        <span className={styles.loading} role="status">
          {runsLoading ? 'Loading the runs' : ''}
        </span>
      }
    >
      {runsError !== null && (
        <p role="alert" className={styles.error}>
          Could not load the runs: {runsError}
        </p>
      )}
      <ol className={styles.weeks}>
        {weekSections(weeks, current).map((section) =>
          section.group === null ? (
            section.weeks.map(weekItem)
          ) : (
            <li key={section.group}>
              <WeekGroup
                weeks={section.weeks}
                rulesBroken={section.weeks.reduce((n, w) => n + exceptionsFor(version, w.week.start_date).length, 0)}
                shared={shared}
                named={section.weeks.some((w) => named.has(w.week.start_date))}
              >
                {section.weeks.map(weekItem)}
              </WeekGroup>
            </li>
          ),
        )}
      </ol>
      <Legend weeks={weeks} shared={shared} />
    </Card>
  )
}

/** What every week's sessions and days are drawn from. */
interface Shared {
  /** From `sessionStates`: each session done, missed, judged or still to come. */
  states: Map<string, SessionState>
  /** From `countedBySession`: the runs each session counts, wherever their day. */
  counted: Map<string, ActivitySummary[]>
  /** The ids of every run in `counted`, which `chipRuns` leaves out of their own day. */
  countedIds: Set<string>
  changed: Set<string>
  todayDay: number
  onOpenSession: (id: string) => void
  /** The plan's basis for the sessions' mini profiles, so every session shares one scale. */
  profile: SessionProfileOptions
  /** From `nextSessionId`: the session to run next. */
  next: string | null
}

/**
 * The runs each session counts (`countedRuns`), by session id, taken from
 * every loaded run rather than its day's: a session done a day early or
 * late, or one Claude judged moved, counts a run filed under another day.
 */
function countedBySession(
  version: PlanVersion,
  states: Map<string, SessionState>,
  runsByDay: Map<number, ActivitySummary[]>,
): Map<string, ActivitySummary[]> {
  const runs = [...runsByDay.values()].flat()
  return new Map(version.weeks.flatMap((w) => w.sessions).map((s) => [s.id, countedRuns(states.get(s.id), runs)]))
}

/**
 * The next session to run: the first one on or after today, rest days
 * aside, that Claude has not judged and no run has done yet. Its block says
 * `Next`, so the calendar says where in the plan today stands.
 */
function nextSessionId(weeks: CalendarWeek[], states: Map<string, SessionState>, todayDay: number): string | null {
  for (const w of weeks) {
    for (const d of w.days) {
      if (d.day < todayDay) continue
      const session = d.sessions.find((s) => {
        const state = states.get(s.id)
        return counts(s) && state?.state !== 'judged' && !isDone(state)
      })
      if (session !== undefined) return session.id
    }
  }
  return null
}

/**
 * The runs on a day that no session counts, drawn as chips on it. A run a
 * session counts is drawn inside that session's block instead, also when
 * the session is on the day before or after the run's.
 */
function chipRuns(day: CalendarDay, countedIds: Set<string>): ActivitySummary[] {
  return day.runs.filter((r) => !countedIds.has(r.activity_id))
}

/** A day with no session, no run and no other activity of its own to draw. */
function isEmptyDay(day: CalendarDay, countedIds: Set<string>): boolean {
  return day.sessions.length === 0 && chipRuns(day, countedIds).length === 0 && day.others.length === 0
}

function holdsSession(week: CalendarWeek, id: string): boolean {
  return week.days.some((d) => d.sessions.some((s) => s.id === id))
}

/** `Tue`, from a day number; day 0, 1 January 1970, was a Thursday. */
function weekdayShort(day: number): string {
  return WEEKDAYS[(((day + 3) % 7) + 7) % 7] ?? ''
}

/**
 * `16-22 Nov`, or `30 Nov - 6 Dec` across a month's end: a week's span, as
 * Runna heads a week, or the span through the week that starts on `lastStartDate`.
 */
function weekRange(startDate: string, lastStartDate = startDate): string {
  const start = calendarDayOfDate(startDate)
  const [startDay = '', startMonth = ''] = dayMonthLabel(start).split(' ')
  const end = dayMonthLabel(calendarDayOfDate(lastStartDate) + 6)
  return end.endsWith(startMonth) ? `${startDay}-${end}` : `${dayMonthLabel(start)} - ${end}`
}

/** Weeks drawn on their own, or behind one row: those before this week, or between the next and the final one. */
interface WeekSection {
  group: 'before' | 'between' | null
  weeks: CalendarWeek[]
}

/**
 * The calendar's weeks in date order, with `current`, this week and the
 * next, and the final week in sight and the rest in groups. A group of one
 * week would take the row the week itself takes, so that week stands alone.
 * Once the plan is over there is no current week, and every week before the
 * final one is behind one row.
 */
function weekSections(weeks: CalendarWeek[], current: CalendarWeek[]): WeekSection[] {
  const last = weeks.length - 1
  const from = current[0] === undefined ? last : weeks.indexOf(current[0])
  const to = Math.min(from + current.length, last)
  const sections: WeekSection[] = [
    { group: 'before', weeks: weeks.slice(0, from) },
    { group: null, weeks: weeks.slice(from, to) },
    { group: 'between', weeks: weeks.slice(to, last) },
    { group: null, weeks: weeks.slice(last) },
  ]
  return sections.map((s) => (s.weeks.length > 1 ? s : { ...s, group: null }))
}

/**
 * Several folded weeks behind one row, `Weeks 3 to 18` and their dates: a
 * press shows the weeks' own rows, each still opening on its own. A closed
 * row counts the missed sessions, the sessions changed by the proposal and
 * the rules broken on purpose in its weeks. It opens when the URL names a
 * week in it or a session of one, and stays as the reader leaves it after.
 */
function WeekGroup({
  weeks,
  rulesBroken,
  shared,
  named,
  children,
}: {
  /** Two or more, in date order. */
  weeks: CalendarWeek[]
  rulesBroken: number
  shared: Shared
  named: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(named)
  const [wasNamed, setWasNamed] = useState(named)
  const bodyId = useId()
  if (named !== wasNamed) {
    setWasNamed(named)
    if (named) setOpen(true)
  }
  const first = weeks[0]
  const last = weeks.at(-1)
  if (first === undefined || last === undefined) return null
  const sessions = weeks.flatMap((w) => w.days.flatMap((d) => d.sessions))
  const missed = sessions.filter((s) => isMissed(shared.states.get(s.id))).length
  const changed = sessions.filter((s) => shared.changed.has(s.id)).length
  const words = [
    changed > 0 ? `${String(changed)} ${CHANGED.toLowerCase()}` : null,
    rulesBroken > 0 ? `${String(rulesBroken)} ${rulesBroken === 1 ? 'rule' : 'rules'} broken on purpose` : null,
  ].filter((w) => w !== null)
  return (
    <div className={`${styles.week} ${styles.group}`}>
      <div className={styles.row}>
        <h3 className={styles.heading}>
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => {
              setOpen(!open)
            }}
          >
            <span className={styles.weekNumber}>
              Weeks {first.number} to {last.number}
            </span>{' '}
            <span className={styles.range}>{weekRange(first.week.start_date, last.week.start_date)}</span>
          </button>
        </h3>
        {/* On the dates' line, which is there without it, so nothing moves when the runs arrive. */}
        {!open && missed > 0 && <p className={styles.distance}>{missed} missed</p>}
        {!open && words.length > 0 && <p className={styles.peek}>{words.join(', ')}</p>}
      </div>
      <div id={bodyId} className={styles.body} hidden={!open}>
        <ol className={styles.grouped}>{children}</ol>
      </div>
    </div>
  )
}

interface WeekProps {
  week: CalendarWeek
  /**
   * From `weeklyDistance`: the distance run in the week, null for a week not
   * begun, and while the runs are loading or failed, since a week whose runs
   * have not arrived would read as nothing run.
   */
  runM: number | null
  /** The training rules that shape the week, by id; empty for a plan written before the rules. */
  rules: readonly string[]
  /** The rules the week breaks on purpose, never folded. */
  exceptions: readonly RuleException[]
  shared: Shared
}

/**
 * This week or the next: its head and its days, always open. Why it looks
 * as it does is behind the mark at the head's end.
 */
function OpenWeek({ week, runM, rules, exceptions, shared }: WeekProps) {
  return (
    <>
      <div className={styles.row}>
        <h3 className={styles.heading}>
          <WeekName week={week} runM={runM} todayDay={shared.todayDay} />
        </h3>
        <WeekDistance week={week} runM={runM} />
      </div>
      {rules.length > 0 && (
        <div className={styles.corner}>
          <About name={whyWeek(week)}>
            <RuleReasons ids={rules} />
          </About>
        </div>
      )}
      {exceptions.length > 0 && <RuleExceptions exceptions={exceptions} />}
      {week.days.length === 0 && <p className={styles.focus}>{week.week.focus}</p>}
      <WeekContents week={week} shared={shared} />
    </>
  )
}

/**
 * Any other week, past or later: one row that opens. The heading's button
 * covers the row. A week the URL names, or whose session it names, opens
 * when it is named and stays as the reader leaves it after.
 */
function FoldedWeek({
  week,
  runM,
  rules,
  exceptions,
  shared,
  named,
  onToggle,
}: WeekProps & { named: boolean; onToggle: (open: boolean) => void }) {
  const [open, setOpen] = useState(named)
  const [wasNamed, setWasNamed] = useState(named)
  const bodyId = useId()
  if (named !== wasNamed) {
    setWasNamed(named)
    if (named) setOpen(true)
  }
  const outline = week.days.length === 0
  // An outline week holds nothing more unless it was run in or rules shape it.
  const opens = !outline || rules.length > 0 || outlineActivities(week, shared).length > 0
  return (
    <>
      <div className={styles.row}>
        <h3 className={styles.heading}>
          {opens ? (
            <button
              type="button"
              className={styles.toggle}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => {
                setOpen(!open)
                onToggle(!open)
              }}
            >
              <WeekName week={week} runM={runM} todayDay={shared.todayDay} />
            </button>
          ) : (
            <WeekName week={week} runM={runM} todayDay={shared.todayDay} />
          )}
        </h3>
        <WeekDistance week={week} runM={runM} />
        {outline ? (
          <p className={styles.peek}>{week.week.focus}</p>
        ) : (
          <SessionTitles week={week} shared={shared} hidden={open} />
        )}
      </div>
      {exceptions.length > 0 && <RuleExceptions exceptions={exceptions} />}
      {opens && (
        <div id={bodyId} className={styles.body} hidden={!open}>
          <WeekContents week={week} shared={shared} />
          {rules.length > 0 && (
            <div className={styles.why}>
              {/* An outline week opened by hand has little but its rules to show, so they stand in the open. */}
              {outline ? (
                <>
                  <p className={styles.whyName}>{whyWeek(week)}</p>
                  <RuleReasons ids={rules} />
                </>
              ) : (
                <About name={whyWeek(week)} beside={<span className={styles.whyName}>{whyWeek(week)}</span>}>
                  <RuleReasons ids={rules} />
                </About>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}

/**
 * `Week 3`, its phase in a pill and its dates, which name the week. The
 * dates keep the room of the distance that ends their line, so the two wrap
 * under the name together; a week begun keeps it before its runs are in.
 */
function WeekName({ week, runM, todayDay }: { week: CalendarWeek; runM: number | null; todayDay: number }) {
  const planned = weekDistance(week.week)
  const begun = calendarDayOfDate(week.week.start_date) <= todayDay
  return (
    <>
      <span className={styles.weekNumber}>Week {week.number}</span>{' '}
      <span className={styles.phase}>{phaseLabel(week.week.phase)}</span>{' '}
      <span className={styles.range} data-room={runOfPlanned(runM ?? (begun ? planned : null), planned) ?? NO_VALUE}>
        {weekRange(week.week.start_date)}
      </span>
    </>
  )
}

/** The week's planned distance, and once it has begun the distance run against it, `8.4 of 30.0 km`. */
function WeekDistance({ week, runM }: { week: CalendarWeek; runM: number | null }) {
  return (
    <p className={styles.distance}>
      <span className={styles.hidden}>Distance</span> {runOfPlanned(runM, weekDistance(week.week)) ?? NO_VALUE}
    </p>
  )
}

/** The name of what explains a week: the training rules that shape it. */
function whyWeek(week: CalendarWeek): string {
  return `Why week ${String(week.number)} looks like this`
}

/**
 * A folded week's sessions: each its kind's colour and its title, with a
 * word for one that did not go as planned, so nothing out of the ordinary
 * waits behind the fold. A rest day is listed only when it has such a word. Left out while the week is open and
 * on paper, where the blocks say the same.
 */
function SessionTitles({ week, shared, hidden }: { week: CalendarWeek; shared: Shared; hidden: boolean }) {
  const sessions = week.days
    .flatMap((d) => d.sessions)
    .map((session) => ({ session, words: foldedWords(session, shared) }))
    .filter(({ session, words }) => counts(session) || words.length > 0)
  return (
    <ul className={`${styles.peek} ${styles.titles}`} hidden={hidden}>
      {sessions.map(({ session, words }) => (
        <li key={session.id}>
          <span aria-hidden="true" className={`${kindSlotClass(session.kind)} ${styles.titleMark}`} />
          {session.title}
          {words.length > 0 && <strong className={styles.titleWord}> {words.join(', ')}</strong>}
        </li>
      ))}
    </ul>
  )
}

/** What a folded week says of a session beyond its title: `missed`, `run on 23 Nov`, `changed in this proposal`. */
function foldedWords(session: Session, { states, counted, changed }: Shared): string[] {
  const state = states.get(session.id)
  const words: string[] = []
  if (isMissed(state)) words.push('missed')
  else if (state?.state === 'judged' && state.outcome.verdict !== 'done') words.push(state.outcome.verdict)
  else {
    const day = otherDay(session, counted.get(session.id) ?? [])
    if (day !== null) words.push(`run on ${dayMonthLabel(day)}`)
  }
  if (changed.has(session.id)) words.push(CHANGED.toLowerCase())
  return words
}

/** A session to run: anything but a rest day. */
function counts(session: Session): boolean {
  return session.kind !== 'rest'
}

/**
 * What an outline week has had done in it: the runs no session counts and
 * the other sports, which a plan left unrevised past the week's start would
 * otherwise hide.
 */
function outlineActivities(week: CalendarWeek, { countedIds }: Shared): ReactNode[] {
  return [
    ...week.outlineRuns
      .filter((r) => !countedIds.has(r.activity_id))
      .map((r) => <RunLink key={r.activity_id} run={r} />),
    ...week.outlineOthers.map((a) => <OtherLink key={a.activity_id} activity={a} />),
  ]
}

/** An open week's days with something on them, or what an outline week has had done in it. */
function WeekContents({ week, shared }: { week: CalendarWeek; shared: Shared }) {
  if (week.days.length === 0) {
    const done = outlineActivities(week, shared)
    return done.length === 0 ? null : <div className={styles.outlineDone}>{done}</div>
  }
  return (
    <ol className={styles.days}>
      {week.days
        .filter((d) => !isEmptyDay(d, shared.countedIds))
        .map((d) => {
          const isToday = d.day === shared.todayDay
          return (
            <li
              key={d.day}
              className={isToday ? `${styles.day} ${styles.today}` : styles.day}
              aria-current={isToday ? 'date' : undefined}
            >
              <time dateTime={isoDateOfDay(d.day)} className={styles.date}>
                {/* The disc alone would say today by shape only; the word says it outright. */}
                <span aria-hidden="true" className={styles.weekday}>
                  {isToday ? 'Today' : weekdayShort(d.day)}
                </span>
                <span aria-hidden="true" className={styles.dateDigits}>
                  {dayOfMonthLabel(d.day)}
                </span>
                <span className={styles.hidden}>{weekdayDayMonthNear(d.day, shared.todayDay)}</span>
              </time>
              <div className={styles.dayBody}>
                {d.sessions.map((s) => (
                  <SessionBlock key={s.id} session={s} day={d.day} shared={shared} />
                ))}
                {chipRuns(d, shared.countedIds).map((r) => (
                  <RunLink key={r.activity_id} run={r} />
                ))}
                {d.others.map((a) => (
                  <OtherLink key={a.activity_id} activity={a} />
                ))}
              </div>
            </li>
          )
        })}
    </ol>
  )
}

/**
 * A planned session as Runna's workout block: tinted in its kind, with the
 * kind's bar down its side, its title bold, and under it its distance and
 * pace beside its workout profile as a sparkline, or over it where the two
 * do not fit on a line. A session the proposal changes has a dashed
 * outline, which reads without colour, and says so to a screen reader.
 *
 * A done session is filled in its kind's deep colour rather than tinted, with
 * the run it counts where its target stood, `Run 12.3 km · 1:13:44`, so the
 * block keeps its height when the runs arrive, and a tick, or Claude's
 * verdict's glyph once judged; a missed one loses its fill, its edge dashed
 * and its title struck, and says `Missed`. The session to run next says
 * `Next`. Each state is also said in words, so none rests on the fill alone.
 *
 * The whole block is a native button that opens the session's detail, so
 * Enter and Space open it as a click does and a screen reader's name for
 * it starts with the day and the title. `data-session-id` is how the
 * detail gives focus back to it on closing.
 *
 * A verdict says its word only when it is not `done`: the tick and the
 * run's figures already say a done session. Claude's note is the verdict's
 * tooltip; the session's detail, which the block opens, holds it whole.
 */
function SessionBlock({ session, day, shared }: { session: Session; day: number; shared: Shared }) {
  const state = shared.states.get(session.id)
  const runs = shared.counted.get(session.id) ?? []
  const changed = shared.changed.has(session.id)
  const verdict = state?.state === 'judged' ? state.outcome : null
  const done = isDone(state)
  const missed = isMissed(state)
  const text = runs.length > 0 ? ranSummary(session, runs) : blockTarget(session)
  const classes = [
    styles.session,
    kindSlotClass(session.kind),
    KIND_MARK.bar,
    done ? styles.done : KIND_MARK.tint,
    missed ? styles.missed : null,
    changed ? styles.changed : null,
  ]
  return (
    <button
      type="button"
      className={classes.filter((c) => c !== null && c !== '').join(' ')}
      data-session-id={session.id}
      title={verdict === null || verdict.note === '' ? undefined : verdict.note}
      onClick={() => shared.onOpenSession(session.id)}
    >
      {/* The spaces between the parts are text nodes, which the flex
          layout ignores and a screen reader's name for the button keeps. */}
      <span className={styles.titleLine}>
        <span className={styles.hidden}>
          {weekdayDayMonthNear(day, shared.todayDay)}, {sessionKindLabel(session.kind)}:
        </span>{' '}
        <span className={styles.title}>{session.title}</span>{' '}
        <SessionMark verdict={stateVerdict(state)} next={session.id === shared.next} glyphClass={styles.glyph} />
      </span>{' '}
      <span className={styles.detail}>
        {text !== null && <span className={runs.length > 0 ? styles.ran : styles.target}>{text}</span>}{' '}
        <span className={styles.profile}>
          <SessionProfile session={session} size="mini" {...shared.profile} />
        </span>
      </span>
      {changed && <span className={styles.hidden}> {CHANGED}</span>}
    </button>
  )
}

/**
 * What a block says under its title, as Runna puts a distance on every
 * workout: the session's planned distance, then the pace of its first work
 * step that has one, `10 km · 4:15-4:20`. A session with no planned
 * distance says what `sessionTarget` picks.
 */
function blockTarget(session: Session): string | null {
  const plannedM = sessionDistance(session)
  if (plannedM === null) return sessionTarget(session)
  const planned = stepAmount(1, plannedM, null)
  const speed = session.steps.find((s) => s.role === 'work' && (s.speed ?? null) !== null)?.speed ?? null
  return speed === null ? planned : `${planned} · ${paceRange(speed)}`
}

/**
 * What a done block says of the run it counts: `Run 12.3 km · 1:13:44`,
 * with its day for a run on the day before or after, `Run 12 Feb 9.4 km ·
 * 56:40`, or for several runs on the day their count and summed distance.
 * The time is `session_time_s`, as in the session's dialog.
 */
function ranSummary(session: Session, runs: ActivitySummary[]): string {
  const [run] = runs
  if (runs.length === 1 && run !== undefined) {
    const time = run.session_time_s
    const day = otherDay(session, runs)
    const on = day === null ? '' : ` ${dayMonthLabel(day)}`
    return `Run${on} ${distance(run.distance_m, 1)}${time === null ? '' : ` · ${duration(time)}`}`
  }
  const total = runs.reduce((sum, r) => sum + (r.distance_m ?? 0), 0)
  return `${String(runs.length)} runs · ${distance(total, 1)}`
}

/** The day of the one run a session counts when it is not the session's own, else null. */
function otherDay(session: Session, runs: ActivitySummary[]): number | null {
  const [run] = runs
  if (runs.length !== 1 || run === undefined) return null
  const day = localCalendarDay(run.start_time_utc, run.utc_offset_s)
  return day === calendarDayOfDate(session.date) ? null : day
}

function RunLink({ run }: { run: ActivitySummary }) {
  return (
    <Link to="/activities/$activityId" params={{ activityId: run.activity_id }} className={styles.run}>
      <span className={styles.runWord}>Run</span> {distance(run.distance_m, 1)}
    </Link>
  )
}

/**
 * An activity of another sport, the gym, a ride or tennis: a card smaller
 * than a run's chip, tinted in its kind with a thin bar of it down its
 * side, its name over its figures, `Indoor cycling` over `45:00 · 128
 * bpm` (`otherSportName`, `otherSportFigures`).
 */
function OtherLink({ activity }: { activity: ActivitySummary }) {
  const figures = otherSportFigures(activity)
  const classes = [styles.other, otherSlotClass(otherSportKind(activity)), KIND_MARK.bar, KIND_MARK.tint]
  return (
    <Link
      to="/activities/$activityId"
      params={{ activityId: activity.activity_id }}
      className={classes.filter((c) => c !== '').join(' ')}
    >
      <span className={styles.otherName}>{otherSportName(activity)}</span>
      {figures.length > 0 && <> <span className={styles.otherFigures}>{figures.join(' · ')}</span></>}
    </Link>
  )
}

/**
 * What the colours, the fills, the glyphs and the dashed outlines mean,
 * each only when the calendar draws one.
 */
function Legend({ weeks, shared }: { weeks: CalendarWeek[]; shared: Shared }) {
  const sessions = weeks.flatMap((w) => w.days.flatMap((d) => d.sessions))
  const slots = new Set(sessions.map((s) => kindSlotClass(s.kind)))
  const otherKinds = new Set(
    weeks.flatMap((w) => [...w.outlineOthers, ...w.days.flatMap((d) => d.others)]).map(otherSportKind),
  )
  const states = sessions.map((s) => shared.states.get(s.id))
  const verdicts = new Set(states.flatMap((s) => (s?.state === 'judged' ? [s.outcome.verdict] : [])))
  const swatch = (key: string, className: string, label: string) => (
    <li key={key} className={styles.legendItem}>
      <span aria-hidden="true" className={className} />
      {label}
    </li>
  )
  const glyph = (verdict: Outcome['verdict']) => (
    <li key={verdict} className={styles.legendItem}>
      <VerdictGlyph verdict={verdict} className={styles.glyph} />
      {outcomeLabel(verdict)}
    </li>
  )
  return (
    <ul className={styles.legend} aria-label="Key">
      {SLOT_KEY.filter(({ slot }) => slots.has(slot)).map(({ slot, label }) =>
        swatch(label, `${KIND_MARK.swatch} ${slot} ${styles.swatch}`, label),
      )}
      {OTHER_SLOT_KEY.filter(({ kind }) => otherKinds.has(kind)).map(({ kind, label }) =>
        swatch(kind, `${KIND_MARK.swatch} ${otherSlotClass(kind)} ${styles.swatch}`, label),
      )}
      {states.some(isDone) && swatch('filled', `${kindSlotClass('easy')} ${styles.swatchDone}`, 'Filled: run')}
      {states.some((s) => s?.state === 'ran' || (s?.state === 'judged' && s.outcome.verdict === 'done')) && glyph('done')}
      {states.some(isMissed) && swatch('missed', `${kindSlotClass('easy')} ${styles.swatchMissed}`, 'Missed')}
      {(['partial', 'moved', 'replaced'] as const).filter((v) => verdicts.has(v)).map(glyph)}
      {sessions.some((s) => shared.changed.has(s.id)) && swatch('changed', styles.swatchChanged ?? '', CHANGED)}
      {sessions.some((s) => s.steps.some((step) => step.role === 'work' && step.speed != null)) && (
        <li className={styles.legendNote}>Paces per kilometre</li>
      )}
    </ul>
  )
}
