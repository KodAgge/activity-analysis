import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'
import { trendStanding } from '../components/plan/trendStanding'
import { raceDayState } from '../components/plan/planProgressMath'
import type { PlanGap } from '../components/plan/planProgressMath'
import { PlanTrajectory as Trajectory } from './PlanTrajectory'
import type { PlanTrajectoryProps } from './PlanTrajectory'
import { LABEL_CHAR_PX, LABEL_LINE_PX, labelBox, trajectoryLayout } from './planChartMath'
import { hoverSvgAt, readoutRows } from './svgHoverTestUtils'
import { raceDayFixture } from '../testFixtures'
import { explanationOf, inTheOpen } from '../testAbout'

type HistoryPoint = components['schemas']['PredictionHistoryPoint']

function history(
  start: string,
  bestS: number | null,
  ordinaryS: number | null,
  offset: number | null = 3600,
): HistoryPoint {
  return {
    activity_id: start,
    start_time_utc: start,
    utc_offset_s: offset,
    best_efforts_vdot: bestS === null ? null : 40,
    best_efforts_s: bestS,
    best_efforts_low_s: null,
    best_efforts_high_s: null,
    ordinary_runs_s: ordinaryS,
    ordinary_runs_low_s: ordinaryS === null ? null : ordinaryS - 60,
    ordinary_runs_high_s: ordinaryS === null ? null : ordinaryS + 60,
  }
}

/*
 * A plan from Monday 8 February to a race on 13 March with a 25:00
 * target. The expected line starts at data_through, 5 February, at 26:00
 * and reaches 25:20 by the race. Three runs since the first week measure
 * 25:55 to 25:45 from best efforts and 27:30 to 27:20 from ordinary runs;
 * the run on 1 February is before the first week and is not drawn.
 */
const EXPECTED = [
  { date: '2027-02-05', valueS: 1560 },
  { date: '2027-02-14', valueS: 1550 },
  { date: '2027-02-21', valueS: 1540 },
  { date: '2027-03-13', valueS: 1520 },
]

const HISTORY = [
  history('2027-02-01T07:00:00Z', 1580, 1660),
  history('2027-02-09T07:00:00Z', 1555, 1650),
  history('2027-02-16T07:00:00Z', 1548, 1645),
  history('2027-02-20T07:00:00Z', 1545, 1640),
]

const CHECKPOINTS = [
  {
    sessionId: 'tt',
    date: '2027-02-27',
    kind: 'time_trial',
    title: '3 km time trial',
    targetDistanceM: 3000,
    description: '3 km time trial',
    targetS: 690,
  },
  {
    sessionId: 'long',
    date: '2027-03-07',
    kind: 'long',
    title: 'Long run',
    targetDistanceM: 13000,
    description: 'Long run at goal effort',
    targetS: null,
  },
]

/** 25:50 when the version was written, 25:00 to 25:50 on race day and 25:25 at the typical gain. */
const RACE_TIME: PlanTrajectoryProps['raceTime'] = {
  points: [
    { local_date: '2027-02-06', time_s: 1550, low_s: 1550, high_s: 1550 },
    { local_date: '2027-03-13', time_s: 1525, low_s: 1500, high_s: 1550 },
  ],
  missing: null,
}

type ChartProps = Omit<PlanTrajectoryProps, 'standing'> & { gap?: PlanGap | null; today?: string }

/** The chart with the standing the page works out from the same line and history, but for a `gap` the test sets. */
function PlanTrajectory({ gap = null, today = '2027-02-21', ...props }: ChartProps) {
  const goal = { target_time_s: props.targetS, race_date: props.raceDate }
  const history = props.measuredNote === null ? props.history : null
  const todayDay = calendarDayOfDate(today)
  const raceDay = raceDayState('active', null, calendarDayOfDate(props.raceDate) - todayDay)
  return <Trajectory {...props} standing={{ ...trendStanding(props.expected, history, goal, todayDay, raceDay), gap }} />
}

const BASE: ChartProps = {
  raceTime: RACE_TIME,
  expected: EXPECTED,
  history: HISTORY,
  targetS: 1500,
  raceDate: '2027-03-13',
  measuredFrom: '2027-02-08',
  checkpoints: [],
  measuredNote: null,
}

function draw(over: Partial<ChartProps> = {}) {
  return render(<PlanTrajectory {...BASE} {...over} />)
}

/** The y of a diamond path's top and bottom vertices, from its `d`. */
function diamondYs(d: string | null): number[] {
  const ys = (d ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number).filter((_, i) => i % 2 === 1) ?? []
  return ys
}

