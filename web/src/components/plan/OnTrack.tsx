import { useQuery } from '@tanstack/react-query'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { GoalOddsChart } from '../../charts/GoalOddsChart'
import type { ChartStatus } from '../../charts/chartStatus'
import { chanceLabel, hasOddsChart, isRoughBetween, ROUGH_PAST_WEEKS } from '../../charts/goalOddsMath'
import {
  NO_VALUE,
  calendarDayOfDate,
  calendarDayOfLocalDate,
  dayMonthNear,
  duration,
  feasibilityLabel,
} from '../../format'
import { Card } from '../Card'
import { Stat, StatGroup } from '../Stat'
import { descriptionBlocks, firstPoint, splitVerdict } from './descriptionBlocks'
import { PlanProse } from './PlanProse'
import { ProgressDashes } from './ProgressDashes'
import type { DashState } from './ProgressDashes'
import { raceSetsEstimate, timeTrialDate } from './planMath'
import type { PlanVersion } from './planMath'
import { raceAhead } from './planProgressMath'
import type { RaceDayState } from './planProgressMath'
import { exceptionsFor, explainedRules } from './planRules'
import { RuleExceptions, RuleReasons } from './RuleReasons'
import { trendStandingStats } from './trendStanding'
import type { TrendStanding } from './trendStanding'
import styles from './OnTrack.module.css'
import marks from './proseMarks.module.css'

export interface OnTrackProps {
  /** The version on the page: its assessment, and its exceptions to the training rules. */
  version: PlanVersion
  /** Where the trend stands, or null for a goal at a distance nothing is predicted for. */
  standing: TrendStanding | null
  /** Why the measured predictions behind the trend are missing, while they load or once they failed. */
  standingNote: ChartStatus | null
  raceDay: RaceDayState
  today: Date
}

type Feasibility = PlanVersion['assessment']['verdict']

/** The scale's steps in order, one name under each dash. */
const FEASIBILITY_STEPS: readonly Feasibility[] = ['unlikely', 'possible', 'likely']

/** The scale's steps, as the dashes' label words them. */
const FEASIBILITY_SCALE = 'unlikely, possible and likely'

/** What the chance leaves out, far from the race and near it. */
const ROUGH_CAVEAT = `The chance is rough: the race is over ${String(ROUGH_PAST_WEEKS)} weeks away. It leaves out weather and course.`
const CAVEAT = 'The chance leaves out weather and course.'

/**
 * Whether the target is within reach: where the trend stands against the
 * plan and the target (`trendStanding.ts`), then the chance of the target
 * (`GET /api/plans/{goal_id}/odds`) and Claude's estimate, over Claude's
 * verdict on a three-step scale and its first point.
 *
 * How far a figure goes is behind the mark by its label: what the chance
 * leaves out and that it is rough far from the race, and the day the
 * estimate is for, the version's, since it is not of race day. What is
 * missing stays in the open: why there is no chance or no estimate, a
 * request that failed and a training rule the plan breaks on purpose.
 * Everything that argues for the verdict is behind "Why this verdict", a
 * native `<details>` closed by default: its further points, how the chance
 * is counted and its history, the reasoning behind the estimate, the figures
 * it cites and the rules.
 *
 * The figures hold their places while they load and where there is none yet,
 * as on a plan with no run on its expected line. The card's name turns to
 * the past once the race is over or the goal given up.
 *
 * In the long PDF, `printPlan`'s `full` mode, the disclosure's body shows
 * although it is closed; the others print it as the screen has it. See
 * `OnTrack.module.css`.
 */
