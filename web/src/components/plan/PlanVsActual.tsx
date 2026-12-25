import { useQuery } from '@tanstack/react-query'
import type { components } from '../../api/schema'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import {
  distance,
  distanceMeasure,
  duration,
  heartRateMeasure,
  heartRateRange,
  metresLabel,
  NO_VALUE,
  pace,
  paceMeasure,
  speedRangeAsPace,
  stepAmount,
  stepRoleLabel,
  wholeNumber,
} from '../../format'
import type { Measure } from '../../format'
import { Stat, StatGroup } from '../Stat'
import { alignLaps, judgeStep, lapsRunId, plannedSpeed, repCounts, repsHeadline, sessionTotals } from './planActualMath'
import type { Alignment, StepActual, StepJudgement } from './planActualMath'
import { sessionDistance } from './planDistance'
import type { ActivitySummary, Session } from './planMath'
import { estimatedLoadShare } from '../hrMisreadingMath'
import { sessionTrimp } from './planLoadMath'
import type { RunLoad } from './planLoadMath'
import { KIND_MARK, kindSlotClass } from './sessionMarks'
import styles from './PlanVsActual.module.css'

type Step = components['schemas']['Step']

export interface PlanVsActualProps {
  session: Session
  /** From `countedRuns`: the runs the session is compared with, those of its day or the day before or after, or those Claude matched. */
  runs: ActivitySummary[]
  /** The title's heading level, one below the dialog's title. */
  headingLevel?: 3 | 4
  /** Every run's load over the plan, `GET /api/training-load`'s runs; the session's runs' TRIMP is read from it. */
  runLoads?: RunLoad[]
}

/**
 * How a done session went against its plan, in the session's dialog.
 *
 * First the session as a whole: the runs' distance, time and pace
 * against what the session plans, and their heart rate. Then, when the
 * one run's laps line up with the planned steps (`alignLaps`), each step
 * as it was run: the measured length beside the planned one, the pace
 * against the step's range and the peak heart rate against its target,
 * each with a verdict in words, under a headline counting the reps on
 * pace. A run that cannot be lined up says why and stays whole.
 */
export function PlanVsActual({ session, runs, headingLevel = 3, runLoads = [] }: PlanVsActualProps) {
  const Title = headingLevel === 3 ? 'h3' : 'h4'
  const lapsId = lapsRunId(session, runs)
  const lapsQuery = useQuery({ ...queries.laps(lapsId ?? ''), enabled: lapsId !== null })
  const alignment: Alignment | null = lapsQuery.data === undefined ? null : alignLaps(session, lapsQuery.data.laps)
  const lined = alignment !== null && alignment.lined ? alignment.steps : null
  const misread = runLoads.filter(
    (load) => load.hr_left_out_s !== null && runs.some((run) => run.activity_id === load.activity_id),
  )
  const headline = lined === null ? null : repsHeadline(repCounts(session, lined))

  return (
    <div className={styles.card} data-testid="plan-vs-actual">
      <Title className={styles.title}>How it went</Title>
      {headline?.pace != null && <p className={styles.headline}>{headline.pace}</p>}
      {headline?.hr != null && <p className={styles.subline}>{headline.hr}</p>}
      <SessionFigures session={session} runs={runs} runLoads={runLoads} />
      {misread.map((load) => (
        <p key={load.activity_id} className={styles.whole}>
          {`The watch read heart rate too low for the first ${duration(load.hr_left_out_s)}` +
            (runs.length > 1 ? ' of one run' : '') +
            ', so heart rate and zones leave that part out and the load estimates it.'}
        </p>
      ))}
      {runs.length > 1 && (
        <p className={styles.whole}>
          {runs.length} runs on this day: they are compared as a whole, and the steps against neither alone.
        </p>
      )}
      {lapsId !== null && lapsQuery.isPending && (
        <p className={styles.status} role="status">
          Loading the run&apos;s laps.
        </p>
      )}
      {lapsId !== null && lapsQuery.isError && (
        <p className={styles.whole} role="alert">
          Could not load the run&apos;s laps, so it is compared as a whole: {describeApiError(lapsQuery.error)}
        </p>
      )}
      {alignment !== null && !alignment.lined && (
        <p className={styles.whole}>{notLinedUp(alignment.reason, lapsQuery.data?.laps.length ?? 0)}</p>
      )}
      {lined !== null && <StepComparison session={session} steps={lined} />}
    </div>
  )
}

