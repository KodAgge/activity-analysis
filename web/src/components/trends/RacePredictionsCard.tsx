import { useQuery } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import type { components } from '../../api/schema'
import { timeLadder } from '../../charts/planChartMath'
import { TrendChart } from '../../charts/TrendChart'
import type { AxisScale } from '../../charts/trendChartMath'
import {
  NO_VALUE,
  distanceKeyLabel,
  duration,
  formatPredictionBand,
  pace,
} from '../../format'
import { DESKTOP_OR_PRINT_QUERY, useMediaQuery } from '../../views/useMediaQuery'
import { Card } from '../Card'
import { Status } from '../Status'
import { RaceDayRules } from './RaceDayRules'
import { raceDayShortfall } from './raceDayShortfall'
import { historySeries, ordinaryRunsModel } from './predictionSeries'
import styles from './trends.module.css'
import type { DayWindow } from './trendsWindow'

type Predictions = components['schemas']['CurrentPredictions']
type Prediction = components['schemas']['Prediction']
type RaceDayTime = components['schemas']['RaceDayTime']

/** The distances a phone shows before the rest are asked for, and the one charted first. */
const FIRST_ON_A_PHONE: readonly string[] = ['5k', '10k', 'half', 'marathon']
const DEFAULT_DISTANCE_KEY = '5k'

/** The rows drawn while the predictions are on their way: the distances `analysis/predictions.py` predicts. */
const EXPECTED_KEYS: readonly string[] = ['1k', '1mi', '3k', '5k', '10k', '15k', 'half', 'marathon']

/** The predicted-time chart's y ladder: whole and half minutes, `timeLadder`'s, as the plan's trajectory. */
function timeAxisScale(lo: number, hi: number): AxisScale {
  const ladder = timeLadder([lo, hi])
  return { min: ladder.min, max: ladder.max, splits: ladder.ticks }
}

/** `1 km, 1 mile, 3 km and 15 km`. */
function namesOf(keys: readonly string[]): string {
  const names = keys.map(distanceKeyLabel)
  const last = names.at(-1) ?? ''
  return names.length < 2 ? last : `${names.slice(0, -1).join(', ')} and ${last}`
}

interface RowProps {
  distanceKey: string
  /** Undefined while the predictions are on their way. */
  prediction: Prediction | undefined
  raceDay: RaceDayTime | undefined
  chosen: boolean
  onChoose: (key: string) => void
}

/**
 * One distance: the race-day time over its range, and the ordinary runs'
 * dimmer, since it reads what typical training supports and sits slower
 * than race day after a breakthrough run; at one weight it read as a second
 * prediction that disagreed with the first. `docs/reference/math/predictions.md`,
 * "Why it runs slow after a breakthrough effort".
 *
 * The whole row presses its button, which draws the distance in the chart.
 */
function PredictionRow({ distanceKey, prediction, raceDay, chosen, onChoose }: RowProps) {
  const loading = prediction === undefined
  const ordinary = prediction === undefined ? undefined : ordinaryRunsModel(prediction)
  return (
    <tr className={chosen ? styles.chosenRow : undefined} data-distance-key={distanceKey}>
      <th scope="row">
        <button
          type="button"
          className={styles.rowButton}
          aria-pressed={chosen}
          disabled={loading}
          onClick={() => onChoose(distanceKey)}
        >
          {distanceKeyLabel(distanceKey)}
        </button>
        <span className={styles.detail}>
          <span className={styles.srOnly}>Race-day pace </span>
          {raceDay === undefined ? NO_VALUE : pace(raceDay.distance_m / raceDay.predicted_time_s)}
        </span>
      </th>
      <td>
        <span className={styles.value}>{raceDay === undefined ? NO_VALUE : duration(raceDay.predicted_time_s)}</span>
        <span className={styles.detail}>
          {raceDay === undefined
            ? NO_VALUE
            : raceDay.low_s === null || raceDay.high_s === null
              ? 'no range yet'
              : formatPredictionBand(raceDay.low_s, raceDay.high_s)}
        </span>
      </td>
      <td>
        <span className={styles.secondaryValue}>
          {ordinary === undefined ? NO_VALUE : duration(ordinary.predicted_time_s)}
        </span>
        {(loading || ordinary !== undefined) && (
          <span className={styles.detail}>
            {ordinary === undefined ? NO_VALUE : formatPredictionBand(ordinary.low_s, ordinary.high_s)}
          </span>
        )}
      </td>
    </tr>
  )
}

