import type { components } from '../api/schema'
import {
  calendarDayLabel,
  calendarDayOfDate,
  checkpointLabel,
  dayMonthLabel,
  duration,
  formatPredictionBand,
  localCalendarDay,
  raceDistanceLabel,
} from '../format'
import {
  LABEL_CHAR_PX,
  LABEL_LINE_PX,
  boxesOverlap,
  clearestBox,
  labelBox,
  PLAN_CHART_FALLBACK_WIDTH_PX,
  hoverDays,
  linearScale,
  placeStripLabels,
  pointOn,
  spanEndLabels,
  timeLadder,
  trajectoryLayout,
  trajectoryDays,
} from './planChartMath'
import type { LabelBox } from './planChartMath'
import {
  PREDICTION_BAND_ALPHA,
  PREDICTION_COLOR_VAR,
  bandPolygon,
  bandRuns,
  breakAtGaps,
  diamondPath,
  splitAtNulls,
} from './progressionMath'
import { expectedAt, gapWords } from '../components/plan/planProgressMath'
import type { PlanGap } from '../components/plan/planProgressMath'
import { ASSESSED_BY_TREND, NO_BEST_RUN, trendStandingStats } from '../components/plan/trendStanding'
import type { TrendStanding } from '../components/plan/trendStanding'
import { PlanChartStats } from './PlanChartStats'
import type { PlanChartStat } from './PlanChartStats'
import { settledText } from './chartStatus'
import type { ChartStatus } from './chartStatus'
import { PlotLoading } from './PlotLoading'
import { usePanelWidth } from './usePanelWidth'
import { useSvgHover } from './useSvgHover'
import { ChartReadout, ReadoutGuide, type ReadoutRow } from './ChartReadout'
import styles from './PlanTrajectory.module.css'

type PredictionHistoryPoint = components['schemas']['PredictionHistoryPoint']
type ExpectedRaceTime = components['schemas']['ExpectedRaceTime']
type RaceDay = components['schemas']['RaceDay']

/** A checkpoint dated by its session, as `planMath.checkpointSessions` gives it. */
export interface PlanTrajectoryCheckpoint {
  sessionId: string
  /** The session's local calendar date. */
  date: string
  /** The session's kind, `time_trial` and the rest. */
  kind: string
  title: string
  /** The distance the checkpoint's target is at. */
  targetDistanceM: number | null
  description: string
  targetS: number | null
}

export interface PlanTrajectoryProps {
  /** The shown version's `expected_race_time`: its estimate and race day, or why there is no line. */
  raceTime: ExpectedRaceTime
  /** `planMath.expectedLine`: the shown version's expected time per local date, empty for a version without one. */
  expected: { date: string; valueS: number }[]
  /** `GET /api/predictions/history` at the goal distance, oldest first. */
  history: PredictionHistoryPoint[]
  /** The goal's target time, in seconds. */
  targetS: number
  /** The race's local calendar date, the right end of the axis; nothing after it is drawn. */
  raceDate: string
  /** `planMath.measuredFrom`: the measured lines start at the first run on or after it. */
  measuredFrom: string
  checkpoints: PlanTrajectoryCheckpoint[]
  /** Why the measured lines are missing, while the history loads or after it failed; null once it is in. */
  measuredNote: ChartStatus | null
  /** The history's `race_day`: what the best recent run says could be raced today, and what it rests on. */
  predictedToday?: RaceDay | null
  /**
   * `trendStanding`: the trend against the plan and the target, as the
   * on-track card states it, its gap marked on the chart. Null for a goal
   * at a distance nothing is predicted for.
   */
  standing: TrendStanding | null
}

/** The name of the ordinary runs' line, drawn on it. */
const ORDINARY_RUNS = 'Ordinary runs'

/**
 * The two measured lines, in `PREDICTION_COLOR_VAR`; ordinary runs
 * fainter, since the plan's estimate rests on best efforts.
 */
const MEASURED_LINES = [
  {
    model: 'best_efforts',
    field: 'best_efforts_s',
    name: 'trend',
    key: 'Trend',
    color: `var(${PREDICTION_COLOR_VAR.best_efforts})`,
    opacity: 1,
  },
  {
    model: 'ordinary_runs',
    field: 'ordinary_runs_s',
    name: 'ordinary runs',
    key: ORDINARY_RUNS,
    color: `var(${PREDICTION_COLOR_VAR.ordinary_runs})`,
    opacity: 0.55,
  },
] as const
/**
 * The best-efforts band, in its line's colour at `PREDICTION_BAND_ALPHA`:
 * where the best run of the following four weeks fell on two days in three,
 * over the four-week stretches that held a race-like effort.
 * The ordinary-runs line, fainter, carries none here, as before.
 */