/** Why a run's laps were not lined up, in a sentence. */
function notLinedUp(reason: Exclude<Alignment, { lined: true }>['reason'], lapCount: number): string {
  switch (reason) {
    case 'no-laps':
      return 'This run has no laps, so it is compared as a whole.'
    case 'nothing-to-line-up':
      return 'This session has no reps to line the laps up against, so the run is compared as a whole.'
    case 'ambiguous':
      return `This run's ${String(lapCount)} laps fit the planned reps in more than one way, so it is compared as a whole.`
    case 'no-fit':
      return `This run's ${String(lapCount)} laps do not line up with the planned steps, so it is compared as a whole. Lap each rep and each recovery to see them step by step.`
    case 'unmarked-change':
      return `No lap was pressed between the planned steps, so this run's ${String(lapCount)} laps cannot be lined up with them and it is compared as a whole.`
  }
}

/** One figure of the session row: its name, the run's value and what the plan said. */
interface Figure {
  label: string
  value: Measure | string
  plan: string | null
}

/**
 * The session as a whole: distance and time against the planned
 * ones with the difference, the pace against the pace the two imply, the
 * average and peak heart rate, and the runs' TRIMP when it is known.
 */
function SessionFigures({ session, runs, runLoads }: { session: Session; runs: ActivitySummary[]; runLoads: RunLoad[] }) {
  const totals = sessionTotals(runs)
  const trimp = sessionTrimp(runs, runLoads)
  const estimated = estimatedLoadShare(
    runLoads.filter((load) => runs.some((run) => run.activity_id === load.activity_id)),
  )
  const plannedM = sessionDistance(session)
  const plannedS = session.planned_duration_s ?? null
  const figures: Figure[] = [
    {
      label: 'Distance',
      value: distanceMeasure(totals.distanceM, 1),
      plan:
        plannedM === null
          ? null
          : `planned ${stepAmount(1, plannedM, null)}${totals.distanceM === null ? '' : ` · ${signedKm(totals.distanceM - plannedM)}`}`,
    },
    {
      label: 'Time',
      value: duration(totals.timeS),
      plan:
        plannedS === null
          ? null
          : `planned ${duration(plannedS)}${totals.timeS === null ? '' : ` · ${signedDuration(totals.timeS - plannedS)}`}`,
    },
    {
      label: 'Average pace',
      value: paceMeasure(totals.speedMps),
      plan: plannedSpeed(session) === null ? null : `planned ${pace(plannedSpeed(session))}`,
    },
    {
      label: 'Heart rate',
      value: heartRateMeasure(totals.avgHr),
      plan: totals.peakHr === null ? null : `average · peak ${String(Math.round(totals.peakHr))}`,
    },
    ...(trimp === null
      ? []
      : [
          {
            label: 'Load',
            value: { value: wholeNumber(trimp), unit: 'TRIMP' },
            plan:
              [runs.length > 1 ? 'the runs together' : null, estimated === null ? null : `${estimated} estimated`]
                .filter((part) => part !== null)
                .join(' · ') || null,
          },
        ]),
  ]
  return (
    <div className={styles.figures}>
      <StatGroup layout="columns">
        {figures.map((f) => (
          <Stat key={f.label} label={f.label} value={f.value} detail={f.plan ?? undefined} />
        ))}
      </StatGroup>
    </div>
  )
}

/** `+2.3 km`, `-0.4 km`: a difference in distance, signed. */
function signedKm(metres: number): string {
  const sign = metres < 0 ? '-' : '+'
  return `${sign}${distance(Math.abs(metres), 1)}`
}

/** `+4:44`, `-1:02`: a difference in time, signed. */
function signedDuration(seconds: number): string {
  const sign = seconds < 0 ? '-' : '+'
  return `${sign}${duration(Math.abs(seconds))}`
}

/** A measured length as the step table prints it: metres under a kilometre, kilometres to two places above. */
function measured(metres: number | null): string {
  if (metres === null) return NO_VALUE
  return metres < 1000 ? metresLabel(metres) : distance(metres, 2)
}

/**
 * The lined-up steps as a table of three columns, which fit a phone: the
 * stretch with what was run, its measured length beside the planned one
 * and its time; the pace over the step's range and its verdict; and the
 * peak heart rate over the step's target and its verdict. Reps stand on
 * the kind's tint, as the steps table sets the work, and recoveries are
 * set quieter.
 */
