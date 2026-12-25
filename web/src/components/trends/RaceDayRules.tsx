import { Link } from '@tanstack/react-router'
import type { components } from '../../api/schema'
import { calendarDayLabel, duration, localCalendarDay, raceDistanceLabel } from '../../format'
import { trackCaveat } from './trackCaveat'
import styles from './trends.module.css'

type RaceDay = components['schemas']['RaceDay']

/**
 * How the predictions table's race-day times are chosen, over every distance,
 * for the card's `About`: the best run they come from, with its day and a
 * link, where the trend takes over, how often a past race fell within the
 * range or how many a range takes, and `trackCaveat`. `RaceDayNote` says the
 * part of it that holds at the one distance of a plan's goal. Downhill is
 * not corrected and is said under `Race day` further down the same pop-up.
 */
export function RaceDayRules({ raceDay }: { raceDay: RaceDay }) {
  const { run, max_distance_m: maxM, races, races_needed: needed } = raceDay
  const max = raceDistanceLabel(maxM)
  const caveat = trackCaveat(raceDay)
  return (
    <>
      <p>
        Up to {max}, race day is your best run of the last 90 days
        {run === null ? (
          '.'
        ) : (
          <>
            :{' '}
            <Link to="/activities/$activityId" params={{ activityId: run.activity_id }} className={styles.link}>
              {raceDistanceLabel(run.distance_m)} in {duration(run.elapsed_time_s)} on{' '}
              {calendarDayLabel(localCalendarDay(run.start_time_utc, run.utc_offset_s))}
            </Link>
            .
          </>
        )}{' '}
        Above that it is the best-efforts trend.
        {run !== null &&
          (races >= needed
            ? ` Two in three of ${String(races)} past races fell within the range.`
            : ` A range up to ${max} takes ${String(needed)} past races, and you have ${String(races)}.`)}
      </p>
      {caveat !== null && <p>{caveat}</p>}
    </>
  )
}
