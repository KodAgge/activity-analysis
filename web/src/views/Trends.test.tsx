import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../api/schema'
import type { TrainingLoadChartProps } from '../charts/TrainingLoadChart'
import type { ZoneMixChartProps } from '../charts/ZoneMixChart'
import type { TrendChartProps } from '../charts/TrendChart'
import { linearTrend } from '../charts/trendsFindings'
import { NO_VALUE, localCalendarTime, trimmedNumber } from '../format'
import { Trends } from './Trends'
import { errorResult, jsonResult, raceDayFixture } from '../testFixtures'
import { explanationOf } from '../testAbout'

type TrendPoint = components['schemas']['TrendPoint']
type TrendsResponse = components['schemas']['Trends']
type FitnessPoint = components['schemas']['FitnessPoint']
type DeviceVo2maxPoint = components['schemas']['DeviceVo2maxPoint']
type DeviceVo2maxPercentiles = components['schemas']['DeviceVo2maxPercentiles']
type Vo2maxPopulation = components['schemas']['Vo2maxPopulation']
type DeviceVo2maxPopulations = components['schemas']['DeviceVo2maxPopulations']
type Athlete = components['schemas']['Athlete']
type Predictions = components['schemas']['CurrentPredictions']
type RaceScore = components['schemas']['RaceScore']
type PredictionHistoryPoint = components['schemas']['PredictionHistoryPoint']
type ReferencePaces = components['schemas']['ReferencePacesOut']
type TrainingLoad = components['schemas']['TrainingLoad']
type LoadWeek = components['schemas']['LoadWeek']
type AthleteLog = components['schemas']['AthleteLogOut']

const { getMock, trendChartCalls, loadChartCalls, zoneMixCalls } = vi.hoisted(() => ({
  getMock: vi.fn(),
  trendChartCalls: [] as TrendChartProps[],
  loadChartCalls: [] as TrainingLoadChartProps[],
  zoneMixCalls: [] as ZoneMixChartProps[],
}))
vi.mock('../api/client', () => ({ api: { GET: getMock } }))

/**
 * `TrendChart` needs a real layout engine jsdom does not have, and this
 * file's job is to check what *Trends* hands each chart, not how the chart
 * draws it - that is `TrendChart.test.tsx`'s job. The stub renders the
 * legend labels as text so a test can find a chart by what it says. A chart
 * still waiting is its waiting line alone, so a chart found is one drawn.
 */
vi.mock('../charts/TrendChart', () => ({
  TrendChart: (props: TrendChartProps) => {
    if (props.loading !== undefined) return <p role="status">{props.loading}</p>
    trendChartCalls.push(props)
    return (
      <div data-testid="trend-chart" role="img" aria-label={props.ariaLabel}>
        {props.series.map((s) => (
          <span key={s.label}>{s.label}</span>
        ))}
      </div>
    )
  },
}))

/** Same reason as `TrendChart`'s stub: what the view hands the chart is this file's to check, not how it draws. */
vi.mock('../charts/TrainingLoadChart', () => ({
  TrainingLoadChart: (props: TrainingLoadChartProps) => {
    if (props.loading !== undefined) return <p role="status">{props.loading}</p>
    loadChartCalls.push(props)
    return <div data-testid="load-chart" role="img" aria-label={props.ariaLabel} />
  },
}))

vi.mock('../charts/ZoneMixChart', () => ({
  ZoneMixChart: (props: ZoneMixChartProps) => {
    if (props.loading !== undefined) return <p role="status">{props.loading}</p>
    zoneMixCalls.push(props)
    return <div data-testid="zone-mix-chart" role="img" aria-label={props.ariaLabel} />
  },
}))

/**
 * An `/api/trends` reference block: the 25th, 50th and 75th percentile of
 * per-activity median speed over the activities that enter the fit, which
 * is what `athlete_fit` stores (`docs/reference/math/efficiency.md`).
 * Synthetic, chosen to land on round paces: 6:40, 6:15 and 5:20 per km.
 */
const REFERENCES: ReferencePaces = { slow_mps: 2.5, median_mps: 2.6667, fast_mps: 3.125 }

function trendPoint(overrides: Partial<TrendPoint> = {}): TrendPoint {
  return {
    activity_id: 'steady-run',
    start_time_utc: '2025-10-12T16:30:00Z',
    utc_offset_s: 7200,
    effort_tag: 'steady',
    hr_at_slow_bpm: 140.0,
    hr_at_median_bpm: 142.0,
    hr_at_fast_bpm: 144.0,
    cadence_at_slow_spm: 160.0,
    cadence_at_median_spm: 162.0,
    cadence_at_fast_spm: 164.0,
    // The trailing 42-day means the analysis layer computes. Close to the
    // raw values above and not equal to them, because a smoothed point is a
    // property of the window rather than of this run.
    hr_at_slow_smoothed_bpm: 140.5,
    hr_at_median_smoothed_bpm: 142.5,
    hr_at_fast_smoothed_bpm: 144.5,
    cadence_at_slow_smoothed_spm: 160.5,
    cadence_at_median_smoothed_spm: 162.5,
    cadence_at_fast_smoothed_spm: 164.5,
    hr_slope_shrunk_bpm_per_mps: 20.0,
    hr_slope_weight: 0.42,
    cadence_slope_shrunk_spm_per_mps: 12.0,
    cadence_slope_weight: 0.55,
    decoupling_pct: 3.1,
    // A steady run of 40 fitted minutes is in the population decoupling is
    // interpretable over, so it carries a smoothed value.
    is_aerobic_long_run: true,
    decoupling_left_out: null,
    decoupling_smoothed_pct: 4.2,
    fit_seconds: 2400,
    ...overrides,
  }
}

function trendsFixture(items: TrendPoint[], references: ReferencePaces = REFERENCES): TrendsResponse {
  return {
    references,
    hr_slope_shared_bpm_per_mps: items.length === 0 ? null : 20.5,
    cadence_slope_shared_spm_per_mps: items.length === 0 ? null : 12.5,
    items,
  }
}

function fitnessPoint(overrides: Partial<FitnessPoint> = {}): FitnessPoint {
  return {
    activity_id: 'steady-run',
    start_time_utc: '2025-10-12T16:30:00Z',
    hr_vo2max: 50.0,
    hr_vo2max_smoothed: 49.0,
    vdot: 40.0,
    vdot_distance_key: '5k',
    vdot_smoothed: 39.0,
    qualifying_segments: 48,
    ...overrides,
  }
}

function loadWeek(weekStart: string, overrides: Partial<LoadWeek> = {}): LoadWeek {
  return {
    week_start: weekStart,
    days: 7,
    trimp: 300,
    trimp_running: null,
    ctl_mean: 40,
    atl_mean: 50,
    form_mean: -10,
    distance_m: 30000,
    decayed_days: 0,
    trimp_estimated: 0,
    zone_minutes: null,
    ...overrides,
  }
}

/** Two complete weeks and the current, unfinished one, with one day each: synthetic and round. */
const TRAINING_LOAD: TrainingLoad = {
  measured_through: '2025-10-12',
  decay_warning: null,
  days: [
    { local_date: '2025-10-12', trimp: 120, trimp_running: 120, ctl: 44, atl: 58, form: -14, distance_m: 10000, decayed: false },
  ],
  weeks: [
    loadWeek('2025-09-29', { trimp: 410, ctl_mean: 42, atl_mean: 55, form_mean: -13, zone_minutes: [120, 60, 30, 20, 10] }),
    loadWeek('2025-10-06', { trimp: 460, ctl_mean: 44.4, atl_mean: 61.6, form_mean: -17.2, zone_minutes: [100, 80, 40, 20, 0] }),
    loadWeek('2025-10-13', { days: 3, trimp: 150, ctl_mean: 46, atl_mean: 70, form_mean: -24, zone_minutes: [40, 20, 0, 0, 0] }),
  ],
  runs: [],
}

/** No sex and no birth date known, which places Garmin's VO2max in no population. */
const NO_ATHLETE: Athlete = { sex: null, sex_source: null, has_birth_date: false, birth_date_source: null }

const NO_PREDICTIONS: Predictions = {
  items: [],
  insufficient_data: true,
  reason: 'Fewer than two eligible efforts at any distance.',
  race_day: raceDayFixture(0, { run: null, times: [] }),
}

function mockApi({
  trends = trendsFixture([trendPoint()]),
  fitness = [fitnessPoint()],
  device = [],
  latestDevicePercentiles = null,
  populations = [],
  populationHistory = { bands: [] },
  athlete = NO_ATHLETE,
  predictions = NO_PREDICTIONS,
  trainingLoad = TRAINING_LOAD,
  history = [],
  races = [],
  athleteLog = { entries: [] },
}: {
  trends?: TrendsResponse
  fitness?: FitnessPoint[]
  device?: DeviceVo2maxPoint[]
  latestDevicePercentiles?: DeviceVo2maxPercentiles | null
  populations?: Vo2maxPopulation[]
  populationHistory?: DeviceVo2maxPopulations
  athlete?: Athlete
  predictions?: Predictions
  trainingLoad?: TrainingLoad
  history?: PredictionHistoryPoint[]
  races?: RaceScore[]
  athleteLog?: AthleteLog
} = {}): void {
  getMock.mockImplementation((path: string, options?: { params?: { query?: { distance_m?: number } } }) => {
    if (path === '/api/predictions/history') {
      const distanceM = options?.params?.query?.distance_m ?? 0
      return Promise.resolve(jsonResult({ distance_m: distanceM, points: history }))
    }
    if (path === '/api/predictions/races') return Promise.resolve(jsonResult({ races }))
    if (path === '/api/training-load') return Promise.resolve(jsonResult(trainingLoad))
    if (path === '/api/athlete-log') return Promise.resolve(jsonResult(athleteLog))
    if (path === '/api/trends') return Promise.resolve(jsonResult(trends))
    if (path === '/api/fitness') {
      return Promise.resolve(
        jsonResult({ items: fitness, device, latest_device_percentiles: latestDevicePercentiles, populations }),
      )
    }
    if (path === '/api/fitness/populations') return Promise.resolve(jsonResult(populationHistory))
    if (path === '/api/athlete') return Promise.resolve(jsonResult(athlete))
    if (path === '/api/predictions') return Promise.resolve(jsonResult(predictions))
    return Promise.resolve(errorResult(`unmocked ${path}`))
  })
}

/**
 * Opens on all time unless told otherwise: the fixtures are dated, and the
 * view's own default, the last 12 months, is counted back from the day the
 * suite runs, so a test that relied on it would start failing a year after
 * its dates. The default is tested on its own, against a pinned clock.
 */
const RACE_TIMES = '/?period=all&tab=race-times'
const LOAD = '/?period=all&tab=load'

