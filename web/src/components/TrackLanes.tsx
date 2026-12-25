import { useQuery } from '@tanstack/react-query'
import { useContext, useState } from 'react'
import type { FormEvent } from 'react'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import { DEFAULT_REST_LANE, LANES, useClearTrackLanes, useSetTrackLanes } from '../api/trackLanes'
import type { TrackLanes as StoredLanes } from '../api/trackLanes'
import { WritesContext } from '../api/writes'
import type { components } from '../api/schema'
import { distance, distanceKeyLabel } from '../format'
import { About } from './About'
import { SelectField } from './Field'
import styles from './TrackLanes.module.css'

type ActivitySummary = components['schemas']['ActivitySummary']
type TrackLaneRecords = components['schemas']['TrackLaneRecords']

/** What the lanes change, for the mark by the control's title. */
export const LANES_ABOUT_NAME = 'What the lanes change'

export const LANES_ABOUT = (
  <>
    <p>
      A lap is 400 m in lane 1 and 7.67 m longer for each lane outwards, and a watch usually reads a track long. Give the
      average lane, halves included, and the time on the track is measured along it instead. The way to and from the track
      keeps the watch&apos;s distance.
    </p>
    <p>
      Reps are the time on the track at 80% or more of the session&apos;s fast pace. Everything slower is rest, a warm-up
      or cool-down on the track included. If a rep held a slower part, give both the same lane.
    </p>
    <p>
      Paces, laps, best efforts and the race predictions follow from the corrected distance.{' '}
      <code>activity-analysis correct lanes</code> sets the same lanes.
    </p>
  </>
)

/**
 * The lanes a track run was run in, for its activity page: nothing where
 * the page cannot write (`WritesContext`), and the server's reason when the
 * lanes cannot be loaded.
 */
export function TrackLanes({ activityId }: { activityId: string }) {
  const writes = useContext(WritesContext)
  const query = useQuery({ ...queries.trackLanes(activityId), enabled: writes })
  if (!writes) return null
  if (query.isPending) return <p>Loading the lanes…</p>
  if (query.isError) return <p role="alert">Could not load the lanes: {describeApiError(query.error)}</p>
  const { lanes } = query.data
  // Keyed by what is stored, so the two choices start again from it after a write.
  return (
    <LaneForm key={`${lanes?.rep_lane}/${lanes?.rest_lane}`} activityId={activityId} stored={query.data} />
  )
}

/**
 * The lanes asked for where a run's effort is, on the Plan: only for a track
 * run still at the watch's own distance, and only when a lane could be used.
 * It can be left unanswered. Once asked it stays for as long as it is on
 * screen, so a save is seen to have worked.
 */
export function LanePrompt({ run, when }: { run: ActivitySummary; when: string }) {
  const writes = useContext(WritesContext)
  const asks = writes && run.surface === 'track' && run.recorded_distance_m === null
  const query = useQuery({ ...queries.trackLanes(run.activity_id), enabled: asks })
  const [asked, setAsked] = useState(false)
  if (!asks || !query.isSuccess) return null
  const { lanes, state, reason } = query.data
  if (!asked) {
    if (lanes !== null || state !== 'none' || reason !== null) return null
    setAsked(true)
  }
  return (
    <div role="group" aria-label={`Average lane ${when}`} className={styles.prompt}>
      <div className={styles.promptTitle}>
        <About name={LANES_ABOUT_NAME} beside="Average lane">
          {LANES_ABOUT}
        </About>
      </div>
      <LaneForm
        key={`${lanes?.rep_lane}/${lanes?.rest_lane}`}
        activityId={run.activity_id}
        stored={query.data}
      />
    </div>
  )
}

const RECOMPUTE = (
  <>
    The next <code>pull</code> or <code>ingest</code> recomputes, or run <code>activity-analysis recompute</code>, then
    reload this page.
  </>
)

/**
 * What the stored lanes do to this page's numbers, and whether they have.
 *
 * In the open rather than behind `About`: a lane saved and not yet
 * recomputed leaves every distance on the page as it was, which would
 * otherwise read as a save that failed.
 */
