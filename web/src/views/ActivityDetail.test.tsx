import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { components } from '../api/schema'
import { paceScaleEnds } from '../charts/paceColour'
import type { StreamPanelProps } from '../charts/StreamPanel'
import badgeStyles from '../components/Badge.module.css'
import type { SplitsProps } from '../components/Splits'
import tagStyles from '../components/Tag.module.css'
import { distance, duration, heartRate, NO_VALUE, pace as formatPace } from '../format'
import { router } from '../router'
import {
  activitySummaryFixture,
  errorResult,
  healthFixture,
  jsonResult,
  lapFixture,
  statValue,
  uPlotInstances,
  type ApiGetResult,
  misreadingFixture,
} from '../testFixtures'
import { explanationOf } from '../testAbout'

vi.mock('../api/client', () => ({
  api: { GET: vi.fn(), PUT: vi.fn() },
}))

// `cssVar` resolves a token through `getComputedStyle`, which jsdom cannot
// - see `StreamPanel.test.tsx`'s own copy of this mock. Echoing the token
// back wrapped as `var(...)`, rather than the bare name `StreamPanel.test.tsx`
// uses for a mocked canvas context, is what makes it observable here on a
// real SVG `style.stroke`: jsdom's CSSOM accepts `var(--x)`, a real CSS
// value, and silently drops a bare custom-property name, which is not one.
vi.mock('../charts/cssVar', () => ({ cssVar: (name: string) => `var(${name})` }))

/**
 * `RouteMap` is a lazy chunk (see `components/RouteHero.tsx`, which `ActivityDetail.tsx`'s hero renders),
 * so this file's job is what the view hands it - `area` above all - never
 * MapLibre's own drawing, which is `RouteMap.test.tsx`'s.
 *
 * `routeMapShouldThrow` lets one test make the component throw during
 * render, which is what a *rejected* lazy import looks like once React gets
 * to it: `React.lazy` re-throws its settled promise's rejection reason at
 * the point it tries to render the resolved component, which is
 * indistinguishable, from the error boundary's point of view, from the
 * component itself throwing. Reading the flag inside the component rather
 * than inside the `vi.mock` factory is what makes this safe to flip per
 * test: the factory runs once for the whole file (the module resolves
 * successfully exactly once, the way a real chunk that has already loaded
 * would), while the flag is read fresh on every render.
 */
const { routeMapShouldThrow } = vi.hoisted(() => ({ routeMapShouldThrow: { current: false } }))
vi.mock('../charts/RouteMap', () => ({
  default: (props: { area: { id: string } }) => {
    if (routeMapShouldThrow.current) throw new Error('Failed to fetch dynamically imported module')
    return <div data-testid="route-map-stub" data-area={props.area.id} />
  },
}))

/**
 * `ActivityDetail` renders four real `StreamPanel`s, which pull in the real
 * `uplot` package - `StreamPanel.test.tsx` mocks that package directly to
 * draw one chart in isolation, but this file's job is what `ActivityDetail`
 * decides to *hand* each panel (or an `Absent` in its place), not how uPlot
 * draws it - so the whole component is replaced with a prop-recording spy
 * instead, the same boundary `Overview.test.tsx` draws around `VolumeBars`.
 *
 * `useRealStreamPanel` is the one exception, the same per-test escape hatch
 * `routeMapShouldThrow` above is: the moment is a cross-panel behaviour -
 * hovering one panel has to move another's heading - which the prop spy
 * cannot show at all, so the one test that covers it flips this flag and
 * renders the real `StreamPanel`, over the mocked `uplot` package below
 * rather than a real canvas jsdom does not have.
 */
const { streamPanelCalls, useRealStreamPanel } = vi.hoisted(() => ({
  streamPanelCalls: [] as Record<string, unknown>[],
  useRealStreamPanel: { current: false },
}))
vi.mock('../charts/StreamPanel', async (importOriginal) => {
  const real = await importOriginal<typeof import('../charts/StreamPanel')>()
  return {
    StreamPanel: (props: Record<string, unknown>) => {
      if (useRealStreamPanel.current) {
        return <real.StreamPanel {...(props as unknown as StreamPanelProps)} />
      }
      streamPanelCalls.push(props)
      return <div data-testid={`stream-panel-${String(props['channel'])}`} />
    },
  }
})

/**
 * The moment's own cross-panel test renders the real `StreamPanel`, which
 * builds a real `UPlot` on top of the real `uplot` package - mocked here the
 * same way `StreamPanel.test.tsx` mocks it, since jsdom has no canvas for
 * the real one to draw into. `uPlotInstances` holds each chart it builds,
 * and those tests dispatch a pointer move on a chart's `over` element.
 */
vi.mock('uplot', async () => ({ default: (await import('../testFixtures')).MockUPlot }))
vi.mock('uplot/dist/uPlot.min.css', () => ({}))

/** Same reasoning as `StreamPanel` above: `Splits`' own interval and per-km logic is `Splits.test.tsx`'s job. This file only checks what it is handed. */
const { splitsCalls } = vi.hoisted(() => ({ splitsCalls: [] as SplitsProps[] }))
vi.mock('../components/Splits', () => ({
  Splits: (props: SplitsProps) => {
    splitsCalls.push(props)
    return <div data-testid="splits-stub" />
  },
}))

type ActivityDetailResponse = components['schemas']['ActivityDetail']
type ActivitySummary = components['schemas']['ActivitySummary']
type Lap = components['schemas']['Lap']
type DerivedBlocks = components['schemas']['DerivedBlocks']
type Streams = components['schemas']['Streams']
type Health = components['schemas']['Health']
type Basemap = components['schemas']['Basemap']
type ActivityRoute = components['schemas']['ActivityRoute']

/** The fixture `6116b2e90f551a6c` summary (2026-08-25, the interval session) - fetched from a running server, see the task report. */
function summaryFixture(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
  return activitySummaryFixture({
    activity_id: '6116b2e90f551a6c',
    surface: 'track',
    start_time_utc: '2026-08-25T15:41:23Z',
    distance_m: 9234.22,
    elapsed_time_s: 3711.567,
    timer_time_s: 3334.583,
    moving_time_s: 3318.0,
    ascent_m: 21.0,
    descent_m: 29.0,
    avg_speed_mps: 2.769,
    max_speed_mps: 4.273,
    avg_hr_bpm: 165.0,
    max_hr_bpm: 196.0,
    avg_cadence_spm: 151.203125,
    calories: 821.0,
    ...overrides,
  })
}

/** A synthetic run with no heart rate at all, the shape a recording without a strap takes. */
function noHeartRateSummaryFixture(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
  return activitySummaryFixture({
    activity_id: 'feed000000000001',
    start_time_utc: '2026-01-10T12:00:00Z',
    utc_offset_s: 3600,
    name: null,
    distance_m: 5000.0,
    elapsed_time_s: 1500.0,
    timer_time_s: 1500.0,
    moving_time_s: 1500.0,
    ascent_m: 15.0,
    descent_m: 15.0,
    avg_speed_mps: null,
    max_speed_mps: null,
    avg_hr_bpm: null,
    max_hr_bpm: null,
    avg_cadence_spm: 160.0,
    calories: 400.0,
    ...overrides,
  })
}

/** A synthetic cycling activity - not running, so `derived` is null. */
function cyclingSummaryFixture(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
  return activitySummaryFixture({
    activity_id: 'feed000000000002',
    surface: null,
    start_time_utc: '2026-01-12T12:00:00Z',
    utc_offset_s: 3600,
    sport: 'cycling',
    recorded_sport: 'cycling',
    name: 'Bike',
    distance_m: 3000.0,
    elapsed_time_s: 1000.0,
    timer_time_s: 1000.0,
    moving_time_s: null,
    ascent_m: 10.0,
    descent_m: 10.0,
    avg_speed_mps: 3.0,
    max_speed_mps: 7.0,
    avg_hr_bpm: 90.0,
    max_hr_bpm: 120.0,
    avg_cadence_spm: null,
    calories: 75.0,
    ...overrides,
  })
}

