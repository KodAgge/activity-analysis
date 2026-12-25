import { useQuery } from '@tanstack/react-query'
import { useContext, useRef, useState } from 'react'
import { effortsByRun } from '../api/efforts'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import { WritesContext } from '../api/writes'
import { AboutHeading } from './About'
import { EffortPicker } from './EffortPicker'
import styles from './RunEffort.module.css'

/** The mark's name wherever an effort is asked for, by the title that asks. */
export const EFFORT_ABOUT_NAME = 'What the numbers mean'

/** The effort scale: its ends, the plan's own use of it, and where an effort is stored. */
export const EFFORT_ABOUT = (
  <>
    <p>
      How hard the run felt as a whole, 1 very easy to 10 maximal: the scale the plan gives each session&apos;s effort
      on, such as 7-8/10 for intervals.
    </p>
    <p>
      The training plan reads it at each revision beside heart rate: an easy run that felt 6 or more, or a session well
      above the effort it was planned at, cost more than its numbers say. It is stored in the athlete log, where
      <code> activity-analysis log effort</code> stores it, so either way of setting it is the same.
    </p>
  </>
)

/** The effort in a word, between the scale's two named ends. */
function effortWord(rpe: number): string {
  if (rpe <= 2) return 'very easy'
  if (rpe <= 4) return 'easy'
  if (rpe <= 6) return 'moderate'
  if (rpe <= 8) return 'hard'
  return rpe === 9 ? 'very hard' : 'maximal'
}

/**
 * How hard the run felt, the activity page's section of that name: a rated
 * run says it on one line, with its note, and `Change` opens the control;
 * an unrated one shows the control at once, and keeps it open once a number
 * is tapped, so a note can still be typed. `Done` stores what is not stored
 * yet and closes the control once it is. Draws nothing where the page
 * cannot write (`WritesContext`).
 */
export function RunEffort({ activityId, className }: { activityId: string; className?: string }) {
  const writes = useContext(WritesContext)
  const effortsQuery = useQuery({ ...queries.efforts(), enabled: writes })
  const [editing, setEditing] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const effort = effortsByRun(effortsQuery.data?.items ?? []).get(activityId) ?? null
  const open = effortsQuery.data !== undefined && (editing || effort === null)
  if (open && !editing) setEditing(true)
  if (!writes) return null
  return (
    <section className={className} aria-labelledby="section-effort">
      <div className={styles.head}>
        <AboutHeading
          id="section-effort"
          className={effort === null ? undefined : styles.name}
          name={EFFORT_ABOUT_NAME}
          text={EFFORT_ABOUT}
        >
          How it felt
        </AboutHeading>
        {effort !== null && (
          <>
            <p className={styles.value}>
              {effort.rpe} of 10, {effortWord(effort.rpe)}
            </p>
            <button
              type="button"
              className={styles.change}
              aria-expanded={open}
              onClick={() => (open ? formRef.current?.requestSubmit() : setEditing(true))}
            >
              {open ? 'Done' : 'Change'}
            </button>
          </>
        )}
      </div>
      {effortsQuery.isPending && <p>Loading the effort…</p>}
      {effortsQuery.isError && <p role="alert">Could not load the effort: {describeApiError(effortsQuery.error)}</p>}
      {!open && effort !== null && effort.note !== null && <p className={styles.note}>{effort.note}</p>}
      {open && (
        <EffortPicker
          activityId={activityId}
          effort={effort}
          label="How hard the run felt, 1 to 10"
          onDone={() => setEditing(false)}
          formRef={formRef}
        />
      )}
    </section>
  )
}
