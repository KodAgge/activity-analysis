import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { effortsByRun } from '../api/efforts'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import { WritesContext } from '../api/writes'
import { About } from './About'
import { EffortPicker } from './EffortPicker'

/**
 * The scale's explanation, folded behind `About` wherever an effort is
 * asked for: the ends, the plan's own use of the scale, and where it goes.
 */
export function EffortAbout({ className }: { className?: string }) {
  return (
    <About summary="What the numbers mean" className={className}>
      <p>
        How hard the run felt as a whole, 1 very easy to 10 maximal: the scale the plan gives each session&apos;s
        effort on, such as 7-8/10 for intervals.
      </p>
      <p>
        The training plan reads it at each revision beside heart rate: an easy run that felt 6 or more, or a session
        well above the effort it was planned at, cost more than its numbers say. It is stored in the athlete log, where
        <code> activity-analysis log effort</code> stores it, so either way of setting it is the same.
      </p>
    </About>
  )
}

/**
 * One run's effort control with the logged value, for the activity page:
 * nothing until the efforts have loaded, and the server's reason when they
 * cannot be. Draws nothing where the page cannot write (`WritesContext`).
 */
export function RunEffort({ activityId, label }: { activityId: string; label: string }) {
  const writes = useContext(WritesContext)
  const effortsQuery = useQuery({ ...queries.efforts(), enabled: writes })
  if (!writes) return null
  if (effortsQuery.isPending) return <p>Loading the effort…</p>
  if (effortsQuery.isError) {
    return <p role="alert">Could not load the effort: {describeApiError(effortsQuery.error)}</p>
  }
  const effort = effortsByRun(effortsQuery.data.items).get(activityId) ?? null
  return <EffortPicker activityId={activityId} effort={effort} label={label} />
}
