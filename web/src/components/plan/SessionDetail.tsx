import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { effortsByRun } from '../../api/efforts'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import type { components } from '../../api/schema'
import { WritesContext } from '../../api/writes'
import {
  calendarDayOfDate,
  calendarDayOfLocalDate,
  distance,
  formatLocalShort,
  heartRateRange,
  localCalendarDay,
  localTimeLabel,
  NO_VALUE,
  outcomeLabel,
  phaseLabel,
  sessionKindLabel,
  speedRangeAsKmh,
  speedRangeAsPace,
  stepAmount,
  stepLengthMeasure,
  stepRoleLabel,
  weekdayDayMonthNear,
} from '../../format'
import { SessionProfile } from '../../charts/SessionProfile'
import { EffortPicker } from '../EffortPicker'
import { AboutHeading, Marked } from '../About'
import { useAbout } from '../useAbout'
import { EFFORT_ABOUT, EFFORT_ABOUT_NAME } from '../RunEffort'
import { LanePrompt } from '../TrackLanes'
import { isHard, stepSpeed } from '../../charts/sessionProfileMath'
import { Stat, StatGroup } from '../Stat'
import { Card, CardSurface } from '../Card'
import { CEILING_PACE_ABOUT_NAME, CeilingPaceAbout } from './CeilingPaceAbout'
import { ceilingPace, ceilingPaceText, sessionCeilingPace } from './ceilingPace'
import type { CeilingPace, CeilingPaceSource } from './ceilingPace'
import { PlanProse } from './PlanProse'
import { RuleExceptions, RuleReasons } from './RuleReasons'
import { explainedRules } from './planRules'
import type { RuleException } from './planRules'
import { sessionDistance } from './planDistance'
import { countedRuns, isDone, isMissed } from './planMath'
import { PlanVsActual } from './PlanVsActual'
import { StopRule } from './StopRule'
import type { ActivitySummary, Outcome, Session, SessionEntry, SessionState, WeekEntry } from './planMath'
import { ceilingShare } from './planLoadMath'
import type { RunLoad } from './planLoadMath'
import { weekRangeLabel, weekSummary } from './weekText'
import { WeekLoad } from './WeekLoad'
import type { WeekLoadProps } from './WeekLoad'
import { KIND_MARK, VERDICT_GLYPH, kindSlotClass } from './sessionMarks'
import styles from './SessionDetail.module.css'

type Step = components['schemas']['Step']

export interface SessionDetailProps {
  /** The session and the phase of the week that lists it. */
  entry: SessionEntry
  /** Claude's verdict on the session, once it has passed and been judged. */
  outcome: Outcome | null
  /**
   * From `sessionStates`: whether the session is done or missed, which the
   * head states under the kind. Null or left out, it states neither, as on
   * paper.
   */
  state?: SessionState | null
  /** Whether the session is done, so that no pace is estimated for it. From `state` unless given, as on paper. */
  done?: boolean
  /** From `runsByLocalDay`: the runs done on the session's day, and the matched runs' dates. */
  runsByDay: Map<number, ActivitySummary[]>
  today: Date
  /** The version's zone boundaries in bpm, to label a heart rate target with its zone. */
  zoneBoundaries?: readonly number[] | null
  /** What each heart rate ceiling is likely to be run at, for a session still to come. */
  ceilingPaces: CeilingPaceSource
  /** The loaded runs' heart rate histograms, for a matched run's share under the ceiling. */
  runLoads?: RunLoad[]
  /**
   * The title's heading level: 2 where the detail is a dialog of its own,
   * 3 under a section's heading. Its own sub-headings are one below it.
   */
  headingLevel?: 2 | 3
  /** The title's id, for a dialog to be labelled by it. */
  titleId?: string
  /**
   * Whether the body sits on cards of its own, as in the dialog, whose
   * ground is the page's: the head and the profile on one, the steps and
   * the description on one each. Inside a card, as the print appendices
   * are, the parts are divided by whitespace instead, since
   * a card never holds another.
   */
  framed?: boolean
  /**
   * How the run went against the plan, set after the workout card: the
   * dialog's `PlanVsActual` for a done session. None elsewhere.
   */
  actual?: ReactNode
  /**
   * How hard the session's runs felt, set after how the run went: the
   * dialog's `SessionEffort` for a done session. None elsewhere.
   */
  effort?: ReactNode
  /**
   * The training rules the session follows, by id, behind a mark by the
   * title. None in the print appendices, where the calendar's weeks carry
   * the rules.
   */
  rules?: readonly string[]
  /** The rules it breaks on purpose, in the open at the end of the workout card. */
  exceptions?: readonly RuleException[]
}