interface TableProps {
  /** Undefined while the predictions are on their way. */
  predictions: Predictions | undefined
  chosenKey: string
  onChoose: (key: string) => void
}

/**
 * A row per distance, in the served order on a desktop and on paper. On a
 * phone the four most raced come first and the rest stand behind a button
 * that names them, open when the charted distance is one of them.
 */
function PredictionsTable({ predictions, chosenKey, onChoose }: TableProps) {
  const wide = useMediaQuery(DESKTOP_OR_PRINT_QUERY)
  const keys = predictions?.items.map((item) => item.distance_key) ?? EXPECTED_KEYS
  const first = wide ? keys : keys.filter((key) => FIRST_ON_A_PHONE.includes(key))
  // With none of the four predicted there is nothing to put the rest behind.
  const shown = first.length === 0 ? keys : first
  const rest = keys.filter((key) => !shown.includes(key))
  const [opened, setOpened] = useState<boolean | null>(null)
  const open = opened ?? rest.includes(chosenKey)
  const restId = useId()
  const row = (key: string) => {
    const prediction = predictions?.items.find((item) => item.distance_key === key)
    return (
      <PredictionRow
        key={key}
        distanceKey={key}
        prediction={prediction}
        raceDay={predictions?.race_day.times.find((time) => time.distance_m === prediction?.distance_m)}
        chosen={key === chosenKey}
        onChoose={onChoose}
      />
    )
  }
  return (
    <div className={styles.tableBlock}>
      <table className={`${styles.table ?? ''} ${styles.predictions ?? ''}`}>
        <thead>
          <tr>
            <th scope="col">Distance</th>
            <th scope="col">Race day</th>
            <th scope="col">Ordinary runs</th>
          </tr>
        </thead>
        <tbody>{shown.map(row)}</tbody>
        {rest.length > 0 && (
          <tbody id={restId} hidden={!open}>
            {rest.map(row)}
          </tbody>
        )}
      </table>
      {rest.length > 0 && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={open}
          aria-controls={restId}
          onClick={() => setOpened(!open)}
        >
          {namesOf(rest)}
        </button>
      )}
    </div>
  )
}

function PredictionsAbout({ raceDay }: { raceDay: Predictions['race_day'] | undefined }) {
  return (
    <>
      {raceDay !== undefined && <RaceDayRules raceDay={raceDay} />}
      <p>
        Race day is what the athlete could race now, and above 10 km the best-efforts trend, because one short fast run
        says little about a long race. Ordinary runs read typical training, so they sit slower after a breakthrough run.
      </p>
      <p>
        Choose a distance to draw it. The chart draws the trend: the best efforts and the ordinary runs, each a daily
        VDOT smoothed over 42 days and converted to a time at the distance, fastest at the top, so one run moves neither
        line. Each line carries a band once its history can measure one, and a move inside it is not yet progress. None
        of them is a promise.
      </p>
      <dl className={styles.models}>
        <div>
          <dt>Race day</dt>
          <dd>
            Up to 10 km, the run with the highest VDOT of the last 90 days, over trusted best efforts of at least a
            kilometre, converted to a time at the distance. It is one run and not a mean, so a downhill run, or a GPS
            error the app did not catch, can make it too fast. Treadmill runs and efforts with a caught distance jump
            are left out, and a run given an official distance or its track lanes counts at the corrected distance.
          </dd>
        </div>
        <div>
          <dt>Best efforts</dt>
          <dd>
            The mean of the three highest per-run VDOTs from the last 90 days, over runs with a trusted best effort of at
            least a kilometre, smoothed over 42 days and converted to a time at the distance. Three runs rather than one,
            so a single 5 km and 10 km from the same run cannot fill the mean. Its band is where the best run of the
            following four weeks fell against it on two days in three, over the four-week stretches that held a race-like
            effort, so it is drawn once the history holds a year of such days. It sits mostly on the fast side, because
            the mean trails a rise.
          </dd>
        </div>
        <div>
          <dt>Ordinary runs</dt>
          <dd>
            The smoothed heart rate VO2max, calibrated against the VDOT of the nearby best 5 km and then inverted to a
            time, so it needs no maximal effort. It reads typical training rather than the best recent effort, and
            carries its own band, from one residual standard deviation of that calibration either side.
          </dd>
        </div>
      </dl>
    </>
  )
}

