import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../api/schema'
import type { ProgressionScatterProps } from '../charts/ProgressionScatter'
import { NO_VALUE } from '../format'
import { DESKTOP_OR_PRINT_QUERY } from './useMediaQuery'
import { Records } from './Records'
import { errorResult, jsonResult } from '../testFixtures'
import { explanationOf } from '../testAbout'

type Record_ = components['schemas']['Record']
type RouteSummary = components['schemas']['RouteSummary']
type Athlete = components['schemas']['Athlete']
type SeasonBest = components['schemas']['SeasonBest']
type Progression = components['schemas']['Progression']
type ProgressionPoint = components['schemas']['ProgressionPoint']

const { getMock, scatterCalls } = vi.hoisted(() => ({
  getMock: vi.fn(),
  scatterCalls: [] as ProgressionScatterProps[],
}))
vi.mock('../api/client', () => ({ api: { GET: getMock } }))

/** Stubbed, so this file checks what the page hands the chart; `ProgressionScatter.test.tsx` checks how it is drawn. */
vi.mock('../charts/ProgressionScatter', () => ({
  ProgressionScatter: (props: ProgressionScatterProps) => {
    scatterCalls.push(props)
    return <div role="img" aria-label={props.ariaLabel} />
  },
  ProgressionMark: () => <span />,
}))

/** The props of the chart's last render, narrowed to the distance kind this page draws. */
function lastScatter(): Exclude<ProgressionScatterProps, { kind: 'route' }> {
  const call = scatterCalls.at(-1)
  if (call === undefined || call.kind === 'route') throw new Error('no distance was drawn')
  return call
}

/** The page at desktop width, where the open distance has a card of its own. */
function atDesktopWidth(): void {
  const real = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...real(query),
    matches: query === DESKTOP_OR_PRINT_QUERY,
  }))
}

/** The `/api/records` shape, with synthetic values: an even 5:00/km 5 km. */
function recordFixture(overrides: Partial<Record_> = {}): Record_ {
  return {
    distance_key: '5k',
    distance_m: 5000,
    elapsed_time_s: 1500,
    avg_hr_bpm: 160.0,
    activity_id: 'fastest',
    start_time_utc: '2025-10-12T16:00:00Z',
    utc_offset_s: 7200,
    name: 'Run',
    is_uncorrected_track: false,
    age_grade: null,
    ...overrides,
  }
}

/** A route as `/api/routes` serves it, with synthetic values. */
function routeFixture(overrides: Partial<RouteSummary> = {}): RouteSummary {
  return {
    route_id: '0a1b2c3d4e5f6a7b',
    name: 'Jönköping 7.5 km',
    locality: 'Jönköping',
    run_count: 27,
    median_distance_m: 7456.1,
    first_run_utc: '2024-04-06T16:00:00Z',
    last_run_utc: '2026-08-15T16:30:00Z',
    // 1000 / 3.125 = 320 s per km, which is 5:20/km.
    record_speed_mps: 3.125,
    record_activity_id: 'fastest',
    record_start_time_utc: '2025-06-07T16:00:00Z',
    record_utc_offset_s: 7200,
    ...overrides,
  }
}

/** A man whose sex came from FIT and birth date from a Garmin export. */
const KNOWN_ATHLETE: Athlete = {
  sex: 'male',
  sex_source: 'fit',
  has_birth_date: true,
  birth_date_source: 'garmin_export',
}

/** One year's best at one distance, as `/api/records/seasons` serves it: an even 5:00/km 5 km in 2025. */
function seasonFixture(overrides: Partial<SeasonBest> = {}): SeasonBest {
  return {
    year: 2025,
    distance_key: '5k',
    distance_m: 5000,
    elapsed_time_s: 1500,
    avg_hr_bpm: 160.0,
    is_record: false,
    activity_id: 'season-best',
    start_time_utc: '2025-10-12T16:00:00Z',
    utc_offset_s: 7200,
    name: 'Run',
    is_uncorrected_track: false,
    age_grade: null,
    ...overrides,
  }
}

function point(overrides: Partial<ProgressionPoint> = {}): ProgressionPoint {
  return {
    activity_id: 'fastest',
    start_time_utc: '2025-10-12T16:00:00Z',
    utc_offset_s: 7200,
    name: 'Run',
    elapsed_time_s: 1500,
    avg_hr_bpm: 160.0,
    locality: 'Jönköping',
    is_eligible: true,
    is_record: true,
    ineligible_reason: null,
    contains_jump: false,
    age_grade: null,
    ...overrides,
  }
}