function LaneState({ stored }: { stored: StoredLanes }) {
  const { state, effect, reason, official_distance_m: official } = stored
  if (state === 'overridden' && official !== null) {
    return (
      <p>
        This run has an official distance of {distance(official)}, which wins over any lane. Remove it with{' '}
        <code>activity-analysis correct distance</code> to use lanes.
      </p>
    )
  }
  if (reason !== null) {
    return stored.lanes === null ? (
      <p>No lane can be used on this run: {reason}</p>
    ) : (
      <p className={styles.pending}>These lanes cannot be used, so no recompute applies them: {reason}</p>
    )
  }
  const change = effect !== null && (
    <p>
      On the track: {distance(effect.on_track_recorded_m)} by the watch, {distance(effect.on_track_corrected_m)} along
      these lanes. The whole run: {distance(effect.run_recorded_m)} by the watch, {distance(effect.run_corrected_m)}{' '}
      corrected.
    </p>
  )
  return (
    <>
      {change}
      {state === 'pending' && stored.lanes !== null && (
        <p className={styles.pending}>Saved, but not in this page&apos;s numbers yet. {RECOMPUTE}</p>
      )}
      {state === 'pending' && stored.lanes === null && (
        <p className={styles.pending}>
          Removed, but this page still shows the corrected numbers. {RECOMPUTE}
        </p>
      )}
      {state === 'not_applied' && (
        <p className={styles.pending}>
          The last recompute could not use these lanes, so this run is as the watch recorded it.
        </p>
      )}
      {effect !== null && effect.rep_warning !== null && <p className={styles.warning}>{effect.rep_warning}</p>}
    </>
  )
}

function LaneSelect({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string
  value: number | null
  onChange: (lane: number) => void
  disabled: boolean
}) {
  return (
    <SelectField
      label={label}
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {value === null && (
        <option value="" disabled>
          Choose
        </option>
      )}
      {LANES.map((lane) => (
        <option key={lane} value={lane}>
          Lane {lane}
        </option>
      ))}
    </SelectField>
  )
}

/** `1 km`, `1 km and 5 km`, or `1 km, 1 mile and 5 km`. */
function distanceList(keys: readonly string[]): string {
  const labels = keys.map(distanceKeyLabel)
  const last = labels.pop() ?? ''
  return labels.length === 0 ? last : `${labels.join(', ')} and ${last}`
}

/** What saving the chosen lanes, or removing the stored ones, does to the records; nothing when it touches none. */
function RecordWarning({ records, removing }: { records: TrackLaneRecords; removing: boolean }) {
  const { held, may_set: maySet } = records
  if (held.length === 0 && maySet.length === 0) return null
  return (
    <div role="status" className={removing ? styles.state : styles.warning}>
      {held.length > 0 && (
        <p>
          This run holds your record at {distanceList(held)}. {removing ? 'Removing the lanes' : 'Saving these lanes'}{' '}
          changes those times at the next recompute, and another run may take a record over.
        </p>
      )}
      {maySet.length > 0 && (
        <p>
          {removing ? 'Without the lanes' : 'With these lanes'} this run may {held.length > 0 && 'also '}set your record
          at {distanceList(maySet)}.
        </p>
      )}
    </div>
  )
}

function LaneForm({ activityId, stored }: { activityId: string; stored: StoredLanes }) {
  const { lanes } = stored
  const set = useSetTrackLanes(activityId)
  const clear = useClearTrackLanes(activityId)
  const [rep, setRep] = useState<number | null>(lanes?.rep_lane ?? null)
  const [rest, setRest] = useState(lanes?.rest_lane ?? DEFAULT_REST_LANE)

  const busy = set.isPending || clear.isPending
  const changed = rep !== null && (rep !== lanes?.rep_lane || rest !== lanes.rest_lane)
  const failure = set.error ?? clear.error
  // What the one button on offer would do to the records: Save the choice, or Remove what is stored.
  const next = changed ? { rep, rest } : null
  const recordsQuery = useQuery({
    ...queries.trackLaneRecords(activityId, next),
    enabled: (changed || lanes !== null) && !busy,
  })
  // Held back until the warning is known, so a quick press cannot outrun it.
  const checking = changed && recordsQuery.isPending
  // With lanes stored they can still be changed or removed, whatever the reason.
  const unusable = stored.reason !== null && lanes === null

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!changed || busy || checking) return
    clear.reset()
    set.mutate({ repLane: rep, restLane: rest })
  }

  return (
    <div className={styles.lanes} aria-busy={busy}>
      <form className={styles.row} onSubmit={save}>
        <LaneSelect label="Reps" value={rep} onChange={setRep} disabled={busy || unusable} />
        <LaneSelect label="Rest" value={rest} onChange={setRest} disabled={busy || unusable} />
        {(lanes === null || changed) && (
          <button type="submit" className={styles.action} disabled={busy || !changed || checking}>
            Save
          </button>
        )}
        {lanes !== null && !changed && (
          <button
            type="button"
            className={styles.action}
            disabled={busy}
            onClick={() => {
              set.reset()
              clear.mutate()
            }}
          >
            Remove
          </button>
        )}
      </form>
      {recordsQuery.isSuccess && <RecordWarning records={recordsQuery.data} removing={!changed} />}
      {changed && recordsQuery.isError && (
        <p className={styles.warning}>Could not check whether these lanes change a record.</p>
      )}
      {failure !== null && (
        <p role="alert" className={styles.warning}>
          Could not {set.error === null ? 'remove' : 'save'} the lanes: {describeApiError(failure)}
        </p>
      )}
      <div role="status" className={styles.state}>
        <LaneState stored={stored} />
      </div>
    </div>
  )
}