/**
 * One planned session written out in full: the day, the kind in its
 * calendar colour, the title, the planned distance and duration and the
 * week's phase as a row of stats, the workout profile, the steps in
 * order, each with its pace, treadmill speed and heart rate, Claude's
 * description set out as the blocks it is written in, in two columns once
 * the width holds them, and once it has
 * passed, Claude's verdict with the runs it matched, the run that did it
 * a day early or late, and every other run done that day.
 *
 * One body for the calendar's detail dialog and the print appendices, so
 * they never say a session differently. It lays
 * itself out by its own width, a container query, so the same body sets
 * its stats under the title on a phone and beside it in a desktop's card
 * or sheet.
 */
export function SessionDetail({
  entry,
  outcome,
  state = null,
  done = isDone(state ?? undefined),
  runsByDay,
  today,
  zoneBoundaries = null,
  ceilingPaces,
  runLoads = [],
  headingLevel = 3,
  titleId,
  framed = false,
  actual = null,
  effort = null,
  rules = [],
  exceptions = [],
}: SessionDetailProps) {
  const { session, phase } = entry
  const Title = headingLevel === 2 ? 'h2' : 'h3'
  const Sub = headingLevel === 2 ? 'h3' : 'h4'
  const todayDay = calendarDayOfLocalDate(today)
  const day = calendarDayOfDate(session.date)
  const plannedDistance = stepLengthMeasure(sessionDistance(session), null)
  const plannedDuration = stepLengthMeasure(null, session.planned_duration_s ?? null)
  const hasDistance = plannedDistance.value !== NO_VALUE
  const hasDuration = plannedDuration.value !== NO_VALUE
  // "Planned" said once for the row, under it, rather than under each figure.
  const planned = plannedFiguresNote(hasDistance, hasDuration)
  const matchedIds = outcome?.activity_ids ?? []
  const ceiling = sessionCeiling(session)
  const shares =
    ceiling === null || (session.kind !== 'easy' && session.kind !== 'long')
      ? []
      : matchedIds.flatMap((id) => {
          const load = runLoads.find((r) => r.activity_id === id)
          const share = load === undefined ? null : ceilingShare(load, ceiling)
          return share === null ? [] : [share]
        })
  const runsThatDay = (runsByDay.get(day) ?? []).filter((r) => !matchedIds.includes(r.activity_id))
  const movedRun =
    state?.state === 'ran'
      ? state.runs.find((r) => localCalendarDay(r.start_time_utc, r.utc_offset_s) !== day)
      : undefined
  const kind = kindSlotClass(session.kind)
  const hasSteps = session.steps.length > 0
  const hasDescription = session.description.trim() !== ''

  // Only while it can still help: a run done has its own pace.
  const estimates = day >= todayDay && !done ? { source: ceilingPaces, todayDay } : null
  const estimate = estimates === null ? null : sessionCeilingPace(session, estimates.source, todayDay)

  const steps = hasSteps && (
    <Part framed={framed} className={styles.stepsPart}>
      <StepTable
        session={session}
        easyMps={entry.profile?.easyMps ?? null}
        zoneBoundaries={zoneBoundaries}
        heading={<Sub className={styles.sub}>Steps</Sub>}
        estimates={estimates}
        // On paper, where each session has its own steps, the figure's `about` is enough.
        aboutPace={framed && estimate !== null ? <CeilingPaceAbout estimate={estimate} source={ceilingPaces} /> : null}
      />
    </Part>
  )
  const description = hasDescription && (
    <Part framed={framed} className={styles.notesPart}>
      <Sub className={styles.sub}>Description</Sub>
      <PlanProse text={session.description} variant="notes" />
    </Part>
  )

  const head = (
    <div className={styles.head}>
      <div className={`${styles.hero} ${kind} ${KIND_MARK.bar}`}>
        <p className={styles.when}>
          {day === todayDay && 'Today · '}
          {weekdayDayMonthNear(day, todayDay)}
        </p>
        <AboutHeading
          level={Title}
          id={titleId}
          className={styles.title}
          name="Why this session"
          text={rules.length === 0 ? null : <RuleReasons ids={rules} />}
        >
          {session.title}
        </AboutHeading>
        <p className={styles.kindLine}>
          <span className={`${styles.tag} ${KIND_MARK.tint}`}>{sessionKindLabel(session.kind)}</span>
          {state !== null && <StateTag state={state} day={day} todayDay={todayDay} />}
        </p>
      </div>
      <div className={styles.statBlock}>
        <StatGroup size="lg" layout="columns">
          {hasDistance && <Stat label="Distance" value={plannedDistance} />}
          {hasDuration && <Stat label="Time" value={plannedDuration} />}
          <Stat label="Phase" value={phaseLabel(phase)} />
        </StatGroup>
        {planned !== null && <p className={styles.statNote}>{planned}</p>}
      </div>
      <StopRule rule={session.stop_rule} className={styles.stopRule} />
    </div>
  )
  const profile = (
    <div className={styles.profilePart}>
      <SessionProfile session={session} size="full" {...entry.profile} zoneBoundaries={zoneBoundaries} />
    </div>
  )

  return (
    <div className={`${styles.detail} ${framed ? styles.framed : styles.inline}`}>
      {framed ? (
        // The dialog's first card is the workout card, the head and the
        // profile on one surface, as the next session's card holds them.
        <CardSurface className={styles.workout}>
          {head}
          {profile}
          {exceptions.length > 0 && <RuleExceptions exceptions={exceptions} />}
        </CardSurface>
      ) : (
        // One block on paper too, so a page never parts the head from its profile.
        <div className={styles.workout}>
          {head}
          {profile}
        </div>
      )}
      {actual !== null && (
        <Part framed={framed} className={styles.actualPart}>
          {actual}
        </Part>
      )}
      {effort !== null && (
        <Part framed={framed}>
          <AboutHeading level={Sub} className={styles.sub} name={EFFORT_ABOUT_NAME} text={EFFORT_ABOUT}>
            How it felt
          </AboutHeading>
          {effort}
        </Part>
      )}
      {steps}
      {description}
      {outcome !== null && (
        <Part framed={framed} className={styles.block}>
          <Sub className={styles.sub}>Claude&apos;s verdict</Sub>
          <p className={styles.verdict}>
            <span aria-hidden="true" className={styles.glyph}>
              {VERDICT_GLYPH[outcome.verdict]}
            </span>{' '}
            {outcomeLabel(outcome.verdict)}
          </p>
          {outcome.note !== '' && <p className={styles.note}>{outcome.note}</p>}
          {shares.map((share, i) => (
            <p key={i} className={styles.note}>
              {`${String(Math.round(share * 100))}% of the run at or under ${String(Math.round(ceiling ?? 0))} bpm`}
            </p>
          ))}
          {matchedIds.length > 0 && (
            <ul className={styles.runs}>
              {matchedIds.map((id) => (
                <li key={id}>
                  <MatchedRun id={id} runsByDay={runsByDay} />
                </li>
              ))}
            </ul>
          )}
        </Part>
      )}
      {movedRun !== undefined && (
        <Part framed={framed} className={styles.block}>
          <Sub className={styles.sub}>
            Run on {weekdayDayMonthNear(localCalendarDay(movedRun.start_time_utc, movedRun.utc_offset_s), todayDay)}
          </Sub>
          <ul className={styles.runs}>
            <li>
              <DayRunLink run={movedRun} />
            </li>
          </ul>
        </Part>
      )}
      {runsThatDay.length > 0 && (
        <Part framed={framed} className={styles.block}>
          <Sub className={styles.sub}>{matchedIds.length > 0 ? 'Other runs on this day' : 'Runs on this day'}</Sub>
          <ul className={styles.runs}>
            {runsThatDay.map((r) => (
              <li key={r.activity_id}>
                <DayRunLink run={r} />
              </li>
            ))}
          </ul>
        </Part>
      )}
    </div>
  )
}