/** `/api/progression/{distance_key}` for one distance, its counts taken from its points. */
function progression(distanceKey: string, distanceM: number, items: ProgressionPoint[] = [point()]): Progression {
  return {
    distance_key: distanceKey,
    distance_m: distanceM,
    effort_count: items.length,
    eligible_count: items.filter((p) => p.is_eligible).length,
    record_count: items.filter((p) => p.is_record).length,
    items,
  }
}

const HISTORY = [
  {
    activity_id: 'fastest',
    start_time_utc: '2025-10-12T16:00:00Z',
    utc_offset_s: 7200,
    best_efforts_vdot: 50,
    best_efforts_s: 1500,
    best_efforts_low_s: null,
    best_efforts_high_s: null,
    ordinary_runs_s: 1600,
  },
]

/** The chart's two endpoints over whatever `mockRecords` answers: a distance not given is a 404. */
function mockChart(progressions: Progression[], history: 'ok' | 'pending' | 'error' = 'ok'): void {
  const others = getMock.getMockImplementation()
  getMock.mockImplementation((path: string, init?: { params?: { path?: { distance_key?: string } } }) => {
    if (path === '/api/progression/{distance_key}') {
      const key = init?.params?.path?.distance_key ?? ''
      const found = progressions.find((p) => p.distance_key === key)
      return Promise.resolve(found === undefined ? errorResult(`no efforts at ${key}`) : jsonResult(found))
    }
    if (path === '/api/predictions/history') {
      if (history === 'pending') return new Promise(() => undefined)
      return Promise.resolve(
        history === 'error' ? errorResult('the series is not built', 500) : jsonResult({ distance_m: 5000, points: HISTORY }),
      )
    }
    return others?.(path) as unknown
  })
}

/**
 * `/api/records` answers `items`; `/api/routes` answers `routes`, none by
 * default; `/api/athlete` is unmocked unless given; `/api/records/seasons`
 * answers `seasons`, none by default. Every distance has one effort to draw.
 */
function mockRecords(
  items: Record_[],
  routes: RouteSummary[] = [],
  athlete?: Athlete,
  seasons: SeasonBest[] = [],
): void {
  getMock.mockImplementation((path: string, init?: { params?: { path?: { distance_key?: string } } }) => {
    if (path === '/api/progression/{distance_key}') {
      return Promise.resolve(jsonResult(progression(init?.params?.path?.distance_key ?? '', 5000)))
    }
    if (path === '/api/records') return Promise.resolve(jsonResult({ items }))
    if (path === '/api/records/seasons') return Promise.resolve(jsonResult({ items: seasons }))
    if (path === '/api/routes') return Promise.resolve(jsonResult(routes))
    if (path === '/api/athlete' && athlete !== undefined) return Promise.resolve(jsonResult(athlete))
    return Promise.resolve(errorResult(`unmocked ${path}`))
  })
}

function renderRecords(initialPath = '/') {
  const rootRoute = createRootRoute()
  const recordsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    validateSearch: (search: Record<string, unknown>) => search,
    component: Records,
  })
  const detailRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/activities/$activityId',
    component: () => <div>detail</div>,
  })
  const routeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/routes/$routeId',
    component: () => <div>route</div>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([recordsRoute, detailRoute, routeRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...view, router }
}

