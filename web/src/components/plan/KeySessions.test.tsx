import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate } from '../../format'
import { activitySummaryFixture, errorResult, jsonResult, lapFixture } from '../../testFixtures'
import { KeySessions } from './KeySessions'
import type { KeySessionsProps } from './KeySessions'
import type { ActivitySummary, SessionState } from './planMath'
import { explanationOf } from '../../testAbout'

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

function plan(sessions: S['Session'][], checkpoints: S['Checkpoint'][] = []): S['PlanVersion'] {
  return {
    goal: { distance_m: 5000, target_time_s: 1200, race_date: '2027-02-21' },
    weeks: [{ start_date: '2027-02-01', phase: 'build', focus: '', detailed: true, sessions }],
    changes: [],
    outcomes: [],
    checkpoints,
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

const TRIAL = {
  id: 'tt',
  date: '2027-02-05',
  kind: 'time_trial',
  title: '3 km time trial',
  description: '',
  steps: [{ role: 'work', repeat: 1, distance_m: 3000 }],
} as unknown as S['Session']

function renderCard(props: Partial<KeySessionsProps> & Pick<KeySessionsProps, 'version'>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onOpenSession = vi.fn()
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <KeySessions
        states={new Map()}
        runs={[]}
        runsStatus="known"
        result={null}
        goalPaceS={240}
        todayDay={calendarDayOfDate('2027-02-08')}
        onOpenSession={onOpenSession}
        {...props}
      />
    </QueryClientProvider>,
  )
  return { onOpenSession, unmount }
}

/** Each row's cells: the title with its detail line, the pace, the target and what was run. */
function rows(): (string | null)[][] {
  return screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => Array.from(r.children).map((c) => c.textContent))
}

const RAN: SessionState = { state: 'ran', runs: [run('r')] }

beforeEach(() => {
  getMock.mockReset()
})