/** A run under a heading that names its day: its local time and distance, linking to it. */
function DayRunLink({ run }: { run: ActivitySummary }) {
  return (
    <Link to="/activities/$activityId" params={{ activityId: run.activity_id }} className={styles.run}>
      {localTimeLabel(run.start_time_utc, run.utc_offset_s)} · {distance(run.distance_m, 1)}
    </Link>
  )
}

/** ` on Friday 12 February` for a run on another day than the session's, else nothing. */
function runDayLabel(run: ActivitySummary, day: number, todayDay: number): string {
  const runDay = localCalendarDay(run.start_time_utc, run.utc_offset_s)
  return runDay === day ? '' : ` on ${weekdayDayMonthNear(runDay, todayDay)}`
}

/**
 * Whether the session is done or missed, beside its kind in the head: a
 * done one in its kind's deep colour, `✓ Done · Run at 18:46, 12.3 km` before
 * Claude has judged it, `✓ Done · Run on Friday 12 February at
 * 18:30, 9.4 km` when the run was a day early or late, Claude's verdict's glyph and word once it has; a
 * missed one outlined, `Missed · No run on this day`. Nothing for a
 * session still to come.
 */
function StateTag({ state, day, todayDay }: { state: SessionState; day: number; todayDay: number }) {
  if (isDone(state)) {
    const verdict = state.state === 'judged' ? state.outcome.verdict : 'done'
    const run = state.state === 'ran' && state.runs.length === 1 ? state.runs[0] : undefined
    const runs = state.state === 'ran' ? state.runs.length : 0
    const detail =
      run !== undefined
        ? ` · Run${runDayLabel(run, day, todayDay)} at ${localTimeLabel(run.start_time_utc, run.utc_offset_s)}, ${distance(run.distance_m, 1)}`
        : runs > 1
          ? ` · ${String(runs)} runs on this day`
          : ''
    return (
      <span className={`${styles.stateTag} ${styles.stateDone}`}>
        <span aria-hidden="true">{VERDICT_GLYPH[verdict]}</span> {outcomeLabel(verdict)}
        {detail}
      </span>
    )
  }
  if (isMissed(state)) {
    return (
      <span className={`${styles.stateTag} ${styles.stateMissed}`}>
        <span aria-hidden="true">{VERDICT_GLYPH.missed}</span> Missed
        {state.state === 'missed' ? ' · No run on this day' : ''}
      </span>
    )
  }
  return null
}