beforeEach(() => {
  getMock.mockReset()
  scatterCalls.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Records', () => {
  it('says which records are a track run at the watch\'s own distance, on both ladders', async () => {
    mockRecords(
      [recordFixture({ is_uncorrected_track: true }), recordFixture({ distance_key: '10k', distance_m: 10000 })],
      [],
      KNOWN_ATHLETE,
      [seasonFixture({ is_uncorrected_track: true, is_record: true })],
    )
    renderRecords()

    expect(await screen.findAllByTitle('Run on a track, at the distance the watch recorded')).toHaveLength(1)
    expect(screen.getByText(/marks a time from a track run/)).toHaveTextContent('a saved lane counts after the next recompute')
    fireEvent.click(await screen.findByRole('radio', { name: '2025' }))
    expect(await screen.findByText('PR')).toBeInTheDocument()
    expect(await findRow('5 km')).toHaveTextContent('Track, watch distance')
  })

  it('does not explain the mark where no record carries it', async () => {
    mockRecords([recordFixture()], [], KNOWN_ATHLETE)
    renderRecords()
    await screen.findByText('Best efforts')
    expect(screen.queryByText(/Track, watch distance/)).toBeNull()
  })

  it("closes a graded record's meta with its age grade, and the band's name once it has one", async () => {
    mockRecords(
      [
        recordFixture({
          age_grade: { grade: 0.6125, sex: 'male', standard_s: 918.75 },
        }),
        recordFixture({
          distance_key: '10k',
          distance_m: 10000,
          elapsed_time_s: 3000,
          age_grade: { grade: 0.528, sex: 'male', standard_s: 1584 },
        }),
        recordFixture({ distance_key: '400m', distance_m: 400, elapsed_time_s: 96 }),
      ],
      [],
      KNOWN_ATHLETE,
    )
    renderRecords()

    expect(await screen.findByText('Age grade 61.3%, local class')).toBeInTheDocument()
    expect(screen.getByText('Age grade 52.8%')).toBeInTheDocument()
    // 400 m is no column of the tables, so its row says nothing about it.
    expect(within(await findRow('400 m')).queryByText(/Age grade/)).toBeNull()
  })

  it('says what the age grades were read against and where it came from', async () => {
    mockRecords([recordFixture()], [], KNOWN_ATHLETE)
    renderRecords()

    expect(await screen.findByText(/2025 road standard for men of your age/)).toBeInTheDocument()
    expect(screen.getByText(/Sex from the watch's user profile, birth date from the Garmin export's profile/)).toBeInTheDocument()
    expect(screen.getByText(/60% is called local class, 70% regional, 80% national and 90% world class/)).toBeInTheDocument()
  })

  it('names a shared source once', async () => {
    mockRecords([recordFixture()], [], { ...KNOWN_ATHLETE, sex_source: 'garmin_export' })
    renderRecords()

    expect(await screen.findByText(/Sex and birth date from the Garmin export's profile\./)).toBeInTheDocument()
  })

  it('says what is missing for an age grade, and how to set it', async () => {
    mockRecords([recordFixture()], [], { ...KNOWN_ATHLETE, has_birth_date: false, birth_date_source: null })
    renderRecords()

    expect(await screen.findByText(/Age grades need your birth date/)).toBeInTheDocument()
    expect(screen.getByText(/activity-analysis athlete --sex female\|male --birth-date YYYY-MM-DD/)).toBeInTheDocument()
  })

  it('shows each distance with its own time, pace, day and heart rate', async () => {
    mockRecords([recordFixture()])
    renderRecords()

    // 1500 s is 25:00, and 5000 m in that time is 5:00/km.
    expect((await findRow('5 km')).textContent).toBe('5 km25:0012 Oct 2025160 bpm5:00/km')
  })

  it('keeps the rows in the order the endpoint sent them, a key the label table does not list included', async () => {
    // The API orders by distance; this view must not re-sort by time, which
    // is a different sequence whenever an effort spans a long pause.
    mockRecords([
      recordFixture({ distance_key: '400m', distance_m: 400, elapsed_time_s: 2000 }),
      recordFixture({ distance_key: '5k', distance_m: 5000, elapsed_time_s: 1400 }),
      recordFixture({ distance_key: 'parkrun', distance_m: 5000, elapsed_time_s: 1500 }),
      recordFixture({ distance_key: '10k', distance_m: 10000, elapsed_time_s: 3000 }),
    ])
    atDesktopWidth()
    renderRecords()

    await findRow('400 m')
    expect(rowNames()).toEqual(['400 m', '5 km', 'parkrun', '10 km'])
  })

  it('flags a record whose activity recorded no offset rather than assuming home', async () => {
    // A GPX-sourced activity carries no offset, and an unknown offset makes
    // the calendar day itself uncertain, not merely the hour.
    mockRecords([recordFixture({ utc_offset_s: null })])
    renderRecords()

    expect(await screen.findByText('12 Oct 2025 UTC')).toBeInTheDocument()
  })

  it('leaves out a heart rate the run did not record', async () => {
    mockRecords([recordFixture({ avg_hr_bpm: null })])
    renderRecords()

    expect((await findRow('5 km')).textContent).toBe('5 km25:0012 Oct 20255:00/km')
  })

  it('states the absence rather than drawing an empty list when there are no records', async () => {
    mockRecords([])
    renderRecords()

    expect(await screen.findByText(/No records yet/i)).toBeInTheDocument()
    expect(screen.getByRole('note')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()

    // A distance with efforts but none that count: its chart carries the rule.
    cleanupAndRender('/?distance=10k')
    const card = await findGroup('10 km over time')
    expect(explanationOf('What counts, and why', card)).toHaveTextContent('Best efforts are elapsed time')
    expect(screen.getByText(/No records yet/i)).toBeInTheDocument()
  })

  it('names the eligibility rule rather than leaving the numbers unexplained', async () => {
    mockRecords([recordFixture()])
    renderRecords()

    await findRow('5 km')
    // The words name what the flag is defined on and no cause, which is open:
    // see `EffortRules`.
    expect(screen.getByText(/jump in the recorded distance/i)).toBeInTheDocument()
    expect(screen.queryByText(/GPS jump/i)).toBeNull()
    expect(screen.getByText(/treadmill run does not count/i)).toBeInTheDocument()
    expect(screen.getByText(/span their pauses/i)).toBeInTheDocument()
  })

  it('renders the failure as an alert, and draws no chart that could not be opened from it', async () => {
    getMock.mockResolvedValue(errorResult('DuckDB: file not found', 503))
    atDesktopWidth()
    renderRecords()

    expect(await screen.findByText(/^Could not load the records: .*file not found/)).toHaveAttribute('role', 'alert')
    expect(screen.queryByRole('heading', { name: '5 km over time' })).toBeNull()
  })
})

/** The button that opens a distance, found by the label it starts with. */
async function findRow(label: string): Promise<HTMLElement> {
  await screen.findAllByText(label)
  const rows = Array.from(document.querySelectorAll<HTMLElement>('button[aria-expanded]'))
  const found = rows.find((button) => button.firstChild?.textContent?.startsWith(label))
  if (found === undefined) throw new Error(`no row for ${label}`)
  return found
}

/** Every distance row's name, in the order drawn. */
function rowNames(): (string | null | undefined)[] {
  return Array.from(document.querySelectorAll('ol button[aria-expanded]'), (button) => button.firstChild?.textContent)
}

/** The card a title heads, found by its `<h2>`. */
async function findGroup(title: string): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 2, name: title })
  const group = heading.closest('section')
  if (group === null) throw new Error(`no section around the "${title}" band`)
  return group
}

