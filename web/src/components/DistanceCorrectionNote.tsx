import type { components } from '../api/schema'
import { distance } from '../format'
import styles from './RecordNote.module.css'

type ActivitySummary = components['schemas']['ActivitySummary']

export interface DistanceCorrectionNoteProps {
  /** `ActivityDetail.summary`, verbatim. */
  summary: Pick<ActivitySummary, 'distance_m' | 'recorded_distance_m' | 'rep_lane' | 'rest_lane'>
}

/**
 * Says that a run's distance is its course's official one rather than what
 * the watch recorded, under the header where `ReclassificationNote` says a
 * run is counted as a walk: both explain why a number here is not the
 * device's. `recompute` scaled every distance and speed of the run to the
 * official distance the athlete gave with `activity-analysis correct
 * distance`, so the splits, the paces and the best efforts on this page all
 * read the course. A track run corrected from its lanes says so instead, and
 * how much of the run they moved is `TrackLanes`' to say. Renders nothing for
 * a run that was not corrected.
 */
export function DistanceCorrectionNote({ summary }: DistanceCorrectionNoteProps) {
  const { distance_m: official, recorded_distance_m: recorded, rep_lane: repLane, rest_lane: restLane } = summary
  if (recorded === null || official === null || official <= 0) return null
  if (repLane !== null) {
    return (
      <p className={styles.note}>
        {`Distance on the track corrected to lane ${repLane} for the reps and ${restLane} for the rest: ` +
          `the watch recorded ${distance(recorded)} for the run.`}
      </p>
    )
  }
  // How far the watch was off, as a share of the course: 9.68 km of a
  // 10 km course is 3.2% short.
  const off = (official - recorded) / official
  const direction = off >= 0 ? 'short' : 'long'
  const percent = `${(Math.abs(off) * 100).toFixed(1)}%`
  return (
    <p className={styles.note}>
      {`Distance corrected to the official course of ${distance(official)}: the watch recorded ` +
        `${distance(recorded)}, ${percent} ${direction}, so every distance, pace and best effort ` +
        'of this run is scaled to the course.'}
    </p>
  )
}