/** The line under the stat row that says which of its figures are the plan's, or null for none. */
function plannedFiguresNote(hasDistance: boolean, hasDuration: boolean): string | null {
  if (hasDistance && hasDuration) return 'Planned distance and time'
  if (hasDistance) return 'Planned distance'
  if (hasDuration) return 'Planned time'
  return null
}

/** A part of the body: a card of its own in the dialog, a divided block inside a card. */
function Part({ framed, className, children }: { framed: boolean; className?: string; children: ReactNode }) {
  const name = className === undefined ? styles.part : `${styles.part} ${className}`
  return framed ? <CardSurface className={name}>{children}</CardSurface> : <div className={name}>{children}</div>
}

/** The ceiling the session writes: its highest heart rate step with no floor, or null. */
function sessionCeiling(session: Session): number | null {
  const ceilings = session.steps.flatMap((st) =>
    st.heart_rate != null && st.heart_rate.low_bpm == null ? [st.heart_rate.high_bpm] : [],
  )
  return ceilings.length === 0 ? null : Math.max(...ceilings)
}

/**
 * The three targets a step can set, in column order, each with the unit
 * its column header names on a phone, where the cells drop it.
 */
const TARGET_COLUMNS = [
  { name: 'Pace', unit: '/km' },
  { name: 'Treadmill', unit: 'km/h' },
  { name: 'Heart rate', unit: 'bpm' },
] as const

export interface StepTableProps {
  session: Session
  /** The athlete's easy speed, from the session's profile, which tells hard steps from easy ones. */
  easyMps: number | null
  zoneBoundaries?: readonly number[] | null
  /** What a step run by a heart rate ceiling alone reads its pace from; null for a session with nothing left to run. */
  estimates?: { source: CeilingPaceSource; todayDay: number } | null
  /** What the pace of a step under a heart rate ceiling is, behind a mark by the column's name; null for no mark. */
  aboutPace?: ReactNode
  /** The table's own heading, in its name column; none where a card's title names it. */
  heading?: ReactNode
}

