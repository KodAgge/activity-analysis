import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bareTrendPoint, errorResult, jsonResult, trendsResult } from '../testFixtures'
import contract from './requestContract.json'
import { createSnapshotRouter } from './snapshotRouter'
import { SNAPSHOT_FORMAT } from './snapshotData'
import type { SnapshotData } from './snapshotData'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../api/client', () => ({ api: { GET: getMock } }))

const GOAL = contract.detail.goal_id

const SNAPSHOT: SnapshotData = {
  format: SNAPSHOT_FORMAT,
  goal_id: GOAL,
  generated_at: '2027-02-06T21:04:00+01:00',
  data_through: '2027-02-05',
  version: contract.version,
  responses: {},
}

function show(path: string, snapshot: SnapshotData = SNAPSHOT) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const router = createSnapshotRouter(snapshot, history)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

beforeEach(() => {
  getMock.mockReset()
  getMock.mockImplementation((path: string) => {
    if (path === '/api/plans') return Promise.resolve(jsonResult(contract.plans))
    if (path === '/api/plans/{goal_id}') return Promise.resolve(jsonResult(contract.detail))
    return Promise.resolve(errorResult('not answered in this test', 503))
  })
})

describe('the plan snapshot', () => {
  it('opens on the goal it holds, under the line saying when it was written', async () => {
    const router = show('/')
    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 24:10' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/plan/${GOAL}`)
    expect(screen.getByText('Snapshot written 6 February 2027, 21:04 · runs through 5 February 2027')).toBeInTheDocument()
  })

  it('leaves the runs out of the line when the store has none', async () => {
    show(`/plan/${GOAL}`, { ...SNAPSHOT, data_through: null })
    expect(await screen.findByText('Snapshot written 6 February 2027, 21:04')).toBeInTheDocument()
  })

  it('opens the goal it holds from /plan too, keeping a version it holds', async () => {
    const router = show('/plan?version=2')
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/plan/${GOAL}`)
    expect(router.state.location.search).toEqual({ version: 2 })
  })

  // The file embeds the requests of the version it opens on only, so a
  // version it holds nothing for must draw as the app draws a number no
  // version has: the default, with the fragment cleaned.
  it('drops a version it holds no requests for, keeping the rest, and shows the version it opens on', async () => {
    const router = show(`/plan/${GOAL}?version=1&tab=schedule`)
    expect(await screen.findByRole('navigation', { name: 'Plan pages' })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ tab: 'schedule' })
  })

  it('drops it from /plan too', async () => {
    const router = show('/plan?version=1')
    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 24:10' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/plan/${GOAL}`)
    expect(router.state.location.search).toEqual({})
  })

  it('drops a version no version has the same way', async () => {
    const router = show(`/plan/${GOAL}?version=9`)
    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 24:10' })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({})
  })

  it('draws no effort control and never asks for the efforts, which a file cannot write or carry', async () => {
    // A day after the runs, so in the app the page would list them to rate
    // and the done session's dialog would ask how its run felt.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 1, 12, 12))
    getMock.mockImplementation((path: string) => {
      if (path === '/api/plans') return Promise.resolve(jsonResult(contract.plans))
      if (path === '/api/plans/{goal_id}') return Promise.resolve(jsonResult(contract.detail))
      if (path === '/api/activities') {
        const items = contract.runs
        return Promise.resolve(jsonResult({ items, total: items.length, limit: 200, offset: 0 }))
      }
      if (path === '/api/efforts') return Promise.resolve(jsonResult({ items: [] }))
      return Promise.resolve(errorResult('not answered in this test', 503))
    })
    try {
      show(`/plan/${GOAL}?version=2&session=w1-easy`)
      const dialog = await screen.findByRole('dialog')
      expect(await within(dialog).findByText(/Done/)).toBeInTheDocument()
      expect(within(dialog).queryByRole('heading', { name: 'How it felt' })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'How the runs felt' })).toBeNull()
      expect(screen.queryByRole('group', { name: /^How hard/ })).toBeNull()
      expect(getMock).not.toHaveBeenCalledWith('/api/efforts')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says an activity is not in it, and links back to the plan', async () => {
    show('/activities/abc123')
    expect(await screen.findByRole('heading', { level: 1, name: 'Not in this snapshot' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Back to the plan' }))
    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 24:10' })).toBeInTheDocument()
  })

  it('says another goal is not in it', async () => {
    show('/plan/10k-2027-04-03')
    expect(await screen.findByRole('heading', { level: 1, name: 'Not in this snapshot' })).toBeInTheDocument()
    expect(getMock).not.toHaveBeenCalledWith('/api/plans/{goal_id}', expect.anything())
  })

  it('offers Summary, Progression and Schedule, and opens the tab of every goal on Summary', async () => {
    // A list naming a second goal, as a store with two would serve it.
    const other = { ...contract.plans.items[0], goal_id: '10k-2027-04-03', status: 'archived' }
    getMock.mockImplementation((path: string) => {
      if (path === '/api/plans') return Promise.resolve(jsonResult({ items: [...contract.plans.items, other] }))
      if (path === '/api/plans/{goal_id}') return Promise.resolve(jsonResult(contract.detail))
      return Promise.resolve(errorResult('not answered in this test', 503))
    })
    show(`/plan/${GOAL}?tab=plans`)
    const tabs = await screen.findByRole('navigation', { name: 'Plan pages' })
    expect(within(tabs).getAllByRole('link').map((a) => a.textContent)).toEqual(['Summary', 'Progression', 'Schedule'])
    expect(within(tabs).getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
    // The tab of every goal would ask for each goal's versions; the file holds one goal's.
    const goalsAsked = getMock.mock.calls
      .filter(([path]) => path === '/api/plans/{goal_id}')
      .map(([, init]) => (init as { params: { path: { goal_id: string } } }).params.path.goal_id)
    expect(new Set(goalsAsked)).toEqual(new Set([GOAL]))
  })

  it('draws the aerobic fitness chart on Progression from the trend the file holds', async () => {
    // The day after the newest run: a reading past today is not drawn.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 1, 4, 12))
    try {
      getMock.mockImplementation((path: string) => {
        if (path === '/api/plans') return Promise.resolve(jsonResult(contract.plans))
        if (path === '/api/plans/{goal_id}') return Promise.resolve(jsonResult(contract.detail))
        if (path === '/api/trends') {
          const items = ['2027-01-20', '2027-01-27', '2027-02-03'].map((date, i) =>
            bareTrendPoint(date, { hr_at_median_smoothed_bpm: 150 - i }),
          )
          return Promise.resolve(jsonResult(trendsResult(items)))
        }
        return Promise.resolve(errorResult('not answered in this test', 503))
      })
      const router = show(`/plan/${GOAL}?tab=progression`)
      expect(await screen.findByRole('img', { name: /^Aerobic fitness from .*150 bpm on 20 Jan to 148 bpm on 3 Feb/ })).toBeInTheDocument()
      expect(router.state.location.search).toEqual({ tab: 'progression' })
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Plan pages' })).getByRole('link', { name: 'Schedule' }))
      expect(await screen.findByRole('heading', { level: 2, name: 'Calendar' })).toBeInTheDocument()
      expect(router.state.location.search).toEqual({ tab: 'schedule' })
    } finally {
      vi.useRealTimers()
    }
  })
})
