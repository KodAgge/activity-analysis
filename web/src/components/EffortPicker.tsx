import { useState } from 'react'
import type { FormEvent } from 'react'
import { MAX_EFFORT_NOTE_LENGTH, RPE_VALUES, useClearEffort, useSetEffort } from '../api/efforts'
import type { RunEffort } from '../api/efforts'
import { describeApiError } from '../api/errors'
import styles from './EffortPicker.module.css'

export interface EffortPickerProps {
  activityId: string
  /** The run's logged effort, or null when it has none. */
  effort: RunEffort | null
  /** Names the ten values for a screen reader, such as `How hard Tuesday 8 December felt`. */
  label: string
}

/** What the last write did, said under the control until the next one starts. */
type Outcome = 'saved' | 'removed' | null

/**
 * How hard a run felt, set with one tap: ten buttons, 1 (very easy) to 10
 * (maximal), the logged one pressed, a note field and a way to remove it.
 *
 * A tap stores that value at once, with the note as typed; the note alone
 * is saved by its own button or Enter once the run has a value, since an
 * effort is a value with an optional note and never a note alone. While a
 * write is on its way its value shows pressed and the buttons wait, so a
 * second tap cannot race the first.
 *
 * Ten across where the box holds each at a thumb's 44 px, two rows of five
 * where it does not, by its own width (a container query), so the same
 * control fits the activity page's column, a plan card and a phone.
 * The scale's anchors and what the plan does with the value are the
 * caller's to explain, in its `About`.
 */
export function EffortPicker({ activityId, effort, label }: EffortPickerProps) {
  const setEffort = useSetEffort()
  const clearEffort = useClearEffort()
  const storedNote = effort?.note ?? ''
  const [note, setNote] = useState(storedNote)
  const [syncedNote, setSyncedNote] = useState(storedNote)
  const [outcome, setOutcome] = useState<Outcome>(null)
  // A note stored by another write, or removed with the effort, replaces
  // what the field holds, the way React adjusts state to a changed prop.
  if (storedNote !== syncedNote) {
    setSyncedNote(storedNote)
    setNote(storedNote)
  }

  const busy = setEffort.isPending || clearEffort.isPending
  const shown = setEffort.isPending ? setEffort.variables.rpe : clearEffort.isPending ? null : (effort?.rpe ?? null)
  const failure = setEffort.error ?? clearEffort.error
  const noteChanged = effort !== null && note.trim() !== storedNote

  const store = (rpe: number) => {
    setOutcome(null)
    clearEffort.reset()
    setEffort.mutate(
      { activityId, rpe, note: note.trim() === '' ? null : note },
      { onSuccess: () => setOutcome('saved') },
    )
  }
  const saveNote = (event: FormEvent) => {
    event.preventDefault()
    if (effort !== null && noteChanged && !busy) store(effort.rpe)
  }
  const remove = () => {
    setOutcome(null)
    setEffort.reset()
    clearEffort.mutate(activityId, { onSuccess: () => setOutcome('removed') })
  }

  return (
    <div className={styles.picker} aria-busy={busy}>
      <div role="group" aria-label={label} className={styles.values}>
        {RPE_VALUES.map((value) => (
          <button
            key={value}
            type="button"
            className={styles.value}
            aria-pressed={shown === value}
            disabled={busy}
            onClick={() => {
              if (shown !== value) store(value)
            }}
          >
            {value}
          </button>
        ))}
      </div>
      <p className={styles.ends} aria-hidden="true">
        <span>Very easy</span>
        <span>Maximal</span>
      </p>
      <form className={styles.noteRow} onSubmit={saveNote}>
        <input
          type="text"
          className={styles.note}
          aria-label={`${label}: note`}
          placeholder={effort === null ? 'Note, saved with the number' : 'Note'}
          maxLength={MAX_EFFORT_NOTE_LENGTH}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {noteChanged && (
          <button type="submit" className={styles.action} disabled={busy}>
            Save note
          </button>
        )}
        {effort !== null && !noteChanged && (
          <button type="button" className={styles.action} disabled={busy} onClick={remove}>
            Remove
          </button>
        )}
      </form>
      {failure !== null ? (
        <p role="alert" className={styles.failure}>
          Could not {clearEffort.error === null ? 'save' : 'remove'} the effort: {describeApiError(failure)}
        </p>
      ) : (
        <p role="status" className={styles.status}>
          {outcome === 'saved' ? 'Saved' : outcome === 'removed' ? 'Removed' : ''}
        </p>
      )}
    </div>
  )
}