/**
 * A session's steps as one table: a heading row naming the pace, treadmill
 * and heart rate columns once, then a row per step. Its own container, so
 * it lays itself out by its width inside `SessionDetail` and on the next
 * session's Steps card alike.
 */
export function StepTable({ session, easyMps, zoneBoundaries = null, estimates = null, aboutPace = null, heading }: StepTableProps) {
  const about = useAbout({ name: CEILING_PACE_ABOUT_NAME, text: aboutPace, side: 'over' })
  return (
    <div className={styles.table}>
      {/* The heading in the name column; the target columns' names stand
          beside it from 44rem, under it on a phone, said once for every
          row under them. On a phone the unit stands under the name, since
          the cells there drop it. */}
      <div className={styles.stepsHead}>
        {heading}
        {TARGET_COLUMNS.map(({ name, unit }) => (
          <div key={name} className={styles.columnName}>
            <Marked mark={name === 'Pace' ? about.mark : null}>
              <span aria-hidden="true">{name}</span>
            </Marked>
            <span aria-hidden="true" className={styles.columnUnit}>
              {' '}
              {unit}
            </span>
          </div>
        ))}
      </div>
      {about.text}
      <ol className={`${styles.steps} ${kindSlotClass(session.kind)}`} aria-label="Steps">
        {session.steps.map((step, i) => (
          <StepRow
            key={i}
            step={step}
            kind={session.kind}
            hard={isHard(step.role, stepSpeed(session, step, easyMps), easyMps)}
            boundaries={zoneBoundaries}
            estimate={estimates === null ? null : ceilingPace(session, step, estimates.source, estimates.todayDay)}
          />
        ))}
      </ol>
    </div>
  )
}

/** A step's targets, each named, in column order: the pace, the treadmill's km/h and the heart rate, null where unset. */
function stepTargets(
  step: Step,
  boundaries: readonly number[] | null,
  estimate: CeilingPace | null,
): { name: string; value: string | null }[] {
  const speed = step.speed ?? null
  const hr = step.heart_rate ?? null
  return [
    { name: 'Pace', value: speed === null ? ceilingPaceText(estimate) : speedRangeAsPace(speed.low_mps, speed.high_mps) },
    { name: 'Treadmill', value: speed === null ? null : speedRangeAsKmh(speed) },
    { name: 'Heart rate', value: hr === null ? null : heartRateRange(hr.low_bpm, hr.high_bpm, boundaries) },
  ]
}

/**
 * A step's swatch is the kind of effort it is, as the full profile above
 * colours it (`SessionProfile`'s `effortSlot`): the work in the session's
 * kind, the strides in theirs, and the easy running around them in the
 * easy kind. Hard running is the solid square; easy running the tint
 * under a cap, as the profile's key draws it. Every step has one, so the
 * names start on one edge.
 */
function stepSlot(role: Step['role'], kind: Session['kind']): string {
  if (role === 'strides') return kindSlotClass('strides')
  if (role === 'work') return kindSlotClass(kind)
  return kindSlotClass('easy')
}

/**
 * One step, a row of the session's table: a swatch in the colour of its
 * kind of effort (`stepSlot`), the role and the amount with the note after
 * them, then the pace, the km/h and the heart rate in their columns, a
 * dash where the step sets none. On a phone the name runs across the width
 * over the three columns, and a step that sets only a heart rate puts it
 * on the name line; from 44rem the name is the first column, on the
 * columns the head's stats stand on.
 *
 * The work is the session's reason, so it is the list's hero, Runna's lap
 * card: the row on the kind's tint, its targets one size up.
 *
 * A note that only repeats the role, `Strides` under strides, is not said
 * twice.
 */