export interface RacePredictionsCardProps {
  window: DayWindow
  allTime: boolean
  /** The distance the reader chose to chart, or null before they have. */
  distanceKey: string | null
  onDistance: (key: string) => void
}

/**
 * What a race would take today, a row per distance, with the chosen
 * distance's predicted time over the period beside it.
 *
 * Only an empty `items` is an absence, and leaves the card out. `insufficient_data` is set whenever
 * either source could not produce a model (`docs/reference/api.md`), so a
 * history with best efforts but no heart-rate estimate still has every
 * best-effort prediction: a partial insufficiency shows `reason`, the API's
 * own prose, beside the table rather than in place of it.
 */
export function RacePredictionsCard({ window, allTime, distanceKey, onDistance }: RacePredictionsCardProps) {
  const query = useQuery(queries.predictions())
  const data = query.data
  // The chosen distance, or the first one listed when it is not among them.
  const wanted = distanceKey ?? DEFAULT_DISTANCE_KEY
  const active = data?.items.find((item) => item.distance_key === wanted) ?? data?.items[0]
  const history = useQuery({
    ...queries.predictionHistory(active?.distance_m ?? 0),
    enabled: active !== undefined,
  })
  const series = useMemo(() => historySeries(history.data?.points, active, window), [history.data, active, window])

  if (query.isError) {
    return (
      <Card title="Race predictions">
        <Status failed>Could not load the predictions: {describeApiError(query.error)}</Status>
      </Card>
    )
  }
  if (data?.items.length === 0) return null
  const chosenKey = active?.distance_key ?? wanted
  const partialReason = data?.insufficient_data === true ? (data.reason ?? null) : null
  // What is missing, in the open. Under the table and the chart,
  // so that neither moves when the card has one to say.
  const notes = [data === undefined ? null : raceDayShortfall(data.race_day), partialReason].filter((n) => n !== null)
  const name = distanceKeyLabel(chosenKey)
  return (
    <Card title="Race predictions" about={<PredictionsAbout raceDay={data?.race_day} />}>
      <div className={styles.pair}>
        <PredictionsTable predictions={data} chosenKey={chosenKey} onChoose={onDistance} />
        <div className={styles.pairPart}>
          <h3 className={styles.partHeading}>{name} over time</h3>
          {history.isError ? (
            <Status failed>Could not load the predicted times: {describeApiError(history.error)}</Status>
          ) : (
            <TrendChart
              series={series}
              yLabel="time"
              formatValue={duration}
              formatTick={duration}
              invertY
              yScale={timeAxisScale}
              emptyReason={
                allTime
                  ? 'No run has a predicted time at this distance yet.'
                  : 'No run in this period has a predicted time at this distance.'
              }
              ariaLabel={`Predicted ${name} time`}
              height="hero-on-desktop"
              {...(history.data === undefined ? { loading: 'Loading the predicted times…' } : {})}
            />
          )}
        </div>
      </div>
      {notes.map((note) => (
        <p key={note} className={styles.caveat} role="note">
          {note}
        </p>
      ))}
    </Card>
  )
}
