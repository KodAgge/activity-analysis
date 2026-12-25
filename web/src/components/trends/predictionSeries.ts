import type { components } from '../../api/schema'
import { PREDICTION_COLOR_VAR, breakAtGaps } from '../../charts/progressionMath'
import type { TrendSeries } from '../../charts/trendChartMath'
import { localCalendarTime, raceModelLabel } from '../../format'
import { inWindow, type DayWindow } from './trendsWindow'

type Prediction = components['schemas']['Prediction']
type RaceModel = Prediction['models'][number]
type PredictionHistoryPoint = components['schemas']['PredictionHistoryPoint']

/**
 * `RaceModel.source` for the calibrated prediction from ordinary running,
 * as opposed to the one from the athlete's own best efforts.
 */
const ORDINARY_RUNS_SOURCE = 'ordinary_runs'

export function ordinaryRunsModel(prediction: Prediction): RaceModel | undefined {
  return prediction.models.find((model) => model.source === ORDINARY_RUNS_SOURCE)
}

/** Each model's band, keyed once and tinted in its line's colour. */
const BANDS = {
  best_efforts: { label: `${raceModelLabel('best_efforts')} range`, colorVar: PREDICTION_COLOR_VAR.best_efforts },
  ordinary_runs: { label: `${raceModelLabel('ordinary_runs')} range`, colorVar: PREDICTION_COLOR_VAR.ordinary_runs },
} as const
type Model = keyof typeof BANDS
const MODELS: readonly Model[] = ['best_efforts', 'ordinary_runs']

/**
 * The predicted times at one distance over the window: one point per run, on
 * the run's own wall clock. Each model's band edges are its served low and
 * high times, which the chart fills between; a model's edges are left out
 * when no point in the window carries both, as none carries the best-efforts
 * edges until a year of days has been scored around race-like efforts, so no
 * empty band is keyed.
 *
 * `points` is undefined while they are on their way: the key then holds the
 * bands `prediction` carries today, which are the ones to come, or both
 * while `prediction` is on its way too, so that the key does not gain a line
 * on a phone when they arrive.
 */
export function historySeries(
  points: readonly PredictionHistoryPoint[] | undefined,
  prediction: Prediction | undefined,
  window: DayWindow,
): TrendSeries[] {
  const t = (point: PredictionHistoryPoint) => localCalendarTime(point.start_time_utc, point.utc_offset_s)
  const shown = (points ?? []).filter((point) => inWindow(Math.floor(t(point)), window))
  // Each line breaks where runs are more than the smoothing window apart.
  const line = (label: string, field: keyof PredictionHistoryPoint, model: Model, edge: boolean): TrendSeries => ({
    label,
    colorVar: PREDICTION_COLOR_VAR[model],
    ...(edge ? { edge: true, band: BANDS[model] } : {}),
    points: breakAtGaps(
      shown.map((point) => {
        const value = point[field]
        return { t: t(point), v: typeof value === 'number' ? value : null }
      }),
    ),
  })
  const banded = (model: Model): boolean => {
    if (points === undefined) {
      if (prediction === undefined) return true
      const today = prediction.models.find((m) => (m.source === ORDINARY_RUNS_SOURCE) === (model === 'ordinary_runs'))
      return today !== undefined && today.low_s !== null && today.high_s !== null
    }
    return shown.some((point) => point[`${model}_low_s`] !== null && point[`${model}_high_s`] !== null)
  }
  return [
    ...MODELS.map((model) => line(raceModelLabel(model), `${model}_s`, model, false)),
    ...MODELS.filter(banded).flatMap((model) => [
      line(`${raceModelLabel(model)}, faster end`, `${model}_low_s`, model, true),
      line(`${raceModelLabel(model)}, slower end`, `${model}_high_s`, model, true),
    ]),
  ]
}