function StepRow({
  step,
  kind,
  hard,
  boundaries,
  estimate,
}: {
  step: Step
  kind: Session['kind']
  hard: boolean
  boundaries: readonly number[] | null
  /** From `ceilingPace`: null for a step that has none to show, not for one still loading. */
  estimate: CeilingPace | null
}) {
  const role = stepRoleLabel(step.role)
  const written = (step.note ?? '').trim()
  const note = written.toLowerCase() === role.toLowerCase() ? '' : written
  const amount = stepAmount(step.repeat, step.distance_m ?? null, step.duration_s ?? null)
  const targets = stepTargets(step, boundaries, estimate)
  const work = step.role === 'work'
  // Only a heart rate set: a phone puts it on the name line. A step with an
  // estimate keeps its columns before the estimate is in.
  const hrOnly = estimate === null && targets.every((t) => (t.name === 'Heart rate') === (t.value !== null))
  return (
    <li
      className={`${styles.step} ${work ? `${styles.work} ${KIND_MARK.tint}` : styles.line}`}
      data-role={step.role}
      data-hr-only={hrOnly ? '' : undefined}
    >
      <div className={styles.name}>
        <span
          aria-hidden="true"
          className={`${styles.mark} ${KIND_MARK.swatch} ${stepSlot(step.role, kind)} ${hard ? '' : (styles.markEasy ?? '')}`}
        />
        <span className={styles.nameText}>
          <span className={styles.role}>{role}</span> <span className={styles.amount}>{amount}</span>
          {note !== '' && <span className={styles.stepNote}>{note}</span>}
        </span>
      </div>
      <dl className={styles.targets} data-none={targets.every((t) => t.value === null) ? '' : undefined}>
        {targets.map((t) => (
          <div key={t.name} className={styles.target} data-empty={t.value === null ? '' : undefined}>
            <dt>{t.name}</dt>
            <dd>{t.value === null ? NO_VALUE : <TargetValue value={t.value} />}</dd>
          </div>
        ))}
      </dl>
    </li>
  )
}

/**
 * A target's value with its unit apart, `4:15-4:20` then `/km`, and a
 * heart rate's zone apart after its unit, `185-196`, ` bpm`, ` (Z5)`. On a
 * phone the column's header names the unit, so the cell hides it from
 * sight and keeps it for a screen reader and the text; the work row sets
 * the unit, or the zone, smaller, as the head's stats set their units.
 */
function TargetValue({ value }: { value: string }) {
  const match = /^(about )?(.*\d)(\/km| km\/h| bpm)(.*)$/.exec(value)
  if (match === null) return <>{value}</>
  return (
    <>
      {match[1] !== undefined && <span className={styles.about}>{match[1]}</span>}
      {match[2]}
      <span className={styles.unit}>{match[3]}</span>
      {match[4] !== '' && <span className={styles.zone}>{match[4]}</span>}
    </>
  )
}

/**
 * A run Claude matched to the session, named by its day, time and distance
 * when the page has it. A matched run can lie outside the runs loaded, a
 * session moved past the plan's span for one, so it is then named by id;
 * the link works either way.
 */
function MatchedRun({ id, runsByDay }: { id: string; runsByDay: Map<number, ActivitySummary[]> }) {
  let run: ActivitySummary | undefined
  for (const runs of runsByDay.values()) {
    run = runs.find((r) => r.activity_id === id)
    if (run !== undefined) break
  }
  return (
    <Link to="/activities/$activityId" params={{ activityId: id }} className={styles.run}>
      {run === undefined
        ? `Activity ${id}`
        : `${formatLocalShort(run.start_time_utc, run.utc_offset_s)} · ${distance(run.distance_m, 1)}`}
    </Link>
  )
}

export interface SessionDialogProps extends Omit<SessionDetailProps, 'headingLevel' | 'titleId'> {
  /** The dialog has closed, by Escape, its close button or a click outside the sheet. */
  onClose: () => void
  /** Whose button for the session focus goes back to as it closes, that of the calendar or of a card. */
  returnFocus: SessionOrigin
}

/** Where a session's dialog was opened from: the calendar, or a row of the Key sessions or the This week card. */
export type SessionOrigin = 'calendar' | 'key' | 'week'