/** A polyline's vertices. */
function vertices(line: Element | null): { x: number; y: number }[] {
  return (line?.getAttribute('points') ?? '')
    .split(' ')
    .filter((xy) => xy !== '')
    .map((xy) => {
      const [x, y] = xy.split(',').map(Number)
      return { x: x ?? Number.NaN, y: y ?? Number.NaN }
    })
}

/** The box of every label in the chart whose text matches. */
function labelBoxes(text: RegExp) {
  return screen.getAllByText(text, { selector: 'text' }).map((el) => {
    const width = (el.textContent ?? '').length * LABEL_CHAR_PX
    const at = Number(el.getAttribute('x'))
    const left = el.getAttribute('text-anchor') === 'end' ? at - width : at
    return { text: el.textContent, ...labelBox(left, width, Number(el.getAttribute('y'))) }
  })
}

/** The texts of each two labels printed over each other. */
function overlapping(boxes: ReturnType<typeof labelBoxes>) {
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => [a.text, b.text]),
  )
}

/** The stat row while the history loads: every figure in its place. */
const LOADING_STATS = ['Trend now–', "Against plan–plan's trend –", 'Still to gain–target 25:00', 'Could race today–']

const figures = (container: HTMLElement) => Array.from(container.querySelectorAll('dl > div')).map((d) => inTheOpen(d).join(''))

/** jsdom measures nothing, so the chart lays out at its fallback width. */
const FALLBACK_WIDTH_PX = 600

afterEach(() => vi.restoreAllMocks())