function renderTrends(initialPath = '/?period=all') {
  const rootRoute = createRootRoute()
  const trendsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    // The real route validates in `router.tsx`; the view re-validates on
    // its own regardless, which is what this harness exercises.
    validateSearch: (search: Record<string, unknown>) => search,
    component: Trends,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([trendsRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...utils, router }
}

/** The card with this title. */
function cardNamed(title: string): HTMLElement {
  const section = screen.getByRole('heading', { level: 2, name: title }).closest('section')
  if (section === null) throw new Error(`the heading "${title}" is not in a card`)
  return section
}

/** What stands behind a card's mark, hidden as it opens. */
async function explanation(title: string, control = 'What this measures'): Promise<HTMLElement> {
  await screen.findByRole('heading', { level: 2, name: title })
  return explanationOf(control, cardNamed(title))
}

function chartCalled(ariaLabel: string): TrendChartProps {
  const call = trendChartCalls.filter((c) => c.ariaLabel === ariaLabel).at(-1)
  if (call === undefined) throw new Error(`no TrendChart rendered with aria label "${ariaLabel}"`)
  return call
}

beforeEach(() => {
  getMock.mockReset()
  trendChartCalls.length = 0
  loadChartCalls.length = 0
  zoneMixCalls.length = 0
})

describe('Trends', () => {
  it('has a heading, like every view', async () => {
    mockApi()
    renderTrends()
    expect(await screen.findByRole('heading', { level: 1, name: 'Trends' })).toBeInTheDocument()
  })

  it('shows one tab at a time, each with its own cards, keeping the period and the reader’s choices', async () => {
    mockApi({ predictions: TWO_DISTANCES, history: [historyPoint()] })
    const { router } = renderTrends('/?period=all#decoupling')
    await screen.findByRole('img', { name: 'VO2max' })
    const cards = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    const tabs = screen.getByRole('navigation', { name: 'Trends pages' })
    const current = () => within(tabs).getAllByRole('link', { current: 'page' }).map((link) => link.textContent)
    // The maintainer's order of 2026-12-23: the same pace first.
    expect(cards()).toEqual(['At the same pace, 6:15/km', 'VO2max', 'Aerobic decoupling'])
    expect(current()).toEqual(['Fitness'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Steady' }))

    fireEvent.click(within(tabs).getByRole('link', { name: 'Race times' }))
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    expect(cards()).toEqual(['Race predictions', 'Prediction scorecard'])
    expect(current()).toEqual(['Race times'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Trends, Race times')
    // The hash names a card of the tab that was left.
    expect(router.state.location.href).toBe('/?period=all&tab=race-times')
    fireEvent.click(screen.getByRole('button', { name: '10 km' }))

    fireEvent.click(within(tabs).getByRole('link', { name: 'Load' }))
    await screen.findByTestId('load-chart')
    expect(cards()).toEqual(['Training load', 'Heart-rate mix'])

    fireEvent.change(screen.getByRole('combobox', { name: 'Period' }), { target: { value: 'year_2025' } })
    await waitFor(() => expect(router.state.location.search).toEqual({ period: 'year_2025', tab: 'load' }))

    fireEvent.click(within(tabs).getByRole('link', { name: 'Race times' }))
    expect(await screen.findByRole('button', { name: '10 km' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(tabs).getByRole('link', { name: 'Fitness' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ period: 'year_2025' }))
    expect(await screen.findByRole('checkbox', { name: 'Steady' })).not.toBeChecked()
  })

  it('holds the cards while they load, their figures dashes, and names what is on its way', async () => {
    getMock.mockReturnValue(new Promise(() => {}))
    const { router } = renderTrends()
    const cards = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    const waiting = () => screen.getAllByRole('status').map((line) => line.textContent)
    await screen.findByRole('heading', { level: 2, name: 'VO2max' })
    expect(cards()).toEqual([
      'At the same pace',
      'VO2max',
      `Garmin's ${NO_VALUE} against others your age`,
      'Aerobic decoupling',
    ])
    expect(waiting()).toEqual([
      'Loading the trends…',
      'Loading the trends…',
      'Loading the VO2max series…',
      'Loading the populations…',
      'Loading the trends…',
    ])
    expect(screen.getByText('Heart rate based').closest('div')).toHaveTextContent(NO_VALUE)

    await act(() => router.navigate({ to: '/', search: { tab: 'race-times' } as never }))
    expect(cards()).toEqual(['Race predictions', 'Prediction scorecard'])
    expect(waiting()).toEqual(['Loading the predicted times…', 'Loading the races…'])
    expect(screen.getAllByRole('table')).toHaveLength(2)

    await act(() => router.navigate({ to: '/', search: { tab: 'load' } as never }))
    expect(cards()).toEqual(['Training load', 'Heart-rate mix'])
    expect(waiting()).toEqual(['Loading the training load…', 'Loading the heart-rate mix…'])
    expect(screen.getByText('Fitness (CTL)').closest('div')).toHaveTextContent(NO_VALUE)
  })

  it('compares the heart rate mean with the one 12 weeks before, from the figures as shown', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'before', start_time_utc: '2025-07-20T16:30:00Z', hr_at_median_smoothed_bpm: 146.4 }),
        trendPoint({ hr_at_median_smoothed_bpm: 142.5 }),
      ]),
    })
    renderTrends()
    // 143 against 146 as shown, not the 3.9 between the stored values.
    expect(await screen.findByText('-3 bpm')).toBeInTheDocument()
    expect(screen.getByText(/vs 12 weeks before, lower is fitter/)).toBeInTheDocument()
  })

  it('compares the heart rate mean with nothing when the history is shorter', async () => {
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    expect(screen.queryByText(/12 weeks before/)).not.toBeInTheDocument()
  })

  it('gives the decoupling section the anchor the activity page links to', async () => {
    // components/Decoupling.tsx links to /trends#decoupling; without this id
    // the link lands at the top of the page, five charts above the one it names.
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    const anchored = document.getElementById('decoupling')
    expect(anchored).not.toBeNull()
    expect(within(anchored as HTMLElement).getByRole('heading', { level: 2 })).toHaveTextContent('Aerobic decoupling')
  })

  it('scrolls to the section the URL names once the charts above it have loaded', async () => {
    // The router tries the hash on navigation, before any chart has data;
    // the charts above then grow and push the section out of view.
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    window.location.hash = '#decoupling'
    try {
      mockApi()
      renderTrends()
      await screen.findByRole('img', { name: 'VO2max' })
      await waitFor(() => expect(scrolled.map((el) => el.id)).toEqual(['decoupling']))
    } finally {
      Element.prototype.scrollIntoView = original
      window.location.hash = ''
    }
  })

  it('does not scroll when the URL names no section', async () => {
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    try {
      mockApi()
      renderTrends()
      await screen.findByRole('img', { name: 'VO2max' })
      expect(scrolled).toEqual([])
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('says the effort filter removes per-run points without changing a smoothed value', async () => {
    // Unticking a tag removes points from two charts and changes no plotted
    // value anywhere. Without this the reader watches points vanish under a
    // level that holds still and reads it as broken.
    //
    // The note has to give the right reason for each half. On the heart
    // rate and cadence charts it is that every line on them is a trailing
    // mean the analysis layer computes over the unfiltered history. On
    // decoupling and VO2max it is that the charts are outside the filter
    // altogether - the VO2max chart draws a raw per-run scatter of its own,
    // so calling its series trailing means is false, and a reader who
    // unticks a tag and sees those dots survive is owed the real reason.
    //
    // The claim is about values and not about pixels, and the note has to
    // keep the two apart: the y scale is `paddedRange` over every series
    // including the scatter, so points leaving really does rescale the axis
    // and redraw the same line at a different height. Said loosely as "the
    // lines do not move", the note is contradicted by the first tick a
    // reader makes.
    mockApi()
    renderTrends()
    const about = await explanation('At the same pace, 6:15/km', 'What this measures, and the cadence slope')
    expect(about).toHaveTextContent('change which runs are drawn as dots, never the lines: those are means over the whole history')
    expect(about).toHaveTextContent('The axis rescales as dots come and go')
    expect(about).toHaveTextContent('VO2max and aerobic decoupling are outside the check boxes')
    expect(about).not.toBeVisible()
  })

  it('names the three reference paces from the payload, as paces', async () => {
    mockApi()
    renderTrends()
    const chart = await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    expect(within(chart).getByText('6:40/km')).toBeInTheDocument()
    expect(within(chart).getByText('6:15/km')).toBeInTheDocument()
    expect(within(chart).getByText('5:20/km')).toBeInTheDocument()
    // The band's two edges are keyed once, by the fast and slow paces.
    const hr = trendChartCalls.findLast((call) => call.ariaLabel === 'Heart rate at the reference paces')
    expect(hr?.series.flatMap((s) => (s.band === undefined ? [] : [s.band]))).toEqual([{ label: 'At 5:20 to 6:40/km' }])
  })

  it('takes the labels from the payload rather than from constants: other references, other labels', async () => {
    // The references drift slightly as history grows (they are whole-history
    // quantities), so a label pinned in the component would go
    // stale the first recompute after a new run.
    mockApi({ trends: trendsFixture([trendPoint()], { slow_mps: 3.0, median_mps: 3.2, fast_mps: 3.5 }) })
    renderTrends()
    const chart = await screen.findByRole('img', { name: 'Cadence at the reference paces' })
    expect(within(chart).getByText('5:33/km')).toBeInTheDocument()
    expect(within(chart).getByText('5:13/km')).toBeInTheDocument()
    expect(within(chart).getByText('4:46/km')).toBeInTheDocument()
    expect(within(chart).queryByText('6:40/km')).toBeNull()
  })

  it('hands each chart the per-activity values at each pace, at the local time of day', async () => {
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    // Three smoothed lines, then the one raw scatter for the median
    // reference. The lines are the stored trailing means, not this run's
    // own values - see "plots the smoothed series" above.
    const hr = chartCalled('Heart rate at the reference paces')
    expect(hr.series.map((s) => s.points[0]?.v)).toEqual([140.5, 142.5, 144.5, 142.0])
    expect(hr.yLabel).toBe('bpm')
    const cadence = chartCalled('Cadence at the reference paces')
    expect(cadence.series.map((s) => s.points[0]?.v)).toEqual([160.5, 162.5, 164.5, 162.0])
    expect(cadence.yLabel).toBe('spm')
    // 2025-10-12 18:30:00 local: day 20373 since the epoch, 66 600 s into it.
    const t = hr.series[0]?.points[0]?.t
    if (t === undefined) throw new Error('no first point')
    expect(Math.floor(t)).toBe(20373)
    expect(t - Math.floor(t)).toBeCloseTo(66_600 / 86_400, 9)
  })

  it('plots the smoothed series, not the raw per-run values', async () => {
    // The raw run-to-run step is several times the gap between the three
    // references (`docs/reference/math/efficiency.md`), so plotting the raw
    // values is what made the three lines one band. The smoothing is the
    // analysis layer's: this view plots a stored column.
    mockApi({
      trends: trendsFixture([
        trendPoint({
          hr_at_slow_bpm: 140.0,
          hr_at_median_bpm: 142.0,
          hr_at_fast_bpm: 144.0,
          hr_at_slow_smoothed_bpm: 156,
          hr_at_median_smoothed_bpm: 157,
          hr_at_fast_smoothed_bpm: 158,
        }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })

    const lines = chartCalled('Heart rate at the reference paces').series.filter((s) => s.scatter !== true)
    expect(lines.map((s) => s.points[0]?.v)).toEqual([156, 157, 158])
  })

  it('keeps the raw per-run values beneath the median line only', async () => {
    // One scatter, not three: the smoothing must not hide its own inputs -
    // the VO2max chart's rule - but three scatters behind three lines is
    // the unreadable band again.
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })

    const scatter = chartCalled('Heart rate at the reference paces').series.filter((s) => s.scatter === true)
    expect(scatter).toHaveLength(1)
    expect(scatter[0]?.points[0]?.v).toBe(142.0)
    // Tied to the median line's own step of the ramp rather than taking a
    // fourth colour.
    expect(scatter[0]?.colorVar).toBe('--pace-2')
  })

  it('colours the three paces with the sequential ramp, light to dark', async () => {
    // Ordinal, so a ramp rather than the categorical palette, and in the
    // ramp's own order: the slow reference is the lightest step. Line
    // weight no longer says anything - see `TrendChart.test.tsx`.
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })

    for (const label of ['Heart rate at the reference paces', 'Cadence at the reference paces']) {
      const lines = chartCalled(label).series.filter((s) => s.scatter !== true)
      expect(lines.map((s) => s.colorVar)).toEqual(['--pace-1', '--pace-2', '--pace-3'])
    }
  })

  it('shows each point\'s effort tag, since all-out sessions sit several bpm higher at the same speed', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: '2025-10-01T16:00:00Z', effort_tag: 'easy' }),
        trendPoint({ activity_id: 'b', start_time_utc: '2025-10-01T16:00:00Z', effort_tag: 'all_out' }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const hr = chartCalled('Heart rate at the reference paces')
    expect(hr.series[0]?.points.map((p) => p.note)).toEqual(['Easy', 'All out'])
  })

  /** The raw per-run scatter, the one series on a pace chart the effort filter reaches. */
  function scatterOf(ariaLabel: string): TrendChartProps['series'][number] {
    const series = chartCalled(ariaLabel).series.filter((s) => s.scatter === true)
    if (series.length !== 1) throw new Error(`expected one scatter on "${ariaLabel}", found ${String(series.length)}`)
    const only = series[0]
    if (only === undefined) throw new Error('unreachable: length checked')
    return only
  }

  /** The three smoothed reference-pace lines, which no filter may move. */
  function linesOf(ariaLabel: string): TrendChartProps['series'] {
    return chartCalled(ariaLabel).series.filter((s) => s.scatter !== true)
  }

  it('filters the per-run points by effort tag, so a reader can take the all-out sessions out', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: '2025-10-01T16:00:00Z', effort_tag: 'easy' }),
        trendPoint({ activity_id: 'b', start_time_utc: '2025-10-01T16:00:00Z', effort_tag: 'all_out' }),
        trendPoint({ activity_id: 'c', start_time_utc: '2025-10-15T16:00:00Z', effort_tag: null }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const filter = screen.getByRole('group', { name: 'Efforts drawn as dots' })
    // One box per tag the payload holds, in the classifier's order, plus
    // one for the runs it could not tag; not a box per possible tag.
    expect(within(filter).getAllByRole('checkbox').map((box) => box.getAttribute('name'))).toEqual([
      'easy',
      'all_out',
      'untagged',
    ])
    expect(scatterOf('Heart rate at the reference paces').points).toHaveLength(3)

    fireEvent.click(within(filter).getByRole('checkbox', { name: 'All out' }))

    // The all-out sessions sit several bpm higher at the same speed, and
    // being able to take those points out is the reason this filter exists.
    expect(scatterOf('Heart rate at the reference paces').points).toHaveLength(2)
    // Cadence follows the same filter, not the heart rate chart alone.
    expect(scatterOf('Cadence at the reference paces').points).toHaveLength(2)
  })

  it('leaves the three smoothed pace lines untouched when an effort tag is unticked', async () => {
    // Each smoothed value is a trailing 42-day mean ending at its own run,
    // so dropping a run deletes a sample of the mean series rather than
    // filtering it: the dropped date leaves the shared x axis and uPlot
    // draws a straight chord over it, at values the analysis layer never
    // computed. The same argument took decoupling and VO2max out of the
    // filter. The filter's note promises these values hold still.
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: '2025-10-01T16:00:00Z', effort_tag: 'easy' }),
        trendPoint({ activity_id: 'b', start_time_utc: '2025-10-01T16:00:00Z', effort_tag: 'all_out' }),
        trendPoint({ activity_id: 'c', start_time_utc: '2025-10-15T16:00:00Z', effort_tag: 'easy' }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const filter = screen.getByRole('group', { name: 'Efforts drawn as dots' })
    const hrLinesBefore = linesOf('Heart rate at the reference paces')
    const cadenceLinesBefore = linesOf('Cadence at the reference paces')
    expect(hrLinesBefore).toHaveLength(3)

    fireEvent.click(within(filter).getByRole('checkbox', { name: 'All out' }))

    // The scatter did lose the middle run, so the tick registered - and the
    // run it removed was between two others, which is the case that would
    // have bridged a chord across a date the lines still have.
    expect(scatterOf('Heart rate at the reference paces').points).toHaveLength(2)
    expect(linesOf('Heart rate at the reference paces')).toEqual(hrLinesBefore)
    expect(linesOf('Cadence at the reference paces')).toEqual(cadenceLinesBefore)
  })

  it('leaves the decoupling series untouched when an effort tag is unticked', async () => {
    // Every point on that chart is a 90-day mean over the aerobic long-run
    // population, so dropping members of the population does not filter the
    // mean, it recomputes it through fewer runs and draws a different line -
    // the same reason VO2max is outside the filter. The filter's note
    // promises this chart's values do not change, and this holds it to it.
    mockApi({
      trends: trendsFixture([
        trendPoint({
          activity_id: 'a',
          start_time_utc: '2025-10-01T16:00:00Z',
          effort_tag: 'steady',
          is_aerobic_long_run: true,
          decoupling_smoothed_pct: 4.2,
        }),
        trendPoint({
          activity_id: 'b',
          start_time_utc: '2025-10-01T16:00:00Z',
          effort_tag: 'easy',
          is_aerobic_long_run: true,
          decoupling_smoothed_pct: 5.6,
        }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const filter = screen.getByRole('group', { name: 'Efforts drawn as dots' })
    const before = chartCalled('Aerobic decoupling').series[0]?.points

    fireEvent.click(within(filter).getByRole('checkbox', { name: 'Steady' }))

    // The heart rate scatter did lose its steady run, so the tick registered.
    expect(scatterOf('Heart rate at the reference paces').points).toHaveLength(1)
    expect(chartCalled('Aerobic decoupling').series[0]?.points).toEqual(before)
  })

  it('plots only the runs decoupling is interpretable on, and says which', async () => {
    // `decoupling_smoothed_pct` is the trailing 90-day mean over the
    // aerobic-long-run population, so at a run outside that population the
    // quantity is not defined rather than unmeasured - the analysis layer
    // masks the output as well as the input, so most fitted runs carry no
    // value. Passing them through as nulls would give isolated dots and no
    // line at all, since `TrendChart` breaks at every null and never spans a
    // gap, so the series is built from the population alone.
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'long', is_aerobic_long_run: true, decoupling_smoothed_pct: 4.2 }),
        trendPoint({
          activity_id: 'session',
          start_time_utc: '2025-10-15T16:00:00Z',
          is_aerobic_long_run: false,
          decoupling_smoothed_pct: null,
        }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Aerobic decoupling' })

    const chart = chartCalled('Aerobic decoupling')
    expect(chart.series[0]?.points.map((p) => p.v)).toEqual([4.2])
    expect(chart.referenceLine?.value).toBe(5)

    const section = screen.getByRole('heading', { name: 'Aerobic decoupling' }).closest('section')
    expect(section).toHaveTextContent('Easy and steady runs of 40 minutes or more, after the first 10.')
    // One decimal against the line, and the day it is through.
    expect(section).toHaveTextContent('+4.2%under the 5% line, through 12 October 2025')
  })

  it('says in sight how many long runs the decoupling mean leaves out, and why behind the explanation', async () => {
    const out = (id: string) =>
      trendPoint({ activity_id: id, is_aerobic_long_run: false, decoupling_left_out: 'slope', decoupling_smoothed_pct: null })
    mockApi({ trends: trendsFixture([trendPoint({ activity_id: 'in' }), out('a'), out('b')]) })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const section = screen.getByRole('heading', { name: 'Aerobic decoupling' }).closest('section')
    expect(section).toHaveTextContent('after the first 10. 2 hilly runs are left out.')
    expect(await explanation('Aerobic decoupling')).toHaveTextContent('halves differ by more than 15 m/km in slope')
  })

  it('leaves out the decoupling card when no run is in its population, and the channel no run has a fit in', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({
          is_aerobic_long_run: false,
          decoupling_smoothed_pct: null,
          hr_at_slow_smoothed_bpm: null,
          hr_at_median_smoothed_bpm: null,
          hr_at_fast_smoothed_bpm: null,
        }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Cadence at the reference paces' })
    await screen.findByRole('img', { name: 'VO2max' })

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'At the same pace, 6:15/km',
      'VO2max',
    ])
    const samePace = cardNamed('At the same pace, 6:15/km')
    expect(within(samePace).queryByRole('img', { name: 'Heart rate at the reference paces' })).toBeNull()
    expect(within(samePace).queryAllByText('Heart rate')).toEqual([])
    expect(samePace).not.toHaveTextContent(NO_VALUE)
  })

  it('empties the per-run points but not the charts when every effort is unticked', async () => {
    // Unticking everything is now a statement about the points, not about
    // the charts: the lines are the whole history and stay up. So no chart
    // reaches its absent state this way, and none of the absent reasons may
    // blame a selection or send the reader to `recompute` for a filter they
    // can undo with a click.
    mockApi({
      trends: trendsFixture([trendPoint({ activity_id: 'a', effort_tag: 'easy' })]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const filter = screen.getByRole('group', { name: 'Efforts drawn as dots' })

    fireEvent.click(within(filter).getByRole('checkbox', { name: 'Easy' }))

    for (const label of ['Heart rate at the reference paces', 'Cadence at the reference paces']) {
      expect(scatterOf(label).points).toHaveLength(0)
      expect(linesOf(label).every((s) => s.points.length === 1)).toBe(true)
      expect(chartCalled(label).emptyReason).not.toMatch(/selection/i)
      expect(chartCalled(label).emptyReason).not.toMatch(/recompute/)
    }
    // Decoupling states its own population, for the reason
    // `decouplingSeriesFrom` records - its absence is a different fact.
    expect(chartCalled('Aerobic decoupling').emptyReason).toMatch(/easy or steady/i)
    expect(chartCalled('Aerobic decoupling').emptyReason).not.toMatch(/recompute/)
    expect(chartCalled('Aerobic decoupling').emptyReason).not.toMatch(/selection/i)
  })

  it('dates every point at the local time of day, so two runs on one day stay two points', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: '2025-10-01T06:00:00Z', utc_offset_s: 7200 }),
        trendPoint({ activity_id: 'b', start_time_utc: '2025-10-01T16:00:00Z', utc_offset_s: 7200 }),
      ]),
    })
    renderTrends()
    await screen.findByRole('img', { name: 'Heart rate at the reference paces' })
    const points = chartCalled('Heart rate at the reference paces').series[0]?.points ?? []
    expect(points.map((p) => p.t)).toEqual([
      localCalendarTime('2025-10-01T06:00:00Z', 7200),
      localCalendarTime('2025-10-01T16:00:00Z', 7200),
    ])
    expect(new Set(points.map((p) => Math.floor(p.t))).size).toBe(1)
  })

  it('plots the smoothed decoupling average over time', async () => {
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'Aerobic decoupling' })
    // The stored 90-day mean, not this run's own `decoupling_pct`: read
    // across one session the raw value measures the session.
    expect(chartCalled('Aerobic decoupling').series[0]?.points[0]?.v).toBe(4.2)
    expect(chartCalled('Aerobic decoupling').yLabel).toBe('%')
  })

  it('states the cadence slope behind the explanation without calling it an improvement', async () => {
    // One run is too few to say whether the slope trends, so the finding
    // says so rather than quoting a figure from somebody else's history.
    mockApi()
    renderTrends()
    const section = await explanation('At the same pace, 6:15/km', 'What this measures, and the cadence slope')
    expect(within(section).getByText('Cadence slope').tagName).toBe('H3')
    expect(section).toHaveTextContent(
      'Whether this slope trends needs at least 20 runs with a fitted slope, and 1 run carries one so far.',
    )
    expect(section).not.toHaveTextContent(/standard error/)
    expect(section).not.toHaveTextContent(/improvement/i)
  })

  it('counts the runs that carry a slope, not every fitted run, when there are too few', async () => {
    // A watch with no cadence channel still gets an efficiency row per run,
    // with a null cadence slope: 40 fitted runs, 12 of them with a slope.
    const items = Array.from({ length: 40 }, (_, index) =>
      trendPoint({
        activity_id: `run-${String(index)}`,
        start_time_utc: new Date(Date.UTC(2025, 0, 1 + 7 * index, 7)).toISOString().replace('.000', ''),
        cadence_slope_shrunk_spm_per_mps: index < 12 ? 9.5 : null,
      }),
    )
    mockApi({ trends: trendsFixture(items) })
    renderTrends()
    const section = await explanation('At the same pace, 6:15/km', 'What this measures, and the cadence slope')
    expect(within(section).getByText('Cadence slope').tagName).toBe('H3')
    expect(section).toHaveTextContent(
      'Whether this slope trends needs at least 20 runs with a fitted slope, and 12 runs carry one so far.',
    )
    // The shared slope from the payload, formatted, not a constant.
    expect(section).toHaveTextContent('+12.5 spm per m/s')
    expect(section).toHaveTextContent('+20.5 bpm per m/s')
  })

  it('draws both VO2max estimates smoothed with the raw heart-rate points faintly beneath, and says the level is a model output', async () => {
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    const chart = chartCalled('VO2max')
    expect(chart.series.map((s) => [s.label, s.scatter === true, s.points[0]?.v])).toEqual([
      ['Heart rate based, 42-day mean', false, 49.0],
      ['Average run (VDOT), 42-day mean', false, 39.0],
      ['Heart rate based, per run', true, 50.0],
    ])
    // The raw points share their smoothed line's hue rather than taking a
    // third palette entry.
    expect(chart.series[2]?.paletteSlot).toBe(1)
    const section = screen.getByRole('heading', { name: 'VO2max' }).closest('section')
    // First behind the mark: how to read the level, then what the VDOT line is not.
    expect(await explanation('VO2max')).toHaveTextContent(
      /^Read the slope, not the number: the level is a model output\.\s*The average run counts easy runs too, so it is not what you could race\./,
    )
    // One run is too few for the offset to VDOT, so the paragraph keeps
    // only the sentence that holds on any history. The offset in units an
    // earlier measurement quoted must not reappear either.
    expect(section).toHaveTextContent(/scales directly with the configured maximum heart rate/)
    expect(section).not.toHaveTextContent(/above VDOT|below VDOT/)
    expect(section).not.toHaveTextContent(/units above/)
  })

  it("draws Garmin's VO2max as a third line in palette slot 3, with the watch's number as a third readout", async () => {
    mockApi({
      device: [
        { calendar_date: '2025-10-01', vo2max: 44.62, vo2max_reported: 45 },
        { calendar_date: '2025-10-02', vo2max: 45.62, vo2max_reported: 46 },
      ],
    })
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    const garmin = chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')
    expect(garmin?.paletteSlot).toBe(3)
    expect(garmin?.markLatest).toBe(true)
    expect(garmin?.holdsLastForReadout).toBe(true)
    // Garmin's days sit at the start of the day, rarely on a run, so the two
    // means hold too and read as of that instant; the raw points do not.
    expect(chartCalled('VO2max').series.map((s) => [s.label, s.holdsLastForReadout === true])).toEqual([
      ['Heart rate based, 42-day mean', true],
      ['Average run (VDOT), 42-day mean', true],
      ['Heart rate based, per run', false],
      ['Garmin (watch)', true],
    ])
    expect(garmin?.points.map((p) => [p.t, p.v])).toEqual([
      [20362, 44.62],
      [20363, 45.62],
    ])
    const section = screen.getByRole('heading', { name: 'VO2max' }).closest('section')
    if (section === null) throw new Error('no VO2max section')
    expect(within(section).getByText('Garmin')).toBeInTheDocument()
    expect(within(section).getByText('46')).toBeInTheDocument()
    expect(within(section).getByText('as the watch shows it')).toBeInTheDocument()
  })

  /** Garmin's latest reading placed in four synthetic populations, a day after a birthday moved two bands. */
  function placedApi(): void {
    const placed = (population_id: string, percentile: number, beyond: string | null = null) => ({
      population_id,
      band_from_age: population_id === 'hunt' ? 20 : 25,
      band_to_age: 29,
      percentile,
      beyond,
    })
    const population = (population_id: string, name: string, test: string) => ({
      population_id,
      name,
      population: 'Synthetic people',
      test,
      citation: 'c',
      licence: 'CC BY',
      url: 'u',
    })
    const anchored = (population_id: string) => ({
      population_id,
      sex: 'male',
      from_age: 25,
      to_age: 29,
      n: 1000,
      mean: null,
      sd: null,
      anchors: [10, 25, 40, 60, 75, 90].map((percentile, i) => ({ vo2max: 35 + 3 * i, percentile })),
      lowest_percentile: 10,
      highest_percentile: 90,
    })
    // NHANES' table stops at the 2.5th and the 97.5th, so a reading past it is reported at a half.
    const nhanes = {
      ...anchored('nhanes'),
      from_age: 20,
      anchors: [2.5, 50, 97.5].map((percentile, i) => ({ vo2max: 30 + 10 * i, percentile })),
      lowest_percentile: 2.5,
      highest_percentile: 97.5,
    }
    const latest = [
      placed('astrand', 90, 'above'),
      placed('eb', 63.7),
      placed('hunt', 36.9),
      { ...placed('nhanes', 97.5, 'above'), band_from_age: 20 },
    ]
    mockApi({
      device: [{ calendar_date: '2025-10-01', vo2max: 51.6, vo2max_reported: 52 }],
      latestDevicePercentiles: { calendar_date: '2025-10-01', sex: 'male', age_years: 29, items: latest },
      populations: [
        population('hunt', 'HUNT 3, Norway', 'Measured on a treadmill to exhaustion'),
        population('eb', 'Swedish workers, Ekblom-Bak test', 'Estimated from a submaximal cycle test (Ekblom-Bak)'),
        population('astrand', 'Swedish workers, Åstrand test', 'Estimated from a submaximal cycle test (Åstrand)'),
        population('nhanes', 'NHANES, United States', 'Estimated from a submaximal treadmill test'),
      ],
      populationHistory: {
        bands: [
          {
            population_id: 'hunt',
            sex: 'male',
            from_age: 20,
            to_age: 29,
            n: 199,
            mean: 54.4,
            sd: 8.4,
            anchors: [],
            lowest_percentile: 1,
            highest_percentile: 99,
          },
          anchored('eb'),
          anchored('astrand'),
          nhanes,
        ],
      },
      athlete: { sex: 'male', sex_source: 'fit', has_birth_date: true, birth_date_source: 'setting' },
    })
  }

  it("draws Garmin's latest VO2max against each named population's curve", async () => {
    placedApi()
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    const table = await screen.findByRole('table', { name: 'VO2max against published populations' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'HUNT 3, Norway',
      'Swedish workers, Ekblom-Bak test',
      'Swedish workers, Åstrand test',
      'NHANES, United States',
    ])
    expect(rows[0]).toHaveTextContent('about the 37th percentile')
    expect(rows[0]).toHaveTextContent('Measured on a treadmill to exhaustion')
    expect(rows[0]).toHaveTextContent('men 20-29')
    expect(rows[2]).toHaveTextContent('above the 90th percentile')
    expect(rows[3]).toHaveTextContent('above the 97.5th percentile')
    expect(rows[3]).toHaveTextContent('men 20-29')
    expect(
      screen.getByRole('img', {
        name: "Garmin's latest VO2max, 52, against 4 populations: from about the 37th percentile to above the 97.5th percentile",
      }),
    ).toBeInTheDocument()
    expect(screen.getAllByTestId('population-curve')).toHaveLength(4)
    const title = "Garmin's 52 against other men your age"
    const section = screen.getByRole('heading', { level: 2, name: title }).closest('section')
    // No tier and no badge: nothing names the reading as a class or a rank.
    expect(section).not.toHaveTextContent(/Excellent|Superior|class/)
    const about = await explanation(title)
    expect(about).toHaveTextContent(
      "Garmin's latest, 52 on 1 October 2025, among men aged 29. Each curve is a population: the share of its people below each VO2max.",
    )
    expect(about).toHaveTextContent('Estimated from a submaximal cycle test (Ekblom-Bak)')
    expect(about).toHaveTextContent('they tested different people in different ways.')
    expect(about).not.toBeVisible()
  })

  it('says so when the populations cannot be loaded, under the reading and the group they are for', async () => {
    placedApi()
    const placedMock = getMock.getMockImplementation()
    getMock.mockImplementation((path: string, options?: unknown) =>
      path === '/api/fitness/populations'
        ? Promise.resolve(errorResult('DuckDB: file not found'))
        : placedMock?.(path, options),
    )
    renderTrends()
    expect(await screen.findByText(/Could not load the populations/)).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'VO2max against published populations' })).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: "Garmin's 52 against other men your age" })).toBeInTheDocument()
  })

  it("says Garmin's VO2max needs a sex and birth date to be placed, and how to give them", async () => {
    mockApi({ device: [{ calendar_date: '2025-10-01', vo2max: 51.6, vo2max_reported: 52 }] })
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    expect(
      await screen.findByText(/can be placed in published populations of your sex and age once both are known/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'VO2max against published populations' })).toBeNull()
  })

  it('says so when the athlete cannot be loaded, rather than asking for a sex and birth date', async () => {
    mockApi({ device: [{ calendar_date: '2025-10-01', vo2max: 51.6, vo2max_reported: 52 }] })
    const served = getMock.getMockImplementation()
    getMock.mockImplementation((path: string, options?: unknown) =>
      path === '/api/athlete' ? Promise.resolve(errorResult('athlete.json does not validate')) : served?.(path, options),
    )
    renderTrends()
    const card = (await screen.findByRole('heading', { level: 2, name: "Garmin's 52 against others your age" })).closest('section')
    if (card === null) throw new Error('no populations card')
    expect(await within(card).findByRole('alert')).toHaveTextContent(/athlete.json does not validate/)
    expect(card).not.toHaveTextContent(/once both are known/)
  })

  it('leaves out the populations card at an age none of them covers', async () => {
    mockApi({
      device: [{ calendar_date: '2025-10-01', vo2max: 51.6, vo2max_reported: 52 }],
      athlete: { sex: 'male', sex_source: 'fit', has_birth_date: true, birth_date_source: 'setting' },
    })
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: /^Garmin's/ })).toBeNull())
  })

  it('draws no Garmin line, readout or note without Garmin data, exactly as before', async () => {
    mockApi()
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    expect(chartCalled('VO2max').series.map((s) => s.label)).not.toContain('Garmin (watch)')
    const section = screen.getByRole('heading', { name: 'VO2max' }).closest('section')
    expect(section).not.toHaveTextContent('as the watch shows it')
    expect(section).not.toHaveTextContent('is a model too')
    // And no card of its own.
    expect(screen.queryByRole('heading', { level: 2, name: /^Garmin's/ })).toBeNull()
  })

  it("keeps Garmin's days that start before every estimate, widening the axis rather than dropping them", async () => {
    mockApi({ device: [{ calendar_date: '2023-09-10', vo2max: 44.02, vo2max_reported: 44 }] })
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })
    const garmin = chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')
    expect(garmin?.points).toHaveLength(1)
  })

  it("leaves out the VO2max card when there is no estimate, even with Garmin's data", async () => {
    mockApi({ fitness: [], device: [{ calendar_date: '2025-10-01', vo2max: 44.62, vo2max_reported: 45 }] })
    renderTrends()
    expect(await screen.findByRole('heading', { level: 2, name: "Garmin's 45 against others your age" })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'VO2max' })).toBeNull()
  })

  it('dates a VO2max point by its own activity\'s offset, so it lands on the same day as its trend point', async () => {
    // 22:30Z on 1 October at UTC+2 is 00:30 local on the 2nd. `FitnessPoint`
    // carries no offset, so without the join by activity id the same run sat
    // on the 1st here and the 2nd on every other chart on the page.
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'late-run', start_time_utc: '2025-10-01T22:30:00Z', utc_offset_s: 7200 }),
      ]),
      fitness: [fitnessPoint({ activity_id: 'late-run', start_time_utc: '2025-10-01T22:30:00Z' })],
    })
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })

    const trendT = chartCalled('Heart rate at the reference paces').series[0]?.points[0]?.t
    const fitnessT = chartCalled('VO2max').series[0]?.points[0]?.t
    if (trendT === undefined || fitnessT === undefined) throw new Error('a chart has no point')
    // 2025-10-02 is day 20363.
    expect(Math.floor(trendT)).toBe(20363)
    expect(Math.floor(fitnessT)).toBe(20363)
  })

  it('falls back to the UTC day for a VO2max point the trends payload does not carry, rather than assuming home', async () => {
    mockApi({
      trends: trendsFixture([trendPoint({ activity_id: 'other', start_time_utc: '2025-10-01T08:00:00Z' })]),
      fitness: [fitnessPoint({ activity_id: 'not-in-trends', start_time_utc: '2025-10-01T22:30:00Z' })],
    })
    renderTrends()
    await screen.findByRole('img', { name: 'VO2max' })

    const fitnessT = chartCalled('VO2max').series[0]?.points[0]?.t
    if (fitnessT === undefined) throw new Error('the VO2max chart has no point')
    // 2025-10-01 is day 20362: the UTC day, not a guessed local one.
    expect(Math.floor(fitnessT)).toBe(20362)
  })

  it('states the absence in words on a store with no efficiency rows, and draws no chart', async () => {
    mockApi({ trends: trendsFixture([], { slow_mps: null, median_mps: null, fast_mps: null }), fitness: [] })
    renderTrends()
    expect(await screen.findByText(/No efficiency fit/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([]))
    expect(screen.getAllByRole('note')).toHaveLength(1)
    expect(screen.queryByTestId('trend-chart')).toBeNull()
  })

  it('renders the failure as an alert when a request fails, not an empty chart', async () => {
    getMock.mockResolvedValue(errorResult('DuckDB: file not found', 503))
    renderTrends()
    const alerts = await screen.findAllByRole('alert')
    expect(alerts[0]).toHaveTextContent(/file not found/)
    expect(screen.queryByTestId('trend-chart')).toBeNull()
  })
})

