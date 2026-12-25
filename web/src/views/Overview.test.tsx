import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { components } from '../api/schema'
import type { VolumeBarsProps } from '../charts/VolumeBars'
import type { WeeklyDistanceProps } from '../charts/WeeklyDistance'
import type { ZoneAreaProps } from '../charts/ZoneArea'
import { Overview } from './Overview'
import { statValue } from '../testFixtures'

vi.mock('../api/client', () => ({
  api: { GET: vi.fn() },
}))

/**
 * `VolumeBars` needs a real layout engine jsdom does not have (see its own
 * test file's comment on mocking `uplot`), and this file's job is to check
 * what *Overview* hands the chart, not how the chart draws it - that is
 * `VolumeBars.test.tsx`'s job. So the whole component is replaced with a
 * spy that records its props, the same boundary `AppShell.test.tsx` draws
 * around the API client rather than the network.
 *
 * `ZoneArea` and `WeeklyDistance` are replaced the same way: what each
 * draws is its own test file's, and what the Overview hands it is this one's.
 */
const { volumeBarsCalls, weeklyDistanceCalls, zoneAreaCalls } = vi.hoisted(() => ({
  volumeBarsCalls: [] as VolumeBarsProps[],
  weeklyDistanceCalls: [] as WeeklyDistanceProps[],
  zoneAreaCalls: [] as ZoneAreaProps[],
}))
vi.mock('../charts/VolumeBars', () => ({
  VolumeBars: (props: VolumeBarsProps) => {
    volumeBarsCalls.push(props)
    return <div data-testid="volume-bars-stub" />
  },
}))
vi.mock('../charts/WeeklyDistance', () => ({
  WeeklyDistance: (props: WeeklyDistanceProps) => {
    weeklyDistanceCalls.push(props)
    return <div data-testid="weekly-distance-stub" />
  },
}))
vi.mock('../charts/ZoneArea', () => ({
  ZoneArea: (props: ZoneAreaProps) => {
    zoneAreaCalls.push(props)
    return <div data-testid="zone-area-stub" />
  },
}))

type Overview = components['schemas']['Overview']
type PeriodBucket = components['schemas']['PeriodBucket']
type ZonePeriod = components['schemas']['ZonePeriod']

function week(period_start: string, runs: number, distance_m: number, moving_time_s: number): PeriodBucket {
  return { period_start, runs, distance_m, moving_time_s }
}

// An 18-week dense series with two weeks off: one buried in history (index 1,
// outside the last-16 window below) and one that is the *current* week
// (the last entry) - the real, live shape of 2026-08-31, where the newest
// week held no run at all. Distinguishing
// the two matters: it is the only way to tell "the full-history chart kept
// every zero" apart from "the 16-week window happened to include one."
const WEEKS: PeriodBucket[] = [
  week('2026-04-20', 3, 14100, 4600),
  week('2026-04-27', 0, 0, 0),
  week('2026-05-04', 3, 15230, 5000),
  week('2026-05-11', 4, 21000, 6200),
  week('2026-05-18', 3, 17800, 5300),
  week('2026-05-25', 3, 18000, 5400),
  week('2026-06-01', 4, 19000, 5800),
  week('2026-06-08', 3, 17500, 5100),
  week('2026-06-15', 4, 20500, 6000),
  week('2026-06-22', 3, 16800, 4950),
  week('2026-06-29', 4, 21200, 6300),
  week('2026-07-06', 3, 15900, 4700),
  week('2026-07-13', 4, 19800, 5900),
  week('2026-07-20', 3, 17200, 5050),
  week('2026-07-27', 4, 20100, 5950),
  week('2026-08-03', 3, 16500, 4850),
  week('2026-08-10', 4, 18700, 5500),
  week('2026-08-17', 0, 0, 0),
]

// The real device's six configured boundaries (see zoneBoundaries.test.ts).
// The zone series carry zones 0 to 5: the band above the last boundary is
// left out by the API, see `queries.zone_time_by_period`.
const BOUNDARIES = [104, 124, 145, 166, 186, 207]

function zonePeriod(period_start: string, seconds: number): ZonePeriod {
  return {
    period_start,
    runs: 1,
    runs_with_zone_time: 1,
    zones: [0, 1, 2, 3, 4, 5].map((zone_index) => ({ zone_index, seconds_s: seconds })),
  }
}

const ZONE_PERIODS = {
  weeks: [zonePeriod('2026-08-10', 60), zonePeriod('2026-08-17', 120)],
  months: [zonePeriod('2026-07-01', 600), zonePeriod('2026-08-01', 900)],
  years: [zonePeriod('2026-01-01', 6000)],
}

