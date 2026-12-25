import { Link } from '@tanstack/react-router'
import type { components } from '../api/schema'
import { calendarDayLabel, duration, localCalendarDay, raceDistanceLabel } from '../format'
import styles from './RaceDayNote.module.css'

type RaceDay = components['schemas']['RaceDay']

/**
 * What a goal's race-day time rests on: the run it is, with its day and a
 * link, and how wide it is or that too few races say, or, above the best
 * run's reach, that it is the trend. `trends/RaceDayRules.tsx` says both
 * rules behind the predictions card's mark, whose table lists every distance.
 *
 * The run's own faults come with it: a track run at the watch's distance
 * may set too fast a time. Downhill is not corrected and is said in the
 * predictions table's `About`.
 */
export function RaceDayNote({ raceDay, distanceM }: { raceDay: RaceDay; distanceM: number }) {
  const { run, max_distance_m: maxM, races, races_needed: needed } = raceDay
  if (distanceM > maxM) {
    return (
      <p className={styles.note}>
        Above {raceDistanceLabel(maxM)} the time is the best-efforts trend, because one short fast run says little about
        a long race.
      </p>
    )
  }
  if (run === null) {
    return <p className={styles.note}>There is no best run in the last 90 days to predict from.</p>
  }
  return (
    <p className={styles.note}>
      Your best run of the last 90 days:{' '}
      <Link to="/activities/$activityId" params={{ activityId: run.activity_id }} className={styles.run}>
        {raceDistanceLabel(run.distance_m)} in {duration(run.elapsed_time_s)} on{' '}
        {calendarDayLabel(localCalendarDay(run.start_time_utc, run.utc_offset_s))}
      </Link>
      .
      {run.is_uncorrected_track &&
        ' That was on a track at the watch’s own distance, which usually reads long, so the time may be too fast.'}{' '}
      {races >= needed
        ? `Two in three of ${String(races)} past races fell within the range.`
        : `${String(races)} past ${races === 1 ? 'race is' : 'races are'} too few for a range, which takes ${String(needed)}.`}
    </p>
  )
}