/** The cycling activity's single lap, the whole session. */
function cyclingLapFixture(): Lap {
  return {
    lap_index: 0,
    start_time_utc: '2026-01-12T12:00:00Z',
    trigger: 'session_end',
    elapsed_time_s: 1000.0,
    moving_time_s: 1000.0,
    distance_m: 3000.0,
    moving_distance_m: 3000.0,
    avg_speed_mps: 3.0,
    avg_hr_bpm: 90.0,
    max_hr_bpm: 120.0,
    avg_cadence_spm: null,
    ascent_m: 10.0,
    descent_m: 10.0,
    calories: 75.0,
  }
}

function derivedFixture(overrides: Partial<DerivedBlocks> = {}): DerivedBlocks {
  return {
    metrics: {
      elapsed_time_s: 3713.0,
      moving_time_s: 3318.0,
      paused_time_s: 395.0,
      distance_m: 9234.22,
      ascent_per_km_m: 2.27,
      is_indoor: false,
      has_hr: true,
      has_gps: true,
      is_gpx_sourced: false,
      locality: 'Jönköping',
      country_code: 'SE',
      country: 'Sweden',
      locality_distance_m: 3504,
      longest_prior_30d_m: 10000,
      longest_prior_30d_ratio: 0.7456,
    },
    zones: [
      { zone_index: 0, low_bpm: null, high_bpm: 104, seconds_s: 49 },
      { zone_index: 1, low_bpm: 104, high_bpm: 124, seconds_s: 210 },
      { zone_index: 2, low_bpm: 124, high_bpm: 145, seconds_s: 382 },
      { zone_index: 3, low_bpm: 145, high_bpm: 166, seconds_s: 921 },
      { zone_index: 4, low_bpm: 166, high_bpm: 186, seconds_s: 925 },
      { zone_index: 5, low_bpm: 186, high_bpm: 207, seconds_s: 832 },
      { zone_index: 6, low_bpm: 207, high_bpm: null, seconds_s: 0 },
    ],
    best_efforts: [],
    tags: [
      {
        kind: 'effort',
        tag: 'intervals',
        distance_key: null,
        rep_count: 5,
        // The real reason string, verbatim, ASCII apostrophe included - an
        // earlier version of this fixture used a U+2019 the server never
        // sends.
        rep_pattern: '-WRWRWRWRWR---',
        reason: "5 recorded reps, faster than the run's average, each beside a recovery (-WRWRWRWRWR---)",
      },
    ],
    // An intervals session, which the efficiency fit leaves out, so the API
    // serves no decoupling.
    decoupling: null,
    hr_misreading: null,
    ...overrides,
  }
}

/** The real detail shape checked against a running server - see the task report. */
function detailFixture(overrides: Partial<ActivityDetailResponse> = {}): ActivityDetailResponse {
  return {
    summary: summaryFixture(),
    laps: [lapFixture({ lap_index: 0 }), lapFixture({ lap_index: 1, trigger: 'session_end' })],
    derived: derivedFixture(),
    derived_absent_reason: null,
    reclassification: null,
    route: null,
    trimp: null,
    ...overrides,
  }
}

function streamsFixture(overrides: Partial<Streams> = {}): Streams {
  const t = [0, 1, 2, 3, 4]
  return {
    activity_id: '6116b2e90f551a6c',
    sample_count: t.length,
    t_s: t,
    distance_m: t.map((ti) => ti * 3),
    speed_mps: t.map(() => 3),
    hr_bpm: t.map(() => 160),
    // What the watch wrote, the same unless a test says it read the start wrong.
    hr_recorded_bpm: overrides.hr_bpm ?? t.map(() => 160),
    cadence_spm: t.map(() => 170),
    altitude_m: t.map(() => 10),
    lat_deg: t.map(() => 57.77),
    lon_deg: t.map(() => 14.18),
    paused: t.map(() => false),
    outage: t.map(() => false),
    ...overrides,
  }
}

/** No fetched areas - `activity-analysis tiles` never ran - which is what makes every hero draw the bare trace by default. */
function basemapFixture(overrides: Partial<Basemap> = {}): Basemap {
  return {
    areas: [],
    attribution: 'attr', sprites: ['light', 'grayscale', 'dark', 'black'],
    ...overrides,
  }
}

interface MockOpts {
  heartRate?: { t_s: number[]; hr_bpm: (number | null)[] }
  detail?: ActivityDetailResponse
  streams?: ApiGetResult
  health?: Health
  basemap?: ApiGetResult
  efforts?: ApiGetResult
}

/** Every stat's label, in the order drawn. */
function statLabels(): string[] {
  return Array.from(document.querySelectorAll('dt'), (dt) => dt.textContent ?? '')
}

function mockApi(opts: MockOpts = {}) {
  vi.mocked(api.GET).mockImplementation((path) => {
    if (path === '/api/activities/{activity_id}') return Promise.resolve(jsonResult(opts.detail ?? detailFixture()))
    if (path === '/api/efforts') return Promise.resolve(opts.efforts ?? jsonResult({ items: [] }))
    if (path === '/api/activities/{activity_id}/track-lanes') {
      return Promise.resolve(
        jsonResult({ lanes: null, state: 'none', effect: null, official_distance_m: null, reason: null }),
      )
    }
    if (path === '/api/activities/{activity_id}/track-lanes/records') {
      return Promise.resolve(jsonResult({ held: [], may_set: [] }))
    }
    if (path === '/api/activities/{activity_id}/heart-rate') {
      return Promise.resolve(jsonResult({ activity_id: 'x', ...(opts.heartRate ?? { t_s: [], hr_bpm: [] }) }))
    }
    if (path === '/api/activities/{activity_id}/streams') {
      return Promise.resolve(opts.streams ?? jsonResult(streamsFixture()))
    }
    if (path === '/api/basemap') return Promise.resolve(opts.basemap ?? jsonResult(basemapFixture()))
    return Promise.resolve(jsonResult(opts.health ?? healthFixture()))
  })
}

/**
 * Mounts the real route tree at `/activities/<id>`, exercising the real
 * `getRouteApi('/activities/$activityId')` param resolution rather than a
 * hand-rolled stand-in.
 *
 * `precedingEntries` are history entries the reader would have visited
 * before this one. The default - none - is the shareable-URL case: a fresh
 * tab, a bookmark, a pasted link or a reload, where the detail view is the
 * first entry in the session and there is nothing to go back to.
 */
function renderActivityDetailAt(activityId: string, precedingEntries: string[] = []) {
  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [...precedingEntries, `/activities/${activityId}`] }),
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={testRouter} />
    </QueryClientProvider>,
  )
  return testRouter
}

/**
 * The pending `/api/basemap` override for the next `renderDetail()` call, so
 * `mockBasemap`/`mockBasemapError` can be called before rendering without
 * also having to restate the detail and streams fixtures every other test
 * in this file already relies on `mockApi`'s own defaults for.
 */
let basemapOverride: ApiGetResult | undefined

/** `mockBasemap({ areas: [...], attribution })` before the next `renderDetail()`. */
function mockBasemap(basemap: Basemap): void {
  basemapOverride = jsonResult(basemap)
}

/** A failed `/api/basemap` fetch before the next `renderDetail()`. */
function mockBasemapError(): void {
  basemapOverride = errorResult('could not read the fetched map areas', 503)
}

/**
 * `renderActivityDetailAt` against the fixture activity whose trace has
 * GPS (`6116b2e90f551a6c`), with the detail and streams mocks at their
 * usual defaults and `/api/basemap` at whatever `mockBasemap`/
 * `mockBasemapError` set for this test, or no fetched areas otherwise.
 */
function renderDetail() {
  mockApi({ basemap: basemapOverride })
  return renderActivityDetailAt('6116b2e90f551a6c')
}

/**
 * The way back's name as a link, its shape when the view is the first entry
 * in the session, as every render here is unless it passes more history -
 * see `components/BackControl.tsx`.
 */
const BACK_LABEL = 'Back to activities'

/**
 * Whether `first` comes before `second` in the rendered document.
 *
 * Document order is what several of the decisions on this screen actually
 * are - the route hero opens the page and the title reads under it, and a
 * run with no trace states that where a section would be, *after* the
 * title - so the tests for them have to assert order rather than mere
 * presence.
 */
function precedes(first: Element, second: Element): boolean {
  const inOrder = Array.from(document.querySelectorAll('*'))
  return inOrder.indexOf(first) < inOrder.indexOf(second)
}