describe('PlanTrajectory', () => {
  it('draws the target as a line at its time, faster than every measured run, labelled with that time', () => {
    const { container } = draw()
    const line = container.querySelector('[data-mark="target"]')
    if (line === null) throw new Error('no target line')
    const y = Number(line.getAttribute('y1'))
    expect(Number(line.getAttribute('y2'))).toBe(y)
    for (const v of vertices(container.querySelector('[data-series="best_efforts"]'))) expect(v.y).toBeGreaterThan(y)
    expect(screen.getByText('Target 25:00')).toBeInTheDocument()
  })

  it('leads with where the trend stands, up to the race, and no longer has time to gain after it', () => {
    const late = [...HISTORY, history('2027-03-20T07:00:00Z', 1500, 1600)]
    const { container } = draw({
      history: late,
      today: '2027-03-21',
      gap: { day: calendarDayOfDate('2027-02-20'), measuredS: 1545, expectedS: 1541.43, gapS: 3.57 },
    })
    expect(figures(container)).toEqual(['Trend by race day25:45', "Against plan4 s behindplan's trend 25:41"])
  })

  it('states what the best recent run says could be raced today, with its range or why it has none', () => {
    const range = { low_s: 1500, high_s: 1570 }
    const { container, rerender } = draw({ predictedToday: raceDayFixture(1530, {}, range) })
    const behind = () => explanationOf('About Could race today').textContent
    expect(figures(container)[3]).toBe('Could race today25:30')
    expect(behind()).toBe('Two in three fall within 25:00 to\u00a026:10.')
    expect(screen.queryByText(/may be too fast/)).toBeNull()
    const { run } = raceDayFixture(1530)
    const uncorrected = raceDayFixture(1530, { races: 1, run: run && { ...run, is_uncorrected_track: true } })
    rerender(<PlanTrajectory {...BASE} predictedToday={uncorrected} />)
    expect(behind()).toBe('No range yet: 1 past race, it takes 10.')
    expect(screen.getByText(/from a track run at the watch’s own distance, so it may be too fast/)).toBeVisible()
    // Above 10 km the prediction is the trend itself, and with no best run there is none; the figure stands in both.
    rerender(<PlanTrajectory {...BASE} predictedToday={raceDayFixture(1545, {}, { from_best_run: false })} />)
    expect(figures(container)[3]).toBe('Could race today25:45')
    expect(behind()).toBe('Same as the trend above 10 km.')
    rerender(<PlanTrajectory {...BASE} predictedToday={raceDayFixture(1530, { run: null, times: [] })} />)
    expect(figures(container)[3]).toBe('Could race today–no recent best run')
  })

  it('draws the best-efforts band under its line, keys it, and states the newest band beside the prediction', () => {
    const banded = HISTORY.map((p) =>
      p.best_efforts_s === null ? p : { ...p, best_efforts_low_s: p.best_efforts_s - 90, best_efforts_high_s: p.best_efforts_s + 150 },
    )
    const { container } = draw({ history: banded })
    const band = container.querySelector('[data-series="best_efforts_band"]')
    if (band === null) throw new Error('no band')
    // Three runs inside the span: along the fast edge, then back along the slow one.
    const corners = vertices(band)
    expect(corners).toHaveLength(6)
    const line = vertices(container.querySelector('[data-series="best_efforts"]'))
    line.forEach((v, i) => {
      expect(corners[i]?.y).toBeLessThan(v.y)
      expect(corners[5 - i]?.y).toBeGreaterThan(v.y)
    })
    // Drawn before the lines, so they sit on top of it.
    const marks = Array.from(container.querySelectorAll('[data-series]')).map((m) => m.getAttribute('data-series'))
    expect(marks.indexOf('best_efforts_band')).toBeLessThan(marks.indexOf('best_efforts'))
    expect(screen.getByText('Trend range')).toBeVisible()
    expect(figures(container)[0]).toBe('Trend now25:45')
    expect(explanationOf('About Trend now').textContent).toBe('Two in three fall within 24:15 to\u00a028:15.')
  })

  it('draws no band, gives it no value and keeps only the room of its key before a year of days is scored around race-like efforts', () => {
    const { container } = draw()
    expect(container.querySelector('[data-series="best_efforts_band"]')).toBeNull()
    expect(screen.getByText('Trend range')).not.toBeVisible()
    expect(screen.getByText('Trend', { selector: 'li' })).toBeVisible()
    expect(explanationOf('About Trend now').textContent).toBe('No range yet.')
  })

  it('states no latest trend when the newest run has no best-efforts value, as the header and the table', () => {
    // An older run's value does not stand in: /api/predictions serves the newest row.
    const { container } = draw({ history: [...HISTORY, history('2027-02-21T07:00:00Z', null, 1638)] })
    expect(figures(container).slice(0, 2)).toEqual(['Trend now–no recent best run', 'Against plan–no recent best run'])
  })

  it('says there is no run yet when the only runs are from before the plan\'s line', () => {
    const { container } = draw({ history: [history('2027-02-01T07:00:00Z', null, 1660)] })
    expect(figures(container).slice(0, 2)).toEqual(['Trend now–no recent best run', 'Against plan–no run yet'])
  })

  it('draws the expected line dashed and both measured lines solid', () => {
    const { container } = draw()
    const expected = container.querySelector('[data-series="expected"]')
    expect(vertices(expected)).toHaveLength(4)
    expect(expected?.getAttribute('stroke-dasharray')).not.toBeNull()
    expect(expected?.getAttribute('stroke')).toBe('var(--series-5)')
    const best = container.querySelector('[data-series="best_efforts"]')
    const ordinary = container.querySelector('[data-series="ordinary_runs"]')
    expect(best?.getAttribute('stroke')).toBe('var(--series-5)')
    expect(ordinary?.getAttribute('stroke')).toBe('var(--series-2)')
    for (const line of [best, ordinary]) {
      expect(line?.getAttribute('stroke-dasharray')).toBeNull()
      expect(vertices(line)).toHaveLength(3)
    }
    // Ordinary runs are drawn fainter than the best efforts they sit beside.
    expect(Number(ordinary?.getAttribute('stroke-opacity'))).toBeLessThan(1)
    expect(screen.getByText("Plan's trend")).toBeInTheDocument()
    expect(screen.getByText('Trend', { selector: 'li' })).toBeInTheDocument()
    // Named on its line, so not in the key.
    expect(screen.getByText('Ordinary runs').tagName).toBe('text')
  })

  it('draws the race time the plan leads to over its range, labelled with its time on race day', () => {
    const { container, rerender } = draw()
    const line = container.querySelector('[data-series="race_time"]')
    const ends = vertices(line)
    const { plot } = trajectoryLayout(FALLBACK_WIDTH_PX, 9, false)
    expect(ends).toHaveLength(2)
    expect(ends[1]?.x).toBeCloseTo(plot.right, 6)
    // Along the fast edge and back along the slow one: the line's end lies between them.
    const range = vertices(container.querySelector('[data-series="race_time_range"]'))
    expect(range[1]?.y).toBeLessThan(ends[1]?.y ?? Number.NaN)
    expect(range[2]?.y).toBeGreaterThan(ends[1]?.y ?? Number.NaN)
    // Not to be read as the trend: a colour of its own, its name at its end, and what the verdict reads.
    expect(line?.getAttribute('stroke')).not.toBe(container.querySelector('[data-series="expected"]')?.getAttribute('stroke'))
    expect(screen.getByText("Plan's race time 25:25")).toBeInTheDocument()
    // Said by Against plan with what Summary says there.
    expect(explanationOf('About Against plan').textContent).toBe(
      'You can be ahead of plan today and still have time to gain by race day. ' +
        "The verdict goes by the trend, so the plan's race time can look more hopeful.",
    )
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(
      "plan's race time 25:50 on 6 Feb to 25:25 on 13 Mar, range on race day 25:00 to\u00a025:50",
    )
    const verdictNote = "The verdict goes by the trend, so the plan's race time can look more hopeful."
    expect(screen.queryByText(verdictNote)).toBeNull()
    // A goal distance with no measured trend has no Against plan to carry it.
    rerender(<Trajectory {...BASE} history={[]} standing={null} />)
    expect(screen.getByText(verdictNote)).toBeVisible()
  })

  it.each([
    ['no_estimate', /no estimate to start from/],
    ['newcomer', /new runners/],
    ['written_after_race', /written on race day or later/],
  ] as const)('draws no race time from the plan and says why: %s', (missing, why) => {
    const { container } = draw({ raceTime: { points: [], missing } })
    expect(screen.getByRole('status')).toHaveTextContent(why)
    expect(container.querySelector('[data-series^="race_time"]')).toBeNull()
    expect(screen.queryByText(/^Plan's race time/)).toBeNull()
    expect(screen.queryByText(/The verdict goes by/)).toBeNull()
  })

  it('ends the measured lines at the newest run, before the race', () => {
    const { container } = draw()
    const raceX = vertices(container.querySelector('[data-series="expected"]')).at(-1)?.x ?? Number.NaN
    const best = vertices(container.querySelector('[data-series="best_efforts"]'))
    const ordinary = vertices(container.querySelector('[data-series="ordinary_runs"]'))
    expect(best.at(-1)?.x).toBe(ordinary.at(-1)?.x)
    expect(best.at(-1)?.x).toBeLessThan(raceX)
    // Faster up: 25:45 sits above 25:55.
    expect(best.at(-1)?.y).toBeLessThan(best[0]?.y ?? Number.NaN)
  })

  it('draws the runs from measuredFrom on, each on its own local day', () => {
    // 23:30Z on 7 February is the 8th at UTC+1, inside; 22:30Z at UTC+0 is the 7th, outside.
    const { container } = draw({
      history: [history('2027-02-07T22:30:00Z', 1570, 1655, 0), history('2027-02-07T23:30:00Z', 1565, 1652), ...HISTORY.slice(1)],
    })
    expect(vertices(container.querySelector('[data-series="best_efforts"]'))).toHaveLength(4)
  })

  it('breaks a measured line at a run without a value, and draws a lone run as a dot', () => {
    const { container } = draw({
      history: [HISTORY[1]!, history('2027-02-12T07:00:00Z', null, 1648), HISTORY[2]!, HISTORY[3]!],
    })
    expect(container.querySelectorAll('[data-series="best_efforts"]')).toHaveLength(2)
    expect(container.querySelector('circle[data-series="best_efforts"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-series="ordinary_runs"]')).toHaveLength(1)
  })

  it('breaks a measured line where runs are more than six weeks apart', () => {
    const { container } = draw({
      raceDate: '2027-06-30',
      history: [...HISTORY.slice(1), history('2027-04-20T07:00:00Z', 1530, 1620), history('2027-04-25T07:00:00Z', 1528, 1618)],
    })
    expect(container.querySelectorAll('polyline[data-series="best_efforts"]')).toHaveLength(2)
    expect(container.querySelectorAll('polyline[data-series="ordinary_runs"]')).toHaveLength(2)
  })

  it('names the expected, measured and target times in its accessible name', () => {
    draw({ checkpoints: CHECKPOINTS })
    const chart = screen.getByRole('img', { name: /^Predicted time, the plan's and measured, against the target/ })
    const name = chart.getAttribute('aria-label') ?? ''
    expect(name).toContain("plan's trend 26:00 on 5 Feb to 25:20 on 13 Mar")
    expect(name).toContain('trend 25:55 on 9 Feb to 25:45 on 20 Feb')
    expect(name).toContain('ordinary runs 27:30 on 9 Feb to 27:20 on 20 Feb')
    expect(name).toContain('target 25:00 on 13 Mar')
    expect(name).toContain('checkpoint 27 Feb, 3 km time trial, target 11:30')
    expect(name).toContain('checkpoint 7 Mar, Long run at goal effort')
  })

  it('draws an expected line of one point as a dot', () => {
    const { container } = draw({ expected: [{ date: '2027-03-13', valueS: 1520 }] })
    expect(container.querySelector('polyline[data-series="expected"]')).toBeNull()
    expect(container.querySelector('circle[data-series="expected"]')).not.toBeNull()
    expect(screen.getByText("Plan's trend")).toBeInTheDocument()
  })

  it('says the version has no expected line when expected_prediction is empty', () => {
    const { container } = draw({ expected: [] })
    expect(screen.getByRole('status')).toHaveTextContent("This version predates the plan's trend.")
    expect(container.querySelector('[data-series="expected"]')).toBeNull()
    expect(container.querySelector('[data-series="best_efforts"]')).not.toBeNull()
    expect(screen.queryByText("Plan's trend")).toBeNull()
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('no trend from the plan')
  })

  it('runs x from the expected line\'s start to the race date', () => {
    const { container } = draw()
    const { plot } = trajectoryLayout(FALLBACK_WIDTH_PX, 7, false)
    const first = vertices(container.querySelector('[data-series="expected"]'))[0]
    expect(first?.x).toBeCloseTo(plot.left, 6)
    expect(screen.getByText('5 Feb')).toBeInTheDocument()
    expect(screen.getByText('13 Mar')).toBeInTheDocument()
  })

  it('draws no run after the race, and ends the axis at the race', () => {
    const { container } = draw({
      history: [...HISTORY, history('2027-03-13T20:00:00Z', 1530, 1610), history('2027-03-14T07:00:00Z', 1520, 1600)],
    })
    const { plot } = trajectoryLayout(FALLBACK_WIDTH_PX, 8, false)
    // The race-day run is drawn; the next day's is not, nor does it widen the axis.
    const best = vertices(container.querySelector('[data-series="best_efforts"]'))
    expect(best).toHaveLength(4)
    expect(best.at(-1)?.x).toBeLessThanOrEqual(plot.right)
    expect(vertices(container.querySelector('[data-series="expected"]')).at(-1)?.x).toBeCloseTo(plot.right, 6)
    expect(screen.queryByText('14 Mar')).toBeNull()
  })

  it('puts the year on both end dates when the span crosses one', () => {
    draw({
      expected: [
        { date: '2026-11-14', valueS: 13700 },
        { date: '2027-12-05', valueS: 13500 },
      ],
      history: [],
      targetS: 13500,
      raceDate: '2027-12-05',
      measuredFrom: '2026-10-03',
    })
    expect(screen.getByText('14 Nov 2026')).toBeInTheDocument()
    expect(screen.getByText('5 Dec 2027')).toBeInTheDocument()
  })

  it('while the history loads, keys the lines to come and keeps the full plot; once it failed, keys none', () => {
    // A phone's width, where so few points would otherwise draw the lower chart.
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(326)
    const few = { history: [], expected: [{ date: '2027-03-13', valueS: 1520 }] }
    const loading = draw({ ...few, measuredNote: { text: 'Loading the measured predictions.', loading: true } })
    expect(screen.getByRole('status')).toHaveTextContent('Loading the measured predictions.')
    for (const name of ['Trend', 'Trend range']) expect(screen.getByText(name, { selector: 'li' })).toBeVisible()
    expect(figures(loading.container)).toEqual(LOADING_STATS)
    const height = Number(screen.getByRole('img').getAttribute('viewBox')?.split(' ')[3])
    expect(height).toBe(trajectoryLayout(326, 8, false).height)
    loading.unmount()

    const failed = draw({ ...few, measuredNote: { text: 'The measured predictions could not be loaded.', loading: false } })
    expect(screen.getByRole('status')).toHaveTextContent('The measured predictions could not be loaded.')
    expect(screen.queryByText('Trend', { selector: 'li' })).toBeNull()
    expect(figures(failed.container)).toEqual(LOADING_STATS.slice(0, 3))
  })

  it('marks each checkpoint with a diamond at its date in a strip below the plot, off the time axis', () => {
    const { container } = draw({ checkpoints: CHECKPOINTS })
    const { plot } = trajectoryLayout(FALLBACK_WIDTH_PX, 7, true)
    const diamonds = Array.from(container.querySelectorAll('[data-mark="checkpoint"]'))
    expect(diamonds.map((d) => d.getAttribute('data-session'))).toEqual(['tt', 'long'])
    // Wholly below the slowest rule, so no diamond reads as a time, and
    // below the date labels too.
    const dates = Number(screen.getByText('13 Mar').getAttribute('y'))
    expect(dates).toBeGreaterThan(plot.bottom)
    for (const d of diamonds) expect(Math.min(...diamondYs(d.getAttribute('d')))).toBeGreaterThan(dates)
  })

  it('labels a checkpoint with its title and its own target, so it is not read as a goal-distance time', () => {
    draw({ checkpoints: CHECKPOINTS })
    expect(screen.getByText('3 km time trial 11:30')).toBeInTheDocument()
    expect(screen.getByText('Long run')).toBeInTheDocument()
    expect(screen.queryByText('11:30')).toBeNull()
    expect(screen.getByText('Checkpoint', { selector: 'li' })).not.toBeVisible()
  })

  it('names the checkpoint in the key only where one has no room for its own label', () => {
    // Two trials a day apart: the later one's label leaves the earlier's no room.
    const [trial] = CHECKPOINTS
    draw({ checkpoints: [trial!, { ...trial!, sessionId: 'next', date: '2027-02-28' }, { ...trial!, sessionId: 'third', date: '2027-03-01' }] })
    expect(screen.getAllByText('3 km time trial 11:30').length).toBeLessThan(3)
    expect(screen.getByText('Checkpoint', { selector: 'li' })).toBeVisible()
  })

  it('labels a checkpoint with no known distance by the title of its session', () => {
    draw({ checkpoints: [{ ...CHECKPOINTS[0]!, targetDistanceM: null, title: 'All out in the park' }] })
    expect(screen.getByText('All out in the park 11:30')).toBeInTheDocument()
  })

  it('without a prediction still draws the target and the checkpoints', () => {
    const { container } = draw({ raceTime: { points: [], missing: 'no_estimate' }, expected: [], history: [], checkpoints: CHECKPOINTS })
    expect(container.querySelector('[data-series]')).toBeNull()
    expect(container.querySelector('[data-mark="target"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-mark="checkpoint"]')).toHaveLength(2)
  })
})

describe('PlanTrajectory gap to the plan', () => {
  // The newest run, 20 February, measured 25:45 where the line expects
  // 25:40.6 that day: 1545 less 1541.4, 4 s behind.
  const gap = { day: calendarDayOfDate('2027-02-20'), measuredS: 1545, expectedS: 1541.43, gapS: 3.57 }

  it('marks and labels the gap on the newest run day', () => {
    const { container } = render(<PlanTrajectory {...BASE} gap={gap} />)
    const mark = container.querySelector('[data-mark="gap"]')
    expect(mark).not.toBeNull()
    expect(mark).toHaveTextContent('4 s behind plan')
    expect(screen.getByRole('img', { name: /on 20 Feb 4 s behind plan, plan's trend 25:41/ })).toBeInTheDocument()
  })

  it.each([
    ['race', '2027-03-12', 'end'],
    ['start', '2027-02-05', 'start'],
  ])('keeps the label inside the plot by its %s, though lines cover both places there', (_, date, anchor) => {
    const { container } = render(
      <PlanTrajectory
        {...BASE}
        raceTime={{
          points: ['2027-02-05', '2027-03-13'].map((d) => ({ local_date: d, time_s: 1548, low_s: 1548, high_s: 1548 })),
          missing: null,
        }}
        expected={['2027-02-05', '2027-03-13'].map((d) => ({ date: d, valueS: 1560 }))}
        history={['2027-02-05', '2027-03-12'].map((d) => history(`${d}T07:00:00Z`, 1564, 1580))}
        measuredFrom="2027-02-05"
        gap={{ day: calendarDayOfDate(date), measuredS: 1564, expectedS: 1560, gapS: 4 }}
      />,
    )
    // This near the edge there is room for the text on one side only.
    expect(container.querySelector('[data-mark="gap"] text')).toHaveAttribute('text-anchor', anchor)
  })

  // Each case's lowest value is 4 or 5 s from the slowest rule, 26:00, so a
  // label under it would reach the dates.
  const flat = (valueS: number) => ['2027-02-05', '2027-03-13'].map((date) => ({ date, valueS }))
  const NO_LINE: PlanTrajectoryProps['raceTime'] = { points: [], missing: 'no_estimate' }
  it.each<[string, Partial<ChartProps>]>([
    [
      'race time',
      {
        raceTime: {
          points: [
            { local_date: '2027-02-05', time_s: 1555, low_s: 1555, high_s: 1555 },
            { local_date: '2027-03-13', time_s: 1508, low_s: 1462, high_s: 1555 },
          ],
          missing: null,
        },
        targetS: 1465,
        expected: flat(1530),
        history: [],
      },
    ],
    ['target', { raceTime: NO_LINE, targetS: 1555, expected: [{ date: '2027-02-05', valueS: 1450 }, ...flat(1546).slice(1)], history: [] }],
    [
      'gap',
      {
        raceTime: NO_LINE,
        targetS: 1450,
        expected: flat(1550),
        history: ['2027-02-08', '2027-03-12'].map((d) => history(`${d}T07:00:00Z`, 1556, 1541)),
        gap: { day: calendarDayOfDate('2027-03-12'), measuredS: 1556, expectedS: 1550, gapS: 6 },
      },
    ],
  ])('prints no label over a date or another label: %s', (_, over) => {
    render(<PlanTrajectory {...BASE} {...over} />)
    const boxes = labelBoxes(/^(Plan's race time \d|Target \d|\d+ s behind|5 Feb|13 Mar)/)
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    expect(overlapping(boxes)).toEqual([])
  })

  /*
   * A 10 km goal raced `daysOut` days after the newest run, on a version
   * written four weeks before that run at 45:52, with 10 s to 6% of gain
   * by race day, and ordinary runs far slower, so the ladder is coarse,
   * unless `ordinaryS` is nearer.
   */
  function nearRace(daysOut: number, target: number, gapS: number, ordinaryS = 3145): Partial<ChartProps> {
    const newest = Date.UTC(2027, 1, 20)
    const dayAt = (days: number) => new Date(newest + days * 86_400_000).toISOString().slice(0, 10)
    const share = Math.min(1, (28 + daysOut) / 56)
    const measured = 2752
    return {
      raceTime: {
        points: [
          { local_date: dayAt(-28), time_s: 2752, low_s: 2752, high_s: 2752 },
          { local_date: dayAt(daysOut), time_s: 2752 * (1 - 0.03 * share), low_s: 2752 * (1 - 0.06 * share), high_s: 2752 },
        ],
        missing: null,
      },
      expected: [
        { date: dayAt(-28), valueS: 2800 },
        { date: dayAt(0), valueS: measured - gapS },
        { date: dayAt(daysOut), valueS: measured - gapS + 3 },
      ],
      history: [-56, -28, -14, 0].map((d) => history(`${dayAt(d)}T07:00:00Z`, measured - 1.5 * d, ordinaryS - d)),
      targetS: target,
      raceDate: dayAt(daysOut),
      measuredFrom: dayAt(-56),
      gap: { day: calendarDayOfDate(dayAt(0)), measuredS: measured, expectedS: measured - gapS, gapS },
    }
  }

  // The panel of a 390 px phone and of a 1280 px desktop. The race time's
  // label stands nearer its own line than the target's, or it would read as
  // said of the target.
  it.each([326, 1100])('prints no label over another, nor by another line, with the race days to weeks away, %i px wide', (width) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
    const failures: unknown[] = []
    for (const [daysOut, ordinaryS] of [[1], [2], [3], [4], [7], [14], [21], [32], [53, 2760]] as const) {
      for (const target of [2520, 2580, 2670, 2700, 2745, 2820]) {
        for (const gapS of [0, 40, -40]) {
          const { container, unmount } = render(<PlanTrajectory {...BASE} {...nearRace(daysOut, target, gapS, ordinaryS)} />)
          const boxes = labelBoxes(/^(Plan's race time \d|Target \d|On plan|Ordinary runs|\d+ s (behind|ahead)|\d+ [A-Z][a-z]{2}$)/)
          const texts = boxes.map((b) => b.text).join()
          const bad = overlapping(boxes)
          const race = boxes.find((b) => b.text?.startsWith("Plan's race time"))
          const from = (at: number) => (race === undefined ? 0 : Math.max(race.top - at, at - race.bottom))
          const own = vertices(container.querySelector('[data-series="race_time"]')).at(-1)?.y ?? Number.NaN
          const targetY = Number(container.querySelector('[data-mark="target"]')?.getAttribute('y1'))
          // Lines closer than a label is tall leave no place that is only one's.
          if (!(from(own) <= from(targetY) || Math.abs(own - targetY) < LABEL_LINE_PX)) {
            failures.push({ daysOut, target, gapS, fromOwn: from(own), fromTarget: from(targetY) })
          }
          if (bad.length > 0 || !/Plan's race time/.test(texts) || !/Target/.test(texts) || !/plan/.test(texts)) {
            failures.push({ daysOut, target, gapS, bad, texts })
          }
          unmount()
        }
      }
    }
    expect(failures).toEqual([])
  })

  /** The box the gap's rule and hollow point are drawn in, as wide as the point. */
  function gapMarkBox(container: HTMLElement) {
    const at = (name: string, part: string) => Number(container.querySelector(`[data-mark="gap"] ${part}`)?.getAttribute(name))
    const [cx, cy, r] = [at('cx', 'circle'), at('cy', 'circle'), at('r', 'circle')]
    const ends = [at('y1', 'line'), at('y2', 'line'), cy - r, cy + r]
    return { text: 'gap mark', left: cx - r, right: cx + r, top: Math.min(...ends), bottom: Math.max(...ends) }
  }

  it.each([326, 1100])('draws the gap mark through no label with the runner well off the plan, %i px wide', (width) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
    const failures: unknown[] = []
    for (const daysOut of [1, 2, 3, 4, 7, 14, 21, 32]) {
      for (const target of [2580, 2670, 2700, 2745, 2820]) {
        for (const gapS of [0, 40, -40, -94, 117]) {
          const { container, unmount } = render(<PlanTrajectory {...BASE} {...nearRace(daysOut, target, gapS)} />)
          const labels = labelBoxes(/^(Plan's race time \d|Target \d|On plan|(\d+ s|\d+:\d+) (behind|ahead)|\d+ [A-Z][a-z]{2}( \d{4})?$)/)
          const bad = overlapping([...labels, gapMarkBox(container)])
          const outside = labels.filter((b) => b.left < 0 || b.right > width || b.top < 0).map((b) => b.text)
          if (labels.length !== 5 || bad.length > 0 || outside.length > 0) failures.push({ daysOut, target, gapS, bad, outside })
          unmount()
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('draws no mark without a gap, nor without an expected line', () => {
    const { container, unmount } = render(<PlanTrajectory {...BASE} />)
    expect(container.querySelector('[data-mark="gap"]')).toBeNull()
    unmount()
    const bare = render(<PlanTrajectory {...BASE} expected={[]} gap={gap} />)
    expect(bare.container.querySelector('[data-mark="gap"]')).toBeNull()
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('plan-trajectory-readout')
    const svg = () => screen.getByRole('img', { name: /Predicted time/ })
    /** Where a date is on the plot, which runs from the first expected point to the race. */
    function at(date: string, withCheckpoints: boolean): number {
      const { plot } = trajectoryLayout(600, 8, withCheckpoints)
      const first = calendarDayOfDate('2027-02-05')
      const last = calendarDayOfDate('2027-03-13')
      return plot.left + ((calendarDayOfDate(date) - first) / (last - first)) * (plot.right - plot.left)
    }

    it("states each line's time on a run's day, and the target", () => {
      render(<PlanTrajectory {...BASE} />)
      hoverSvgAt(svg(), at('2027-02-09', false))
      expect(readout().querySelector('p')).toHaveTextContent('9 February 2027')
      expect(readoutRows(readout())).toEqual({
        race_time: ["Plan's race time", '25:48'],
        race_time_range: ['Race time range', '25:46 to\u00a025:50'],
        best_efforts: ['Trend', '25:55'],
        ordinary_runs: ['Ordinary runs', '27:30'],
        target: ['Target', '25:00'],
      })
    })

    it("states the expected time on the plan's days, and a checkpoint as its label says it", () => {
      render(<PlanTrajectory {...BASE} checkpoints={CHECKPOINTS} />)
      hoverSvgAt(svg(), at('2027-02-14', true))
      expect(readoutRows(readout())).toEqual({
        race_time: ["Plan's race time", '25:44'],
        race_time_range: ['Race time range', '25:39 to\u00a025:50'],
        expected: ["Plan's trend", '25:50'],
        target: ['Target', '25:00'],
      })
      hoverSvgAt(svg(), at('2027-02-27', true))
      expect(readoutRows(readout())).toEqual({
        race_time: ["Plan's race time", '25:35'],
        race_time_range: ['Race time range', '25:20 to\u00a025:50'],
        target: ['Target', '25:00'],
        'checkpoint-tt': ['Checkpoint', '3 km time trial 11:30'],
      })
    })
  })
})
