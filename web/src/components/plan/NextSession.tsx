import { SessionProfile } from '../../charts/SessionProfile'
import {
  NO_VALUE,
  calendarDayOfDate,
  calendarDayOfLocalDate,
  heartRateRange,
  sessionKindLabel,
  speedRangeAsPace,
  stepLengthMeasure,
  weekdayDayMonthNear,
} from '../../format'
import type { Measure } from '../../format'
import { Card } from '../Card'
import type { IconName } from '../Icon'
import { Stat, StatGroup } from '../Stat'
import { CEILING_PACE_ABOUT_NAME, CeilingPaceAbout } from './CeilingPaceAbout'
import { ceilingPaceText, sessionCeilingPace } from './ceilingPace'
import type { CeilingPaceSource } from './ceilingPace'
import { sessionLength } from './planDistance'
import type { Session, SessionEntry } from './planMath'
import { PlanProse } from './PlanProse'
import { explainedRules } from './planRules'
import { RuleExceptions, RuleReasons } from './RuleReasons'
import { StepTable } from './SessionDetail'
import { KIND_MARK, kindSlotClass } from './sessionMarks'
import { StopRule } from './StopRule'
import styles from './NextSession.module.css'

export interface NextSessionProps {
  /** From `nextSession` and `sessionEntry`: the first session today or later not yet run; null when none is left, when there is no card. */
  entry: SessionEntry | null
  today: Date
  /** The version's zone boundaries in bpm, to label a heart rate target with its zone. */
  zoneBoundaries?: readonly number[] | null
  /** What each heart rate ceiling is likely to be run at, for a session run by a ceiling alone. */
  ceilingPaces: CeilingPaceSource
}

/**
 * The one session to do next, on one card: the day, what it is, how far,
 * how long and the one target it is run by, then its stop rule, its
 * workout profile and, unless it is one step whose pace those already give,
 * its steps.
 *
 * The profile is drawn for every session, an easy run of one step
 * included, as the maintainer asked on 2026-12-23: a flat green line for a
 * steady run, red bars with rests between for intervals.
 *
 * Claude's description and the training rules behind the session are
 * folded into a native `<details>`, since a quality session's description
 * runs to a dozen sentences; a single step's note comes first there unless
 * the description says it. The stop rule and a rule broken on purpose
 * stay in the open. On paper the description prints in every mode.
 */
export function NextSession({ entry, today, zoneBoundaries = null, ceilingPaces }: NextSessionProps) {
  if (entry === null) return null
  const { session } = entry
  const exceptions = entry.exceptions ?? []
  const rules = explainedRules(session.rules, exceptions)
  const kind = sessionKindLabel(session.kind)
  const { distanceM, durationS } = sessionLength(session)
  const length = stepLengthMeasure(distanceM, null)
  const time = stepLengthMeasure(null, durationS)
  const target = sessionTargetStat(session, zoneBoundaries)
  // Keeps its place while it loads and where there is none, a dash the
  // explanation gives the reason for, so nothing under it moves.
  const estimate = sessionCeilingPace(session, ceilingPaces, calendarDayOfLocalDate(today))
  // Beside the ceiling, so not where the work steps differ, which the table says.
  const hasEstimate = estimate !== null && target !== null
  const aboutPace = estimate === null ? null : <CeilingPaceAbout estimate={estimate} source={ceilingPaces} />
  const whole = saidByStats(session)
  const description = whole ? descriptionWithNote(session) : session.description.trim()
  return (
    <Card title="Next session">
      <div className={styles.session}>
        <div className={`${styles.hero} ${kindSlotClass(session.kind)} ${KIND_MARK.bar}`}>
          <p className={styles.when}>{whenWords(session, today)}</p>
          <h3 className={styles.title}>{session.title}</h3>
          {/* The kind only where the title does not already say it. */}
          {!session.title.toLowerCase().includes(kind.toLowerCase()) && <p className={styles.kind}>{kind}</p>}
          <div className={styles.stats} data-estimate={hasEstimate ? '' : undefined}>
            <StatGroup layout="columns">
              {length.value !== NO_VALUE && <Stat icon="distance" label="Distance" value={length} />}
              {time.value !== NO_VALUE && <Stat icon="time" label="Time" value={time} />}
              {target !== null && <Stat icon={target.icon} label={target.label} value={target.value} />}
              {hasEstimate && (
                <Stat
                  icon="pace"
                  label="Estimated pace"
                  value={measureOf(ceilingPaceText(estimate))}
                  room={{ value: WIDEST_ESTIMATE }}
                  about={aboutPace}
                  aboutName={CEILING_PACE_ABOUT_NAME}
                />
              )}
            </StatGroup>
          </div>
        </div>
        <StopRule rule={session.stop_rule} />
        <SessionProfile session={session} size="full" {...entry.profile} zoneBoundaries={zoneBoundaries} />
        {!whole && (
          <StepTable
            session={session}
            easyMps={entry.profile?.easyMps ?? null}
            zoneBoundaries={zoneBoundaries}
            estimates={{ source: ceilingPaces, todayDay: calendarDayOfLocalDate(today) }}
            aboutPace={hasEstimate ? null : aboutPace}
          />
        )}
        <RuleExceptions exceptions={exceptions} />
        {(description !== '' || rules.length > 0) && (
          <details className={styles.fold}>
            <summary className={styles.summary}>
              {description === '' ? 'Why this session' : 'Read the description'}
            </summary>
            <div className={styles.body}>
              {description !== '' && <PlanProse text={description} variant="notes" />}
              {rules.length > 0 && (
                <div className={styles.why}>
                  {description !== '' && <h4 className={styles.whyTitle}>Why this session</h4>}
                  <RuleReasons ids={rules} />
                </div>
              )}
            </div>
          </details>
        )}
      </div>
    </Card>
  )
}