export function OnTrack({ version, standing, standingNote, raceDay, today }: OnTrackProps) {
  const { assessment, goal, provenance } = version
  const odds = useQuery(queries.planOdds(goal.goal_id, provenance.number))
  const todayDay = calendarDayOfLocalDate(today)
  const feasibility = assessment.verdict
  const { verdict, rest } = splitVerdict(descriptionBlocks(assessment.summary))
  const { point, more: furtherPoints } = firstPoint(verdict)
  const reasons = descriptionBlocks(assessment.estimate_reasoning)
  const exceptions = exceptionsFor(version, null)
  const named = explainedRules(assessment.rules, exceptions)
  // The verdict's own rule first: every plan written by the rules is held to it.
  const rules = named.length === 0 ? [] : ['verdict', ...named.filter((id) => id !== 'verdict')]
  const label = feasibilityLabel(feasibility)
  const step = FEASIBILITY_STEPS.indexOf(feasibility) + 1
  const dashes: DashState[] = FEASIBILITY_STEPS.map((_, i) => (i < step ? 'done' : 'todo'))

  // Why there is no chance, once that is known: it stays in the open.
  const noChance = odds.isError
    ? `The chance of the target could not be loaded: ${describeApiError(odds.error)}.`
    : odds.data !== undefined && odds.data.reason !== null
      ? `No chance yet. ${odds.data.reason}`
      : null
  const points = odds.data?.points ?? []
  const latest = odds.data?.reason === null ? points.at(-1) : undefined
  const oddsDay = latest === undefined ? todayDay : calendarDayOfDate(latest.local_date)
  const estimate = assessment.estimate_s ?? null
  const writtenDay = calendarDayOfLocalDate(new Date(provenance.created_at))
  const ahead = raceAhead(raceDay)
  const note = raceDay.kind === 'result' ? (raceDay.result.note ?? '') : ''
  const hasMore =
    furtherPoints.length > 0 ||
    rest.length > 0 ||
    reasons.length > 0 ||
    assessment.citations.length > 0 ||
    rules.length > 0 ||
    latest !== undefined ||
    hasOddsChart(points)

  return (
    <Card title={ahead ? 'Am I on track?' : 'Was I on track?'}>
      <div className={styles.track}>
        {note !== '' && <p className={styles.point}>{note}</p>}
        <div className={styles.figures}>
          <div className={styles.columns}>
            {standing !== null && (
              <StatGroup layout="columns">
                {trendStandingStats(standing).map((s) => (
                  <Stat key={s.label} {...s} />
                ))}
              </StatGroup>
            )}
            <StatGroup layout="columns">
              <Stat
                name="chance"
                label={`Chance of ${duration(latest?.target_time_s ?? goal.target_time_s)}`}
                value={latest === undefined ? NO_VALUE : chanceLabel(latest.probability)}
                detail={oddsDay === todayDay ? undefined : `on ${dayMonthNear(oddsDay, todayDay)}`}
                about={
                  noChance !== null
                    ? null
                    : isRoughBetween(oddsDay, calendarDayOfDate(latest?.race_date ?? goal.race_date))
                      ? ROUGH_CAVEAT
                      : CAVEAT
                }
              />
              {estimate !== null && (
                <Stat
                  name="estimate"
                  label="Claude's estimate"
                  value={duration(estimate)}
                  about={`If raced on ${dayMonthNear(writtenDay, todayDay)}, the day this version of the plan was written.`}
                />
              )}
            </StatGroup>
          </div>
        </div>
        {estimate === null && (
          <StatGroup>
            <Stat name="estimate" label="Claude's estimate" value={missingEstimate(version, today)} share="full" sentence />
          </StatGroup>
        )}
        <div className={styles.feasibility}>
          <ProgressDashes
            items={dashes}
            label={`Feasibility: ${label}, step ${String(step)} of 3 on a scale of ${FEASIBILITY_SCALE}`}
          />
          <p className={styles.steps} aria-hidden="true">
            {FEASIBILITY_STEPS.map((f) => (
              <span key={f} className={f === feasibility ? styles.stepOn : undefined}>
                {feasibilityLabel(f)}
              </span>
            ))}
          </p>
        </div>
        {point !== null && <p className={styles.point}>{point}</p>}
        {noChance !== null && <p className={styles.note}>{noChance}</p>}
        {standingNote !== null && !standingNote.loading && <p className={styles.note}>{standingNote.text}</p>}
        <RuleExceptions exceptions={exceptions} />
        {hasMore && (
          <details className={styles.why}>
            <summary className={styles.summary}>Why this verdict</summary>
            <div className={styles.body}>
              <PlanProse blocks={furtherPoints} className={`${styles.prose} ${marks.marked}`} />
              {(latest !== undefined || hasOddsChart(points)) && (
                <div className={styles.odds}>
                  <h3 className={marks.eyebrow}>How the chance is counted</h3>
                  {latest !== undefined && (
                    <p className={styles.note}>
                      From how often your best run of a month beat your trend by this much, with the gain the plan still
                      expects.
                      {odds.data?.races != null &&
                        ` ${String(odds.data.races.ahead)} of your ${String(odds.data.races.races)} past races beat the trend.`}
                    </p>
                  )}
                  {hasOddsChart(points) ? (
                    <GoalOddsChart points={points} />
                  ) : (
                    <p className={styles.note}>Two weeks of history draw a chart here.</p>
                  )}
                </div>
              )}
              <PlanProse blocks={rest} className={`${styles.prose} ${marks.marked}`} />
              <PlanProse blocks={reasons} className={`${styles.prose} ${styles.dim} ${marks.marked}`} />
              {assessment.citations.length > 0 && (
                <p className={styles.cited}>Cited: {assessment.citations.map((c) => c.label).join('; ')}</p>
              )}
              {rules.length > 0 && <RuleReasons ids={rules} limits />}
            </div>
          </details>
        )}
      </div>
    </Card>
  )
}

/**
 * What stands for an estimate a plan without a recent effort cannot make:
 * the day of the time trial that will set it, else the race's when that is
 * near enough to stand in for a trial, else that there is none yet.
 */
function missingEstimate(version: PlanVersion, today: Date): string {
  const todayDay = calendarDayOfLocalDate(today)
  const trial = timeTrialDate(version, today)
  if (trial !== null) return `Set by the time trial on ${dayMonthNear(calendarDayOfDate(trial), todayDay)}`
  if (raceSetsEstimate(version)) {
    return `Set by the race on ${dayMonthNear(calendarDayOfDate(version.goal.race_date), todayDay)}`
  }
  return 'No estimate yet'
}