const BAND_COLOR = `var(${PREDICTION_COLOR_VAR.best_efforts})`
/** The expected line forecasts the best-efforts series, so it takes that line's colour, dashed. */
const EXPECTED_COLOR = `var(${PREDICTION_COLOR_VAR.best_efforts})`
const EXPECTED_DASH = '4 3'
/** The plan's race time in a colour of its own, heavier and in long dashes, over its range. */
const RACE_TIME_COLOR = 'var(--series-4)'
const RACE_TIME_DASH = '9 4'
/**
 * A run its neighbours do not join, drawn as a dot so the first run of a
 * plan shows; an expected line of one point is drawn the same way.
 */
const LONE_RUN_RADIUS_PX = 2.5
const CHECKPOINT_RADIUS_PX = 5
/** A checkpoint's label starts this far beside its diamond's centre. */
const CHECKPOINT_LABEL_DX = 9
/**
 * An estimate of one character's advance at `--text-label` (12 px) in
 * the sans, for telling whether two checkpoint labels collide:
 * `planChartMath.LABEL_CHAR_PX`.
 */
const CAPTION_CHAR_PX = LABEL_CHAR_PX
const CHECKPOINT_LABEL_PAD_PX = 8
/** A label's baseline over what it names, and under it. */
const LABEL_OVER_DY = -6
const LABEL_UNDER_DY = 14
const LADDER_LABEL_DX = 6
const NO_EXPECTED = "This version predates the plan's trend."
/** Why a version has no race time of the plan's, by the server's `missing`. */
const NO_RACE_TIME: Record<NonNullable<ExpectedRaceTime['missing']>, string> = {
  no_estimate: 'The plan has no race time: this version has no estimate to start from.',
  newcomer: 'The plan has no race time: new runners improve too differently to forecast.',
  written_after_race: 'The plan has no race time: this version was written on race day or later.',
}
const PLAN_TREND = "Plan's trend"
const PLAN_RACE_TIME = "Plan's race time"
const PREDICTED_LABEL = 'Could race today'
/** Behind a figure's mark until its range is known. */
const PENDING = 'Its range is not known yet.'
/** Said of a prediction from a track run at the watch's own distance, as `RaceDayNote` says it. */
const MAY_BE_TOO_FAST = 'What you could race today is from a track run at the watch’s own distance, so it may be too fast.'
/** The gap's label sits this far beside its two ends. */
const GAP_LABEL_DX = 6
const GAP_POINT_RADIUS_PX = 3

/** A line's first and last value, `26:00 on 5 Feb to 25:20 on 13 Mar`, for the text alternative. */
function span(points: { t: number; v: number }[]): string {
  const first = points[0]
  const last = points.at(-1)
  if (first === undefined || last === undefined) return 'none'
  const at = (p: { t: number; v: number }) => `${duration(p.v)} on ${dayMonthLabel(Math.floor(p.t))}`
  return first === last ? at(first) : `${at(first)} to ${at(last)}`
}

/** `Two in three fall within 52:10 to 58:40.`, or null without a range. */
function rangeWords(low: number | null | undefined, high: number | null | undefined): string | null {
  return low == null || high == null ? null : `Two in three fall within ${formatPredictionBand(low, high)}.`
}

/** Why a prediction from the best recent run has no range: too few past races to measure one from. */
function noRangeWords({ races, races_needed: needed }: RaceDay): string {
  return `No range yet: ${String(races)} past ${races === 1 ? 'race' : 'races'}, it takes ${String(needed)}.`
}

/** What today's prediction rests on: its range, why it has none, or why no recent run is behind it. */
function predictionWords(raceDay: RaceDay, now: RaceDay['times'][number] | null): string {
  if (now === null) return 'No best run in the last 90 days.'
  if (!now.from_best_run) return `Same as the trend above ${raceDistanceLabel(raceDay.max_distance_m)}.`
  return rangeWords(now.low_s, now.high_s) ?? noRangeWords(raceDay)
}

