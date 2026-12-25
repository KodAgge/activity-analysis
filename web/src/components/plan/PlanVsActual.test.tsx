import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../../api/schema'
import { activitySummaryFixture, errorResult, jsonResult, lapFixture } from '../../testFixtures'
import { PlanVsActual } from './PlanVsActual'
import type { RunLoad } from './planLoadMath'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../../api/client', () => ({ api: { GET: getMock } }))

type Session = components['schemas']['Session']

/** Two 1 km reps at 4:00-4:10/km with a 400 m recovery between, after a 2 km warm-up: 4.4 km by its steps. */
const SESSION = {
  id: 'reps',
  date: '2027-02-02',
  kind: 'intervals',
  title: '2 × 1 km',
  description: '',
  planned_duration_s: 1800,
  steps: [
    { role: 'warmup', repeat: 1, distance_m: 2000, heart_rate: { low_bpm: null, high_bpm: 160 } },
    {
      role: 'work',
      repeat: 2,
      distance_m: 1000,
      speed: { low_mps: 4.0, high_mps: 4.1667 },
      heart_rate: { low_bpm: 170, high_bpm: 185 },
    },
    { role: 'recovery', repeat: 1, distance_m: 400 },
  ],
} as unknown as Session

const RUN = activitySummaryFixture({ activity_id: 'run', distance_m: 3800, session_time_s: 1500, avg_hr_bpm: 150 })

function lap(index: number, distance: number, seconds: number, maxHr: number) {
  return lapFixture({ lap_index: index, distance_m: distance, elapsed_time_s: seconds, max_hr_bpm: maxHr })
}

function renderCard(runs = [RUN], runLoads: RunLoad[] = [], session = SESSION) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <PlanVsActual session={session} runs={runs} runLoads={runLoads} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  getMock.mockReset()
})

describe('PlanVsActual', () => {
  it("states the session against its plan, and each lined-up step with its verdicts", async () => {
    getMock.mockResolvedValue(
      jsonResult({
        activity_id: 'run',
        // 1 km at 4:05 and 1.03 km in 4:20 (4:12/km): in range, then slow by 2 s/km.
        laps: [lap(0, 2000, 720, 158), lap(1, 1000, 245, 178), lap(2, 400, 150, 170), lap(3, 1030, 260, 188)],
      }),
    )
    renderCard()

    expect(await screen.findByText('Reps: 1 of 2 on pace, 1 slow by 2 s/km')).toBeInTheDocument()
    expect(screen.getByText('Heart rate in range in 1 of 2 reps.')).toBeInTheDocument()
    expect(screen.getByText('planned 4.4 km · -0.6 km')).toBeInTheDocument()
    expect(screen.getByText('planned 30:00 · -5:00')).toBeInTheDocument()
    expect(getMock).toHaveBeenCalledWith('/api/activities/{activity_id}/laps', {
      params: { path: { activity_id: 'run' } },
    })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getByRole('rowheader').querySelector('span')?.textContent)).toEqual([
      'Warm-up',
      'Rep 1',
      'Recovery',
      'Rep 2',
    ])
    expect(rows[0]).toHaveTextContent('Under 160')
    expect(rows[1]).toHaveTextContent('In range')
    // The measured length beside the planned one.
    expect(rows[3]).toHaveTextContent('1.03 km of 1 km')
    expect(rows[3]).toHaveTextContent('Slow by 2 s/km')
    expect(rows[3]).toHaveTextContent('Above 185')
  })

  it("states the run's TRIMP beside its figures once its load is known, and nothing before", () => {
    getMock.mockResolvedValue(jsonResult({ activity_id: 'run', laps: [] }))
    const load: RunLoad = {
      activity_id: 'run',
      local_date: '2026-08-25',
      lthr_bpm: 170,
      sport: 'running',
      trimp: 61.4,
      trimp_estimated: 0,
      hr_left_out_s: null,
      rest_bpm: 50,
      max_bpm: 200,
      rest_from_setting: false,
      max_from_setting: false,
      zone_seconds: [],
      hr_bpm: [],
      hr_seconds: [],
    }
    const { unmount } = renderCard([RUN], [load])
    expect(screen.getByText('Load').nextSibling).toHaveTextContent('61 TRIMP')
    expect(screen.queryByText(/The watch read heart rate too low/)).toBeNull()
    unmount()
    const wrongStart = renderCard([RUN], [{ ...load, trimp_estimated: 12.3, hr_left_out_s: 750 }])
    expect(screen.getByText('Load').parentElement).toHaveTextContent('20% estimated')
    expect(screen.getByText(/too low for the first 12:30, so heart rate and zones leave/)).toBeInTheDocument()
    wrongStart.unmount()
    renderCard([RUN], [])
    expect(screen.queryByText('Load')).toBeNull()
  })

  it('compares several runs on the day as a whole, and asks for no laps', () => {
    renderCard([RUN, { ...RUN, activity_id: 'other' }])
    expect(screen.getByText(/^2 runs on this day: they are compared as a whole/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(getMock).not.toHaveBeenCalledWith('/api/activities/{activity_id}/laps', expect.anything())
  })

  it('says no lap was pressed when a step change falls between auto-laps', async () => {
    // 12.5 km then 3.5 km, run without a press: 16 auto-laps and a tail.
    const long = {
      ...SESSION,
      kind: 'long',
      steps: [
        { role: 'work', repeat: 1, distance_m: 12500 },
        { role: 'work', repeat: 1, distance_m: 3500 },
      ],
    } as unknown as Session
    const laps = Array.from({ length: 16 }, (_, i) => lap(i, 1000, 360, 160))
    laps.push(lapFixture({ lap_index: 16, trigger: 'session_end', distance_m: 44, elapsed_time_s: 15 }))
    getMock.mockResolvedValue(jsonResult({ activity_id: 'run', laps }))
    renderCard([RUN], [], long)
    expect(
      await screen.findByText(
        "No lap was pressed between the planned steps, so this run's 17 laps cannot be lined up with them and it is compared as a whole.",
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('says the run is compared whole when its laps cannot be loaded', async () => {
    getMock.mockResolvedValue(errorResult('the store is unreadable', 503))
    renderCard()
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Could not load the run's laps, so it is compared as a whole/)
    expect(screen.queryByRole('table')).toBeNull()
  })
})