describe('Records, the routes', () => {
  it('lists each route by name with its run count, record pace and record date', async () => {
    mockRecords([recordFixture()], [routeFixture()])
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    const row = within(routes).getByRole('listitem')
    expect(within(row).getByText('Jönköping 7.5 km')).toBeInTheDocument()
    expect(within(row).getByText('27 runs')).toBeInTheDocument()
    expect(within(row).getByText('5:20/km')).toBeInTheDocument()
    // The record run's own offset, so the day is the athlete's and carries
    // no UTC marker.
    expect(within(row).getByText('7 Jun 2025')).toBeInTheDocument()
    expect(within(row).queryByText(/UTC/)).toBeNull()
  })

  it("dates the record in the record run's own wall clock, which can be a different day from UTC", async () => {
    // 23:30 UTC at +2 is 01:30 the next morning where the athlete was.
    mockRecords(
      [recordFixture()],
      [routeFixture({ record_start_time_utc: '2025-06-07T23:30:00Z', record_utc_offset_s: 7200 })],
    )
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    expect(within(routes).getByText('8 Jun 2025')).toBeInTheDocument()
  })

  it('flags the day as UTC only when the record run recorded no offset', async () => {
    mockRecords([recordFixture()], [routeFixture({ record_utc_offset_s: null })])
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    expect(within(routes).getByText('7 Jun 2025 UTC')).toBeInTheDocument()
  })

  it('draws the first five routes and the rest on request', async () => {
    mockRecords(
      [recordFixture()],
      Array.from({ length: 7 }, (_, i) => routeFixture({ route_id: String(i), name: `Route ${String(i)}` })),
    )
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    expect(within(routes).getAllByRole('link')).toHaveLength(5)
    fireEvent.click(within(routes).getByRole('button', { name: '2 more routes' }))
    expect(within(routes).getAllByRole('link')).toHaveLength(7)
  })

  it('makes each route row the link to that route', async () => {
    mockRecords([recordFixture()], [routeFixture({ route_id: 'feedbeeffeedbeef' })])
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    const link = within(routes).getByRole('link')
    expect(link).toHaveAttribute('href', '/routes/feedbeeffeedbeef')
    expect(link).toHaveTextContent('Jönköping 7.5 km')
  })

  it('keeps the rows in the order the endpoint sent them', async () => {
    // The API orders by run count, then name; the view must not re-sort.
    mockRecords(
      [recordFixture()],
      [
        routeFixture({ route_id: 'a', name: 'Jönköping 7.5 km', run_count: 27 }),
        routeFixture({ route_id: 'b', name: 'Jönköping 5.1 km', run_count: 4 }),
        routeFixture({ route_id: 'c', name: 'Jönköping 10.1 km', run_count: 3 }),
      ],
    )
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    const names = within(routes)
      .getAllByRole('listitem')
      .map((row) => row.querySelector('a')?.getAttribute('href'))
    expect(names).toEqual(['/routes/a', '/routes/b', '/routes/c'])
  })

  it('shows the no-value glyph and no date for a route whose every run is ineligible', async () => {
    mockRecords(
      [recordFixture()],
      [
        routeFixture({
          record_speed_mps: null,
          record_activity_id: null,
          record_start_time_utc: null,
          record_utc_offset_s: null,
        }),
      ],
    )
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    const row = within(routes).getByRole('listitem')
    expect(within(row).getByText(NO_VALUE)).toBeInTheDocument()
    expect(within(row).queryByText(/UTC/)).toBeNull()
    expect(within(row).getByText('27 runs')).toBeInTheDocument()
  })

  it('draws no Routes section when the store has no route', async () => {
    mockRecords([recordFixture()], [])
    renderRecords()

    await findRow('5 km')
    expect(screen.queryByRole('heading', { name: 'Routes, best pace' })).toBeNull()
  })

  it('still lists the routes when there is no distance record', async () => {
    // The two are separate facts: a route's record needs no best effort at
    // a standard distance to exist, only an eligible run.
    mockRecords([], [routeFixture()])
    renderRecords()

    const routes = await findGroup('Routes, best pace')
    expect(within(routes).getByText('Jönköping 7.5 km')).toBeInTheDocument()
    expect(screen.getByText(/No records yet/i)).toBeInTheDocument()
  })

  it('says the routes could not be loaded, without losing the ladder above', async () => {
    getMock.mockImplementation((path: string) => {
      if (path === '/api/records') return Promise.resolve(jsonResult({ items: [recordFixture()] }))
      if (path === '/api/records/seasons') return Promise.resolve(jsonResult({ items: [] }))
      return Promise.resolve(errorResult('routes table missing', 503))
    })
    renderRecords()

    expect(await screen.findByText(/^Could not load the routes: .*routes table missing/)).toBeInTheDocument()
    expect(await findRow('5 km')).toBeInTheDocument()
  })
})