/**
 * The predicted time at the goal distance against the target: what the
 * athlete could race it in, and the 42-day trend of their best runs, as
 * the shown version expects it, dashed, and as it was measured, solid, from
 * six weeks before the plan (`planMath.measuredFrom`) to the race. Nothing
 * after the race is drawn, so a past goal's chart ends on its race.
 *
 * The y axis is time and inverted, faster up, on a ladder of whole half
 * minutes that brackets every value and the target (`timeLadder`). **The
 * plan's race time**, the server's `expected_race_time`, is a straight line
 * from the version's estimate to race day, over its range and labelled at its end, so it is
 * not read as the trend, which trails it. The
 * expected line is `planMath.expectedLine`. The measured lines are the
 * prediction history, one point per run on the run's own local day,
 * broken where a model had no value and where runs are more than six
 * weeks apart (`splitAtNulls`, `breakAtGaps`): best efforts and ordinary
 * runs fainter, in `PREDICTION_COLOR_VAR`. They reach
 * further right as runs come in. The best-efforts line sits in its
 * measured band, tinted, where the history carries one (`bandRuns`), and
 * the ladder holds the band. The target is an ink line labelled with
 * its time, and ordinary runs are named on their line, so neither is in the
 * key; the checkpoints' diamond is only where the plot is too narrow for
 * some checkpoint's own label. A stat row over the chart gives where the trend stands
 * (`trendStanding.ts`) and the time the best
 * recent run predicts today
 * (`predictedToday`), or why no run does. While the history
 * loads the row holds `–` for each figure to come, the key already names
 * its lines and `PlotLoading` says so over the plot. Once it is in, a line
 * or band it does not draw leaves its entry's room in the key, hidden, so
 * the key does not rewrap; if it fails, the reason stands beside the key.
 *
 * **Checkpoints sit in a strip of their own under the plot**, not on the
 * time axis: a checkpoint's target is usually at another distance - a
 * 3 km time trial toward a 5 km goal - so any height on this axis would
 * claim a time it does not have. A diamond at its session's date says
 * when it falls, and its label says the distance and the target, `3 km time
 * trial 11:30` (`format.checkpointLabel`). See `planChartMath.trajectoryLayout`.
 *
 * **The gap to the plan is marked on the day of the newest run up to
 * the race** (`gap`): a
 * hollow point on the expected line, a rule from it to the measured point
 * and the gap in words, `1 s behind plan`, the on-track card's figure.
 *
 * Plain SVG, its viewBox the panel's measured width, as `PlanVolume`.
 */