function historyPoint(overrides: Partial<PredictionHistoryPoint> = {}): PredictionHistoryPoint {
  return {
    activity_id: 'steady-run',
    start_time_utc: '2025-10-12T16:30:00Z',
    utc_offset_s: null,
    best_efforts_vdot: 50,
    best_efforts_s: 1500,
    best_efforts_low_s: 1420,
    best_efforts_high_s: 1650,
    ordinary_runs_s: 1560,
    ordinary_runs_low_s: 1500,
    ordinary_runs_high_s: 1620,
    ...overrides,
  }
}

const TWO_DISTANCES: Predictions = {
  insufficient_data: false,
  reason: null,
  race_day: raceDayFixture(1440, {
    times: [
      { distance_m: 5000, predicted_time_s: 1440, low_s: null, high_s: null, from_best_run: true },
      { distance_m: 10000, predicted_time_s: 2990, low_s: 2880, high_s: 3060, from_best_run: true },
    ],
  }),
  items: [
    {
      distance_key: '5k',
      distance_m: 5000,
      models: [
        { model: 'best_efforts', predicted_time_s: 1500, low_s: null, high_s: null, source: 'best_efforts' },
        { model: 'ordinary_runs', predicted_time_s: 1560, low_s: 1500, high_s: 1620, source: 'ordinary_runs' },
      ],
    },
    {
      distance_key: '10k',
      distance_m: 10000,
      models: [
        { model: 'best_efforts', predicted_time_s: 3100, low_s: null, high_s: null, source: 'best_efforts' },
        { model: 'ordinary_runs', predicted_time_s: 3180, low_s: 2940, high_s: 3300, source: 'ordinary_runs' },
      ],
    },
  ],
}