function overviewFixture(overrides: Partial<Overview> = {}): Overview {
  return {
    weeks: WEEKS,
    months: [],
    zone_periods: ZONE_PERIODS,
    zone_boundaries_bpm: BOUNDARIES,
    streak: { current_weeks: 8, longest_weeks: 26, longest_ended_week: '2025-11-17' },
    consistency: { weeks_considered: 52, weeks_with_a_run: 48 },
    last_four_weeks: {
      distance_m: 55300,
      change: { earlier_distance_m: 70000, change_m: -14700, change_ratio: -0.21 },
    },
    first_run_local_date: '2023-11-13',
    // Not `2026-08-17`, the current (zero-run) week's Monday: WEEKS says
    // that week held no run, so the last real run falls inside the
    // previous, non-zero week instead. Unused by Overview.tsx today, but
    // there is no reason for the fixture to contradict its own WEEKS array.
    last_run_local_date: '2026-08-14',
    last_activity_local_date: '2026-08-18',
    this_week_longest_run: null,
    ...overrides,
  }
}

function mockOverview(overview: Overview) {
  vi.mocked(api.GET).mockResolvedValue({
    data: overview,
    error: undefined,
    response: new Response(),
  } as Awaited<ReturnType<typeof api.GET>>)
}

/**
 * The Overview reads its grouping from the URL, so it renders inside a
 * router on a memory history. The route's validator passes the search
 * through, as `views/Territory.test.tsx`'s does: the view re-validates it
 * itself, which is what these tests then exercise.
 */
function renderOverview(initialPath = '/') {
  const rootRoute = createRootRoute()
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    validateSearch: (search: Record<string, unknown>) => search,
    component: Overview,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...utils, router }
}

beforeEach(() => {
  vi.mocked(api.GET).mockReset()
  volumeBarsCalls.length = 0
  weeklyDistanceCalls.length = 0
  zoneAreaCalls.length = 0
})