beforeEach(() => {
  vi.mocked(api.GET).mockReset()
  streamPanelCalls.length = 0
  splitsCalls.length = 0
  basemapOverride = undefined
  routeMapShouldThrow.current = false
  useRealStreamPanel.current = false
  uPlotInstances.length = 0
})

describe('ActivityDetail', () => {
  it("shows the header's tag and its reasoning, read from derived.tags", async () => {
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')

    await screen.findByText('Intervals')
    expect(
      screen.getByText("5 recorded reps, faster than the run's average, each beside a recovery (-WRWRWRWRWR---)"),
    ).toBeInTheDocument()
  })

  it('shows no tag at all for a run with no effort tag - the 86-of-307 case - rather than guessing one', async () => {
    // A run with no heart rate gets no effort tag and can still carry
    // PR flags. `classify_effort` declined to guess, and this view must
    // not paper over that with an invented label.
    mockApi({
      detail: detailFixture({
        summary: { ...noHeartRateSummaryFixture(), pr_distance_keys: ['1mi'] },
        laps: [],
        derived: derivedFixture({
          metrics: {
            elapsed_time_s: 1500,
            moving_time_s: 1500,
            paused_time_s: 0,
            distance_m: 5000,
            ascent_per_km_m: 3.0,
            is_indoor: false,
            has_hr: false,
            has_gps: true,
            is_gpx_sourced: false,
            locality: 'Jönköping',
            country_code: 'SE',
            country: 'Sweden',
            locality_distance_m: 2000,
            longest_prior_30d_m: null,
            longest_prior_30d_ratio: null,
          },
          zones: [],
          tags: [
            {
              kind: 'flag',
              tag: 'pr',
              distance_key: '1mi',
              rep_count: null,
              rep_pattern: null,
              reason: '1mi in 8:00, beating 8:30 over 3 earlier efforts',
            },
          ],
        }),
      }),
    })
    renderActivityDetailAt('feed000000000001')

    await screen.findByText('PR 1mi')
    for (const label of ['Easy', 'Steady', 'Intervals', 'All out']) {
      expect(screen.queryByText(label)).toBeNull()
    }
    // Not just "none of these four labels appear" - no effort badge of any
    // kind is rendered at all. A flag row mistakenly promoted to the
    // effort slot would print raw tag text ("pr") rather than any of the
    // four labels above and slip past that loop undetected.
    expect(screen.queryByLabelText('Automatic effort tag')).toBeNull()
  })

  it('keeps the route panel and explains itself for a treadmill run (has_gps: false) instead of drawing an empty map', async () => {
    mockApi({
      detail: detailFixture({
        summary: summaryFixture({ activity_id: 'feed000000000003', sub_sport: 'treadmill', name: 'Treadmill', ascent_m: null, descent_m: null }),
        derived: derivedFixture({
          metrics: {
            elapsed_time_s: 2400,
            moving_time_s: 2400,
            paused_time_s: 0,
            distance_m: 7000,
            ascent_per_km_m: null,
            is_indoor: true,
            has_hr: true,
            has_gps: false,
            is_gpx_sourced: false,
            // A treadmill run has no position, so no place. All four null
            // together is the shape the derived layer writes.
            locality: null,
            country_code: null,
            country: null,
            locality_distance_m: null,
            longest_prior_30d_m: null,
            longest_prior_30d_ratio: null,
          },
        }),
      }),
      streams: jsonResult(streamsFixture({ lat_deg: [null, null, null, null, null], lon_deg: [null, null, null, null, null] })),
    })
    renderActivityDetailAt('feed000000000003')

    const routeSection = await screen.findByRole('region', { name: 'Route' })
    expect(within(routeSection).getByText(/footpod rather than GPS/)).toBeInTheDocument()
    // Not just absent text somewhere on the page - the route panel itself
    // (its section) is what is present and self-explaining.
    expect(within(routeSection).queryByRole('img', { name: 'Route map' })).toBeNull()
    // The treadmill's own null ascent renders the no-value glyph, not "0 m".
    expect(statValue('Ascent')).toBe(NO_VALUE)
  })

  it('marks a track run, and explains the badge only when it is tapped', async () => {
    mockApi({
      detail: detailFixture({ summary: summaryFixture() }),
      streams: jsonResult(streamsFixture()),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    const badge = await screen.findByRole('button', { name: 'Track' })
    expect(badge).toHaveAccessibleDescription(
      "The GPS trace follows a 400 m track for at least 400 m. The distance is the watch's own, which usually reads a little long on a track.",
    )
  })

  it("says nothing of the watch's distance on a track run with an official one", async () => {
    mockApi({
      detail: detailFixture({ summary: summaryFixture({ recorded_distance_m: 5100 }) }),
      streams: jsonResult(streamsFixture()),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    expect(await screen.findByRole('button', { name: 'Track' })).toHaveAccessibleDescription(
      /at least 400 m\.$/,
    )
  })

  it('says PR once, in the shared accent badge, on one row with the effort and Track badges', async () => {
    const flag = (distance_key: string, reason: string) =>
      ({ kind: 'flag', tag: 'pr', distance_key, rep_count: null, rep_pattern: null, reason }) as const
    mockApi({
      detail: detailFixture({
        summary: summaryFixture({ pr_distance_keys: ['1k', '1mi'] }),
        derived: derivedFixture({
          tags: [
            { kind: 'effort', tag: 'intervals', distance_key: null, rep_count: 5, rep_pattern: null, reason: '5 reps' },
            flag('1k', '1k in 4:00, beating 4:10 over 3 earlier efforts'),
            flag('1mi', '1mi in 7:00, beating 7:20 over 2 earlier efforts'),
          ],
        }),
      }),
      streams: jsonResult(streamsFixture()),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    const record = await screen.findByRole('button', { name: 'PR 1k 1mi' })
    expect(record).toHaveAccessibleDescription(/1k in 4:00.*1mi in 7:00/s)
    expect(screen.getAllByText(/^PR\b/)).toHaveLength(1)
    expect(within(record).getByText('PR 1k 1mi')).toHaveClass(badgeStyles.accent ?? '')

    const row = record.closest(`.${tagStyles.tags ?? ''}`) as HTMLElement
    expect(within(row).getByRole('button', { name: 'Intervals' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Track' })).toBeInTheDocument()
  })

  it.each(['road', 'treadmill', null] as const)('shows no Track badge on a run whose surface is %s', async (surface) => {
    mockApi({
      detail: detailFixture({ summary: summaryFixture({ surface }) }),
      streams: jsonResult(streamsFixture()),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
    expect(screen.queryByRole('button', { name: 'Track' })).not.toBeInTheDocument()
  })

  it('renders no derived panels for a non-running activity and states why, from derived_absent_reason', async () => {
    const reason =
      'the derived layer covers running only and this activity is not recorded as a run, so it has no metrics, zone distribution or best efforts'
    mockApi({
      detail: detailFixture({
        summary: cyclingSummaryFixture(),
        laps: [cyclingLapFixture()],
        derived: null,
        derived_absent_reason: reason,
      }),
      streams: errorResult(`no 1 Hz grid for feed000000000002: ${reason}`),
    })
    renderActivityDetailAt('feed000000000002')

    await screen.findByText(reason)
    expect(screen.queryByRole('region', { name: 'Route' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Heart rate zones' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Splits' })).toBeNull()
    expect(streamPanelCalls).toHaveLength(0)
    expect(splitsCalls).toHaveLength(0)
    // It says what it was and how long it took; moving time and cadence,
    // which a ride has none of, are not drawn as blanks.
    expect(screen.getByText('Cycling')).toBeInTheDocument()
    expect(statValue('Duration')).toBe('16:40')
    expect(statValue('Distance')).toBe('3.00 km')
    expect(statValue('Pace')).toBe('5:33/km')
    expect(statValue('Heart rate')).toBe('90 bpm')
    expect(statValue('Max HR')).toBe('120 bpm')
    expect(statLabels()).not.toContain('Moving time')
    expect(statLabels()).not.toContain('Cadence')
    expect(statLabels()).not.toContain('Training load')
  })

  it('draws the heart rate another sport recorded, broken where nothing was read for long', async () => {
    mockApi({
      detail: detailFixture({ summary: cyclingSummaryFixture(), laps: [], derived: null, derived_absent_reason: 'runs only' }),
      streams: errorResult('no 1 Hz grid'),
      heartRate: { t_s: [0, 3, 6, 206], hr_bpm: [90, 92, null, 120] },
    })
    renderActivityDetailAt('feed000000000002')
    await waitFor(() => expect(streamPanelCalls).not.toHaveLength(0))
    expect(streamPanelCalls.at(-1)).toMatchObject({
      channel: 'hr',
      t: [0, 3, 6, 106, 206],
      values: [90, 92, null, null, 120],
      average: null,
    })
    expect(new Set(streamPanelCalls.map((call) => call.channel))).toEqual(new Set(['hr']))
  })

  it('hides distance, pace and cadence in the gym, and shows the load of a HIIT session', async () => {
    mockApi({
      detail: detailFixture({
        summary: cyclingSummaryFixture({ sport: 'hiit', recorded_sport: 'hiit', distance_m: 0, avg_speed_mps: 0, avg_cadence_spm: 12 }),
        laps: [],
        derived: null,
        derived_absent_reason: 'runs only',
        trimp: 104.6,
      }),
      streams: errorResult('no 1 Hz grid'),
    })
    renderActivityDetailAt('feed000000000002')
    await screen.findByText('HIIT')
    expect(statLabels()).toEqual(['Duration', 'Heart rate', 'Max HR', 'Training load'])
    expect(statValue('Training load')).toBe('105')
    expect(streamPanelCalls).toHaveLength(0)
  })

  it('says under the header when a run is counted as a walk, with both paces', async () => {
    // A run recorded on the running profile at 12:00/km moving, against the
    // 9:00/km threshold.
    const reason =
      'this activity was recorded as a run but is counted as a walk, its moving pace being slower than 9:00/km, so it has no metrics, zone distribution or best efforts'
    mockApi({
      detail: detailFixture({
        summary: summaryFixture({ sport: 'walking', recorded_sport: 'running' }),
        derived: null,
        derived_absent_reason: reason,
        reclassification: {
          recorded_sport: 'running',
          sport: 'walking',
          avg_speed_mps: 1000 / 720,
          threshold_mps: 1000 / 540,
        },
      }),
      streams: errorResult(`no 1 Hz grid for 6116b2e90f551a6c: ${reason}`),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    expect(
      await screen.findByText(
        'Recorded as a run, counted as a walk: its moving pace of 12:00/km is slower than 9:00/km.',
      ),
    ).toBeInTheDocument()
  })

  it("says under the header when a run's distance is its official course's, with what the watch recorded", async () => {
    mockApi({
      detail: detailFixture({ summary: summaryFixture({ distance_m: 10000, recorded_distance_m: 9680 }) }),
      streams: streamsFixture(),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    expect(
      await screen.findByText(
        'Distance corrected to the official course of 10.00 km: the watch recorded 9.68 km, 3.2% short, ' +
          'so every distance, pace and best effort of this run is scaled to the course.',
      ),
    ).toBeInTheDocument()
    expect(statValue('Official distance')).toBe(distance(10000))
  })

  it("says a track run's distance is corrected to its lanes, and not to a course", async () => {
    const summary = summaryFixture({
      surface: 'track',
      distance_m: 8800,
      recorded_distance_m: 9000,
      rep_lane: 1.5,
      rest_lane: 7.5,
    })
    mockApi({ detail: detailFixture({ summary }), streams: streamsFixture() })
    renderActivityDetailAt('6116b2e90f551a6c')

    expect(
      await screen.findByText(
        'Distance on the track corrected to lane 1.5 for the reps and 7.5 for the rest: ' +
          'the watch recorded 9.00 km for the run.',
      ),
    ).toBeInTheDocument()
    expect(statValue('Corrected distance')).toBe(distance(8800))
    expect(screen.queryByText(/official course/)).toBeNull()
    expect(screen.queryByText(/The distance is the watch's own/)).toBeNull()
  })

  it('says a track the watch measured long was scaled down', async () => {
    mockApi({
      detail: detailFixture({ summary: summaryFixture({ distance_m: 5000, recorded_distance_m: 5150 }) }),
      streams: streamsFixture(),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    expect(await screen.findByText(/the watch recorded 5\.15 km, 3\.0% long/)).toBeInTheDocument()
  })

  it('labels the distance as recorded and says nothing more for a run that was not corrected', async () => {
    mockApi({ detail: detailFixture(), streams: streamsFixture() })
    renderActivityDetailAt('6116b2e90f551a6c')

    await waitFor(() => expect(statValue('Pace')).toBe(formatPace(summaryFixture().avg_speed_mps)))
    expect(statValue('Distance')).toBe(distance(9234.22))
    expect(screen.queryByText(/official course/)).toBeNull()
  })

  it('says nothing about sport for an activity counted as what it was recorded as', async () => {
    mockApi({ detail: detailFixture(), streams: streamsFixture() })
    renderActivityDetailAt('6116b2e90f551a6c')

    await waitFor(() => expect(statValue('Pace')).toBe(formatPace(summaryFixture().avg_speed_mps)))
    expect(screen.queryByText(/counted as a/)).toBeNull()
  })

  it('renders an explanation instead of a blank panel when the streams endpoint 404s', async () => {
    mockApi({
      streams: errorResult('no 1 Hz grid for 6116b2e90f551a6c: this run has none, so recompute has not been run since it was ingested'),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    const charts = await screen.findByRole('region', { name: 'Over the run' })
    // A 404 is a stated absence, never a failure - see M9 below - and the
    // page says it once, not once per chart and once more for the route.
    expect(within(charts).getByRole('note')).toHaveTextContent(/recompute has not been run/)
    expect(screen.getAllByText(/recompute has not been run/)).toHaveLength(1)
    expect(within(charts).queryByRole('alert')).toBeNull()
    // The per-km tab is told the same reason rather than being handed a
    // silent null with nothing to say about it.
    expect(splitsCalls.at(-1)?.streamsAbsentReason).toMatch(/recompute has not been run/)
    expect(splitsCalls.at(-1)?.streamsFailureReason).toBeNull()
    expect(splitsCalls.at(-1)?.streams).toBeNull()
  })

  it('renders a failure, not a stated absence, when the streams request fails for a reason other than 404 (M9)', async () => {
    // The exact defect the final review found: a stopped server mid-page
    // (a 503, here) used to read as calmly as a genuine 404 - a dashed
    // "this is absent" note with role="note" - while the page's own
    // detail-query failure renders role="alert" for the same class of
    // problem. This is the same request failing for a different reason,
    // and it must read as a failure too.
    mockApi({
      streams: errorResult("DuckDB: file not found, run 'recompute'", 503),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    const charts = await screen.findByRole('region', { name: 'Over the run' })
    expect(within(charts).getByRole('alert')).toHaveTextContent(/file not found/)
    expect(within(charts).queryByRole('note')).toBeNull()
    expect(screen.getAllByText(/file not found/)).toHaveLength(1)

    // The per-km tab reads the same failure, and not as an absence.
    expect(splitsCalls.at(-1)?.streamsFailureReason).toMatch(/file not found/)
    expect(splitsCalls.at(-1)?.streamsAbsentReason).toBeNull()
    expect(splitsCalls.at(-1)?.streams).toBeNull()
  })

  it("passes each stream panel the mean of its own trace, not the summary's average", async () => {
    // The line is drawn over the trace, so it is the trace's mean. The fixture's
    // summary says 2.769 m/s, 165 bpm and 151.2 spm; its streams say
    // something else, with a paused second the mean must skip.
    mockApi({
      streams: jsonResult(
        streamsFixture({
          speed_mps: [3, 3, 9, 4, 4],
          hr_bpm: [150, 160, null, 170, 190],
          cadence_spm: [170, 172, null, 174, 176],
          paused: [false, false, true, false, false],
        }),
      ),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-pace')

    const byChannel = new Map(streamPanelCalls.map((call) => [call['channel'], call]))
    expect(byChannel.get('pace')?.['average']).toBe(3.5)
    expect(byChannel.get('hr')?.['average']).toBe(167.5)
    expect(byChannel.get('cadence')?.['average']).toBe(173)
    expect(byChannel.get('pace')?.['values']).toEqual([3, 3, 9, 4, 4])
  })

  it('says why a wrong start is left out, draws what was recorded and averages the rest', async () => {
    mockApi({
      detail: detailFixture({ derived: derivedFixture({ hr_misreading: misreadingFixture() }) }),
      streams: jsonResult(
        streamsFixture({ hr_bpm: [null, null, 158, 160, 162], hr_recorded_bpm: [120, 121, 158, 160, 162] }),
      ),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-hr')

    const hr = streamPanelCalls.filter((call) => call['channel'] === 'hr').at(-1)
    expect(hr?.['values']).toEqual([120, 121, 158, 160, 162])
    expect(hr?.['average']).toBe(160)
    expect(hr?.['misreadUntilS']).toBe(909)
    const pacePanel = streamPanelCalls.filter((call) => call['channel'] === 'pace').at(-1)
    expect(pacePanel?.['misreadUntilS']).toBeNull()
    expect(splitsCalls.at(-1)?.streams?.hrBpm).toEqual([null, null, 158, 160, 162])
    expect(splitsCalls.at(-1)?.streams?.hrRecordedBpm).toEqual([120, 121, 158, 160, 162])
    expect(screen.getByTestId('hr-misreading')).toHaveTextContent('for the first 15:09, so that part is left out.')
    expect(screen.getByRole('region', { name: 'Time in zone' })).toHaveTextContent('Without the first 15:09')
  })

  it('draws no average line where too little heart rate is left for the header to show one', async () => {
    mockApi({
      detail: detailFixture({
        summary: summaryFixture({ avg_hr_bpm: null }),
        derived: derivedFixture({ hr_misreading: misreadingFixture() }),
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-hr')
    expect(streamPanelCalls.filter((call) => call['channel'] === 'hr').at(-1)?.['average']).toBeNull()
    expect(screen.getByTestId('hr-misreading')).toHaveTextContent('too little remains for an average')
  })

  /** What the pace chart's mark says, as the view hands it over last. */
  const paceAbout = () => streamPanelCalls.filter((call) => call['channel'] === 'pace').at(-1)?.['about']

  it("says by the pace chart why its line differs from the header's Pace", async () => {
    // Default fixtures: the trace is a flat 3 m/s (5:33/km), the summary
    // 2.769 m/s (6:01/km) over 3318 s and 9234.22 m, outdoors.
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-pace')
    expect(paceAbout()).toBe("The dashed pace is the watch's own speed over 9.95 km; 6:01/km uses the run's 9.23 km.")
    expect(streamPanelCalls.filter((call) => call['channel'] !== 'pace').every((call) => call['about'] === null)).toBe(true)
  })

  it("names Strava's session total on a treadmill", async () => {
    mockApi({
      detail: detailFixture({
        derived: derivedFixture({ metrics: { ...derivedFixture().metrics, is_indoor: true, has_gps: false } }),
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-pace')
    expect(paceAbout()).toMatch(/uses Strava's 9\.23 km session total\.$/)
  })

  it('shows no note when the line and the header format to the same pace', async () => {
    mockApi({ streams: jsonResult(streamsFixture({ speed_mps: [2.769, 2.769, 2.769, 2.769, 2.769] })) })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-pace')
    expect(paceAbout()).toBeNull()
  })

  it('gives the elevation panel the altitude stream and no reference line', async () => {
    // Added on the maintainer's instruction of 2026-09-02 as its own panel
    // beside the other three. `altitude_m` was already on the streams response, so
    // this needed no API change at all.
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-elevation')

    const call = streamPanelCalls.find((c) => c['channel'] === 'elevation')
    if (call === undefined) throw new Error('expected an elevation StreamPanel call')
    expect(call['values']).toEqual(streamsFixture().altitude_m)

    // No average, deliberately: a mean altitude is not a quantity anybody
    // trains against, and a flat line through the middle of a terrain
    // profile would read as a target rather than as arithmetic. Ascent is
    // the number that matters and it is in the stat rail already.
    expect(call['average']).toBeNull()
  })

  it('reads the run against the longest run of its 30 days, after Time in zone', async () => {
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')
    const section = await screen.findByRole('region', { name: 'Against the last 30 days' })
    // 0.7456 of the 10 km longest: 25% shorter.
    expect(
      within(section).getByText('25% shorter than your longest run of the previous 30 days, 10.0 km.'),
    ).toBeInTheDocument()
    expect(precedes(screen.getByRole('region', { name: 'Time in zone' }), section)).toBe(true)
    const about = explanationOf('About the dashed line', section)
    expect(about).toHaveTextContent('Frandsen et al. 2025')
    expect(about).toHaveTextContent('not a rule')
  })

  it('has no dashed line to explain on the first run in 30 days', async () => {
    mockApi({
      detail: detailFixture({
        derived: derivedFixture({
          metrics: { ...derivedFixture().metrics, longest_prior_30d_m: 0, longest_prior_30d_ratio: null },
        }),
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    const section = await screen.findByRole('region', { name: 'Against the last 30 days' })
    expect(within(section).getByText(/^The first run in 30 days/)).toBeInTheDocument()
    expect(within(section).queryByRole('button')).toBeNull()
  })

  it('draws no section for what the run has no value of', async () => {
    // No heart rate, so no zones and no decoupling, and no longest prior run
    // known: a heading over a reason would say nothing about this run.
    mockApi({
      detail: detailFixture({
        derived: derivedFixture({
          zones: [],
          metrics: { ...derivedFixture().metrics, longest_prior_30d_m: null, longest_prior_30d_ratio: null },
        }),
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-pace')
    for (const name of ['Time in zone', 'Aerobic decoupling', 'Against the last 30 days']) {
      expect(screen.queryByRole('heading', { name })).toBeNull()
    }
  })

  it('places the decoupling section after the charts and Time in zone', async () => {
    mockApi({
      detail: detailFixture({
        derived: derivedFixture({
          decoupling: {
            decoupling_pct: 13.076,
            compared_from_t_s: 600,
            first_half_speed_mps: 2.5574,
            second_half_speed_mps: 2.4451,
            first_half_hr_bpm: 148.41,
            second_half_hr_bpm: 163.24,
            is_aerobic_long_run: true,
            outside_population_reason: null,
          },
        }),
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    const section = await screen.findByRole('region', { name: 'Aerobic decoupling' })
    expect(within(section).getByText('+13.1%')).toBeInTheDocument()
    const zones = screen.getByRole('region', { name: 'Time in zone' })
    const pacePanel = await screen.findByTestId('stream-panel-pace')
    expect(precedes(zones, section)).toBe(true)
    expect(precedes(pacePanel, zones)).toBe(true)
  })

  it('draws the four stream panels in a fixed order, elevation last', async () => {
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-elevation')

    // Read off the rendered document rather than the call list, so a
    // reordering of the JSX is what this catches - the call order alone
    // would also pass on a page that rendered them in some other order.
    const rendered = Array.from(document.querySelectorAll('[data-testid^="stream-panel-"]'), (el) =>
      el.getAttribute('data-testid'),
    )
    expect(rendered).toEqual([
      'stream-panel-pace',
      'stream-panel-hr',
      'stream-panel-cadence',
      'stream-panel-elevation',
    ])
  })

  it('gives the time axis to the last panel with a chart, and names the channel with none', async () => {
    mockApi({ streams: jsonResult(streamsFixture({ altitude_m: [null, null, null, null, null] })) })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('stream-panel-cadence')
    expect(
      Object.fromEntries(streamPanelCalls.map((call) => [String(call['channel']), call['timeAxis']])),
    ).toEqual({ pace: false, hr: false, cadence: true })
    expect(screen.getByText('No elevation recorded.')).toBeInTheDocument()
  })

  it('opens on the route, above the title, with the way back floating over it', async () => {
    // The screen's whole shape: the trace is the hero and the title block
    // reads underneath it, which is what makes this the activity's picture
    // rather than a chart in a document. The route panel used to share a
    // row with the zone table, to fill the 584px of horizontal emptiness a
    // letterboxed trace left beside it; a full-bleed hero at the trace's
    // own clamped ratio has no such hole, so the zones stand alone again.
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')

    const route = await screen.findByRole('region', { name: 'Route' })
    expect(within(route).getByRole('img', { name: 'Route map' })).toBeInTheDocument()

    expect(precedes(route, screen.getByRole('heading', { level: 1 }))).toBe(true)

    // The way back rides on the hero, which is where the reference puts it
    // and the only place it can be on a screen with no chrome bar.
    expect(within(route).getByLabelText(BACK_LABEL)).toBeInTheDocument()

    // And the zone distribution is its own region, not a column of the
    // route's.
    const zones = screen.getByRole('region', { name: 'Time in zone' })
    expect(route.contains(zones)).toBe(false)
  })

  it('gives a run with no trace no hero at all, and states the absence below the title instead', async () => {
    // A hero-sized box saying "no GPS route recorded" would spend the most
    // valuable block on the screen on the absence of its own subject. The
    // route section stays, at the page gutter, under the title - and the
    // way back moves into the flow with it rather than floating on nothing.
    mockApi({
      streams: jsonResult(
        streamsFixture({ lat_deg: [null, null, null, null, null], lon_deg: [null, null, null, null, null] }),
      ),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    const route = await screen.findByRole('region', { name: 'Route' })
    expect(precedes(screen.getByRole('heading', { level: 1 }), route)).toBe(true)
    expect(within(route).queryByLabelText(BACK_LABEL)).toBeNull()
    expect(screen.getByLabelText(BACK_LABEL)).toBeInTheDocument()
    expect(within(route).getByText(/No GPS route recorded/)).toBeInTheDocument()
  })

  describe('the hero legend', () => {
    it("gives the legend the run's two end paces", async () => {
      const t = Array.from({ length: 100 }, (_, i) => i)
      const speed = t.map((i) => 2 + (i / 99) * 2)
      const paused = t.map(() => false)
      const outage = t.map(() => false)
      mockApi({
        streams: jsonResult(
          streamsFixture({
            sample_count: t.length,
            t_s: t,
            distance_m: t.map((i) => i * 3),
            speed_mps: speed,
            hr_bpm: t.map(() => 160),
            cadence_spm: t.map(() => 170),
            altitude_m: t.map(() => 10),
            lat_deg: t.map((i) => 57.77 + i * 0.0001),
            lon_deg: t.map((i) => 14.18 + i * 0.0001),
            paused,
            outage,
          }),
        ),
      })
      renderActivityDetailAt('6116b2e90f551a6c')

      const ends = paceScaleEnds(speed, paused, outage)
      if (ends === null) throw new Error('expected pace ends from a run with varying moving speed')

      const legend = await screen.findByTestId('pace-legend')
      expect(within(legend).getByText(formatPace(ends.slow))).toBeInTheDocument()
      expect(within(legend).getByText(formatPace(ends.fast))).toBeInTheDocument()
    })

    it('renders no legend for a run whose speeds are all null, and draws the trace in the stopped colour', async () => {
      // No moving speed at all - `paceScaleEnds` returns null, so there is
      // no ramp to show. The route still colours, though: `pacePieces`
      // takes a null `PaceEnds` for exactly this case and comes back with
      // every piece's `step: null`, which both pictures draw in the
      // stopped colour rather than falling back to the plain accent line.
      mockApi({
        streams: jsonResult(streamsFixture({ speed_mps: [null, null, null, null, null] })),
      })
      renderActivityDetailAt('6116b2e90f551a6c')

      const route = await screen.findByRole('region', { name: 'Route' })
      expect(screen.queryByTestId('pace-legend')).toBeNull()

      // No covering basemap area by default, so this is the real bare
      // `Route` trace, not the mocked `RouteMap`.
      const polylines = route.querySelectorAll('polyline')
      expect(polylines.length).toBeGreaterThan(0)
      for (const polyline of Array.from(polylines)) {
        expect((polyline as SVGPolylineElement).style.stroke).toBe('var(--pace-map-stopped)')
      }
    })
  })

  describe('the hero picks the map', () => {
    it('draws the bare trace when no area covers the route', async () => {
      // default mock: no areas
      renderDetail()
      expect(await screen.findByRole('img', { name: 'Route map' })).toBeInTheDocument()
      expect(screen.queryByTestId('route-map-stub')).toBeNull()
    })

    it('draws the map when an area covers every sample', async () => {
      mockBasemap({ areas: [{ id: 'abc', west: -180, south: -90, east: 180, north: 90 }], attribution: 'attr', sprites: ['light', 'grayscale', 'dark', 'black'] })
      renderDetail()
      expect(await screen.findByTestId('route-map-stub')).toHaveAttribute('data-area', 'abc')
    })

    it('keeps the bare trace when the basemap request fails', async () => {
      mockBasemapError()
      renderDetail()
      expect(await screen.findByRole('img', { name: 'Route map' })).toBeInTheDocument()
      expect(screen.queryByTestId('route-map-stub')).toBeNull()
    })

    it('keeps the bare trace when the RouteMap chunk fails to load, rather than an uncaught render error', async () => {
      // What a rejected dynamic import looks like once React gets to it -
      // see the comment on `routeMapShouldThrow` above.
      routeMapShouldThrow.current = true
      // React reports an error its boundary caught through `console.error`,
      // which is the behaviour under test here rather than a warning about
      // it; the boundary's fallback is what the assertions read.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        mockBasemap({ areas: [{ id: 'abc', west: -180, south: -90, east: 180, north: 90 }], attribution: 'attr', sprites: ['light', 'grayscale', 'dark', 'black'] })
        renderDetail()
        expect(await screen.findByRole('img', { name: 'Route map' })).toBeInTheDocument()
        expect(screen.queryByTestId('route-map-stub')).toBeNull()
      } finally {
        consoleError.mockRestore()
      }
    })
  })

  it('offers the lanes on a track run', async () => {
    mockApi({ detail: detailFixture({ summary: summaryFixture({ surface: 'track' }) }), streams: streamsFixture() })
    renderActivityDetailAt('6116b2e90f551a6c')
    const region = await screen.findByRole('region', { name: 'Average lane' })
    expect(await within(region).findByLabelText('Reps')).toBeInTheDocument()
  })

  it('neither offers nor asks for lanes on any other run', async () => {
    mockApi({ detail: detailFixture({ summary: summaryFixture({ surface: 'road' }) }), streams: streamsFixture() })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByRole('region', { name: 'How it felt' })
    expect(screen.queryByRole('region', { name: 'Average lane' })).toBeNull()
    expect(api.GET).not.toHaveBeenCalledWith('/api/activities/{activity_id}/track-lanes', expect.anything())
  })

  it('says a rated run in one line with its note, and opens the control on Change', async () => {
    mockApi({
      efforts: jsonResult({
        items: [{ activity_id: '6116b2e90f551a6c', rpe: 6, note: 'windy', recorded_at: '2026-08-29T08:00:00Z' }],
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')

    const region = await screen.findByRole('region', { name: 'How it felt' })
    expect(await within(region).findByText('6 of 10, moderate')).toBeInTheDocument()
    expect(within(region).getByText('windy')).toBeInTheDocument()
    expect(within(region).queryByRole('textbox')).toBeNull()

    fireEvent.click(within(region).getByRole('button', { name: 'Change' }))
    const values = within(region).getByRole('group', { name: 'How hard the run felt, 1 to 10' })
    expect(within(values).getByRole('button', { pressed: true })).toHaveTextContent('6')
    expect(within(region).getByRole('textbox')).toHaveValue('windy')
    expect(within(region).getByRole('button', { name: 'What the numbers mean' })).toBeInTheDocument()

    fireEvent.click(within(region).getByRole('button', { name: 'Done' }))
    expect(within(region).queryByRole('textbox')).toBeNull()
  })

  /** Opens the control on a run rated 6 with no note, over a server that keeps what `PUT` stores. */
  async function openRatedRun() {
    let stored = { activity_id: '6116b2e90f551a6c', rpe: 6, note: null as string | null, recorded_at: '2026-08-29T08:00:00Z' }
    mockApi()
    const base = vi.mocked(api.GET).getMockImplementation()!
    vi.mocked(api.GET).mockImplementation((...args) =>
      args[0] === '/api/efforts' ? Promise.resolve(jsonResult({ items: [stored] })) : base(...args),
    )
    const answers: ((failed?: boolean) => void)[] = []
    const put = vi.mocked(api.PUT)
    put.mockReset()
    put.mockImplementation(((_path: string, init: { body: { rpe: number; note: string | null } }) =>
      new Promise<ApiGetResult>((resolve) => {
        answers.push((failed = false) => {
          if (!failed) stored = { ...stored, ...init.body }
          resolve(failed ? errorResult('the log does not validate', 503) : jsonResult(stored))
        })
      })) as unknown as typeof api.PUT)
    renderActivityDetailAt('6116b2e90f551a6c')
    const region = await screen.findByRole('region', { name: 'How it felt' })
    fireEvent.click(await within(region).findByRole('button', { name: 'Change' }))
    return {
      region,
      type: (note: string) => fireEvent.change(within(region).getByRole('textbox'), { target: { value: note } }),
      tap: (name: string) => fireEvent.click(within(region).getByRole('button', { name })),
      bodies: () => put.mock.calls.map((call) => (call[1] as unknown as { body: unknown }).body),
      /** Answers the nth write, once it has been sent. */
      answer: async (n: number, failed = false) => {
        await waitFor(() => expect(answers).toHaveLength(n))
        await act(async () => answers[n - 1]!(failed))
      },
      closed: () => waitFor(() => expect(within(region).queryByRole('textbox')).toBeNull()),
    }
  }

  it('saves a typed note on Done, and closes only once it is stored', async () => {
    const run = await openRatedRun()
    run.type('heavy legs')
    expect(within(run.region).queryByRole('button', { name: 'Save note' })).toBeNull()
    run.tap('Done')
    await waitFor(() => expect(run.bodies()).toHaveLength(1))
    expect(within(run.region).getByRole('textbox')).toBeInTheDocument()
    await run.answer(1)
    await run.closed()
    expect(run.bodies()).toEqual([{ rpe: 6, note: 'heavy legs' }])
    expect(within(run.region).getByText('heavy legs')).toBeInTheDocument()
  })

  it('stays open with the note and the reason when the save fails, and Done tries again', async () => {
    const run = await openRatedRun()
    run.type('heavy legs')
    run.tap('Done')
    await run.answer(1, true)
    expect(await within(run.region).findByText(/^Could not save the effort: the log does not validate/)).toBeInTheDocument()
    expect(within(run.region).getByRole('textbox')).toHaveValue('heavy legs')

    run.tap('Done')
    await run.answer(2)
    await run.closed()
    expect(within(run.region).getByText('heavy legs')).toBeInTheDocument()
  })

  it('waits on Done for a number on its way, and tries that number again when it failed', async () => {
    const run = await openRatedRun()
    run.tap('9')
    await waitFor(() => expect(within(run.region).getByRole('button', { name: '9' })).toHaveAttribute('aria-pressed', 'true'))
    run.tap('Done')
    await run.answer(1, true)
    expect(await within(run.region).findByText(/^Could not save the effort/)).toBeInTheDocument()
    expect(within(run.region).getByText('6 of 10, moderate')).toBeInTheDocument()

    run.tap('Done')
    await run.answer(2)
    await run.closed()
    expect(run.bodies()).toEqual([
      { rpe: 9, note: null },
      { rpe: 9, note: null },
    ])
    expect(within(run.region).getByText('9 of 10, very hard')).toBeInTheDocument()
  })

  it('stores a note typed while a number was on its way before Done closes', async () => {
    const run = await openRatedRun()
    run.tap('8')
    run.type('windy')
    run.tap('Done')
    await run.answer(1)
    await run.answer(2)
    await run.closed()
    expect(run.bodies()).toEqual([
      { rpe: 8, note: null },
      { rpe: 8, note: 'windy' },
    ])
    expect(within(run.region).getByText('windy')).toBeInTheDocument()
  })

  it('shows the control at once on a run with no effort', async () => {
    mockApi({ efforts: jsonResult({ items: [] }) })
    renderActivityDetailAt('6116b2e90f551a6c')
    const region = await screen.findByRole('region', { name: 'How it felt' })
    expect(await within(region).findByRole('group', { name: 'How hard the run felt, 1 to 10' })).toBeInTheDocument()
    expect(within(region).queryByRole('button', { name: /Change|Done/ })).toBeNull()
  })

  it("states the server's reason when the efforts cannot be read", async () => {
    mockApi({ efforts: errorResult('the log does not validate', 503) })
    renderActivityDetailAt('6116b2e90f551a6c')

    const region = await screen.findByRole('region', { name: 'How it felt' })
    expect(await within(region).findByRole('alert')).toHaveTextContent('Could not load the effort: the log does not validate')
  })

  it('asks nothing of an activity that is not a run', async () => {
    mockApi({ detail: detailFixture({ summary: summaryFixture({ sport: 'walking', recorded_sport: 'running' }) }) })
    renderActivityDetailAt('6116b2e90f551a6c')

    await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
    expect(screen.queryByRole('region', { name: 'How it felt' })).toBeNull()
  })

  it('titles the run by its local day and puts the time and the place in the byline under it', async () => {
    // The reference's own shape: a bold title with one quiet line beneath
    // carrying when and where. Splitting the stamp is what makes the title
    // one line rather than a wrapped 29-character date-and-time.
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')

    const title = await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
    expect(title).toHaveTextContent('Tuesday 25 August 2026')
    expect(title).not.toHaveTextContent('17:41')
    // The fixture's 3504 m from Jönköping's own point, well inside
    // NEAR_THRESHOLD_M, so the run is *in* Jönköping and the label does not
    // hedge.
    const byline = screen.getByText(/17:41/).closest('p')
    expect(byline).toHaveTextContent('17:41')
    expect(byline).toHaveTextContent('Jönköping, Sweden')
    expect(screen.queryByText(/near Jönköping/)).toBeNull()
  })

  it('draws no heart rate chart for a run with none, and says so - never a defaulted 0', async () => {
    // A run with no heart rate: `hr_bpm` is null across the whole
    // grid and `avg_hr_bpm` is null on the summary.
    const allNullHr = Array<number | null>(5).fill(null)
    mockApi({
      detail: detailFixture({ summary: noHeartRateSummaryFixture() }),
      streams: jsonResult(streamsFixture({ activity_id: 'feed000000000001', hr_bpm: allNullHr })),
    })
    renderActivityDetailAt('feed000000000001')
    expect(await screen.findByText('No heart rate recorded.')).toBeInTheDocument()
    expect(streamPanelCalls.some((call) => call['channel'] === 'hr')).toBe(false)
  })

  it("hands Splits the tag's rep_count and rep_pattern, and the intervals-tag criterion - never a count derived from the laps themselves", async () => {
    mockApi()
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('splits-stub')

    const call = splitsCalls.at(-1)
    expect(call?.repCount).toBe(5)
    expect(call?.repPattern).toBe('-WRWRWRWRWR---')
    expect(call?.isIntervalsSession).toBe(true)
  })

  it('never leads the splits tab from a non-null rep_count alone - only an actual intervals tag counts', async () => {
    // A contrived, non-real tag: `steady` carrying a `rep_count`, which the
    // real analysis layer never produces. If `ActivityDetail` decided
    // `isIntervalsSession` from "rep_count is non-null" rather than from
    // `tag === 'intervals'`, this would wrongly read as an interval
    // session.
    mockApi({
      detail: detailFixture({
        derived: derivedFixture({
          tags: [
            {
              kind: 'effort',
              tag: 'steady',
              distance_key: null,
              rep_count: 3,
              rep_pattern: null,
              reason: 'median heart rate 161 bpm, 77.7% of max, no recorded reps',
            },
          ],
        }),
      }),
    })
    renderActivityDetailAt('6116b2e90f551a6c')
    await screen.findByTestId('splits-stub')

    expect(splitsCalls.at(-1)?.isIntervalsSession).toBe(false)
  })

  describe('the way back to the list', () => {
    it('goes back through history when the reader arrived from the list, keeping the filters they set', async () => {
      // The reason this is a history-back at all: a `Link to="/activities"`
      // resets every search param, so a reader who filtered the list down
      // to "Treadmill" and clicked a row would lose that filter on the way
      // back. Asserting the restored `q` - not just the pathname - is what
      // makes this fail if the button is ever swapped for a plain link.
      mockApi()
      const testRouter = renderActivityDetailAt('6116b2e90f551a6c', ['/activities?q=Treadmill'])

      // Named `Back`, not after the list: history can lead anywhere.
      const back = await screen.findByRole('button', { name: 'Back' })
      fireEvent.click(back)

      await waitFor(() => {
        expect(testRouter.state.location.pathname).toBe('/activities')
      })
      expect(testRouter.state.location.search).toMatchObject({ q: 'Treadmill' })
    })

    it('falls back to a link when this view is the first entry in the session, so the way back is never dead', async () => {
      // A pasted link, a bookmark, a fresh tab or a reload: `history.back()`
      // here either does nothing at all or leaves the application, which
      // would leave the only route to the list dead exactly where the
      // reader has no other context. Dropping the `canGoBack` guard makes
      // this find a button rather than a link and fail.
      mockApi()
      const testRouter = renderActivityDetailAt('6116b2e90f551a6c')

      const back = await screen.findByRole('link', { name: /Back to activities/ })
      expect(back).toHaveAttribute('href', '/activities')

      fireEvent.click(back)

      await waitFor(() => {
        expect(testRouter.state.location.pathname).toBe('/activities')
      })
    })
  })

  it('renders the no-value glyph for every nullable header stat, never a 0-shaped default', async () => {
    const cases: [stat: string, id: string, detail: ActivityDetailResponse][] = [
      // Not observed null in the real running history, but nullable per the
      // schema (docs/reference/math/identity.md: "a recording that captured
      // heart rate only").
      ['Distance', '6116b2e90f551a6c', detailFixture({ summary: summaryFixture({ distance_m: null }) })],
      ['Pace', 'feed000000000001', detailFixture({ summary: noHeartRateSummaryFixture() })],
      ['Heart rate', 'feed000000000001', detailFixture({ summary: noHeartRateSummaryFixture() })],
      ['Cadence', '6116b2e90f551a6c', detailFixture({ summary: summaryFixture({ avg_cadence_spm: null }) })],
      [
        'Ascent',
        'feed000000000003',
        detailFixture({
          summary: summaryFixture({ activity_id: 'feed000000000003', sub_sport: 'treadmill', ascent_m: null, descent_m: null }),
          derived: derivedFixture({
            metrics: {
              elapsed_time_s: 2400,
              moving_time_s: 2400,
              paused_time_s: 0,
              distance_m: 7000,
              ascent_per_km_m: null,
              is_indoor: true,
              has_hr: true,
              has_gps: false,
              is_gpx_sourced: false,
              // A treadmill run has no position, so no place. All four null
              // together is the shape the derived layer writes.
              locality: null,
              country_code: null,
              country: null,
              locality_distance_m: null,
              longest_prior_30d_m: null,
              longest_prior_30d_ratio: null,
            },
          }),
        }),
      ],
    ]
    for (const [stat, id, detail] of cases) {
      mockApi({ detail })
      renderActivityDetailAt(id)
      // The `dt`: the default streams fixture's constant speed also gives the
      // route hero a pace legend, whose caption is the same word.
      await screen.findByText(stat, { selector: 'dt' })
      expect(statValue(stat), stat).toBe(NO_VALUE)
      cleanup()
    }
  })

  describe('the route line under the title', () => {
    /** A synthetic route this run ranks 4th of 27 in. */
    function routeFixture(overrides: Partial<ActivityRoute> = {}): ActivityRoute {
      return {
        route_id: '0a1b2c3d4e5f6a7b',
        name: 'Jönköping 9.2 km',
        run_count: 27,
        rank: 4,
        direction: 'forward',
        ...overrides,
      }
    }

    /** The one link whose text starts `Route:`, or null. */
    function routeLink(): HTMLElement | null {
      return screen.queryAllByRole('link').find((link) => /^Route:/.test(link.textContent ?? '')) ?? null
    }

    it("names the run's route, its run count and this run's rank, and links to the route", async () => {
      mockApi({ detail: detailFixture({ route: routeFixture() }) })
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
      const link = routeLink()
      expect(link).not.toBeNull()
      expect(link).toHaveTextContent('Route: Jönköping 9.2 km · 27 runs · 4th fastest')
      expect(link).toHaveAttribute('href', '/routes/0a1b2c3d4e5f6a7b')
    })

    it('reads rank 1 as "fastest"', async () => {
      mockApi({ detail: detailFixture({ route: routeFixture({ rank: 1 }) }) })
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
      expect(routeLink()).toHaveTextContent('Route: Jönköping 9.2 km · 27 runs · fastest')
      expect(routeLink()).not.toHaveTextContent('1st')
    })

    it('gives an ineligible run, which has no rank, no rank', async () => {
      mockApi({ detail: detailFixture({ route: routeFixture({ rank: null }) }) })
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
      const link = routeLink()
      expect(link).not.toBeNull()
      expect(link?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Route: Jönköping 9.2 km · 27 runs')
    })

    it('draws no route line for a run in no route', async () => {
      mockApi({ detail: detailFixture({ route: null }) })
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
      expect(routeLink()).toBeNull()
      expect(screen.queryByText(/^Route:/)).toBeNull()
    })

    it('puts the line under the title, before the numbers', async () => {
      mockApi({ detail: detailFixture({ route: routeFixture() }) })
      renderActivityDetailAt('6116b2e90f551a6c')

      const title = await screen.findByRole('heading', { level: 1, name: /20\d\d/ })
      const link = routeLink()
      if (link === null) throw new Error('no route line')
      expect(precedes(title, link)).toBe(true)
      expect(precedes(link, screen.getByText('Distance'))).toBe(true)
    })
  })

  describe('the moment', () => {
    it('moving the pointer over one stream panel updates the heading of another', async () => {
      // The real `StreamPanel`s for this one test (see `useRealStreamPanel`
      // above): the four channels share one `MomentStore` through
      // `ActivityDetail`'s own `MomentProvider`, so a pointer move reported
      // by the pace chart has to move the heart rate panel's heading too -
      // the behaviour a prop-recording spy cannot show. The moment comes
      // from a native `pointermove` on the chart's own `over` element, not
      // from uPlot's `setCursor` hook - see `StreamPanel.tsx`'s own comment
      // on why that hook is not wired to the store at all.
      useRealStreamPanel.current = true
      mockApi({
        streams: jsonResult(streamsFixture({ hr_bpm: [150, 160, 170, 180, 190] })),
      })
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { name: 'Pace' })
      // pace, hr, cadence, elevation, in `STREAM_CHANNELS`' own order.
      expect(uPlotInstances).toHaveLength(4)

      const paceChart = uPlotInstances[0]
      if (paceChart === undefined) throw new Error('no pace chart was constructed')

      const move = new PointerEvent('pointermove', { pointerType: 'mouse' })
      Object.defineProperty(move, 'offsetX', { value: 0 })
      act(() => {
        paceChart.over.dispatchEvent(move)
      })

      expect(await screen.findByText(heartRate(150))).toBeInTheDocument()
    })

    it('shows the moment label on the route hero with the elapsed time and distance', async () => {
      useRealStreamPanel.current = true
      mockApi()
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { name: 'Pace' })
      const paceChart = uPlotInstances[0]
      if (paceChart === undefined) throw new Error('no pace chart was constructed')

      const move = new PointerEvent('pointermove', { pointerType: 'mouse' })
      Object.defineProperty(move, 'offsetX', { value: 0 })
      act(() => {
        paceChart.over.dispatchEvent(move)
      })

      // Sample 0 of the default `streamsFixture`: `t_s[0]` is 0 and
      // `distance_m[0]` is 0.
      const label = await screen.findByTestId('moment-label')
      expect(label).toHaveAttribute('aria-hidden', 'true')
      expect(label.textContent).toBe(`${duration(0)} · ${distance(0)}`)
    })

    it("appends 'stopped' to the moment label for a paused sample", async () => {
      useRealStreamPanel.current = true
      mockApi({
        streams: jsonResult(streamsFixture({ paused: [false, true, false, false, false] })),
      })
      renderActivityDetailAt('6116b2e90f551a6c')

      await screen.findByRole('heading', { name: 'Pace' })
      const paceChart = uPlotInstances[0]
      if (paceChart === undefined) throw new Error('no pace chart was constructed')

      const move = new PointerEvent('pointermove', { pointerType: 'mouse' })
      Object.defineProperty(move, 'offsetX', { value: 10 })
      act(() => {
        paceChart.over.dispatchEvent(move)
      })

      // Sample 1, at the mock's 10 px per sample: `t_s[1]` is 1 and
      // `distance_m[1]` is 3, paused `true`.
      const label = await screen.findByTestId('moment-label')
      expect(label.textContent).toBe(`${duration(1)} · ${distance(3)} · stopped`)
    })
  })
})