export function PlanTrajectory({
  raceTime,
  expected,
  history,
  targetS,
  raceDate,
  measuredFrom,
  checkpoints,
  measuredNote,
  predictedToday = null,
  standing,
}: PlanTrajectoryProps) {
  const [panelRef, measured] = usePanelWidth<HTMLDivElement>()
  const hoverAt = useSvgHover()
  const width = measured > 0 ? measured : PLAN_CHART_FALLBACK_WIDTH_PX

  const loading = measuredNote?.loading === true
  const raceDay = calendarDayOfDate(raceDate)
  const expectedPoints = expected
    .map((e) => ({ t: calendarDayOfDate(e.date), v: e.valueS }))
    .filter(({ t }) => t <= raceDay)
  const raceTimes = raceTime.points.map((p) => ({ t: calendarDayOfDate(p.local_date), v: p.time_s, low: p.low_s, high: p.high_s }))
  const raceTimeEnd = raceTimes.at(-1)
  const fromDay = calendarDayOfDate(measuredFrom)
  // Each run on its local day, as the expected line's dates and the race
  // are, so a race-day run sits on the race's day rather than past it.
  const runs = history
    .map((p) => ({ p, t: localCalendarDay(p.start_time_utc, p.utc_offset_s) }))
    .filter(({ t }) => t >= fromDay && t <= raceDay)
  const lines = MEASURED_LINES.map((line) => ({
    ...line,
    runs: splitAtNulls(breakAtGaps(runs.map(({ p, t }) => ({ t, v: p[line.field] })))),
  }))
  const measuredPoints = lines.flatMap((line) => line.runs.flat())
  // The best-efforts band around its line, where the history carries one.
  const band = bandRuns(runs.map(({ p, t }) => ({ t, low: p.best_efforts_low_s, high: p.best_efforts_high_s })))
  const bandValues = band.flat().flatMap((q) => [q.low, q.high])

  const { plot, dateY, stripY, height } = trajectoryLayout(
    width,
    // As if the runs were in while they load, so the plot does not grow when they arrive.
    raceTimes.length + expectedPoints.length + (loading ? Infinity : measuredPoints.length),
    checkpoints.length > 0,
  )
  const checkpointDays = checkpoints.map((c) => calendarDayOfDate(c.date))
  const [firstDay, lastDay] = trajectoryDays(
    [...raceTimes, ...expectedPoints, ...measuredPoints].map((p) => p.t),
    checkpointDays,
    raceDay,
  )
  const x = linearScale(firstDay, lastDay, plot.left, plot.right)
  const [firstLabel, lastLabel] = spanEndLabels(firstDay, lastDay)

  const ladder = timeLadder([
    targetS,
    ...expectedPoints.map((p) => p.v),
    ...measuredPoints.map((p) => p.v),
    ...bandValues,
    ...raceTimes.flatMap((p) => [p.low, p.high]),
  ])
  const y = linearScale(ladder.min, ladder.max, plot.top, plot.bottom)
  const xy = (points: { t: number; v: number }[]) => points.map((p) => `${String(x(p.t))},${String(y(p.v))}`).join(' ')

  const gap = standing?.gap ?? null
  const latestBand = standing?.range ?? null
  // Only inside the drawn span: a version's line can end before the newest run.
  const gapShown = gap !== null && gap.day >= firstDay && gap.day <= lastDay && expectedPoints.length > 0 ? gap : null

  // The labels inside the plot, each where it covers no line, neither date
  // under the plot, no label before it and not the gap's mark. The race
  // time's goes first to the side of its range away from the target's line,
  // by which it would read as said of the target. Where the date leaves it
  // only the place over its range, the target's label keeps clear of it.
  const drawn = [
    [plot.left, plot.right].map((at) => ({ x: at, y: y(targetS) })),
    ...[raceTimes, expectedPoints, ...lines.flatMap((line) => line.runs)].map((run) =>
      run.map((p) => ({ x: x(p.t), y: y(p.v) })),
    ),
  ]
  const placed = (text: string, at: number, anchor: 'start' | 'end', baseline: number) => {
    const textWidth = text.length * LABEL_CHAR_PX
    return { ...labelBox(anchor === 'start' ? at : at - textWidth, textWidth, baseline), text, x: at, anchor, baseline }
  }
  const gapX = gapShown === null ? null : x(gapShown.day)
  const gapYs = gapShown === null ? [] : [y(gapShown.expectedS), y(gapShown.measuredS)]
  const gapMark =
    gapX === null
      ? []
      : [
          {
            left: gapX - GAP_POINT_RADIUS_PX,
            right: gapX + GAP_POINT_RADIUS_PX,
            top: Math.min(...gapYs) - GAP_POINT_RADIUS_PX,
            bottom: Math.max(...gapYs) + GAP_POINT_RADIUS_PX,
          },
        ]
  const atRace = (text: string, over: number, under: number) => ({
    over: { ...placed(text, plot.right, 'end', over + LABEL_OVER_DY), out: -1 },
    under: { ...placed(text, plot.right, 'end', under + LABEL_UNDER_DY), out: 1 },
  })
  type AtRace = ReturnType<typeof atRace>['over']
  const fits = (place: LabelBox) => place.left >= plot.left && place.top >= 0 && place.bottom <= plot.bottom
  // Where every place at the race covers the gap's mark or a label, the label
  // goes short of the mark, else a line further out.
  const clearAtRace = (places: readonly [AtRace, ...AtRace[]], taken: LabelBox[]) => {
    const best = clearestBox(places, drawn, taken)
    if (gapX === null || !taken.some((other) => boxesOverlap(best, other))) return best
    const further = [
      ...places.map((place) => placed(place.text, gapX - GAP_LABEL_DX, 'end', place.baseline)),
      ...places.map((place) => placed(place.text, plot.right, 'end', place.baseline + place.out * LABEL_LINE_PX)),
    ].filter(fits)
    return clearestBox([best, ...further], drawn, taken)
  }
  // A place that meets the gap's mark, moved just past it.
  const pastGapMark = (place: AtRace): AtRace[] =>
    gapMark
      .filter((mark) => boxesOverlap(place, mark))
      .map((mark) => (place.out > 0 ? mark.bottom - place.top : mark.top - place.bottom))
      .map((by) => ({ ...placed(place.text, place.x, place.anchor, place.baseline + by), out: place.out }))
      .filter(fits)
  const lastDate = placed(lastLabel, plot.right, 'end', dateY)
  const dates = [placed(firstLabel, plot.left, 'start', dateY), lastDate]
  const raceTimePlaces =
    raceTimeEnd === undefined
      ? null
      : atRace(`${PLAN_RACE_TIME} ${duration(raceTimeEnd.v)}`, y(raceTimeEnd.low), y(raceTimeEnd.high))
  const onlyPlace = raceTimePlaces !== null && raceTimePlaces.under.bottom > lastDate.top ? [raceTimePlaces.over] : []
  const targetPlaces = atRace(`Target ${duration(targetS)}`, y(targetS), y(targetS))
  const targetLabel = clearAtRace([targetPlaces.over, targetPlaces.under], [
    ...dates,
    ...gapMark,
    ...onlyPlace,
  ])
  const raceTimeAt = () => {
    if (raceTimePlaces === null || raceTimeEnd === undefined) return null
    const { over, under } = raceTimePlaces
    const [away, toward] = raceTimeEnd.v >= targetS ? [under, over] : [over, under]
    const taken = [...dates, ...gapMark, targetLabel]
    const from = (at: number) => Math.max(toward.top - at, at - toward.bottom)
    // By the target's line only where the other side would cover a label or a date.
    if (from(y(targetS)) < from(y(raceTimeEnd.v))) {
      const label = clearAtRace([away, ...pastGapMark(away)], taken)
      if (!taken.some((other) => boxesOverlap(label, other))) return label
    }
    return clearAtRace([away, ...pastGapMark(away), toward], taken)
  }
  const raceTimeLabel = raceTimeAt()
  const gapLabel = () => {
    if (gapShown === null || gapX === null) return null
    const text = gapWords(gapShown.gapS)
    const at = gapX
    const over = Math.min(...gapYs) + LABEL_OVER_DY - GAP_POINT_RADIUS_PX
    const under = Math.max(...gapYs) + LABEL_UNDER_DY + 2 * GAP_POINT_RADIUS_PX
    const to = (side: 'start' | 'end', baseline: number) =>
      placed(text, side === 'end' ? at - GAP_LABEL_DX : at + GAP_LABEL_DX, side, baseline)
    // To the side away from the nearer edge first.
    const [near, far] = at > (plot.left + plot.right) / 2 ? (['end', 'start'] as const) : (['start', 'end'] as const)
    // Days before the race both its own places can meet the labels there: then a line under or over those,
    // the race time's first: by the target's it would read as said of the target.
    const atRaceLabels = [...(raceTimeLabel === null ? [] : [raceTimeLabel]), targetLabel]
    const beyond = atRaceLabels
      .flatMap(({ baseline }) => [to(near, baseline + LABEL_LINE_PX), to(near, baseline - LABEL_LINE_PX)])
      .filter((place) => place.top >= 0 && place.bottom <= plot.bottom)
    const inPlot = [to(near, under), to(far, over), to(far, under), ...beyond].filter(
      (place) => place.left >= plot.left && place.right <= plot.right,
    )
    return clearestBox(
      [to(near, over), ...inPlot],
      drawn,
      [...dates, ...atRaceLabels],
    )
  }
  const gapText = gapLabel()
  // Ordinary runs named on their own line rather than in the key: over or
  // under its start, middle or end, wherever it covers least, else a line
  // further out.
  const ordinaryLabel = () => {
    const run = lines
      .find((line) => line.model === 'ordinary_runs')
      ?.runs.reduce<{ t: number; v: number }[]>((longest, r) => (r.length > longest.length ? r : longest), [])
    const first = run?.[0]
    const last = run?.at(-1)
    if (run === undefined || first === undefined || last === undefined) return null
    const middle = run[Math.floor(run.length / 2)] ?? first
    const beside = (p: { t: number; v: number }, anchor: 'start' | 'end', out: number) => [
      placed(ORDINARY_RUNS, x(p.t), anchor, y(p.v) + LABEL_UNDER_DY + out),
      placed(ORDINARY_RUNS, x(p.t), anchor, y(p.v) + LABEL_OVER_DY - out),
    ]
    const places = [0, LABEL_LINE_PX].flatMap((out) =>
      [...beside(first, 'start', out), ...beside(middle, 'start', out), ...beside(last, 'end', out)],
    ).filter((place) => fits(place) && place.right <= plot.right)
    const [best, ...rest] = places
    if (best === undefined) return null
    return clearestBox([best, ...rest], drawn, [
      ...dates,
      ...gapMark,
      targetLabel,
      ...(raceTimeLabel === null ? [] : [raceTimeLabel]),
      ...(gapText === null ? [] : [gapText]),
    ])
  }
  const ordinaryText = ordinaryLabel()

  const flags = checkpoints.map((c) => {
    const text = checkpointLabel(c)
    return { checkpoint: c, cx: x(calendarDayOfDate(c.date)), text, width: text.length * CAPTION_CHAR_PX }
  })
  const flagSides = placeStripLabels(
    flags,
    plot.left,
    plot.right,
    CHECKPOINT_LABEL_DX,
    CHECKPOINT_RADIUS_PX,
    CHECKPOINT_LABEL_PAD_PX,
  )

  const described = [
    raceTimeEnd === undefined
      ? "no race time from the plan"
      : `plan's race time ${span(raceTimes)}, range on race day ${formatPredictionBand(raceTimeEnd.low, raceTimeEnd.high)}`,
    expectedPoints.length === 0 ? 'no trend from the plan' : `plan's trend ${span(expectedPoints)}`,
    ...lines.map((line) => `${line.name} ${span(line.runs.flat())}`),
    ...(latestBand === null ? [] : [`trend range now ${formatPredictionBand(latestBand.low, latestBand.high)}`]),
    ...(gapShown === null
      ? []
      : [`on ${dayMonthLabel(gapShown.day)} ${gapWords(gapShown.gapS).toLowerCase()}, plan's trend ${duration(gapShown.expectedS)}`]),
    `target ${duration(targetS)} on ${dayMonthLabel(raceDay)}`,
    ...checkpoints.map((c) => {
      const base = `checkpoint ${dayMonthLabel(calendarDayOfDate(c.date))}, ${c.description}`
      return c.targetS === null ? base : `${base}, target ${duration(c.targetS)}`
    }),
  ]
  const label = `Predicted time, the plan's and measured, against the target: ${described.join('; ')}.`

  // Where the trend stands and what the best recent run says could be raced
  // today, the range of each behind its mark. The marks are there while the
  // history loads, so the figures wrap alike before it and after.
  const now = predictedToday?.times.find((time) => time.predicted_time_s !== null) ?? null
  const besideRaceTime = raceTimeEnd !== undefined && expectedPoints.length > 0
  const stats: PlanChartStat[] = [
    ...(standing === null ? [] : trendStandingStats(standing, { besideRaceTime })).map((stat, i) =>
      i > 0 || stat.detail !== undefined
        ? stat
        : { ...stat, about: rangeWords(latestBand?.low, latestBand?.high) ?? (standing?.known === true ? 'No range yet.' : PENDING) },
    ),
    ...(predictedToday === null && !loading
      ? []
      : [
          {
            label: PREDICTED_LABEL,
            value: duration(now?.predicted_time_s ?? null),
            ...(predictedToday !== null && now === null ? { detail: NO_BEST_RUN } : {}),
            about: predictedToday === null ? PENDING : predictionWords(predictedToday, now),
          },
        ]),
  ]

  // A readout per day a line has a point on or a checkpoint falls on: each
  // line's time that day under the key's name, a range on a row of its own
  // so the box fits a phone, the target, and the checkpoint as its label
  // says it.
  const asDays = <T extends { t: number }>(points: T[]) => points.map((p) => ({ ...p, day: p.t }))
  const lineDays = lines.map((line) => asDays(line.runs.flat()))
  const expectedDays = asDays(expectedPoints)
  const bandDays = asDays(band.flat())
  const days = hoverDays(
    [asDays(raceTimes), expectedDays, ...lineDays, checkpointDays.map((day) => ({ day }))],
    firstDay,
    lastDay,
  )
  /** An edge of the plan's race time, or the time itself, on any day between its two ends. */
  const raceTimeOn = (day: number, field: 'time_s' | 'low_s' | 'high_s') =>
    expectedAt(raceTime.points.map((p) => ({ date: p.local_date, valueS: p[field] })), day)
  const { hover, x: hoverX, panelProps } = hoverAt(days.map(x), plot.left, plot.right)
  const hoveredDay = hover === null ? undefined : days[hover.index]
  const readoutRows: ReadoutRow[] = []
  if (hoveredDay !== undefined) {
    const [time, low, high] = (['time_s', 'low_s', 'high_s'] as const).map((field) => raceTimeOn(hoveredDay, field))
    if (time != null && low != null && high != null) {
      readoutRows.push({
        key: 'race_time',
        name: PLAN_RACE_TIME,
        swatch: <RaceTimeSwatch />,
        value: duration(time),
      })
      // One time on the day it starts, where there is no range yet.
      if (low !== high) readoutRows.push({ key: 'race_time_range', name: 'Race time range', value: formatPredictionBand(low, high) })
    }
    const expectedOn = pointOn(expectedDays, hoveredDay)
    if (expectedOn !== undefined) {
      readoutRows.push({
        key: 'expected',
        name: PLAN_TREND,
        swatch: <LineSwatch stroke={EXPECTED_COLOR} dash={EXPECTED_DASH} />,
        value: duration(expectedOn.v),
      })
    }
    lines.forEach((line, i) => {
      const on = pointOn(lineDays[i] ?? [], hoveredDay)
      if (on === undefined) return
      const range = line.model === 'best_efforts' ? pointOn(bandDays, hoveredDay) : undefined
      readoutRows.push({
        key: line.model,
        name: line.key,
        swatch: <LineSwatch stroke={line.color} opacity={line.opacity} />,
        value: duration(on.v),
      })
      if (range !== undefined) {
        readoutRows.push({ key: 'trend_range', name: 'Trend range', value: formatPredictionBand(range.low, range.high) })
      }
    })
    readoutRows.push({
      key: 'target',
      name: 'Target',
      swatch: <LineSwatch className={styles.target} />,
      value: duration(targetS),
    })
    checkpoints.forEach((c, i) => {
      if (checkpointDays[i] !== hoveredDay) return
      readoutRows.push({
        key: `checkpoint-${c.sessionId}`,
        name: 'Checkpoint',
        swatch: <CheckpointSwatch />,
        value: checkpointLabel(c),
      })
    })
  }

  // A figure that may be wrong is said in the open, under the plot.
  const mayBeTooFast = now?.from_best_run === true && predictedToday?.run?.is_uncorrected_track === true
  const failed = settledText(measuredNote)
  const keyHoldsRoom = loading || history.length > 0
  const trend = lines.find((line) => line.model === 'best_efforts')
  const bandKeyed = loading || band.some((run) => run.length > 1)
  const notes = [
    raceTime.missing === null ? null : NO_RACE_TIME[raceTime.missing],
    expectedPoints.length === 0 ? NO_EXPECTED : null,
  ].filter((n) => n !== null)

  return (
    <div className={styles.chart} data-chart="">
      <PlanChartStats stats={stats} />
      <div className={styles.key} data-part="key">
        <ul aria-hidden="true">
          {trend !== undefined && keyHoldsRoom && (
            <li style={{ visibility: loading || trend.runs.length > 0 ? 'visible' : 'hidden' }}>
              <LineSwatch stroke={trend.color} opacity={trend.opacity} />
              {trend.key}
            </li>
          )}
          {expectedPoints.length > 0 && (
            <li>
              <LineSwatch stroke={EXPECTED_COLOR} dash={EXPECTED_DASH} />
              {PLAN_TREND}
            </li>
          )}
          {raceTimeEnd !== undefined && (
            <li>
              <RaceTimeSwatch />
              {PLAN_RACE_TIME}
            </li>
          )}
          {/* These two last, so the room each keeps while it is not drawn is no gap in the row. */}
          {keyHoldsRoom && (
            <li style={{ visibility: bandKeyed ? 'visible' : 'hidden' }}>
              <svg className={styles.swatch} viewBox="0 0 16 12" width="16" height="12">
                <rect x="0" y="2" width="16" height="8" fill={BAND_COLOR} fillOpacity={PREDICTION_BAND_ALPHA} />
              </svg>
              Trend range
            </li>
          )}
          {checkpoints.length > 0 && (
            <li style={{ visibility: flagSides.includes(null) ? 'visible' : 'hidden' }}>
              <CheckpointSwatch />
              Checkpoint
            </li>
          )}
        </ul>
        {/* Beside the key, in the room of the entries it accounts for. */}
        {failed !== null && <p role="status">{failed}</p>}
      </div>
      {/* The status line rides with the plot, in the card's plot row. */}
      <div className={styles.body} data-part="panel">
        {notes.length > 0 && (
          <p className={styles.note} role="status">
            {notes.join(' ')}
          </p>
        )}
        <div className={styles.panel} ref={panelRef} {...panelProps}>
          <svg
            className={styles.svg}
            viewBox={`0 0 ${String(width)} ${String(height)}`}
            role="img"
            aria-label={label}
          >
            {ladder.ticks.map((t) => (
              <g key={t}>
                <line className={styles.rule} x1={plot.left} x2={plot.right} y1={y(t)} y2={y(t)} />
                <text className={styles.axisLabel} x={plot.right + LADDER_LABEL_DX} y={y(t)} dominantBaseline="middle">
                  {duration(t)}
                </text>
              </g>
            ))}

            <line
              className={styles.target}
              data-mark="target"
              x1={plot.left}
              x2={plot.right}
              y1={y(targetS)}
              y2={y(targetS)}
            />
            <text className={styles.targetLabel} x={targetLabel.x} y={targetLabel.baseline} textAnchor={targetLabel.anchor}>
              {targetLabel.text}
            </text>

            {raceTimeEnd !== undefined && (
              <polygon
                className={styles.band}
                data-series="race_time_range"
                fill={RACE_TIME_COLOR}
                fillOpacity={PREDICTION_BAND_ALPHA}
                points={bandPolygon(raceTimes, x, y)}
              />
            )}
            {band.map((run) =>
              run.length > 1 ? (
                <polygon
                  key={`band${String(run[0]?.t)}`}
                  className={styles.band}
                  data-series="best_efforts_band"
                  fill={BAND_COLOR}
                  fillOpacity={PREDICTION_BAND_ALPHA}
                  points={bandPolygon(run, x, y)}
                />
              ) : null,
            )}
            {lines.map((line) =>
              line.runs.map((run) =>
                run.length > 1 ? (
                  <polyline
                    key={`${line.model}${String(run[0]?.t)}`}
                    className={styles.line}
                    data-series={line.model}
                    stroke={line.color}
                    strokeOpacity={line.opacity}
                    points={xy(run)}
                  />
                ) : (
                  <circle
                    key={`${line.model}${String(run[0]?.t)}`}
                    data-series={line.model}
                    fill={line.color}
                    fillOpacity={line.opacity}
                    cx={x(run[0]?.t ?? 0)}
                    cy={y(run[0]?.v ?? 0)}
                    r={LONE_RUN_RADIUS_PX}
                  />
                ),
              ),
            )}
            {expectedPoints.length > 1 && (
              <polyline
                className={styles.line}
                data-series="expected"
                stroke={EXPECTED_COLOR}
                strokeDasharray={EXPECTED_DASH}
                points={xy(expectedPoints)}
              />
            )}
            {expectedPoints.length === 1 && (
              <circle
                data-series="expected"
                fill={EXPECTED_COLOR}
                cx={x(expectedPoints[0]?.t ?? 0)}
                cy={y(expectedPoints[0]?.v ?? 0)}
                r={LONE_RUN_RADIUS_PX}
              />
            )}

            {raceTimeEnd !== undefined && (
              <>
                <polyline
                  className={styles.raceTime}
                  data-series="race_time"
                  stroke={RACE_TIME_COLOR}
                  strokeDasharray={RACE_TIME_DASH}
                  points={xy(raceTimes)}
                />
                {/* Its start, the estimate: with no line leading to it, a dot says it begins there. */}
                <circle
                  data-mark="estimate"
                  fill={RACE_TIME_COLOR}
                  cx={x(raceTimes[0]?.t ?? 0)}
                  cy={y(raceTimes[0]?.v ?? 0)}
                  r={GAP_POINT_RADIUS_PX}
                />
              </>
            )}

            {raceTimeLabel !== null && (
              <text
                className={styles.targetLabel}
                x={raceTimeLabel.x}
                y={raceTimeLabel.baseline}
                textAnchor={raceTimeLabel.anchor}
              >
                {raceTimeLabel.text}
              </text>
            )}

            {ordinaryText !== null && (
              <text
                className={styles.lineLabel}
                x={ordinaryText.x}
                y={ordinaryText.baseline}
                textAnchor={ordinaryText.anchor}
              >
                {ordinaryText.text}
              </text>
            )}

            {gapShown !== null && gapText !== null && <GapMark gap={gapShown} x={x(gapShown.day)} y={y} label={gapText} />}

            {stripY !== null &&
              flags.map((f, i) => {
                const side = flagSides[i] ?? null
                return (
                  <g key={f.checkpoint.sessionId}>
                    <path
                      className={styles.checkpoint}
                      data-mark="checkpoint"
                      data-session={f.checkpoint.sessionId}
                      d={diamondPath(f.cx, stripY, CHECKPOINT_RADIUS_PX)}
                    />
                    {side !== null && (
                      <text
                        className={styles.checkpointLabel}
                        x={side === 'start' ? f.cx + CHECKPOINT_LABEL_DX : f.cx - CHECKPOINT_LABEL_DX}
                        y={stripY}
                        dominantBaseline="middle"
                        textAnchor={side}
                      >
                        {f.text}
                      </text>
                    )}
                  </g>
                )
              })}

            <text className={styles.axisLabel} x={plot.left} y={dateY} textAnchor="start">
              {firstLabel}
            </text>
            <text className={styles.axisLabel} x={plot.right} y={dateY} textAnchor="end">
              {lastLabel}
            </text>
            {hoverX !== null && <ReadoutGuide x={hoverX} top={plot.top} bottom={plot.bottom} />}
          </svg>
          <PlotLoading statuses={[measuredNote]} />
          {hover !== null && hoveredDay !== undefined && (
            <ChartReadout
              heading={calendarDayLabel(hoveredDay)}
              rows={readoutRows}
              anchorPx={hover.anchorPx}
              panelWidthPx={hover.panelWidthPx}
              testId="plan-trajectory-readout"
            />
          )}
        </div>
        {standing === null && besideRaceTime && <p className={styles.caption}>{ASSESSED_BY_TREND}</p>}
        {mayBeTooFast && <p className={styles.caption}>{MAY_BE_TOO_FAST}</p>}
      </div>
    </div>
  )
}