describe('Overview', () => {
  it('gives the recent chart only the last 16 weeks, and the chart under it every week with the zero ones marked', async () => {
    mockOverview(overviewFixture())
    renderOverview()
    await screen.findByText('This week')

    expect(statValue('Last 4 weeks')).toBe('55.3 km')
    expect(screen.getByRole('heading', { name: 'Last 16 weeks' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Since 2023, with the 9-week average' })).toBeInTheDocument()
    expect(weeklyDistanceCalls.at(-1)?.weeks).toEqual(WEEKS.slice(-16))
    // The week off at index 1 is outside this window, so this alone cannot
    // tell a full series from a filtered one - the strip's own does.
    expect(WEEKS.slice(-16).some((p) => p.period_start === '2026-04-27')).toBe(false)

    expect(volumeBarsCalls).toHaveLength(1)
    const [fullHistoryCall] = volumeBarsCalls
    if (fullHistoryCall === undefined) throw new Error('expected a VolumeBars render')
    expect(fullHistoryCall.periods).toEqual(WEEKS)
    // Both zero weeks - the one buried in history and the current one -
    // must still be present, not closed up into an unbroken-looking series.
    expect(fullHistoryCall.periods.filter((p) => p.runs === 0)).toHaveLength(2)
    expect(fullHistoryCall.markEmpty).toBe(true)
    // The hover readout names the period from this prop.
    expect(fullHistoryCall.bucket).toBe('week')
  })

  it.each([
    [16, 'Last 16 weeks'],
    [3, 'Last 3 weeks'],
  ])('draws a history of %i weeks once', async (count, heading) => {
    mockOverview(overviewFixture({ weeks: WEEKS.slice(-count) }))
    renderOverview()
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    expect(weeklyDistanceCalls.at(-1)?.weeks).toEqual(WEEKS.slice(-count))
    expect(volumeBarsCalls).toHaveLength(0)
  })

  describe('the full-history trend', () => {
    beforeEach(() => {
      // Only the clock is faked, so the query's own timers still run. A
      // Wednesday inside WEEKS' last week, which is therefore in progress.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 7, 19, 12))
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    async function trendProps(overrides: Partial<Overview> = {}) {
      mockOverview(overviewFixture(overrides))
      renderOverview()
      await screen.findByText('This week')
      return volumeBarsCalls[0]?.trend
    }

    it('draws a 9-week average on the full-history chart', async () => {
      const fullHistory = await trendProps()
      expect(fullHistory?.window).toBe(9)
    })

    it('ends before the week in progress', async () => {
      // The last activity is in the current week (index 17), so the line
      // ends on the week before it.
      const fullHistory = await trendProps()
      expect(fullHistory?.lastIndex).toBe(16)
    })

    it('ends at the week holding the last activity when the store stops earlier', async () => {
      // An export that ends on 2026-07-30 knows nothing of the two weeks
      // after it, so the line stops in the week of 27 July, index 14.
      const fullHistory = await trendProps({ last_activity_local_date: '2026-07-30' })
      expect(fullHistory?.lastIndex).toBe(14)
    })
  })

  describe('time in zone', () => {
    function lastZoneArea(): ZoneAreaProps {
      const props = zoneAreaCalls.at(-1)
      if (props === undefined) throw new Error('ZoneArea was not rendered')
      return props
    }

    it('draws the monthly series as shares by default, labelled with the boundaries configured today', async () => {
      mockOverview(overviewFixture())
      renderOverview()
      await screen.findByText('This week')

      const props = lastZoneArea()
      expect(props.grouping).toBe('month')
      expect(props.scale).toBe('share')
      expect(props.periods).toEqual(ZONE_PERIODS.months)
      expect(props.boundariesBpm).toEqual(BOUNDARIES)
      expect(screen.getByRole('radio', { name: 'Month' })).toBeChecked()
      expect(screen.getByRole('radio', { name: '%' })).toBeChecked()
      expect(screen.getByRole('heading', { name: 'Time in zone, share per month' })).toBeInTheDocument()
    })

    it("folds the note on today's zone boundaries behind the card's i", async () => {
      mockOverview(overviewFixture())
      renderOverview()
      expect(await screen.findByText(/^Every period is read on the zone boundaries configured today/)).not.toBeVisible()
    })

    it('switches between shares and time with the buttons, keeping the grouping, and the choice in the URL', async () => {
      mockOverview(overviewFixture())
      const { router } = renderOverview('/?zones=week')
      await screen.findByText('This week')

      fireEvent.click(screen.getByRole('radio', { name: 'Time' }))
      await waitFor(() => expect(lastZoneArea().scale).toBe('time'))
      expect(lastZoneArea().grouping).toBe('week')
      expect(router.state.location.search).toEqual({ zones: 'week', zoneScale: 'time' })
      expect(screen.getByRole('heading', { name: 'Time in zone per week' })).toBeInTheDocument()

      // Back to the default share writes nothing for the scale.
      fireEvent.click(screen.getByRole('radio', { name: '%' }))
      await waitFor(() => expect(lastZoneArea().scale).toBe('share'))
      expect(router.state.location.search).toEqual({ zones: 'week' })
    })

    it('switches to the weekly and yearly series with the buttons, and keeps the choice in the URL', async () => {
      mockOverview(overviewFixture())
      const { router } = renderOverview()
      await screen.findByText('This week')

      fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
      await waitFor(() => expect(lastZoneArea().grouping).toBe('week'))
      expect(lastZoneArea().periods).toEqual(ZONE_PERIODS.weeks)
      expect(router.state.location.search).toEqual({ zones: 'week' })

      fireEvent.click(screen.getByRole('radio', { name: 'Year' }))
      await waitFor(() => expect(lastZoneArea().grouping).toBe('year'))
      expect(lastZoneArea().periods).toEqual(ZONE_PERIODS.years)
      expect(router.state.location.search).toEqual({ zones: 'year' })

      // Back to the default writes nothing, so a bare `/` is the monthly view.
      fireEvent.click(screen.getByRole('radio', { name: 'Month' }))
      await waitFor(() => expect(lastZoneArea().grouping).toBe('month'))
      expect(router.state.location.search).toEqual({})
    })

    it('opens on the grouping the URL names', async () => {
      mockOverview(overviewFixture())
      renderOverview('/?zones=year')
      await screen.findByText('This week')
      expect(lastZoneArea().grouping).toBe('year')
    })

    it('falls back to months for an unknown grouping', async () => {
      mockOverview(overviewFixture())
      renderOverview('/?zones=fortnight')
      await screen.findByText('This week')
      expect(lastZoneArea().grouping).toBe('month')
    })

    it('draws no card where no run has zone time', async () => {
      mockOverview(overviewFixture({ zone_periods: { weeks: [], months: [], years: [] }, zone_boundaries_bpm: [] }))
      renderOverview()
      await screen.findByText('This week')
      expect(screen.queryByRole('heading', { name: /Time in zone/ })).toBeNull()
      expect(screen.queryByRole('radio')).toBeNull()
    })

    it('opens on the scale the URL names', async () => {
      mockOverview(overviewFixture())
      renderOverview('/?zoneScale=time')
      await screen.findByText('This week')
      expect(lastZoneArea().scale).toBe('time')
    })
  })

  it('names ingest rather than drawing an empty chart when the store has no activities', async () => {
    mockOverview(
      overviewFixture({
        weeks: [],
        zone_periods: { weeks: [], months: [], years: [] },
        zone_boundaries_bpm: [],
      }),
    )
    const { container } = renderOverview()
    await screen.findByText('No training data yet')

    expect(screen.getAllByText(/ingest/i).length).toBeGreaterThan(0)
    expect(container.querySelector('svg')).toBeNull()
    expect(volumeBarsCalls).toHaveLength(0)
    expect(zoneAreaCalls).toHaveLength(0)
  })

  it('shows the real failure message when the backend is unreachable', async () => {
    vi.mocked(api.GET).mockRejectedValue(new TypeError('fetch failed'))
    renderOverview()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('fetch failed')
  })
})
