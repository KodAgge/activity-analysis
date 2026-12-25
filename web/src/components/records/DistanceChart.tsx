import { useQuery } from '@tanstack/react-query'
import { describeApiError, isNotFoundError } from '../../api/errors'
import { queries } from '../../api/queries'
import { PlotLoading } from '../../charts/PlotLoading'
import { ProgressionMark, ProgressionScatter } from '../../charts/ProgressionScatter'
import {
  MIN_PREDICTION_DISTANCE_M,
  PREDICTION_BAND_ALPHA,
  PREDICTION_COLOR_VAR,
  withinRecordRange,
} from '../../charts/progressionMath'
import { distanceKeyLabel, raceModelLabel } from '../../format'
import { Absent } from '../Absent'
import { Status } from '../Status'
import { effortCounts } from './effortCopy'
import styles from './records.module.css'

const BEST_EFFORTS_COLOR = `var(${PREDICTION_COLOR_VAR.best_efforts})`
const ORDINARY_RUNS_COLOR = `var(${PREDICTION_COLOR_VAR.ordinary_runs})`

/**
 * How many efforts the chart holds, for the mark by its title: nothing until
 * they are in, and nothing where they could not be loaded, which
 * `DistanceChart` says in the open.
 */
export function EffortCounts({ distanceKey }: { distanceKey: string }) {
  const { data } = useQuery(queries.progression(distanceKey))
  if (data === undefined) return null
  return <p>{effortCounts(data, withinRecordRange(data.items, data.distance_m).omitted)}</p>
}

/**
 * Every effort at one distance over time: how the athlete got to each entry
 * in the ladder, and why a faster effort did not count.
 *
 * Eligibility and records are the analysis layer's decisions, carried on
 * each point, and the API's own `ineligible_reason` is shown verbatim in the
 * readout. An effort that does not count is always drawn, hollow: hiding
 * those would misrepresent the training, and drawing them like the others
 * would let an effort across a distance jump look like a record.
 *
 * A distance no run reaches is a 404, stated as an absence.
 */
export function DistanceChart({ distanceKey }: { distanceKey: string }) {
  const progression = useQuery(queries.progression(distanceKey))
  const data = progression.data
  // In metres from the payload, as not every key is a distance in metres.
  // Asked for from 1 km up, which is where the API accepts it.
  const distanceM = data?.distance_m
  const predictsHere = distanceM !== undefined && distanceM >= MIN_PREDICTION_DISTANCE_M
  const history = useQuery({ ...queries.predictionHistory(distanceM ?? 0), enabled: predictsHere })

  if (progression.isError) {
    if (isNotFoundError(progression.error)) {
      return <Absent label="No efforts yet" reason="A distance gets its chart once a run has covered it." />
    }
    return <Status failed>Could not load the efforts: {describeApiError(progression.error)}</Status>
  }

  const points = predictsHere ? history.data?.points : undefined
  // Kept free in the key until the answer says whether there are lines to name.
  const linesPending = data === undefined || (predictsHere && history.isPending)
  const bandDrawn =
    linesPending || points?.some((p) => p.best_efforts_low_s !== null && p.best_efforts_high_s !== null) === true

  return (
    <>
      {data === undefined ? (
        <div className={styles.plotRoom}>
          <PlotLoading statuses={[{ text: 'Loading every effort…', loading: true }]} />
        </div>
      ) : (
        <ProgressionScatter
          points={data.items}
          distanceM={data.distance_m}
          predictions={points}
          ageGradeBands
          ariaLabel={`Every effort at ${distanceKeyLabel(data.distance_key)} over time`}
        />
      )}
      <div className={styles.keys}>
        {/* The swatches are the chart's own marks, drawn by the chart's own
            module, so the key cannot drift from the panel. */}
        <ul className={styles.legend} aria-label="Point styles">
          <li className={styles.legendItem}>
            <ProgressionMark style="record" />
            Record
          </li>
          <li className={styles.legendItem}>
            <ProgressionMark style="eligible" />
            Counts
          </li>
          <li className={styles.legendItem}>
            <ProgressionMark style="ineligible" />
            Does not count
          </li>
        </ul>
        {(linesPending || (points !== undefined && points.length > 0)) && (
          <div className={styles.lines}>
            {predictsHere && linesPending && (
              <p className={styles.linesStatus} role="status">
                Loading the predicted times…
              </p>
            )}
            <ul
              className={linesPending ? `${styles.legend ?? ''} ${styles.room ?? ''}` : styles.legend}
              aria-label="Predicted time"
            >
              <li className={styles.legendItem}>
                <span
                  className={styles.lineSwatch}
                  style={{
                    backgroundImage: `linear-gradient(${BEST_EFFORTS_COLOR}, ${BEST_EFFORTS_COLOR})`,
                    backgroundColor: bandDrawn
                      ? `color-mix(in srgb, ${BEST_EFFORTS_COLOR} ${String(PREDICTION_BAND_ALPHA * 100)}%, transparent)`
                      : undefined,
                  }}
                />
                Best-efforts prediction{bandDrawn && ', shaded range'}
              </li>
              <li className={styles.legendItem}>
                <span
                  className={styles.lineSwatch}
                  style={{ backgroundImage: `linear-gradient(${ORDINARY_RUNS_COLOR}, ${ORDINARY_RUNS_COLOR})` }}
                />
                {raceModelLabel('ordinary_runs')}
              </li>
            </ul>
          </div>
        )}
      </div>
      {predictsHere && history.isError && (
        <Status failed>Could not load the predicted times: {describeApiError(history.error)}</Status>
      )}
    </>
  )
}
