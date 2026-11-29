import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { errorResult, jsonResult } from '../testFixtures'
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

  it('opens the goal it holds from /plan too, keeping the version asked for', async () => {
    const router = show('/plan?version=1')
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/plan/${GOAL}`)
    expect(router.state.location.search).toEqual({ version: 1 })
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
})
