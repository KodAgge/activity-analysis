import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import type { components } from '../../api/schema'
import { NO_VALUE, calendarDayLabel, duration, localCalendarDay, raceDistanceLabel } from '../../format'
import { DESKTOP_OR_PRINT_QUERY, useMediaQuery } from '../../views/useMediaQuery'
import { Absent } from '../Absent'
import { Card } from '../Card'
import { Status } from '../Status'
import { offByLabel, raceDifference } from './raceScorecardMath'
import styles from './trends.module.css'

type RaceScore = components['schemas']['RaceScore']

/** The races one table lists: a phone shows one table before the older ones, a desktop two side by side. */
const TABLE_ROWS = 4

/** `null` is a race still on its way. */
function ScoreTable({ label, races }: { label: string; races: readonly (RaceScore | null)[] }) {
  return (
    <table className={`${styles.table ?? ''} ${styles.scores ?? ''}`} aria-label={label}>
      <thead>
        <tr>
          <th scope="col">Race</th>
          <th scope="col">Predicted</th>
          <th scope="col">Result</th>
          <th scope="col">Off by</th>
        </tr>
      </thead>
      <tbody>
        {races.map((race, i) =>
          race === null ? (
            <tr key={i}>
              <th scope="row">
                {NO_VALUE}
                <span className={styles.detail}>{NO_VALUE}</span>
              </th>
              <td>{NO_VALUE}</td>
              <td>{NO_VALUE}</td>
              <td>{NO_VALUE}</td>
            </tr>
          ) : (
            <tr key={race.activity_id}>
              <th scope="row">
                {race.distance_m === null ? 'Race' : raceDistanceLabel(race.distance_m)}
                <Link
                  to="/activities/$activityId"
                  params={{ activityId: race.activity_id }}
                  className={`${styles.detail ?? ''} ${styles.link ?? ''}`}
                >
                  {calendarDayLabel(localCalendarDay(race.start_time_utc, race.utc_offset_s))}
                </Link>
              </th>
              {race.distance_m === null ? (
                <td colSpan={3} className={styles.absent}>
                  {race.has_much_faster_part
                    ? 'A part of this run is much faster than the whole. If the whole run was the race, give it its official distance to score it.'
                    : 'No trusted distance and time. Give an outdoor race its official distance to score it.'}
                </td>
              ) : (
                <Figures race={race} />
              )}
            </tr>
          ),
        )}
      </tbody>
    </table>
  )
}

function Figures({ race }: { race: RaceScore }) {
  const difference = raceDifference(race)
  return (
    <>
      <td>
        {race.predicted_time_s === null ? (
          <span className={styles.absent}>No prediction</span>
        ) : (
          <span className={styles.secondaryValue}>{duration(race.predicted_time_s)}</span>
        )}
        {race.predicted_time_s !== null && race.from_best_run === false && (
          <span className={styles.detail}>from the trend</span>
        )}
      </td>
      <td>
        <span className={styles.value}>{duration(race.result_s)}</span>
      </td>
      <td>
        {difference === null ? (
          <span className={styles.absent}>{NO_VALUE}</span>
        ) : difference.seconds === 0 ? (
          <span className={styles.value}>None</span>
        ) : (
          <>
            <span className={styles.value}>{offByLabel(difference.pct)}</span>
            <span className={styles.detail}>{difference.seconds < 0 ? 'faster' : 'slower'}</span>
          </>
        )}
      </td>
    </>
  )
}

/** The newest races in sight, in as many tables as stand side by side, and the older ones folded under them. */
function Scores({ races }: { races: readonly (RaceScore | null)[] }) {
  const wide = useMediaQuery(DESKTOP_OR_PRINT_QUERY)
  const inSight = wide ? 2 * TABLE_ROWS : TABLE_ROWS
  const [first, second] = [races.slice(0, TABLE_ROWS), races.slice(TABLE_ROWS, inSight)]
  const older = races.slice(inSight)
  return (
    <>
      {second.length === 0 ? (
        <ScoreTable label="Newest races" races={first} />
      ) : (
        <div className={styles.pair}>
          <ScoreTable label="Newest races" races={first} />
          <ScoreTable label="Races before those" races={second} />
        </div>
      )}
      {older.length > 0 && (
        <details className={styles.older}>
          <summary className={styles.more}>
            {String(older.length)} older {older.length === 1 ? 'race' : 'races'}
          </summary>
          <ScoreTable label="Older races" races={older} />
        </details>
      )}
    </>
  )
}

const LOADING_RACES: readonly null[] = Array.from({ length: 2 * TABLE_ROWS }, () => null)

function ScorecardAbout() {
  return (
    <>
      <p>
        The race-day time the day before each race, against the result. Each prediction uses only runs from before race
        day, worked out with today&apos;s rules and corrections, so it can differ from what the page showed at the time.
        Races of up to 10 km are set against the best run of the 90 days before, longer ones against the best-efforts
        trend.
      </p>
      <p>
        A race&apos;s distance is its official distance when you have given one. Otherwise it is the standard distance
        that covers nearly the whole run, or, when a warm-up was recorded with it, the longest of the run&apos;s
        strongest efforts, those within 5% of the best in VDOT. A run that reads up to 5% short of a standard distance
        has no result until you give it an official distance. Nor has one where a part is much faster than the whole,
        because a warm-up was recorded with a shorter race or because you faded. If the whole run was the race, its
        official distance scores it.
      </p>
    </>
  )
}

/**
 * What the race-day number was the day before each race, against the
 * result: one row per race, newest first, from `GET /api/predictions/races`.
 */
export function ScorecardCard() {
  const query = useQuery(queries.predictionRaces())
  const wide = useMediaQuery(DESKTOP_OR_PRINT_QUERY)
  if (query.isError) {
    return (
      <Card title="Prediction scorecard">
        <Status failed>Could not load the races: {describeApiError(query.error)}</Status>
      </Card>
    )
  }
  if (query.data?.races.length === 0) {
    return (
      <Card title="Prediction scorecard">
        <Absent
          label="No races yet"
          reason="Mark a run as a race with activity-analysis correct race, and it is set here against the prediction from the day before."
        />
      </Card>
    )
  }
  const races = query.data?.races ?? LOADING_RACES.slice(0, wide ? 2 * TABLE_ROWS : TABLE_ROWS)
  return (
    <Card title="Prediction scorecard" about={<ScorecardAbout />}>
      {query.data === undefined && (
        <p role="status" className={styles.srOnly}>
          Loading the races…
        </p>
      )}
      <Scores races={races} />
    </Card>
  )
}
