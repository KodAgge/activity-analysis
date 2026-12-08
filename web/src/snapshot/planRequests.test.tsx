import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { localCalendarDay, calendarDayOfDate } from '../format'
import { errorResult, jsonResult } from '../testFixtures'
import contract from './requestContract.json'
import { createSnapshotRouter } from './snapshotRouter'
import { SNAPSHOT_FORMAT, requestKey } from './snapshotData'
import type { SnapshotData } from './snapshotData'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../api/client', () => ({ api: { GET: getMock } }))

interface GetOptions {
  params?: { path?: Record<string, string>; query?: Record<string, string | number | boolean | undefined> }
}

/**
 * The key `snapshot.py` stores a request under, from the path and the
 * parameters the view hands the client: path parameters substituted, query
 * values written as `String` writes them, which is what `openapi-fetch`
 * puts in the URL.
 */
function keyOf(path: string, options: GetOptions | undefined): string {
  const filled = path.replace(/\{(\w+)\}/g, (_, name: string) => options?.params?.path?.[name] ?? '')
  const url = new URL(filled, 'http://snapshot.test')
  for (const [name, value] of Object.entries(options?.params?.query ?? {})) {
    if (value !== undefined) url.searchParams.set(name, String(value))
  }
  return requestKey(url.href)
}

/**
 * `/api/activities` over `[from, to)` by local date and of the sport asked
 * for, from the contract's runs, as the server answers it: one page
 * holding them all.
 */
function runsAnswer(options: GetOptions | undefined) {
  const query = options?.params?.query ?? {}
  const from = calendarDayOfDate(String(query.from))
  const to = calendarDayOfDate(String(query.to))
  const sport = String(query.sport)
  const items = contract.runs.filter((r) => {
    const day = localCalendarDay(r.start_time_utc, r.utc_offset_s)
    return day >= from && day < to && (sport === 'all' || r.sport === sport)
  })
  return { items, total: items.length, limit: Number(query.limit), offset: Number(query.offset) }
}

/**
 * Whether every query the page drawn with `queryClient` has enabled has
 * answered: at least one, since the route mounts the view a few ticks
 * after `render` returns, and none fetching or not yet fetched. A query
 * the view keeps disabled has no active observer and so does not count.
 */
function answered(queryClient: QueryClient): boolean {
  const active = queryClient.getQueryCache().findAll({ type: 'active' })
  return active.length > 0 && queryClient.isFetching() === 0 && active.every((q) => q.state.status !== 'pending')
}

/**
 * Waits until the page drawn with `queryClient` has asked for everything it
 * will ask for. A query that answers enables the ones that depend on it
 * (the runs and the load wait for the plan's span, a done session's laps
 * for its run) only once React has rendered and run its effects, so each
 * answered reading is followed by an `act` that flushes the pending render
 * and effects, and is trusted only if it still holds after it.
 */
async function settle(queryClient: QueryClient): Promise<void> {
  for (;;) {
    await waitFor(() => {
      expect(answered(queryClient)).toBe(true)
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    if (answered(queryClient)) return
  }
}

/**
 * This test draws the whole Plan view once per version and once per
 * session of each, 23 pages, one at a time, each removed before the next.
 * Measured on 2026-12-06 on 16 cores: 3 to 4.5 s run alone, and 26 to 28 s
 * in each of eight copies run at once. Before, all 23 pages stayed in the
 * document until the last one's requests arrived, which took 8 to 17 s
 * alone and failed all eight of the same eight copies at 80 s, past this
 * timeout. 23 full renders on a starved worker still outlast the 20 s
 * default, so the test keeps three times the default.
 */
const EVERY_PAGE_TIMEOUT_MS = 60_000

/**
 * The contract the snapshot rests on: `requestContract.json`'s `requests`
 * are what `activity-analysis plan snapshot` asks the server for
 * (`tests/test_plan_snapshot.py` checks the Python side), and here the
 * Plan view, drawn on the same goal at each of its versions, asks for
 * exactly those. A change to which runs, load or history the view reads
 * fails here until `snapshot.py`'s `plan_requests` follows it.
 */
describe('the requests the Plan view makes', () => {
  it('are the ones the snapshot holds, over every version of the goal', { timeout: EVERY_PAGE_TIMEOUT_MS }, async () => {
    const asked = new Set<string>()
    getMock.mockImplementation((path: string, options?: GetOptions) => {
      asked.add(keyOf(path, options))
      if (path === '/api/plans') return Promise.resolve(jsonResult(contract.plans))
      if (path === '/api/plans/{goal_id}') return Promise.resolve(jsonResult(contract.detail))
      if (path === '/api/activities') return Promise.resolve(jsonResult(runsAnswer(options)))
      return Promise.resolve(errorResult('not answered in this test', 503))
    })
    const snapshot: SnapshotData = {
      format: SNAPSHOT_FORMAT,
      goal_id: contract.detail.goal_id,
      generated_at: '2027-02-06T12:00:00+01:00',
      data_through: '2027-02-05',
      responses: {},
    }
    // Every version as it opens, then with each of its sessions' details
    // open, since a done session's detail asks for its run's laps.
    const pages = contract.detail.versions.flatMap((version) => {
      const base = `/plan/${contract.detail.goal_id}?version=${String(version.number)}`
      const sessions = version.plan.weeks.flatMap((w) => w.sessions.map((s) => `${base}&session=${s.id}`))
      return [base, ...sessions]
    })
    for (const page of pages) {
      const history = createMemoryHistory({ initialEntries: [page] })
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={createSnapshotRouter(snapshot, history)} />
        </QueryClientProvider>,
      )
      await settle(queryClient)
      cleanup()
    }
    expect([...asked].sort()).toEqual([...contract.requests].sort())
  })
})