describe('KeySessions', () => {
  it("lists each session's pace, target and what was run, with a dash for none, and opens it", async () => {
    getMock.mockResolvedValue(jsonResult({ activity_id: 'r', laps: ONE_IN_ONE_SLOW }))
    const { onOpenSession } = renderCard({
      version: plan([intervals('int', '2027-02-02'), TRIAL], [{ session_id: 'tt', description: '', target_time_s: 690, result_time_s: 702 }]),
      states: new Map([['int', RAN], ['tt', { state: 'ran', runs: [run('t')] }]]),
      runs: [run('r'), run('t')],
    })

    expect(screen.getByRole('heading', { name: 'Key sessions' }).closest('section')).toHaveTextContent('Target pace 4:00/km')
    expect(await screen.findByText(/1 of 2/)).toBeInTheDocument()
    expect(rows()).toEqual([
      ['2 × 1 km2 Feb, ✓ done', '4:00-4:10 ', '–', '1 of 2 reps in range'],
      ['3 km time trial5 Feb, ✓ done, 12 s outside target', '–', '11:30', '11:42'],
      ['Race, 5 km21 Feb, in 13 days', '–', '20:00', '–'],
    ])
    fireEvent.click(screen.getByRole('button', { name: '2 × 1 km' }))
    expect(onOpenSession).toHaveBeenCalledWith('int')
  })

  it('says behind its i what Ran holds and how a run checkpoint gets its time, only where the plan has them', () => {
    const { unmount } = renderCard({
      version: plan([intervals('int', '2027-02-06'), TRIAL], [{ session_id: 'tt', description: '', target_time_s: 690 }]),
      states: new Map([['tt', RAN]]),
    })
    expect(rows()[0]?.[0]).toBe('3 km time trial5 Feb, ✓ done, run, no time')
    const about = () => explanationOf('What this measures')
    expect(about()).toHaveTextContent("After a threshold or interval session, Ran shows how many reps were in range, each judged against its own step's range.")
    expect(about()).toHaveTextContent('Until then the row says run, no time; revising the plan with /training-plan records it.')
    unmount()

    renderCard({ version: plan([]) })
    expect(about()).toHaveTextContent(/^The race's time is the result Claude records when the plan closes\.$/)
  })

  it.each([
    ['its laps are on their way', () => new Promise(() => {}), 'known', 'loading its laps'],
    ['its laps failed', () => Promise.resolve(errorResult('boom', 500)), 'known', 'its laps could not be loaded'],
    [
      'its laps do not fit the reps',
      () => Promise.resolve(jsonResult({ activity_id: 'r', laps: [lap(0, 5000, 1500)] })),
      'known',
      'reps not judged',
    ],
    ['the runs are on their way', () => new Promise(() => {}), 'loading', 'loading its run'],
    ['the runs failed', () => new Promise(() => {}), 'failed', 'its run could not be loaded'],
  ] as const)('says in the row when %s, for a session run in part too', async (_, laps, runsStatus, words) => {
    getMock.mockImplementation(laps)
    const known = runsStatus === 'known'
    renderCard({
      version: plan([intervals('int', '2027-02-02'), intervals('part', '2027-02-04')]),
      states: new Map<string, SessionState>([
        ...(known ? [['int', RAN] as const] : []),
        ['part', { state: 'judged', outcome: { session_id: 'part', verdict: 'partial', activity_ids: ['r'], note: '' } }],
      ]),
      runs: known ? [run('r')] : [],
      runsStatus,
    })
    await waitFor(() => expect(screen.getAllByText(words)).toHaveLength(2))
    expect(rows()[1]?.[0]).toBe(`2 × 1 km4 Feb, ½ partial, ${words}`)
    expect(rows().slice(0, 2).map((r) => r[3])).toEqual(['–', '–'])
  })

  it('prints each range the steps ask for once, in step order, and never one between them', () => {
    const mixed = intervals('mixed', '2027-02-06')
    const work = (low_mps: number, high_mps: number) =>
      ({ role: 'work', repeat: 1, distance_m: 1000, speed: { low_mps, high_mps } }) as S['Step']
    // 4:30-4:46/km, then the first step's 4:00-4:10/km again.
    mixed.steps.push(work(3.4965, 3.7037), work(4.0, 4.1667))
    renderCard({ version: plan([mixed]) })
    const pace = screen.getAllByRole('row')[1]?.children[1]
    expect(Array.from(pace?.children ?? []).map((c) => c.textContent.trim())).toEqual(['4:00-4:10', '4:30-4:46'])
  })

  it("marks a judged session with the calendar's glyph, and keeps the margin of one run in part", () => {
    const judged = (verdict: S['Outcome']['verdict']): SessionState => ({
      state: 'judged',
      outcome: { session_id: 'tt', verdict, activity_ids: [], note: '' },
    })
    const detail = (verdict: S['Outcome']['verdict'], result_time_s: number | null) => {
      const { unmount } = renderCard({
        version: plan([TRIAL], [{ session_id: 'tt', description: '', target_time_s: 690, result_time_s }]),
        states: new Map([['tt', judged(verdict)]]),
      })
      const text = rows()[0]?.[0]
      unmount()
      return text
    }
    expect(detail('partial', 702)).toBe('3 km time trial5 Feb, ½ partial, 12 s outside target')
    expect(detail('partial', null)).toBe('3 km time trial5 Feb, ½ partial')
    expect(detail('replaced', 702)).toBe('3 km time trial5 Feb, ⇄ replaced, 12 s outside target')
    renderCard({ version: plan([TRIAL]), states: new Map([['tt', judged('missed')]]) })
    expect(screen.getByText('✗')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('missed')).toBeVisible()
  })

  it('says a race run without a recorded result has no time, once it is written out as a session', () => {
    const race = { ...TRIAL, id: 'race-day', kind: 'race', title: 'Race day' } as S['Session']
    const version = plan([race])
    renderCard({
      version: { ...version, goal: { ...version.goal, race_date: race.date } },
      states: new Map([['race-day', RAN]]),
    })
    expect(rows()).toEqual([['Race day5 Feb, ✓ done, run, no time', '–', '20:00', '–']])
  })

  it('says of a session without a time whether it is today, missed or not yet run', () => {
    renderCard({
      version: plan([intervals('m', '2027-02-02'), intervals('d', '2027-02-04'), intervals('t', '2027-02-05'), intervals('n', '2027-02-06')]),
      states: new Map([['m', { state: 'missed' }]]),
      todayDay: calendarDayOfDate('2027-02-05'),
    })
    expect(rows().map((r) => r[0])).toEqual([
      '2 × 1 km2 Feb, ✗ missed',
      '2 × 1 km4 Feb, no run yet',
      '2 × 1 km5 Feb, today',
      '2 × 1 km6 Feb, in 1 day',
      'Race, 5 km21 Feb, in 16 days',
    ])
  })
})