function historyRequests(): number[] {
  return getMock.mock.calls
    .filter(([path]) => path === '/api/predictions/history')
    .map(([, options]) => (options as { params: { query: { distance_m: number } } }).params.query.distance_m)
}

describe('Trends race predictions', () => {
  it('shows the race-day time per distance with its pace and range, beside the ordinary-runs time and range', async () => {
    mockApi({ predictions: TWO_DISTANCES })
    renderTrends(RACE_TIMES)
    await screen.findByText('49:50')
    const row = screen.getByRole('row', { name: /10 km/ })
    expect(within(row).getByText('49:50')).toBeInTheDocument()
    expect(within(row).getByText('48:00 to 51:00')).toBeInTheDocument()
    expect(within(row).getByText('53:00')).toBeInTheDocument()
    // The race-day pace, named for a reader who does not see it under the distance.
    expect(within(row).getByRole('rowheader')).toHaveTextContent('10 kmRace-day pace 4:59/km')
    expect(within(row).getByText('49:00 to 55:00')).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /5 km/ })).toHaveTextContent('no range yet')
  })

  it('draws the 5 km history by default and the 10 km one after its row is pressed', async () => {
    mockApi({ predictions: TWO_DISTANCES, history: [historyPoint()] })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    expect(historyRequests()).toEqual([5000])
    expect(screen.getByRole('button', { name: '5 km' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '10 km' }))
    await waitFor(() => expect(historyRequests()).toContain(10000))
    expect(screen.getByRole('button', { name: '10 km' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('falls back to the first listed distance when the default 5 km is not among them', async () => {
    mockApi({
      predictions: { ...TWO_DISTANCES, items: TWO_DISTANCES.items.slice(1) },
      history: [historyPoint()],
    })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 10 km time' })
    expect(historyRequests()).toEqual([10000])
    expect(screen.getByRole('button', { name: '10 km' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('puts the less raced distances behind a button that names them on a phone, and all in one table on a desktop', async () => {
    const at = (distance_key: string, distance_m: number) => ({ distance_key, distance_m, models: [] })
    const predictions = {
      ...TWO_DISTANCES,
      items: [at('1k', 1000), at('3k', 3000), ...TWO_DISTANCES.items, at('15k', 15000), at('half', 21097.5)],
    }
    mockApi({ predictions, history: [historyPoint()] })
    const { unmount } = renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    // jsdom matches no media query, which is the phone.
    const shown = () => screen.getAllByRole('button', { pressed: false }).map((b) => b.textContent)
    expect(shown()).toEqual(['10 km', 'Half marathon'])
    const more = screen.getByRole('button', { name: '1 km, 3 km and 15 km' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(shown()).toEqual(['10 km', 'Half marathon', '1 km', '3 km', '15 km'])
    unmount()

    const matchMedia = window.matchMedia
    window.matchMedia = (query) => ({ ...matchMedia(query), matches: true })
    try {
      renderTrends(RACE_TIMES)
      await screen.findByRole('img', { name: 'Predicted 5 km time' })
      expect(shown()).toEqual(['1 km', '3 km', '10 km', '15 km', 'Half marathon'])
      expect(screen.queryByRole('button', { name: /1 km,/ })).toBeNull()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  it('says behind the mark how race day is chosen, and in the open what is missing for it', async () => {
    const said = async (race_day: Predictions['race_day']) => {
      mockApi({ predictions: { ...TWO_DISTANCES, race_day } })
      const { unmount } = renderTrends(RACE_TIMES)
      await screen.findByText('49:50')
      const card = cardNamed('Race predictions')
      const about = explanationOf('What this measures', card)
      const result = {
        about: about.querySelector('p')?.textContent,
        link: about.querySelector('a')?.getAttribute('href'),
        open: within(card).queryAllByRole('note').map((note) => note.textContent),
      }
      unmount()
      return result
    }
    const raceDay = TWO_DISTANCES.race_day
    const run = raceDay.run
    if (run === null) throw new Error('the fixture has no run')
    expect(await said({ ...raceDay, races: 12, races_needed: 10 })).toEqual({
      about: expect.stringMatching(
        /^Up to 10 km, race day is your best run of the last 90 days: .+ on .+\. Above that it is the best-efforts trend\. Two in three of 12 past races fell within the range\.$/,
      ),
      link: `/activities/${run.activity_id}`,
      open: [],
    })
    expect(await said({ ...raceDay, races: 6, races_needed: 10 })).toEqual({
      about: expect.stringMatching(/ A range up to 10 km takes 10 past races, and you have 6\.$/),
      link: `/activities/${run.activity_id}`,
      open: [],
    })
    expect(await said({ ...raceDay, run: null })).toEqual({
      about: 'Up to 10 km, race day is your best run of the last 90 days. Above that it is the best-efforts trend.',
      link: undefined,
      open: ['Up to 10 km, race day is your best run of the last 90 days, and there is none.'],
    })
  })

  it('puts the track run that may be too fast behind the mark, and the reason a column is missing in the open', async () => {
    const raceDay = TWO_DISTANCES.race_day
    if (raceDay.run === null) throw new Error('the fixture has no run')
    const race_day = { ...raceDay, run: { ...raceDay.run, is_uncorrected_track: true }, races: 12, races_needed: 10 }
    const reason = 'no heart-rate VO2max estimate in the window'
    mockApi({ predictions: { ...TWO_DISTANCES, race_day, insufficient_data: true, reason } })
    renderTrends(RACE_TIMES)
    expect(await screen.findByRole('note')).toHaveTextContent(reason)
    expect(await explanation('Race predictions')).toHaveTextContent(
      /on a track at the watch’s own distance, which usually reads long/,
    )
  })

  it('hands the chart best efforts as the subject, ordinary runs as a line and each band as edges, fastest at the top', async () => {
    mockApi({
      predictions: TWO_DISTANCES,
      history: [historyPoint()],
    })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    const call = chartCalled('Predicted 5 km time')
    expect(call.invertY).toBe(true)
    expect(call.series.map((s) => [s.label, s.edge === true])).toEqual([
      ['Best efforts', false],
      ['Ordinary runs', false],
      ['Best efforts, faster end', true],
      ['Best efforts, slower end', true],
      ['Ordinary runs, faster end', true],
      ['Ordinary runs, slower end', true],
    ])
    expect(call.series[0]?.points.map((p) => p.v)).toEqual([1500])
    expect(call.series[2]?.points.map((p) => p.v)).toEqual([1420])
    expect(call.series[3]?.points.map((p) => p.v)).toEqual([1650])
    // Best efforts apart from the records' accent; ordinary runs as on Progression and the plan.
    expect(call.series.slice(0, 2).map((s) => s.colorVar)).toEqual(['--series-5', '--series-2'])
    // One legend entry per band, each in a tint of its line's colour, named on the pair's first edge.
    expect(call.series[2]?.band).toEqual({ label: 'Best efforts range', colorVar: '--series-5' })
    expect(call.series[4]?.band).toEqual({ label: 'Ordinary runs range', colorVar: '--series-2' })
    // Rules on whole or half minutes, not on 200 s steps.
    const scale = call.yScale?.(1380, 2000)
    expect(scale?.splits.length).toBeGreaterThan(2)
    for (const tick of scale?.splits ?? []) expect(tick % 30).toBe(0)
    expect(scale?.min).toBeLessThanOrEqual(1380)
    expect(scale?.max).toBeGreaterThanOrEqual(2000)
    expect(call.series[5]?.points.map((p) => p.v)).toEqual([1620])
  })

  it('keys no best-efforts band before a year of days is scored around race-like efforts', async () => {
    mockApi({
      predictions: TWO_DISTANCES,
      history: [historyPoint({ best_efforts_low_s: null, best_efforts_high_s: null })],
    })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    const call = chartCalled('Predicted 5 km time')
    expect(call.series.map((s) => s.label)).toEqual([
      'Best efforts',
      'Ordinary runs',
      'Ordinary runs, faster end',
      'Ordinary runs, slower end',
    ])
    expect(call.series.flatMap((s) => (s.band === undefined ? [] : [s.band.label]))).toEqual([
      'Ordinary runs range',
      'Ordinary runs range',
    ])
  })

  it('breaks every history line where runs are more than six weeks apart', async () => {
    mockApi({
      predictions: TWO_DISTANCES,
      history: [
        historyPoint({ activity_id: 'a', start_time_utc: '2025-01-10T10:00:00Z' }),
        historyPoint({ activity_id: 'b', start_time_utc: '2025-01-20T10:00:00Z' }),
        historyPoint({ activity_id: 'c', start_time_utc: '2025-06-10T10:00:00Z' }),
      ],
    })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    await waitFor(() => expect(chartCalled('Predicted 5 km time').series[0]?.points).toHaveLength(4))
    for (const s of chartCalled('Predicted 5 km time').series) {
      expect(s.points.map((p) => p.v === null)).toEqual([false, false, true, false])
    }
  })

  it('scopes the history chart to the period', async () => {
    mockApi({
      predictions: TWO_DISTANCES,
      history: [
        historyPoint({ activity_id: 'old', start_time_utc: '2024-01-10T10:00:00Z', best_efforts_s: 1700 }),
        historyPoint({ activity_id: 'new', start_time_utc: '2025-10-12T16:30:00Z', best_efforts_s: 1500 }),
      ],
    })
    renderTrends('/?period=custom&from=2025-09-01&to=2025-11-01&tab=race-times')
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    await waitFor(() => expect(chartCalled('Predicted 5 km time').series[0]?.points).toHaveLength(1))
    expect(chartCalled('Predicted 5 km time').series[0]?.points[0]?.v).toBe(1500)
  })

  it('dates each history point by its own offset, not the trends payload', async () => {
    // A run the trends payload does not carry, just after local midnight:
    // read in UTC it would sit on the day before.
    mockApi({
      predictions: TWO_DISTANCES,
      history: [historyPoint({ activity_id: 'not-in-trends', start_time_utc: '2025-10-12T22:30:00Z', utc_offset_s: 7200 })],
    })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    await waitFor(() =>
      expect(chartCalled('Predicted 5 km time').series[0]?.points.map((p) => p.t)).toEqual([
        localCalendarTime('2025-10-12T22:30:00Z', 7200),
      ]),
    )
  })

  it('states an absence when the history has no points', async () => {
    mockApi({ predictions: TWO_DISTANCES, history: [] })
    renderTrends(RACE_TIMES)
    await screen.findByRole('img', { name: 'Predicted 5 km time' })
    // The chart states the absence itself, from the reason it is handed.
    const call = chartCalled('Predicted 5 km time')
    expect(call.series.every((s) => s.points.length === 0)).toBe(true)
    expect(call.emptyReason).toMatch(/No run has a predicted time/)
  })

  it('says the ordinary-runs prediction reads typical training, so it is not read as a second race prediction', async () => {
    // `docs/reference/math/predictions.md`: the calibration was fitted
    // against the best 5 km of ordinary training, so after a breakthrough
    // effort it sits slower than the best efforts by design.
    mockApi({ predictions: TWO_DISTANCES })
    renderTrends(RACE_TIMES)
    await screen.findByRole('row', { name: /10 km/ })
    expect(await explanation('Race predictions')).toHaveTextContent(
      'Ordinary runs read typical training, so they sit slower after a breakthrough run.',
    )
  })

  it('explains each model where it is shown', async () => {
    // Model names in a table with nothing saying what they are, or
    // why they disagree, is what the maintainer read as unexplained. Every sentence
    // here is sourced from `docs/reference/math/predictions.md`, which owns
    // the claims.
    mockApi({ predictions: TWO_DISTANCES })
    renderTrends(RACE_TIMES)
    await screen.findByRole('row', { name: /10 km/ })
    const section = await explanation('Race predictions')
    const terms = within(section).getAllByRole('term', { hidden: true })
    expect(terms.map((t) => t.textContent)).toEqual(['Race day', 'Best efforts', 'Ordinary runs'])

    // Each term's own definition, so a claim cannot satisfy this by
    // appearing somewhere else in the section.
    const definitions = within(section)
      .getAllByRole('definition', { hidden: true })
      .map((d) => d.textContent ?? '')
    expect(definitions[0]).toMatch(/VDOT/)
    expect(definitions[2]).toMatch(/calibrat/i)
    expect(definitions[2]).toMatch(/typical training/i)
  })

  it('keeps every computed distance when only some models dropped out, and states the reason beside the table', async () => {
    // `insufficient_data` is set whenever either source could not produce
    // a model (`docs/reference/api.md`): with no heart-rate estimate in the
    // window the best-effort models are still computed fine, and `Absent`
    // on that flag alone would discard them.
    mockApi({
      predictions: {
        insufficient_data: true,
        reason: 'no heart-rate VO2max estimate in the window, so there is no prediction from ordinary runs',
        race_day: raceDayFixture(0, {
          times: [
            { distance_m: 1000, predicted_time_s: 250, low_s: null, high_s: null, from_best_run: true },
            { distance_m: 10000, predicted_time_s: 3000, low_s: null, high_s: null, from_best_run: true },
          ],
        }),
        items: [
          {
            distance_key: '1k',
            distance_m: 1000,
            models: [
              { model: 'best_efforts', predicted_time_s: 250, low_s: null, high_s: null, source: 'best_efforts' },
            ],
          },
          { distance_key: '5k', distance_m: 5000, models: [] },
          {
            distance_key: '10k',
            distance_m: 10000,
            models: [
              { model: 'best_efforts', predicted_time_s: 3000, low_s: null, high_s: null, source: 'best_efforts' },
            ],
          },
        ],
      },
    })
    renderTrends(RACE_TIMES)
    const section = (await screen.findByRole('heading', { name: 'Race predictions' })).closest('section')
    if (section === null) throw new Error('no predictions section')
    await within(section).findByText('50:00')
    const rows = within(section)
      .getAllByRole('row', { hidden: true })
      .filter((row) => row.hasAttribute('data-distance-key'))
    const shown = (key: string) => {
      const row = rows.find((r) => r.getAttribute('data-distance-key') === key)
      if (row === undefined) throw new Error(`no row for ${key}`)
      return row
    }
    expect(rows).toHaveLength(3)
    // The distance with no ordinary-runs prediction still shows its race-day time.
    expect(within(shown('1k')).getByText('4:10')).toBeInTheDocument()
    // A distance that lost every model renders the no-value glyph in both
    // cells rather than a blank row.
    for (const cell of within(shown('5k')).getAllByRole('cell')) expect(cell).toHaveTextContent(NO_VALUE)
    expect(within(shown('10k')).getByText('50:00')).toBeInTheDocument()
    // The API's own prose, beside the table rather than in place of it.
    expect(within(section).getAllByRole('note').at(-1)).toHaveTextContent('no prediction from ordinary runs')
  })

  it('leaves the card out when nothing is predicted', async () => {
    mockApi()
    renderTrends(RACE_TIMES)
    await screen.findByText(/activity-analysis correct race/)
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Race predictions' })).toBeNull())
  })
})

describe('Trends prediction scorecard', () => {
  it('sets each race against the prediction before it, and says when there was none', async () => {
    const race = (overrides: Partial<RaceScore>): RaceScore => ({
      activity_id: 'race',
      start_time_utc: '2026-05-02T08:00:00Z',
      utc_offset_s: 7200,
      distance_m: 5000,
      result_s: 1450.4,
      predicted_time_s: 1500.4,
      from_best_run: true,
      has_much_faster_part: false,
      ...overrides,
    })
    mockApi({
      races: [
        race({ activity_id: 'treadmill', distance_m: null, result_s: null, predicted_time_s: null, from_best_run: null }),
        race({}),
        race({ activity_id: 'half', distance_m: 21097.5, result_s: 7000, predicted_time_s: 6800, from_best_run: false }),
        race({ activity_id: 'first', predicted_time_s: null }),
        race({
          activity_id: 'warmed-up',
          distance_m: null,
          result_s: null,
          predicted_time_s: null,
          from_best_run: null,
          has_much_faster_part: true,
        }),
      ],
    })
    renderTrends(RACE_TIMES)
    const section = (await screen.findByRole('heading', { name: 'Prediction scorecard' })).closest('section')
    if (section === null) throw new Error('no scorecard')
    await within(section).findAllByRole('link')
    // Four in sight on a phone and the older one folded, each table under its own header.
    expect(within(section).getAllByRole('table').map((t) => t.getAttribute('aria-label'))).toEqual(['Newest races', 'Older races'])
    expect(within(section).getByText('1 older race').closest('details')).not.toHaveAttribute('open')
    const rows = within(section)
      .getAllByRole('row', { hidden: true })
      .filter((row) => within(row).queryByRole('rowheader', { hidden: true }) !== null)
    expect(rows.map((row) => within(row).getAllByRole('cell', { hidden: true }).map((cell) => cell.textContent))).toEqual([
      ['No trusted distance and time. Give an outdoor race its official distance to score it.'],
      ['25:00', '24:10', '3.3%faster'],
      ['1:53:20from the trend', '1:56:40', '2.9%slower'],
      ['No prediction', '24:10', NO_VALUE],
      [
        'A part of this run is much faster than the whole. If the whole run was the race, give it its official distance to score it.',
      ],
    ])
    expect(rows[1]).toHaveTextContent('5 km2 May 2026')
  })

  it('says how to mark a race when none is', async () => {
    mockApi()
    renderTrends(RACE_TIMES)
    expect(await screen.findByText(/activity-analysis correct race/)).toBeInTheDocument()
  })
})

describe('Trends copy, computed from the viewer’s own history', () => {
  /** A run `i` days after 2025-01-01, at noon UTC. */
  function day(i: number): string {
    return new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString().replace('.000Z', 'Z')
  }

  const SAME_PACE = 'At the same pace, 6:15/km'

  /** One card of the Fitness tab, once every chart on it has its data. */
  async function sectionNamed(name: string): Promise<HTMLElement> {
    await screen.findByRole('img', { name: 'VO2max' })
    await screen.findByRole('img', { name: 'Aerobic decoupling' })
    return cardNamed(name)
  }

  const NO_HEART_RATE = { hr_at_slow_bpm: null, hr_at_median_bpm: null, hr_at_fast_bpm: null } as const

  it('says the heart rate chart starts later, with the viewer’s counts, when the oldest runs have no fit', async () => {
    mockApi({
      trends: trendsFixture([
        ...[0, 1, 2].map((i) => trendPoint({ activity_id: `old-${String(i)}`, start_time_utc: day(i), ...NO_HEART_RATE })),
        ...[3, 4, 5, 6].map((i) => trendPoint({ activity_id: `new-${String(i)}`, start_time_utc: day(i) })),
      ]),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).toHaveTextContent(
      'The heart rate chart starts later than the history does: 3 of the 7 runs the fit covers have too little heart rate that read right to fit, and they are the oldest 3. The cadence chart covers all 7 and so runs the full span.',
    )
  })

  it('does not say that a single oldest run without a fit recorded no heart rate', async () => {
    // Its watch may have read most of it wrong, which leaves the same nulls.
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: day(0), ...NO_HEART_RATE }),
        trendPoint({ activity_id: 'b', start_time_utc: day(1) }),
      ]),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).toHaveTextContent(
      '1 of the 2 runs the fit covers has too little heart rate that read right to fit, and it is the oldest.',
    )
    expect(section).not.toHaveTextContent(/recorded no heart rate/)
  })

  it('names how many come first when a run without a heart rate fit also falls later', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: day(0), ...NO_HEART_RATE }),
        trendPoint({ activity_id: 'b', start_time_utc: day(1), ...NO_HEART_RATE }),
        trendPoint({ activity_id: 'c', start_time_utc: day(2) }),
        trendPoint({ activity_id: 'd', start_time_utc: day(3), ...NO_HEART_RATE, cadence_at_median_spm: null }),
      ]),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).toHaveTextContent(
      '3 of the 4 runs the fit covers have too little heart rate that read right to fit, and the oldest 2 of them come before the first with enough',
    )
    // One run carries no cadence, so the cadence chart does not cover all four.
    expect(section).not.toHaveTextContent(/covers all/)
  })

  it('says nothing about a late start when the first run has a heart rate fit', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'a', start_time_utc: day(0) }),
        trendPoint({ activity_id: 'b', start_time_utc: day(1), ...NO_HEART_RATE }),
      ]),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).not.toHaveTextContent(/starts later than the history/)
  })

  it('states the raw step against the gap between the paces, or leaves the clause out', async () => {
    // Alternating 140 and 150 at the median reference with the fast and
    // slow references 2 bpm apart: every step is 10, five times the gap.
    mockApi({
      trends: trendsFixture(
        Array.from({ length: 10 }, (_, i) =>
          trendPoint({
            activity_id: `run-${String(i)}`,
            start_time_utc: day(i),
            hr_at_slow_bpm: 140,
            hr_at_median_bpm: i % 2 === 0 ? 140 : 150,
            hr_at_fast_bpm: 142,
          }),
        ),
      ),
    })
    const { unmount } = renderTrends()
    expect(await sectionNamed(SAME_PACE)).toHaveTextContent(
      'the dots are each run at the middle pace: run to run the heart rate moves about 5 times further than the three paces are apart, so the raw lines would cross each other and say nothing.',
    )
    unmount()

    mockApi()
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).toHaveTextContent('the dots are each run at the middle pace. The three paces are')
    expect(section).not.toHaveTextContent(/times further/)
  })

  it('states the heart rate estimate’s offset from VDOT over the viewer’s own pairs', async () => {
    // Ratios of 1.4 and 1.6, five each: the median is 1.5, so 50% above,
    // and the ratio's sample standard deviation is sqrt(0.1 / 9).
    mockApi({
      fitness: Array.from({ length: 10 }, (_, i) =>
        fitnessPoint({ activity_id: `run-${String(i)}`, vdot_smoothed: 40, hr_vo2max_smoothed: i % 2 === 0 ? 56 : 64 }),
      ),
    })
    renderTrends()
    const section = await sectionNamed('VO2max')
    expect(section).toHaveTextContent(
      `Over the 10 runs that carry both, the heart rate based estimate sits 50% above VDOT at the median, with a standard deviation of ${trimmedNumber(100 * Math.sqrt(0.1 / 9))} percentage points in that offset. The level also scales directly with the configured maximum heart rate`,
    )
  })

  it('compares both estimates with Garmin’s own over the runs that pair, and states no seasonal swing', async () => {
    // Garmin 40 and 50 on alternate days; the heart rate estimate 10% and 6%
    // above it in turn, a mean of 8%, and on only two distinct points, so
    // correlated at exactly 1; VDOT two thirds of Garmin's value throughout.
    const days = Array.from({ length: 20 }, (_, i) => i)
    const garmin = (i: number) => (i % 2 === 0 ? 40 : 50)
    mockApi({
      fitness: days.map((i) =>
        fitnessPoint({
          activity_id: `run-${String(i)}`,
          start_time_utc: day(i),
          hr_vo2max_smoothed: garmin(i) * (i % 2 === 0 ? 1.1 : 1.06),
          vdot_smoothed: (garmin(i) * 2) / 3,
        }),
      ),
      device: days.map((i) => ({
        calendar_date: day(i).slice(0, 10),
        vo2max: garmin(i),
        vo2max_reported: garmin(i),
      })),
    })
    renderTrends()
    const section = await sectionNamed('VO2max')
    expect(section).toHaveTextContent(
      "so it is a reference rather than a measurement. Paired with Garmin's value for each run's day, or the latest day before it, the smoothed heart rate estimate sits 8% above it on average over 20 runs and the two correlate at 1.00; VDOT sits 33.3% below it over 20 runs.",
    )
    expect(section).not.toHaveTextContent(/December|swings/)
  })

  it('keeps Garmin’s paragraph without figures when too few runs pair', async () => {
    mockApi({ device: [{ calendar_date: '2025-10-01', vo2max: 44.62, vo2max_reported: 45 }] })
    renderTrends()
    const section = await sectionNamed('VO2max')
    expect(section).toHaveTextContent(/is a model too/)
    expect(section).not.toHaveTextContent(/Paired with Garmin/)
  })

  it('reads the decoupling medians against the 5% line from the viewer’s own population', async () => {
    // Ten 40-minute runs at 6% to 15% and ten hour-long ones at 1% to 10%:
    // the population's median is 8%, the hour-long runs' 5.5%, both above.
    const runs = [
      ...Array.from({ length: 10 }, (_, i) =>
        trendPoint({ activity_id: `forty-${String(i)}`, start_time_utc: day(i), decoupling_pct: 6 + i, fit_seconds: 2400 }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        trendPoint({ activity_id: `hour-${String(i)}`, start_time_utc: day(20 + i), decoupling_pct: 1 + i, fit_seconds: 3600 }),
      ),
    ]
    mockApi({ trends: trendsFixture(runs) })
    const { unmount } = renderTrends()
    expect(await sectionNamed('Aerobic decoupling')).toHaveTextContent(
      'Over the 20 runs in the population the median reads +8.0%, above the 5% line conventionally taken as good aerobic durability; on the 10 of them of an hour or more it reads +5.5%, also above it.',
    )
    unmount()

    // Shift the hour-long runs down a point: 4.5% for them, under the line.
    mockApi({
      trends: trendsFixture(runs.map((r) => (r.fit_seconds === 3600 ? { ...r, decoupling_pct: (r.decoupling_pct ?? 0) - 1 } : r))),
    })
    renderTrends()
    expect(await sectionNamed('Aerobic decoupling')).toHaveTextContent(
      'the median reads +7.5%, above the 5% line conventionally taken as good aerobic durability; on the 10 of them of an hour or more it reads +4.5%, below it.',
    )
  })

  it('drops the decoupling medians when the population is too small to carry them', async () => {
    mockApi()
    renderTrends()
    const section = await sectionNamed('Aerobic decoupling')
    expect(section).not.toHaveTextContent(/in the population the median/)
    expect(section).not.toHaveTextContent(/percentage points apart/)
    // The population itself still stays in the open.
    expect(section).toHaveTextContent('Easy and steady runs of 40 minutes or more')
  })

  it('states how far apart the all-out and easy medians are on the viewer’s history', async () => {
    mockApi({
      trends: trendsFixture([
        ...Array.from({ length: 10 }, (_, i) =>
          trendPoint({ activity_id: `hard-${String(i)}`, start_time_utc: day(i), effort_tag: 'all_out', decoupling_pct: 10, is_aerobic_long_run: false }),
        ),
        ...Array.from({ length: 10 }, (_, i) =>
          trendPoint({ activity_id: `easy-${String(i)}`, start_time_utc: day(10 + i), effort_tag: 'easy', decoupling_pct: 8.5 }),
        ),
      ]),
    })
    renderTrends()
    expect(await sectionNamed('Aerobic decoupling')).toHaveTextContent(
      'it measures the session rather than the athlete: on this history the median all-out session and the median easy one are 1.5 percentage points apart.',
    )
  })

  /** Twenty daily runs whose slope only wobbles and whose cadence level climbs. */
  const WOBBLE = [0.9, -1.1, 0.4, -0.2, 1.3, -0.7, -0.9, 0.6, 0.1, -1.2, 1.0, -0.3, 0.8, -0.5, 0.2, -0.8, 1.1, -0.4, 0.3, -0.6]
  const slopeAt = (i: number) => 12 + (WOBBLE[i] ?? 0)
  const levelAt = (i: number) => 160 + 0.3 * i + (i % 2 === 0 ? 1 : -1)
  const twenty = Array.from({ length: 20 }, (_, i) => i)

  it('states the slope’s trend against its own standard error, and the level’s beside it', async () => {
    mockApi({
      trends: trendsFixture(
        twenty.map((i) =>
          trendPoint({
            activity_id: `run-${String(i)}`,
            start_time_utc: day(i),
            cadence_slope_shrunk_spm_per_mps: slopeAt(i),
            cadence_at_median_spm: levelAt(i),
          }),
        ),
      ),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    // The day number is a shift of the run index, so a trend on the index has the same t.
    const slopeT = Math.abs(linearTrend(twenty, twenty.map(slopeAt))?.t ?? Number.NaN)
    const levelT = Math.abs(linearTrend(twenty, twenty.map(levelAt))?.t ?? Number.NaN)
    expect(slopeT).toBeLessThan(2)
    expect(levelT).toBeGreaterThan(2)
    expect(section).toHaveTextContent(
      `Measured over the 20 runs that carry it, the trend in this shrunk slope is ${trimmedNumber(slopeT)} times its own standard error, which is not distinguishable from zero: it does not trend on this history.`,
    )
    expect(section).toHaveTextContent(
      `The readable form is the cadence chart above: at the median reference pace its level rises over this history, with a trend ${trimmedNumber(levelT)} times its own standard error over the 20 runs that carry it.`,
    )
    expect(section).not.toHaveTextContent(/improvement/i)
  })

  it('says every run takes the shared slope when the fit finds no spread between runs, not that there are too few', async () => {
    mockApi({
      trends: trendsFixture(
        twenty.map((i) =>
          trendPoint({
            activity_id: `run-${String(i)}`,
            start_time_utc: day(i),
            cadence_slope_shrunk_spm_per_mps: 12.5,
            cadence_at_median_spm: levelAt(i),
          }),
        ),
      ),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).toHaveTextContent(
      'Every one of the 20 runs that carry it takes the shared slope exactly, because their own slopes spread no further than their errors explain: it does not trend on this history.',
    )
    expect(section).not.toHaveTextContent(/needs at least/)
    expect(section).not.toHaveTextContent(/shrunk slope is 0 times/)
  })

  it('says a slope that does trend trends, in which direction, without calling it better', async () => {
    mockApi({
      trends: trendsFixture(
        twenty.map((i) =>
          trendPoint({
            activity_id: `run-${String(i)}`,
            start_time_utc: day(i),
            cadence_slope_shrunk_spm_per_mps: 15 - 0.2 * i + (i % 2 === 0 ? 0.5 : -0.5),
          }),
        ),
      ),
    })
    renderTrends()
    const section = await sectionNamed(SAME_PACE)
    expect(section).toHaveTextContent(/times its own standard error: it falls over this history\./)
    expect(section).not.toHaveTextContent(/not distinguishable/)
    expect(section).not.toHaveTextContent(/improvement/i)
  })
})

describe('Trends training load', () => {
  // The view asks for `runs=false`, so `runs` is empty and the weeks carry it.
  it.each([
    [[82, 20, 0], '10% of this load is estimated, where the watch read heart rate too low.'],
    [[2, 0, 0], 'Under 1% of this load is estimated, where the watch read heart rate too low.'],
    [[0, 0, 0], null],
  ])('says behind the mark how much of the load is estimated, weeks holding %j', async (estimated, words) => {
    const weeks = TRAINING_LOAD.weeks.map((week, i) => ({ ...week, trimp_estimated: estimated[i] ?? null }))
    mockApi({ trainingLoad: { ...TRAINING_LOAD, weeks, runs: [] } })
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    const about = await explanation('Training load')
    if (words === null) expect(about).not.toHaveTextContent(/of this load is estimated/)
    else expect(about.firstElementChild).toHaveTextContent(words)
  })

  const loadSection = () => cardNamed('Training load')

  it('hands the chart the payload’s own series, and explains the load behind the control', async () => {
    mockApi()
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    // The chart is handed the payload's own series, untouched.
    const call = loadChartCalls.at(-1)
    expect(call?.weeks).toEqual(TRAINING_LOAD.weeks)
    expect(call?.days).toEqual(TRAINING_LOAD.days)
    // The collapsed note names the Swedish words and the two quantities.
    const about = await explanation('Training load')
    expect(about).toHaveTextContent(/kondition/)
    expect(about).toHaveTextContent(/trötthet/)
    expect(about).toHaveTextContent(/three runs a week/)
    expect(about).toHaveTextContent(/It measures the heart, and distance measures the legs/)
    // The mix is its own card, and explains itself there.
    expect(about).not.toHaveTextContent(/zones 1-2/)
    expect(await explanation('Heart-rate mix')).toHaveTextContent(/does not judge it/)
  })

  it('draws the heart-rate mix of the same weeks beside the load, with no advice', async () => {
    mockApi()
    renderTrends(LOAD)
    await screen.findByTestId('zone-mix-chart')
    const mix = cardNamed('Heart-rate mix')
    expect(await explanation('Heart-rate mix')).toHaveTextContent(/^Minutes of runs and other cardio per week, in estimated zones\./)
    // The payload's own weeks and days, untouched, so it shares the load chart's axis.
    expect(zoneMixCalls.at(-1)?.weeks).toEqual(TRAINING_LOAD.weeks)
    expect(zoneMixCalls.at(-1)?.days).toEqual(TRAINING_LOAD.days)
    expect(mix).not.toHaveTextContent(/too|should|target|more easy/i)
  })

  it('leaves out the mix when no week has estimated zones', async () => {
    mockApi({
      trainingLoad: { ...TRAINING_LOAD, weeks: TRAINING_LOAD.weeks.map((w) => ({ ...w, zone_minutes: null })) },
    })
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    expect(screen.queryByRole('heading', { level: 2, name: 'Heart-rate mix' })).toBeNull()
  })

  it('reads the figures from the last loaded day of the period, dated, per day', async () => {
    mockApi({
      trainingLoad: {
        ...TRAINING_LOAD,
        days: [
          { ...TRAINING_LOAD.days[0]!, local_date: '2025-10-11', ctl: 41 },
          ...TRAINING_LOAD.days,
          { local_date: '2025-10-13', trimp: 0, trimp_running: 0, ctl: 43, atl: 51, form: -8, distance_m: 0, decayed: true },
        ],
      },
    })
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    const figure = (label: string) => within(loadSection()).getByText(label).closest('div')
    // Not the decayed day after it, nor any week's mean.
    expect(figure('Fitness (CTL)')).toHaveTextContent('44.0per day, 12 October')
    expect(figure('Fatigue (ATL)')).toHaveTextContent('58.0per day, 12 October')
    expect(figure('Form')).toHaveTextContent('-14.0fitness less fatigue')
  })

  it('warns in the open that the days after the last loaded session assume no training', async () => {
    mockApi({
      trainingLoad: {
        ...TRAINING_LOAD,
        decay_warning: 'The days after 2025-10-12 assume no training.',
        days: [
          ...TRAINING_LOAD.days,
          { local_date: '2025-10-13', trimp: 0, trimp_running: 0, ctl: 43, atl: 51, form: -8, distance_m: 0, decayed: true },
        ],
      },
    })
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    const note = within(loadSection()).getByTestId('load-decay-warning')
    expect(note).toHaveTextContent(
      'No run or other cardio loaded since 12 October 2025. The shaded days assume no training, so fatigue is too low if a session is missing.',
    )
  })

  it('says nothing about decay when every day served is measured', async () => {
    mockApi()
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    expect(within(loadSection()).queryByTestId('load-decay-warning')).toBeNull()
  })

  it('draws a period shorter than a week when its days carry TRIMP', async () => {
    mockApi({ trainingLoad: { ...TRAINING_LOAD, weeks: [] } })
    renderTrends('/?period=custom&from=2025-10-10&to=2025-10-13&tab=load')
    expect(await screen.findByTestId('load-chart')).toBeInTheDocument()
  })

  // Zero TRIMP everywhere is also what runs with heart rate give when no
  // resting or maximum heart rate covers them, so the sentence names both.
  it('says so when no run has TRIMP', async () => {
    mockApi({
      trainingLoad: {
        ...TRAINING_LOAD,
        days: TRAINING_LOAD.days.map((d) => ({ ...d, trimp: 0 })),
        weeks: [loadWeek('2025-10-06', { trimp: 0 })],
        runs: [],
      },
    })
    renderTrends(LOAD)
    await screen.findByText('No run or other cardio has a heart rate and a resting and maximum heart rate to weigh it by yet.')
    expect(screen.queryByTestId('load-chart')).toBeNull()
    // One notice for the tab, and no card.
    expect(screen.getAllByRole('note')).toHaveLength(1)
    expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([])
  })

  it('asks for the period, through its last day, since the endpoint takes both dates inclusive', async () => {
    mockApi()
    renderTrends('/?period=year_2025&tab=load')
    await screen.findByTestId('load-chart')
    const call = getMock.mock.calls.find(([path]) => path === '/api/training-load')
    expect(call?.[1]).toEqual({ params: { query: { from: '2025-01-01', to: '2025-12-31', runs: false } } })
  })

  it('asks for the whole history on all time, without the runs it never reads', async () => {
    mockApi()
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    const call = getMock.mock.calls.find(([path]) => path === '/api/training-load')
    expect(call?.[1]).toEqual({ params: { query: { runs: false } } })
  })

  it('hands the chart the logged entries of the period and says what a handful of them can show', async () => {
    const entry = {
      id: '2025-10-08-1',
      date: '2025-10-08',
      site: 'left calf',
      status: 'injury' as const,
      severity: 6,
      note: 'Stopped after 3 km',
      recorded_at: '2025-10-09T19:00:00Z',
    }
    mockApi({ athleteLog: { entries: [entry] } })
    renderTrends('/?period=year_2025&tab=load')
    await screen.findByTestId('load-chart')
    const call = getMock.mock.calls.find(([path]) => path === '/api/athlete-log')
    expect(call?.[1]).toEqual({ params: { query: { from: '2025-01-01', to: '2025-12-31' } } })
    const about = await explanation('Training load')
    await waitFor(() => expect(about).toHaveTextContent('A few logged niggles are an anecdote, not a finding.'))
    expect(loadChartCalls.at(-1)?.entries).toEqual([entry])
  })

  it('leaves out an entry dated before the load chart begins, so the key never names a mark it cannot draw', async () => {
    // The load's first week starts 2025-09-29; an injury logged months before
    // the first loaded run has no day on the chart to be marked on.
    const before = {
      id: '2025-06-02-1',
      date: '2025-06-02',
      site: 'left calf',
      status: 'injury' as const,
      severity: 6,
      note: null,
      recorded_at: '2025-10-09T19:00:00Z',
    }
    const inside = { ...before, id: '2025-10-08-1', date: '2025-10-08', status: 'niggle' as const, severity: 3 }
    mockApi({ athleteLog: { entries: [before, inside] } })
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    await waitFor(() => expect(loadChartCalls.at(-1)?.entries).toEqual([inside]))
  })

  it('says nothing about marks when the period holds no entry', async () => {
    mockApi()
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    expect(await explanation('Training load')).not.toHaveTextContent(/anecdote/)
    expect(loadChartCalls.at(-1)?.entries).toEqual([])
  })

  it('draws the load without the entries when the log cannot be read', async () => {
    mockApi()
    const served = getMock.getMockImplementation()
    getMock.mockImplementation((path: string) =>
      path === '/api/athlete-log' ? Promise.resolve(errorResult('athlete_log.json does not validate', 503)) : served?.(path),
    )
    renderTrends(LOAD)
    await screen.findByTestId('load-chart')
    expect(await within(loadSection()).findByRole('alert')).toHaveTextContent(/athlete_log.json does not validate/)
  })

  it('names the period when the period has no TRIMP', async () => {
    mockApi({ trainingLoad: { measured_through: null, decay_warning: null, days: [], weeks: [], runs: [] } })
    renderTrends('/?period=year_2025&tab=load')
    const reason = 'No run or other cardio in this period has a heart rate and a resting and maximum heart rate to weigh it by.'
    expect(await screen.findByText(reason)).toBeInTheDocument()
  })

  it('renders a failed request as an alert inside the section', async () => {
    mockApi()
    const served = getMock.getMockImplementation()
    getMock.mockImplementation((path: string) =>
      path === '/api/training-load'
        ? Promise.resolve(errorResult('no training load table', 503))
        : served?.(path),
    )
    renderTrends(LOAD)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/no training load table/)
    expect(loadSection()).toContainElement(alert)
  })
})

describe('Trends period', () => {
  // Pinned so "the last 12 months" names the same days whenever the suite
  // runs; only `Date` is faked, so the queries' own timers still run.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 14, 12, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const OLD = '2025-06-01T08:00:00Z'
  const SPRING = '2026-03-01T08:00:00Z'
  const RECENT = '2026-10-01T08:00:00Z'

  function mockHistory(): void {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'old', start_time_utc: OLD }),
        trendPoint({ activity_id: 'spring', start_time_utc: SPRING }),
        trendPoint({ activity_id: 'recent', start_time_utc: RECENT }),
      ]),
      fitness: [
        fitnessPoint({ activity_id: 'old', start_time_utc: OLD }),
        fitnessPoint({ activity_id: 'spring', start_time_utc: SPRING }),
        fitnessPoint({ activity_id: 'recent', start_time_utc: RECENT }),
      ],
      device: [
        { calendar_date: '2025-06-01', vo2max: 44.62, vo2max_reported: 45 },
        { calendar_date: '2026-10-01', vo2max: 45.62, vo2max_reported: 46 },
      ],
    })
  }

  /** The instants a chart's named series carries, so a test can say which runs reached it. */
  function instantsOf(ariaLabel: string, label: string): number[] {
    const s = chartCalled(ariaLabel).series.find((series) => series.label === label)
    if (s === undefined) throw new Error(`no series "${label}" on "${ariaLabel}"`)
    return s.points.map((point) => point.t)
  }

  const at = (utc: string) => localCalendarTime(utc, 7200)
  const day = (date: string) => localCalendarTime(`${date}T00:00:00Z`, 0)

  it('draws the last 12 months by default, on every chart', async () => {
    mockHistory()
    renderTrends('/')
    expect(await screen.findByRole('combobox', { name: 'Period' })).toHaveValue('last_12_months')
    await waitFor(() => {
      expect(instantsOf('Heart rate at the reference paces', '6:15/km')).toEqual([at(SPRING), at(RECENT)])
    })
    expect(instantsOf('Cadence at the reference paces', '6:15/km')).toEqual([at(SPRING), at(RECENT)])
    expect(instantsOf('Aerobic decoupling', 'Decoupling, 90-day mean')).toEqual([at(SPRING), at(RECENT)])
    await waitFor(() => {
      expect(instantsOf('VO2max', 'Heart rate based, 42-day mean')).toEqual([at(SPRING), at(RECENT)])
    })
    expect(instantsOf('VO2max', 'Heart rate based, per run')).toEqual([at(SPRING), at(RECENT)])
    expect(instantsOf('VO2max', 'Garmin (watch)')).toEqual([day('2025-11-14'), day('2026-10-01')])
  })

  it('runs Garmin’s line from the window’s start at the value the watch held then', async () => {
    mockHistory()
    renderTrends('/')
    await waitFor(() => {
      expect(chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')?.points).toEqual([
        { t: day('2025-11-14'), v: 44.62 },
        { t: day('2026-10-01'), v: 45.62 },
      ])
    })
  })

  it('carries no Garmin value in when nothing precedes the window', async () => {
    mockHistory()
    renderTrends('/?period=year_2025')
    await waitFor(() => {
      expect(chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')?.points).toEqual([
        { t: day('2025-06-01'), v: 44.62 },
      ])
    })
  })

  it('draws the whole history once all time is chosen, and says so in the URL', async () => {
    mockHistory()
    const { router } = renderTrends('/')
    fireEvent.change(await screen.findByRole('combobox', { name: 'Period' }), { target: { value: 'all' } })
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ period: 'all' })
    })
    await waitFor(() => {
      expect(instantsOf('Heart rate at the reference paces', '6:15/km')).toEqual([at(OLD), at(SPRING), at(RECENT)])
    })
    expect(instantsOf('VO2max', 'Heart rate based, per run')).toEqual([at(OLD), at(SPRING), at(RECENT)])
    expect(instantsOf('VO2max', 'Garmin (watch)')).toEqual([day('2025-06-01'), day('2026-10-01')])
  })

  it('offers every year holding a run, newest first', async () => {
    mockHistory()
    renderTrends('/')
    const select = await screen.findByRole('combobox', { name: 'Period' })
    await waitFor(() => {
      expect(within(select).getByRole('option', { name: '2026' })).toBeInTheDocument()
    })
    const years = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent)
      .filter((text) => text !== null && /^\d{4}$/.test(text))
    expect(years).toEqual(['2026', '2025'])
  })

  it('marks the latest point only when the period reaches it, since the stat above names the latest stored value', async () => {
    mockHistory()
    renderTrends('/?period=year_2025')
    await waitFor(() => {
      expect(instantsOf('Heart rate at the reference paces', '6:15/km')).toEqual([at(OLD)])
    })
    const median = chartCalled('Heart rate at the reference paces').series.find((s) => s.label === '6:15/km')
    expect(median?.markLatest).toBe(false)
    expect(chartCalled('Aerobic decoupling').series[0]?.markLatest).toBe(false)
    await waitFor(() => {
      expect(instantsOf('VO2max', 'Heart rate based, 42-day mean')).toEqual([at(OLD)])
    })
    for (const s of chartCalled('VO2max').series) expect(s.markLatest ?? false).toBe(false)
  })

  it('marks no Garmin point when the watch’s latest update falls before the window', async () => {
    mockApi({
      trends: trendsFixture([trendPoint({ activity_id: 'recent', start_time_utc: RECENT })]),
      fitness: [fitnessPoint({ activity_id: 'recent', start_time_utc: RECENT })],
      device: [{ calendar_date: '2025-06-01', vo2max: 44.62, vo2max_reported: 45 }],
    })
    renderTrends('/')
    await waitFor(() => {
      expect(chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')?.points).toEqual([
        { t: day('2025-11-14'), v: 44.62 },
      ])
    })
    expect(chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')?.markLatest).toBe(false)
  })

  it('marks the latest point when the period does reach it', async () => {
    mockHistory()
    renderTrends('/')
    await waitFor(() => {
      expect(instantsOf('VO2max', 'Heart rate based, 42-day mean')).toEqual([at(SPRING), at(RECENT)])
    })
    const median = chartCalled('Heart rate at the reference paces').series.find((s) => s.label === '6:15/km')
    expect(median?.markLatest).toBe(true)
    expect(chartCalled('VO2max').series.find((s) => s.label === 'Garmin (watch)')?.markLatest).toBe(true)
  })

  it('draws no Garmin line in a window with no VO2max estimate, even with a watch value in force', async () => {
    mockHistory()
    renderTrends('/?period=custom&from=2026-04-01&to=2026-09-01')
    await waitFor(() => {
      expect(chartCalled('VO2max').emptyReason).toBe('No run in this period has a VO2max estimate.')
    })
    expect(chartCalled('VO2max').series.every((s) => s.points.length === 0)).toBe(true)
  })

  it('marks each line against its own latest stored point, not the latest run', async () => {
    mockApi({
      trends: trendsFixture([
        trendPoint({ activity_id: 'spring', start_time_utc: SPRING }),
        trendPoint({
          activity_id: 'short',
          start_time_utc: RECENT,
          is_aerobic_long_run: false,
          decoupling_smoothed_pct: null,
          fit_seconds: 1200,
        }),
      ]),
    })
    renderTrends('/?period=custom&from=2026-01-01&to=2026-09-01')
    await waitFor(() => {
      expect(instantsOf('Aerobic decoupling', 'Decoupling, 90-day mean')).toEqual([at(SPRING)])
    })
    expect(chartCalled('Aerobic decoupling').series[0]?.markLatest).toBe(true)
    const median = chartCalled('Heart rate at the reference paces').series.find((s) => s.label === '6:15/km')
    expect(median?.markLatest).toBe(false)
  })

  it('names the period, not the history, when a chart has nothing in it', async () => {
    mockHistory()
    renderTrends('/?period=custom&from=2024-01-01&to=2024-02-01')
    await waitFor(() => {
      expect(chartCalled('Heart rate at the reference paces').emptyReason).toBe('No run in this period has a heart rate fit.')
    })
    expect(chartCalled('Cadence at the reference paces').emptyReason).toBe('No run in this period has a cadence fit.')
    await waitFor(() => {
      expect(chartCalled('VO2max').emptyReason).toBe('No run in this period has a VO2max estimate.')
    })
  })

  it('keeps the per-run VO2max points out of the axis, and says the axis leaves some off', async () => {
    mockHistory()
    renderTrends('/')
    await waitFor(() => {
      expect(chartCalled('VO2max').series.find((s) => s.label === 'Heart rate based, per run')?.ignoredByScale).toBe(true)
    })
    for (const s of chartCalled('VO2max').series.filter((series) => series.label !== 'Heart rate based, per run')) {
      expect(s.ignoredByScale ?? false).toBe(false)
    }
    const section = screen.getByRole('heading', { name: 'VO2max' }).closest('section')
    expect(section).toHaveTextContent(/The axis is fitted to the lines rather than to those points/)
  })
})