/**
 * A session's detail over the page: a native modal `<dialog>`, so the
 * browser traps focus in it, makes the page behind inert and closes it on
 * Escape. On a desktop a sheet over the whole content column, the rail
 * beside it under a dark scrim, and the whole screen on a phone. Its ground is the page's: Close on the
 * ground, the head and the profile on one card, the steps and the
 * description each on a card of their own under it.
 *
 * Mounted only while a session is open, and opened as it mounts. Every way
 * it closes goes through the element's own `close` event, which calls
 * `onClose` once; the view then drops `?session=` and unmounts it, and
 * focus goes back to the session's row in the Key sessions or the This week
 * card when `returnFocus` says it was opened there, else to its button in the
 * calendar, which a shared link's session goes back to as well, or to
 * the current tab when neither is on screen (`focusSessionButton`). The
 * browser's back button removes it without a `close` event, so it is
 * unmounted all the same.
 */
export function SessionDialog({ onClose, returnFocus, ...detail }: SessionDialogProps) {
  // A done session is compared with the runs it counts: those of its day,
  // else the one run that did it a day early or late, or those Claude's
  // verdict names, wherever the loaded runs hold them.
  const compared = countedRuns(detail.state ?? undefined, [...detail.runsByDay.values()].flat())
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const id = detail.entry.session.id
  const exceptions = detail.entry.exceptions ?? []
  const [keyboard, setKeyboard] = useState(() => keyboardLast)
  const writes = useContext(WritesContext)

  useEffect(() => {
    const dialog = ref.current
    if (dialog !== null && !dialog.open) {
      dialog.showModal()
      // The sheet scrolls once a session is long, and Chromium makes a
      // scroller focusable, so the dialog's own first focus lands on the
      // sheet and rings it. Close is where a keyboard wants to start.
      closeRef.current?.focus()
    }
    return () => focusSessionButton(id, returnFocus)
  }, [id, returnFocus])

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={titleId}
      data-keyboard={keyboard ? '' : undefined}
      onClose={onClose}
      onKeyDown={() => setKeyboard(true)}
      onPointerDown={() => setKeyboard(false)}
      // The sheet fills the dialog, so a click on the dialog itself is a
      // click on the backdrop beside the sheet.
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
    >
      <div className={styles.sheet}>
        <div className={styles.bar}>
          <button ref={closeRef} type="button" className={styles.close} onClick={() => ref.current?.close()}>
            <svg aria-hidden="true" className={styles.closeIcon} viewBox="0 0 20 20">
              <path d="M16 10H4M9 5l-5 5 5 5" />
            </svg>
            Close
          </button>
        </div>
        <SessionDetail
          {...detail}
          headingLevel={2}
          titleId={titleId}
          framed
          rules={explainedRules(detail.entry.session.rules, exceptions)}
          exceptions={exceptions}
          actual={
            compared.length > 0 ? (
              <PlanVsActual session={detail.entry.session} runs={compared} runLoads={detail.runLoads} />
            ) : null
          }
          effort={writes && compared.length > 0 ? <SessionEffort runs={compared} /> : null}
        />
      </div>
    </dialog>
  )
}

/**
 * How hard each run a done session counts felt, one effort control per
 * run, named by its time and distance when the session counts more than
 * one. Read from the same efforts query as the page's batch card, so a
 * value set in one shows in the other.
 */
function SessionEffort({ runs }: { runs: ActivitySummary[] }) {
  const effortsQuery = useQuery(queries.efforts())
  if (effortsQuery.isPending) return <p className={styles.note}>Loading the effort…</p>
  if (effortsQuery.isError) {
    return <p role="alert">Could not load the effort: {describeApiError(effortsQuery.error)}</p>
  }
  const efforts = effortsByRun(effortsQuery.data.items)
  return (
    <>
      {runs.map((run) => {
        const named = `${formatLocalShort(run.start_time_utc, run.utc_offset_s)} · ${distance(run.distance_m, 1)}`
        return (
          <div key={run.activity_id} className={styles.effort}>
            {runs.length > 1 && <p className={styles.effortRun}>{named}</p>}
            <EffortPicker
              activityId={run.activity_id}
              effort={efforts.get(run.activity_id) ?? null}
              label={runs.length > 1 ? `How hard the run of ${named} felt` : 'How hard the run felt'}
            />
            <LanePrompt run={run} when={named} />
          </div>
        )
      })}
    </>
  )
}

/**
 * Whether the page's last input was a key rather than a pointer. The
 * dialog focuses Close as it opens, and Chromium rings a focus a script
 * moves when no pointer has been used, so a session opened from a shared
 * link drew a ring round Close on its first paint. The dialog draws Close's
 * ring only once a key has been pressed, before it opened or in it.
 */