function StepComparison({ session, steps }: { session: Session; steps: StepActual[] }) {
  return (
    <table className={`${styles.table} ${kindSlotClass(session.kind)}`}>
      <caption className={styles.hidden}>Each planned step against the laps run for it</caption>
      <thead>
        <tr>
          <th scope="col">Step</th>
          <th scope="col">Pace</th>
          <th scope="col">Heart rate</th>
        </tr>
      </thead>
      <tbody>
        {steps.map((s) => {
          const step = session.steps[s.stepIndex]
          if (step === undefined) return null
          const judged = judgeStep(step, s.laps)
          const rowClass =
            s.role === 'work' ? `${styles.rep} ${KIND_MARK.tint}` : s.role === 'recovery' ? styles.recovery : undefined
          const hr = step.heart_rate ?? null
          return (
            <tr key={`${String(s.stepIndex)}-${String(s.rep)}`} className={rowClass} data-role={s.role}>
              <th scope="row">
                <span className={styles.stepName}>{stepName(s)}</span>
                <Ran step={step} actual={s} judged={judged} />
              </th>
              <td>
                <span className={styles.value}>{pace(judged.speedMps)}</span>
                {step.speed != null && (
                  <span className={styles.target}>{speedRangeAsPace(step.speed.low_mps, step.speed.high_mps)}</span>
                )}
                <PaceChip judged={judged} step={step} />
              </td>
              <td>
                <span className={hr === null ? styles.none : styles.value}>
                  {judged.peakHr === null ? NO_VALUE : `peak ${String(Math.round(judged.peakHr))}`}
                </span>
                {hr !== null && <span className={styles.target}>{heartRateRange(hr.low_bpm, hr.high_bpm)}</span>}
                <HeartRateChip judged={judged} ceiling={hr?.low_bpm == null} />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** `Rep 3`, `Recovery 2`, `Warm-up`: a stretch by its role, a rep by its place among its step's repeats. */
function stepName(s: StepActual): string {
  if (s.role === 'work') return s.repeats > 1 ? `Rep ${String(s.rep)}` : 'Work'
  const role = stepRoleLabel(s.role)
  return s.repeats > 1 && !s.whole ? `${role} ${String(s.rep)}` : role
}

/**
 * What was run for a step, under its name: the measured length with the
 * planned one beside it, `832 m of 800 m`, so the watch's distance and the
 * plan's stand side by side, then the time, and a block's lap count.
 * Strides, planned as `4 × 20 s`, say their plan after the time.
 */
function Ran({ step, actual, judged }: { step: Step; actual: StepActual; judged: StepJudgement }) {
  const ran = measured(judged.distanceM)
  const plannedM = actual.whole ? null : (step.distance_m ?? null)
  // Said only when it differs as printed, and as the plan writes it, `1 km`.
  const planned = plannedM === null || measured(plannedM) === ran ? null : stepAmount(1, plannedM, null)
  const extra = [
    duration(judged.elapsedS),
    ...(actual.laps.length > 1 ? [`${String(actual.laps.length)} laps`] : []),
    ...(actual.whole || plannedM === null ? [stepAmount(actual.whole ? step.repeat : 1, null, step.duration_s ?? null)] : []),
  ].filter((p) => p !== NO_VALUE)
  return (
    <>
      <span className={styles.ran}>
        {ran}
        {planned !== null && <span className={styles.of}> of {planned}</span>}
      </span>
      <span className={styles.time}>{extra.join(' · ')}</span>
    </>
  )
}

function PaceChip({ judged, step }: { judged: StepJudgement; step: Step }) {
  if (judged.pace === null) {
    return <span className={styles.none}>{step.speed == null ? 'No pace set' : NO_VALUE}</span>
  }
  const { verdict, gapS } = judged.pace
  const text = verdict === 'in' ? 'In range' : `${verdict === 'fast' ? 'Fast' : 'Slow'} by ${String(gapS)} s/km`
  return (
    <span className={verdict === 'in' ? `${styles.chip} ${styles.chipIn}` : `${styles.chip} ${styles.chipOff}`} data-verdict={verdict}>
      {text}
    </span>
  )
}

function HeartRateChip({ judged, ceiling }: { judged: StepJudgement; ceiling: boolean }) {
  if (judged.hr === null) return null
  const { verdict, edgeBpm } = judged.hr
  const text =
    verdict === 'above'
      ? `Above ${String(edgeBpm)}`
      : verdict === 'below'
        ? `Below ${String(edgeBpm)}`
        : ceiling
          ? `${Math.round(judged.peakHr ?? 0) < edgeBpm ? 'Under' : 'At'} ${String(edgeBpm)}`
          : 'In range'
  return (
    <span className={verdict === 'in' ? `${styles.chip} ${styles.chipIn}` : `${styles.chip} ${styles.chipOff}`} data-verdict={verdict}>
      {text}
    </span>
  )
}

