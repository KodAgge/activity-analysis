import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../../api/schema'
import { activitySummaryFixture, errorResult, jsonResult, lapFixture } from '../../testFixtures'
import { PlanQuality } from './PlanQuality'
import type { PlanQualityProps } from './PlanQuality'
import type { ActivitySummary, SessionState } from './planMath'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../../api/client', () => ({ api: { GET: getMock } }))

type S = components['schemas']

/** Two 1 km reps at 4:00-4:10/km with a 400 m recovery between, after a 2 km warm-up. */
function intervals(id: string, date: string, title = '2 × 1 km'): S['Session'] {
  return {
    id,
    date,
    kind: 'intervals',
    title,
    description: '',
    steps: [
      { role: 'warmup', repeat: 1, distance_m: 2000 },
      { role: 'work', repeat: 2, distance_m: 1000, speed: { low_mps: 4.0, high_mps: 4.1667 } },
      { role: 'recovery', repeat: 1, distance_m: 400 },
    ],
  } as S['Session']
}

function plan(sessions: S['Session'][]): S['PlanVersion'] {
  return {
    goal: { distance_m: 5000, target_time_s: 1200, race_date: '2027-02-21' },
    weeks: [{ start_date: '2027-02-01', phase: 'build', focus: '', detailed: true, sessions }],
    changes: [],
    outcomes: [],
    checkpoints: [],
    provenance: { number: 1, revises: null, created_at: '2027-01-24T10:00:00Z', data_through: '2027-01-23', snapshot: [] },
  } as unknown as S['PlanVersion']
}

function run(id: string): ActivitySummary {
  return activitySummaryFixture({ activity_id: id })
}

function lap(index: number, distance: number, seconds: number) {
  return lapFixture({ lap_index: index, distance_m: distance, elapsed_time_s: seconds })
}

/** A rep at 4:05/km, in range, and one of 1.03 km at 4:12/km, slow by 2 s/km. */
const ONE_IN_ONE_SLOW = [lap(0, 2000, 720), lap(1, 1000, 245), lap(2, 400, 150), lap(3, 1030, 260)]

function renderCard(props: Partial<PlanQualityProps> & Pick<PlanQualityProps, 'version'>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onOpenSession = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <PlanQuality states={new Map()} runs={[]} runsNote={null} onOpenSession={onOpenSession} {...props} />
    </QueryClientProvider>,
  )
  return { onOpenSession }
}

beforeEach(() => {
  getMock.mockReset()
})

describe('PlanQuality', () => {
  it("counts a week's reps in range, with each rep's pace as a chip against its range", async () => {
    getMock.mockResolvedValue(jsonResult({ activity_id: 'r', laps: ONE_IN_ONE_SLOW }))
    const { onOpenSession } = renderCard({
      version: plan([intervals('int', '2027-02-02')]),
      states: new Map<string, SessionState>([['int', { state: 'ran', runs: [run('r')] }]]),
      runs: [run('r')],
    })

    const card = screen.getByRole('heading', { name: 'Quality reps' }).closest('section')
    if (card === null) throw new Error('expected the card')
    expect(await within(card).findAllByText('1 of 2 reps in range')).toHaveLength(2)
    const week = card.querySelector('[data-week="1"]')
    if (week === null) throw new Error('expected the week row')
    expect(week).toHaveTextContent('Week 1')
    expect(week).toHaveTextContent('Build')
    expect(within(card).getByText('4:00-4:10/km')).toBeInTheDocument()
    const chips = within(card).getByRole('list', { name: 'Reps against 4:00-4:10/km' })
    const reps = within(chips).getAllByRole('listitem')
    expect(reps.map((r) => r.getAttribute('data-verdict'))).toEqual(['in', 'slow'])
    expect(reps[0]).toHaveTextContent('Rep 1: 4:05/km, in range')
    expect(reps[1]).toHaveTextContent('Rep 2: 4:12/km, slow by 2 s/km')
    expect(getMock).toHaveBeenCalledWith('/api/activities/{activity_id}/laps', { params: { path: { activity_id: 'r' } } })

    fireEvent.click(within(card).getByRole('button', { name: /2 × 1 km/ }))
    expect(onOpenSession).toHaveBeenCalledWith('int', 'quality')
  })

  it('says why a session was not judged and keeps it out of the count', async () => {
    getMock.mockImplementation((_path: string, { params }: { params: { path: { activity_id: string } } }) =>
      Promise.resolve(
        params.path.activity_id === 'good'
          ? jsonResult({ activity_id: 'good', laps: ONE_IN_ONE_SLOW })
          : jsonResult({ activity_id: 'auto', laps: [lap(0, 5000, 1500)] }),
      ),
    )
    renderCard({
      version: plan([intervals('a', '2027-02-02', 'First'), intervals('b', '2027-02-04', 'Second')]),
      states: new Map<string, SessionState>([
        ['a', { state: 'ran', runs: [run('good')] }],
        ['b', { state: 'ran', runs: [run('auto')] }],
      ]),
      runs: [run('good'), run('auto')],
    })

    expect(await screen.findByText('Not judged: its laps do not line up with the planned reps.')).toBeInTheDocument()
    expect(screen.getByText('1 session not judged')).toBeInTheDocument()
    expect(screen.getAllByText('1 of 2 reps in range').length).toBeGreaterThan(0)
  })

  it("says a week is not judged when none of its sessions could be, and when the laps failed", async () => {
    getMock.mockResolvedValue(errorResult('boom', 500))
    renderCard({
      version: plan([intervals('int', '2027-02-02')]),
      states: new Map<string, SessionState>([['int', { state: 'ran', runs: [run('r')] }]]),
      runs: [run('r')],
    })

    expect(await screen.findByText("Not judged: the run's laps could not be loaded.")).toBeInTheDocument()
    expect(screen.getByText('Not judged')).toBeInTheDocument()
    expect(screen.queryByText(/reps? in range/)).not.toBeInTheDocument()
  })

  it('says so while the laps are loading', () => {
    getMock.mockReturnValue(new Promise(() => {}))
    renderCard({
      version: plan([intervals('int', '2027-02-02')]),
      states: new Map<string, SessionState>([['int', { state: 'ran', runs: [run('r')] }]]),
      runs: [run('r')],
    })

    expect(screen.getByText("Loading the run's laps.")).toBeInTheDocument()
    expect(screen.getByText('Loading')).toBeInTheDocument()
  })

  it('says no quality session has been run yet, and passes on why the runs are not known', () => {
    renderCard({ version: plan([intervals('int', '2027-02-10')]) })
    expect(screen.getByText('No interval, tempo or threshold session has been run yet.')).toBeInTheDocument()
  })

  it('passes on why the runs are not known', () => {
    renderCard({ version: plan([intervals('int', '2027-02-10')]), runsNote: 'Loading the runs done on these days.' })
    expect(screen.getByText('Loading the runs done on these days.')).toBeInTheDocument()
  })

  it('is left off a plan with no quality session', () => {
    renderCard({
      version: plan([{ id: 'e', date: '2027-02-02', kind: 'easy', title: 'Easy', description: '', steps: [] } as S['Session']]),
    })
    expect(screen.queryByRole('heading', { name: 'Quality reps' })).not.toBeInTheDocument()
    expect(getMock).not.toHaveBeenCalled()
  })
})
