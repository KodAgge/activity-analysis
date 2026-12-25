import { useEffect, useEffectEvent, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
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
  /**
   * Given where the host closes the control. Submitting the form then takes
   * the place of `Save note`: it stores what is not stored yet and calls
   * this once nothing is left to store.
   */
  onDone?: () => void
  /** The note's form, for a host whose own button submits it. */
  formRef?: RefObject<HTMLFormElement | null>
}

/**
 * How hard a run felt, set with one tap: ten buttons, 1 (very easy) to 10
 * (maximal), the logged one pressed, a note field and a way to remove it.
 *
 * A tap stores that value at once, with the note as typed; the note alone
 * is saved by its own button or Enter once the run has a value, since an
 * effort is a value with an optional note and never a note alone. While a
 * write is on its way its value shows pressed and the buttons wait, so a
 * second tap cannot race the first. A write that failed leaves the stored
 * value pressed; tapping that one drops the failed choice.
 *
 * Ten across where the box holds each at a thumb's 44 px, two rows of five
 * where it does not, by its own width (a container query), so the same
 * control fits the activity page's column, a plan card and a phone.
 * The scale's anchors and what the plan does with the value are the
 * caller's to explain, in its `About`.
 */
export function EffortPicker({ activityId, effort, label, onDone, formRef }: EffortPickerProps) {
  const setEffort = useSetEffort()
  const clearEffort = useClearEffort()
  const storedNote = effort?.note ?? ''
  const [note, setNote] = useState(storedNote)
  const [syncedNote, setSyncedNote] = useState(storedNote)
  const [closing, setClosing] = useState(false)
  // A note stored by another write, or removed with the effort, replaces
  // what the field holds, the way React adjusts state to a changed prop,
  // unless the reader has typed one that is not stored.
  if (storedNote !== syncedNote) {
    setSyncedNote(storedNote)
    if (note.trim() === syncedNote) setNote(storedNote)
  }

  const busy = setEffort.isPending || clearEffort.isPending
  const shown = setEffort.isPending ? setEffort.variables.rpe : clearEffort.isPending ? null : (effort?.rpe ?? null)
  const failure = setEffort.error ?? clearEffort.error
  const noteChanged = effort !== null && note.trim() !== storedNote

  const store = (rpe: number) => {
    clearEffort.reset()
    setEffort.mutate({ activityId, rpe, note: note.trim() === '' ? null : note.trim() })
  }
  const remove = () => {
    setEffort.reset()
    clearEffort.mutate(activityId)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (effort === null) return
    if (onDone === undefined) {
      if (noteChanged && !busy) store(effort.rpe)
      return
    }
    if (busy) {
      setClosing(true)
      return
    }
    const rpe = setEffort.isError ? setEffort.variables.rpe : effort.rpe
    if (noteChanged || rpe !== effort.rpe) {
      store(rpe)
      setClosing(true)
    } else if (clearEffort.isError) {
      remove()
      setClosing(true)
    } else {
      onDone()
    }
  }

  // Failed, or removed, which leaves an unrated run's control open.
  if (closing && !busy && !setEffort.isSuccess) setClosing(false)

  const finish = useEffectEvent((stored: RunEffort, sentNote: string) => {
    // A note typed while the write was on its way is still to be stored.
    if (note.trim() !== sentNote) store(stored.rpe)
    else onDone?.()
  })
  const stored = setEffort.data
  const sentNote = setEffort.variables?.note ?? ''
  useEffect(() => {
    if (closing && stored !== undefined) finish(stored, sentNote)
  }, [closing, stored, sentNote])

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
              if (shown !== value) {
                store(value)
                return
              }
              setEffort.reset()
              clearEffort.reset()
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
      <form ref={formRef} className={styles.noteRow} onSubmit={submit}>
        <input
          type="text"
          className={styles.note}
          aria-label={`${label}: note`}
          placeholder={effort === null ? 'Note, saved with the number' : 'Note'}
          maxLength={MAX_EFFORT_NOTE_LENGTH}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {noteChanged && onDone === undefined && (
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
          {setEffort.isSuccess ? 'Saved' : clearEffort.isSuccess ? 'Removed' : ''}
        </p>
      )}
    </div>
  )
}