/** The room the estimate keeps while it loads, so the figures wrap the same before and after. */
const WIDEST_ESTIMATE = 'about 10:00/km'

/** `about 6:40/km` with its unit apart, or the dash. */
function measureOf(text: string | null): Measure {
  return text === null ? { value: NO_VALUE, unit: null } : { value: text.replace(/\/km$/, ''), unit: '/km' }
}

/** `Today, Thursday 17 December`, `Tomorrow, ...`, or the date alone. */
function whenWords(session: Session, today: Date): string {
  const todayDay = calendarDayOfLocalDate(today)
  const day = calendarDayOfDate(session.date)
  const date = weekdayDayMonthNear(day, todayDay)
  if (day === todayDay) return `Today, ${date}`
  return day === todayDay + 1 ? `Tomorrow, ${date}` : date
}

/**
 * The one target the session is run by: the pace of its work, or the heart
 * rate its work stays under. Null when the work steps differ, or set
 * neither, which the step table then says.
 */
function sessionTargetStat(
  session: Session,
  boundaries: readonly number[] | null,
): { label: string; icon: IconName; value: Measure } | null {
  const work = session.steps.filter((st) => st.role === 'work')
  const targets = new Set(
    work.map((st) => {
      if (st.speed != null) return `pace ${speedRangeAsPace(st.speed.low_mps, st.speed.high_mps)}`
      if (st.heart_rate != null) return `hr ${heartRateRange(st.heart_rate.low_bpm, st.heart_rate.high_bpm, boundaries)}`
      return ''
    }),
  )
  const [only = ''] = targets
  if (targets.size !== 1 || only === '') return null
  const pace = /^pace (.*)(\/km)$/.exec(only)
  if (pace !== null) return { label: 'Work pace', icon: 'pace', value: { value: pace[1] ?? '', unit: pace[2] ?? null } }
  const hr = /^hr (.*\d) (bpm.*)$/.exec(only)
  return hr === null ? null : { label: 'Heart rate', icon: 'heartRate', value: { value: hr[1] ?? '', unit: hr[2] ?? null } }
}

/**
 * Whether the session is a single run the figures at the card's head give
 * whole: its length and its one target, which `sessionTargetStat` always
 * finds in one step.
 */
function saidByStats(session: Session): boolean {
  const [step, ...more] = session.steps
  if (step === undefined) return true
  return more.length === 0 && step.role === 'work' && step.repeat === 1
}

/** The description of a session whose steps are not listed, after its step's note where it does not say that itself. */
function descriptionWithNote(session: Session): string {
  const description = session.description.trim()
  const note = (session.steps[0]?.note ?? '').trim()
  return note === '' || description.toLowerCase().includes(note.toLowerCase()) ? description : `${note}\n\n${description}`.trim()
}