describe('Records, the season bests', () => {
  /** The 2022 to 2024 history of one distance: 2023 slower than 2022, 2024 the record. */
  const MILE_SEASONS = [
    seasonFixture({ year: 2024, distance_key: '1mi', distance_m: 1609.344, elapsed_time_s: 420, is_record: true, activity_id: 'mile-2024', start_time_utc: '2024-05-04T08:00:00Z' }),
    seasonFixture({ year: 2023, distance_key: '1mi', distance_m: 1609.344, elapsed_time_s: 480, activity_id: 'mile-2023', start_time_utc: '2023-05-04T08:00:00Z' }),
    seasonFixture({ year: 2022, distance_key: '1mi', distance_m: 1609.344, elapsed_time_s: 450, activity_id: 'mile-2022', start_time_utc: '2022-05-04T08:00:00Z' }),
  ]

  it('offers All time and each year holding a season best, most recent first', async () => {
    mockRecords([recordFixture()], [], undefined, [
      seasonFixture({ year: 2023 }),
      seasonFixture({ year: 2025 }),
      seasonFixture({ year: 2024, distance_key: '1k', distance_m: 1000, elapsed_time_s: 240 }),
    ])
    renderRecords()

    const picker = await screen.findByRole('group', { name: 'Period' })
    await within(picker).findByRole('radio', { name: '2025' })
    const labels = within(picker)
      .getAllByRole('radio')
      .map((radio) => radio.closest('label')?.textContent)
    expect(labels).toEqual(['All time', '2025', '2024', '2023'])
    expect(within(picker).getByRole('radio', { name: 'All time' })).toBeChecked()
    expect(screen.getByRole('heading', { name: 'Best efforts' })).toBeInTheDocument()
  })

  it("shows the chosen year's best at each distance, linking to its run", async () => {
    mockRecords([recordFixture({ elapsed_time_s: 1380 })], [], undefined, [
      seasonFixture({ year: 2025, elapsed_time_s: 1440, activity_id: 'five-2025' }),
      seasonFixture({ year: 2024, elapsed_time_s: 1500, activity_id: 'five-2024' }),
    ])
    const { router } = renderRecords('/?year=2025')

    const row = await findRow('5 km')
    const group = await findGroup('Season bests 2025')
    // 1440 s is 24:00, against 2024's 25:00: a minute faster.
    expect(within(row).getByText('24:00')).toBeInTheDocument()
    expect(within(row).getByText('1:00 faster than 2024')).toBeInTheDocument()
    expect(within(group).getByRole('link', { name: 'See the run on 12 Oct 2025' })).toHaveAttribute('href', '/activities/five-2025')
    expect(screen.getByRole('radio', { name: '2025' })).toBeChecked()
    expect(screen.queryByRole('heading', { name: 'Best efforts' })).toBeNull()
    expect(router.state.location.search).toEqual({ year: 2025 })
  })

  it('says when a year is slower than the one before, which the all-time ladder hides', async () => {
    mockRecords([recordFixture()], [], undefined, MILE_SEASONS)
    renderRecords('/?year=2023')

    await findRow('1 mile')
    const group = await findGroup('Season bests 2023')
    // 480 s against 450 s: 30 s slower.
    expect(within(group).getByText('0:30 slower than 2022')).toBeInTheDocument()
    expect(within(group).queryByTitle('All-time record')).toBeNull()
  })

  it('marks the season best that is also the all-time record, and compares nothing for a first year', async () => {
    mockRecords([recordFixture()], [], undefined, MILE_SEASONS)
    renderRecords('/?year=2024')

    await findRow('1 mile')
    const group = await findGroup('Season bests 2024')
    expect(within(group).getByTitle('All-time record')).toHaveTextContent('PR')
    cleanupAndRender('/?year=2022')
    await findRow('1 mile')
    const first = await findGroup('Season bests 2022')
    expect(within(first).queryByText(/than 20/)).toBeNull()
  })

  it('switches the ladder to a year and back, keeping the year in the URL', async () => {
    mockRecords([recordFixture()], [], undefined, [seasonFixture({ year: 2025, elapsed_time_s: 1440 })])
    const { router } = renderRecords()

    fireEvent.click(await screen.findByRole('radio', { name: '2025' }))
    expect(await findGroup('Season bests 2025')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ year: 2025, distance: '5k' })

    fireEvent.click(screen.getByRole('radio', { name: 'All time' }))
    expect(await findGroup('Best efforts')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ distance: '5k' })
  })

  it('states a year the store holds no season best in rather than drawing an empty list', async () => {
    mockRecords([recordFixture()], [], undefined, [seasonFixture({ year: 2025 })])
    renderRecords('/?year=2019&distance=10k')

    expect(await screen.findByText('No season bests in 2019')).toBeInTheDocument()
    const card = await findGroup('10 km over time')
    expect(explanationOf('What counts, and why', card)).toHaveTextContent('Best efforts are elapsed time')
  })

  it('keeps the all-time ladder when the season bests fail, saying so', async () => {
    getMock.mockImplementation((path: string) => {
      if (path === '/api/records') return Promise.resolve(jsonResult({ items: [recordFixture()] }))
      if (path === '/api/routes') return Promise.resolve(jsonResult([]))
      return Promise.resolve(errorResult('seasons broke', 503))
    })
    renderRecords()

    expect(await screen.findByText(/Could not load the season bests: .*seasons broke/)).toBeInTheDocument()
    expect(await findRow('5 km')).toHaveTextContent('25:00')
    expect(screen.queryByRole('group', { name: 'Period' })).toBeNull()
  })

  it('falls back to the all-time ladder when the season bests fail with a year chosen', async () => {
    getMock.mockImplementation((path: string) => {
      if (path === '/api/records') return Promise.resolve(jsonResult({ items: [recordFixture()] }))
      if (path === '/api/routes') return Promise.resolve(jsonResult([]))
      return Promise.resolve(errorResult('seasons broke', 503))
    })
    renderRecords('/?year=2025')

    expect(await screen.findByText(/Could not load the season bests: .*seasons broke/)).toBeInTheDocument()
    const group = await findGroup('Best efforts')
    expect(within(group).getByText('25:00')).toBeInTheDocument()
    expect(screen.queryByText(/A season best is the fastest effort that counts/)).toBeNull()
    expect(screen.queryByText('Loading the season bests…')).toBeNull()
  })

  it('puts the eligibility rule, the season best and the age grade behind one mark', async () => {
    mockRecords([recordFixture()], [], KNOWN_ATHLETE, [seasonFixture({ year: 2025 })])
    renderRecords('/?year=2025')

    await screen.findByText(/A season best is the fastest effort that counts/)
    await screen.findByText(/Age grades compare a time/)
    const about = explanationOf('What counts, and why')
    expect(about).toHaveTextContent('A season best is the fastest effort that counts')
    expect(about).toHaveTextContent('Best efforts are elapsed time and span their pauses')
    expect(about).toHaveTextContent('Age grades compare a time')
  })

  it('explains what a season best is only while one is shown', async () => {
    mockRecords([recordFixture()], [], undefined, [seasonFixture({ year: 2025 })])
    renderRecords('/?year=2025')

    expect(await screen.findByText(/A season best is the fastest effort that counts/)).toBeInTheDocument()
    cleanupAndRender('/')
    await findGroup('Best efforts')
    expect(screen.queryByText(/A season best is the fastest effort that counts/)).toBeNull()
  })
})