/** The plan's race time's swatch: its line over its range. */
function RaceTimeSwatch() {
  return (
    <svg className={styles.swatch} viewBox="0 0 22 12" width="22" height="12">
      <rect x="0" y="1" width="22" height="10" fill={RACE_TIME_COLOR} fillOpacity={PREDICTION_BAND_ALPHA} />
      <line className={styles.raceTime} stroke={RACE_TIME_COLOR} strokeDasharray={RACE_TIME_DASH} x1="0" x2="22" y1="6" y2="6" />
    </svg>
  )
}

/** A line's swatch, as the key and the readout draw it: its class, or its stroke, dash and opacity. */
function LineSwatch({
  className = styles.line,
  stroke,
  dash,
  opacity,
}: {
  className?: string | undefined
  stroke?: string
  dash?: string
  opacity?: number
}) {
  return (
    <svg className={styles.swatch} viewBox="0 0 16 12" width="16" height="12">
      <line className={className} stroke={stroke} strokeDasharray={dash} strokeOpacity={opacity} x1="0" x2="16" y1="6" y2="6" />
    </svg>
  )
}

/** A checkpoint's diamond, as the strip draws it. */
function CheckpointSwatch() {
  return (
    <svg className={styles.swatch} viewBox="0 0 14 14" width="14" height="14">
      <path className={styles.checkpoint} d={diamondPath(7, 7, CHECKPOINT_RADIUS_PX)} />
    </svg>
  )
}

/**
 * The gap on its run's day: a rule from the expected line to the
 * measured point, a hollow point where the line is, and the gap in words
 * at `label`.
 */
function GapMark({
  gap,
  x,
  y,
  label,
}: {
  gap: PlanGap
  x: number
  y: (v: number) => number
  label: { x: number; baseline: number; anchor: 'start' | 'end'; text: string }
}) {
  const ye = y(gap.expectedS)
  const ym = y(gap.measuredS)
  return (
    <g data-mark="gap">
      <line className={styles.gapRule} x1={x} x2={x} y1={ye} y2={ym} />
      <circle className={styles.gapPoint} cx={x} cy={ye} r={GAP_POINT_RADIUS_PX} />
      <text
        className={styles.gapLabel}
        x={label.x}
        y={label.baseline}
        textAnchor={label.anchor}
      >
        {label.text}
      </text>
    </g>
  )
}
