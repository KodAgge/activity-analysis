import { dayCount, dayMonthLabel, duration, raceDistanceLabel, sessionKindLabel } from '../../format'
import { PlanCard } from './PlanCard'
import { checkpointRows, marginWords } from './planProgressMath'
import type { CheckpointRow } from './planProgressMath'
import type { PlanVersion, RaceResult, SessionState } from './planMath'
import styles from './PlanCheckpoints.module.css'

export interface PlanCheckpointsProps {
  version: PlanVersion
  /** `planMath.sessionStates`, with the runs known or not. */
  states: ReadonlyMap<string, SessionState>
  /** The race's result, as the header states it. */
  result: RaceResult | null
  todayDay: number
}

/**
 * Why a run checkpoint can show no time, folded behind the card's `i`: the
 * time is Claude's record, made at the next revision. `plan propose`
 * refuses a revision that judges a checkpoint done without recording it,
 * and `plan context` lists the checkpoints still owed one.
 */
const ABOUT =
  "A checkpoint's time is the one Claude records on the plan at the first revision after it is run: usually the time between the lap presses that bracket the effort, else the time the athlete reports, at the distance of its target. " +
  'Until then the row says Run, no time; revising the plan with /training-plan records it. ' +
  'A checkpoint run only in part need not carry a time, since it was not run at its distance. ' +
  "The race's time is the result Claude records when the plan closes."

const SOURCE_WORDS: Record<NonNullable<CheckpointRow['source']>, string> = {
  recorded: 'recorded by Claude',
  result: 'the result',
}

/**
 * The plan's checkpoints as a scorecard: a row per checkpoint in date
 * order and the race last, each with its target, the time it was run in
 * and the margin between them in a pill, or, until it is run, how far off
 * it is. A checkpoint's time is the one Claude recorded on it at the
 * revision after it was run (`planProgressMath.checkpointRows`), a dash
 * until then, which the folded `ABOUT` explains. The race's time is the
 * goal's result.
 *
 * Left off for a plan without checkpoints, where the race alone would
 * repeat the header.
 */
export function PlanCheckpoints({ version, states, result, todayDay }: PlanCheckpointsProps) {
  if (version.checkpoints.length === 0) return null
  const rows = checkpointRows(version, states, result, todayDay)

  return (
    <PlanCard
      title="Checkpoints"
      note="Each checkpoint's target against the time it was run in, the race last."
      about={ABOUT}
    >
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col" className={styles.name}>
              <span className={styles.hidden}>Checkpoint</span>
            </th>
            <th scope="col" className={styles.figure}>
              Target
            </th>
            <th scope="col" className={styles.figure}>
              Ran
            </th>
            <th scope="col" className={styles.state}>
              <span className={styles.hidden}>Margin</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-checkpoint={row.key}>
              <th scope="row" className={styles.name}>
                <span className={styles.title}>{rowTitle(row)}</span>
                <span className={styles.detail}>{rowDetail(row)}</span>
              </th>
              <td className={styles.figure}>{row.targetS === null ? '–' : duration(row.targetS)}</td>
              <td className={styles.figure}>{row.ranS === null ? '–' : duration(row.ranS)}</td>
              <td className={styles.state}>
                <Pill row={row} todayDay={todayDay} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </PlanCard>
  )
}

/** `3 km time trial`, `Race, 5 km`, or the kind alone without a distance. */
function rowTitle(row: CheckpointRow): string {
  if (row.race) return row.distanceM === null ? 'Race' : `Race, ${raceDistanceLabel(row.distanceM)}`
  const kind = sessionKindLabel(row.kind)
  return row.distanceM === null ? kind : `${raceDistanceLabel(row.distanceM)} ${kind.toLowerCase()}`
}

/** The day, `1 Dec`, and where the time came from once there is one. */
function rowDetail(row: CheckpointRow): string {
  const day = dayMonthLabel(row.day)
  return row.source === null ? day : `${day} · ${SOURCE_WORDS[row.source]}`
}

/**
 * The row's state as a word in a pill, each drawn its own way so none
 * needs colour: inside the target filled ink, outside it an ink outline,
 * to come an outline in the quiet ink, missed a broken outline, and run
 * without a time a quiet fill.
 */
function Pill({ row, todayDay }: { row: CheckpointRow; todayDay: number }) {
  const [text, look] = pillOf(row, todayDay)
  return (
    <span className={`${styles.pill} ${styles[look]}`} data-look={look}>
      {text}
    </span>
  )
}

type PillLook = 'inside' | 'outside' | 'ahead' | 'missed' | 'quiet'

function pillOf(row: CheckpointRow, todayDay: number): [string, PillLook] {
  switch (row.status) {
    case 'ran':
      if (row.ranS === null) return ['Run, no time', 'quiet']
      if (row.targetS === null) return ['Run', 'quiet']
      return [marginWords(row.targetS, row.ranS), row.ranS <= row.targetS + 0.5 ? 'inside' : 'outside']
    case 'missed':
      return ['Missed', 'missed']
    case 'due':
      return ['No run yet', 'quiet']
    case 'today':
      return ['Today', 'ahead']
    case 'upcoming':
      return [`In ${dayCount(row.day - todayDay)}`, 'ahead']
  }
}