describe('Records, the open distance', () => {
  const FIVE = recordFixture()
  const HALF = recordFixture({ distance_key: 'half', distance_m: 21097.5, elapsed_time_s: 6300, activity_id: 'half-run' })
  const TWO = recordFixture({ distance_key: '2k', distance_m: 2000, elapsed_time_s: 540 })

  it('opens 5 km under its row, and another distance on a tap, keeping it in the URL', async () => {
    mockRecords([FIVE, HALF])
    mockChart([progression('5k', 5000), progression('half', 21097.5, [point({ activity_id: 'half-run' })])])
    const { router } = renderRecords()

    await screen.findByRole('img', { name: 'Every effort at 5 km over time' })
    const five = await findRow('5 km')
    expect(five).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(five.getAttribute('aria-controls') ?? '')).toContainElement(screen.getByRole('img'))

    fireEvent.click(await findRow('Half marathon'))
    await screen.findByRole('img', { name: 'Every effort at Half marathon over time' })
    expect(await findRow('5 km')).toHaveAttribute('aria-expanded', 'false')
    expect(router.state.location.search).toEqual({ distance: 'half' })
    expect(lastScatter().distanceM).toBe(21097.5)
    // Its name does not say how far it is, as `5 km` does.
    expect(screen.getByText(/Half marathon is 21\.10 km\./)).toBeInTheDocument()

    // A second tap closes it, which a reload and the way back both keep.
    fireEvent.click(await findRow('Half marathon'))
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull())
    expect(router.state.location.search).toEqual({ distance: 'none' })
    expect(screen.getByRole('button', { name: 'What counts, and why' })).toBeInTheDocument()

    fireEvent.click(await findRow('5 km'))
    await waitFor(() => expect(router.state.location.search).toEqual({ distance: '5k' }))
  })

  it('opens the shortest distance where no run has reached 5 km', async () => {
    mockRecords([TWO])
    mockChart([progression('2k', 2000)])
    renderRecords()
    expect(await screen.findByRole('img', { name: 'Every effort at 2 km over time' })).toBeInTheDocument()
  })

  it('keeps the open distance when the period changes', async () => {
    mockRecords([TWO, FIVE], [], undefined, [seasonFixture({ distance_key: '2k', distance_m: 2000, elapsed_time_s: 540 })])
    mockChart([progression('2k', 2000), progression('5k', 5000)])
    // Open as the default, which the URL does not name.
    const { router } = renderRecords()
    await screen.findByRole('img', { name: 'Every effort at 5 km over time' })
    fireEvent.click(await screen.findByRole('radio', { name: '2025' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ year: 2025, distance: '5k' }))
    // 2025 holds no 5 km, so the ladder has no row to open it under.
    expect(await findGroup('5 km over time')).toBeInTheDocument()
    expect(await findRow('2 km')).toHaveAttribute('aria-expanded', 'false')
  })

  it('gives a desktop the chart in a card of its own, saying the best run it leads to', async () => {
    mockRecords([FIVE, TWO])
    mockChart([progression('5k', 5000)])
    atDesktopWidth()
    renderRecords()

    const card = await findGroup('5 km over time')
    expect(await within(card).findByRole('img')).toBeInTheDocument()
    expect(within(card).getByText(/^25:00 on/)).toHaveTextContent('25:00 on 12 Oct 2025, 5:00/km')
    expect(within(card).getByRole('link')).toHaveAttribute('href', '/activities/fastest')
    // Every row is in sight, with nothing to unfold.
    expect(rowNames()).toEqual(['5 km', '2 km'])
    expect(screen.queryByRole('button', { name: /more distance/ })).toBeNull()
  })

  it('folds the distances few people race on a phone, unfolded where one of them is open', async () => {
    mockRecords([TWO, FIVE])
    mockChart([progression('5k', 5000), progression('2k', 2000)])
    renderRecords()
    const more = await screen.findByRole('button', { name: '1 more distance, 2 km' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(await findRow('2 km')).not.toBeVisible()
    fireEvent.click(more)
    expect(await findRow('2 km')).toBeVisible()

    cleanupAndRender('/?distance=2k')
    expect(await screen.findByRole('button', { name: '1 more distance, 2 km' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('states a distance no run has covered in a card of its own, rather than drawing an empty chart', async () => {
    mockRecords([FIVE])
    mockChart([])
    renderRecords('/?distance=marathon')
    const card = await findGroup('Marathon over time')
    expect(await within(card).findByRole('note')).toHaveTextContent('No efforts yet')
    expect(screen.queryByRole('img')).toBeNull()
    // The rule is by the chart's title alone, never by the ladder's too.
    expect(screen.getAllByRole('button', { name: 'What counts, and why' })).toHaveLength(1)
  })

  it('hands the chart every effort, and counts those it draws none of', async () => {
    const items = [
      point({ activity_id: 'record' }),
      // 30 s/km slower than the record to the second, so still drawn.
      point({ activity_id: 'edge', elapsed_time_s: 1650, is_record: false }),
      point({ activity_id: 'slow', elapsed_time_s: 1651, is_record: false }),
      point({ activity_id: 'treadmill', elapsed_time_s: 1200, is_record: false, is_eligible: false, ineligible_reason: 'treadmill' }),
    ]
    mockRecords([FIVE])
    mockChart([progression('5k', 5000, items)])
    renderRecords()
    await screen.findByRole('img')
    expect(lastScatter().points).toEqual(items)
    expect(lastScatter().ageGradeBands).toBe(true)
    expect(explanationOf('What counts, and why')).toHaveTextContent(/^4 efforts, 3 count, 1 was a record\. 1 slow one is not drawn\./)
  })

  it('asks for the predicted times at the distance in metres and keys both lines', async () => {
    mockRecords([FIVE])
    mockChart([progression('5k', 5000)])
    renderRecords()
    await waitFor(() => expect(scatterCalls.at(-1)).toMatchObject({ predictions: HISTORY }))
    expect(getMock).toHaveBeenCalledWith('/api/predictions/history', { params: { query: { distance_m: 5000 } } })
    // This history carries no range, so the key promises none.
    expect(screen.getByRole('list', { name: 'Predicted time' })).toHaveTextContent('Best-efforts prediction' + 'Ordinary runs')
  })

  it('draws and keys no predicted time under 1 km', async () => {
    mockRecords([recordFixture({ distance_key: '400m', distance_m: 400, elapsed_time_s: 96 })])
    mockChart([progression('400m', 400)])
    renderRecords('/?distance=400m')
    await screen.findByRole('img')
    expect(lastScatter().predictions).toBeUndefined()
    expect(screen.queryByRole('list', { name: 'Predicted time' })).toBeNull()
    expect(getMock).not.toHaveBeenCalledWith('/api/predictions/history', expect.anything())
  })

  it.each([
    ['pending', 'status', 'Loading the predicted times'],
    ['error', 'alert', 'Could not load the predicted times'],
  ] as const)('says the predicted times are %s while the efforts are drawn', async (history, role, text) => {
    mockRecords([FIVE], [], KNOWN_ATHLETE)
    mockChart([progression('5k', 5000)], history)
    renderRecords()
    await screen.findByRole('img')
    expect(await screen.findByRole(role)).toHaveTextContent(text)
  })

  it('renders a failed chart as an alert under a ladder that still answers', async () => {
    mockRecords([FIVE], [], KNOWN_ATHLETE)
    getMock.mockImplementation(
      ((others) => (path: string) =>
        path === '/api/progression/{distance_key}' ? Promise.resolve(errorResult('store locked', 503)) : others?.(path))(
        getMock.getMockImplementation(),
      ),
    )
    renderRecords()
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Could not load the efforts: .*store locked/)
    expect(await findRow('5 km')).toHaveTextContent('25:00')
    expect(screen.getByRole('button', { name: 'What counts, and why' })).toBeInTheDocument()
  })
})

function cleanupAndRender(initialPath: string) {
  cleanup()
  renderRecords(initialPath)
}