let keyboardLast = false
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => (keyboardLast = true), true)
  document.addEventListener('pointerdown', () => (keyboardLast = false), true)
}

/**
 * Focuses a session's row in the card it was opened from, Key sessions for
 * `key` and This week for `week`, if the card draws one, else its button in
 * the calendar, if that draws one. The calendar is on the Plan view's
 * Schedule tab, so a session a link without `?tab=` opened over Summary
 * finds its button in a `hidden` panel where `focus()` does nothing and
 * focus would fall to `<body>`; focus goes to the tab bar's current tab
 * instead, the top of what is on screen.
 */
function focusSessionButton(id: string, from: SessionOrigin): void {
  const shown = (element: HTMLElement) => element.closest('[hidden]') === null
  const find = (attribute: string) =>
    Array.from(document.querySelectorAll<HTMLElement>(`[${attribute}]`)).find(
      (b) => b.getAttribute(attribute) === id && shown(b),
    )
  const button =
    (from === 'calendar' ? undefined : find(`data-${from}-session-id`)) ??
    find('data-session-id') ??
    document.querySelector<HTMLElement>('[data-plan-tab][aria-current="page"]')
  button?.focus()
}

export interface SessionAppendixProps extends Pick<SessionDetailProps, 'zoneBoundaries' | 'runLoads' | 'ceilingPaces'> {
  entries: SessionEntry[]
  outcomes: Map<string, Outcome>
  /** From `sessionStates`: a session already done has no pace estimated. */
  states: Map<string, SessionState>
  runsByDay: Map<number, ActivitySummary[]>
  today: Date
}

/**
 * Every written-out session's detail in date order, after the calendar,
 * in the long PDF only (`printPlan`'s `full` mode): that PDF, carried on
 * a phone, then holds each session's instructions, which the calendar's
 * one line cannot. Hidden on screen, where the calendar opens each one
 * instead, and in the short PDF, which prints the page as it is shown.
 */
export function SessionAppendix({ entries, outcomes, states, runsByDay, today, ...hr }: SessionAppendixProps) {
  if (entries.length === 0) return null
  return (
    <div className={styles.appendix}>
      <Card title="Session details">
        {entries.map((entry) => (
          <article key={entry.session.id} className={styles.appendixSession}>
            <SessionDetail
              entry={entry}
              outcome={outcomes.get(entry.session.id) ?? null}
              done={isDone(states.get(entry.session.id))}
              runsByDay={runsByDay}
              today={today}
              {...hr}
            />
          </article>
        ))}
      </Card>
    </div>
  )
}

export interface WeekAppendixProps extends Pick<SessionDetailProps, 'zoneBoundaries' | 'runLoads' | 'ceilingPaces'> {
  entry: WeekEntry
  outcomes: Map<string, Outcome>
  /** From `sessionStates`: a session already done has no pace estimated. */
  states: Map<string, SessionState>
  runsByDay: Map<number, ActivitySummary[]>
  today: Date
  /** The week's load block, which opens the card; omitted, the card opens on the sessions. */
  load?: WeekLoadProps | null
}

/**
 * The next week's sessions written out in full, in the week PDF only
 * (`printPlan`'s `week` mode), which prints the goal, how the plan stands and this and
 * nothing else. Hidden on screen and in the other two PDFs. The section is
 * marked `data-plan-week`, the attribute `Plan.module.css` keeps in that
 * mode.
 */
export function WeekAppendix({ entry, outcomes, states, runsByDay, today, load = null, ...hr }: WeekAppendixProps) {
  return (
    <div className={styles.week} data-plan-week="">
      <Card title={`Week of ${weekRangeLabel(entry)}`} note={weekSummary(entry)}>
        <RuleExceptions exceptions={entry.exceptions ?? []} />
        {load !== null && <WeekLoad {...load} />}
        {entry.sessions.map((e) => (
          <article key={e.session.id} className={styles.appendixSession}>
            <SessionDetail
              entry={e}
              outcome={outcomes.get(e.session.id) ?? null}
              done={isDone(states.get(e.session.id))}
              runsByDay={runsByDay}
              today={today}
              {...hr}
            />
          </article>
        ))}
      </Card>
    </div>
  )
}
