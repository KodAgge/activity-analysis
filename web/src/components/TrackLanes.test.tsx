import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrackLanes as StoredLanes } from '../api/trackLanes'
import { WritesContext } from '../api/writes'
import { errorResult, jsonResult } from '../testFixtures'
import type { components } from '../api/schema'
import { activitySummaryFixture } from '../testFixtures'
import { LanePrompt, TrackLanes } from './TrackLanes'

type Records = components['schemas']['TrackLaneRecords']

const { getMock, putMock, deleteMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  putMock: vi.fn(),
  deleteMock: vi.fn(),
}))
vi.mock('../api/client', () => ({ api: { GET: getMock, PUT: putMock, DELETE: deleteMock } }))

const RUN = 'a1b2c3d4e5f60718'
const PATH = '/api/activities/{activity_id}/track-lanes'

const NONE: StoredLanes = { lanes: null, state: 'none', effect: null, official_distance_m: null, reason: null }

function stored(overrides: Partial<StoredLanes> = {}): StoredLanes {
  return {
    lanes: { rep_lane: 1, rest_lane: 7.5, recorded_at: '2026-12-22T18:00:00Z' },
    state: 'pending',
    effect: {
      on_track_recorded_m: 6000,
      on_track_corrected_m: 5800,
      run_recorded_m: 9000,
      run_corrected_m: 8800,
      rep_warning: null,
    },
    official_distance_m: null,
    reason: null,
    ...overrides,
  }
}

const NO_RECORDS: Records = { held: [], may_set: [] }

function answerWith(answer: StoredLanes, records: Records = NO_RECORDS) {
  getMock.mockImplementation((path: string) =>
    Promise.resolve(jsonResult(path.endsWith('/records') ? records : answer)),
  )
}

function draw(answer: StoredLanes, records: Records = NO_RECORDS) {
  answerWith(answer, records)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  render(
    <QueryClientProvider client={client}>
      <TrackLanes activityId={RUN} />
    </QueryClientProvider>,
  )
}

/** Presses a button once the form allows it: Save waits for what it would do to the records. */
async function press(name: string) {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name }))
}

const reps = () => screen.findByLabelText<HTMLSelectElement>('Reps')
const rest = () => screen.getByLabelText<HTMLSelectElement>('Rest')

beforeEach(() => {
  getMock.mockReset()
  putMock.mockReset()
  deleteMock.mockReset()
})

describe('TrackLanes', () => {
  it('offers lanes 1 to 8 in halves, no rep lane chosen and the rest at 7.5', async () => {
    draw(NONE)
    const select = await reps()
    expect(select.value).toBe('')
    expect(rest().value).toBe('7.5')
    const lanes = within(rest())
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(lanes).toHaveLength(15)
    expect([lanes[0], lanes[1], lanes.at(-1)]).toEqual(['Lane 1', 'Lane 1.5', 'Lane 8'])
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('saves the lanes and says plainly that a recompute is still to come', async () => {
    draw(NONE)
    putMock.mockResolvedValue(jsonResult(stored()))
    fireEvent.change(await reps(), { target: { value: '1' } })
    await press('Save')

    expect(await screen.findByText(/^Saved, but not in this page's numbers yet\./)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('activity-analysis recompute, then reload this page')
    expect(screen.getByRole('status')).toHaveTextContent('The whole run: 9.00 km by the watch, 8.80 km corrected.')
    expect(putMock).toHaveBeenCalledWith(PATH, {
      params: { path: { activity_id: RUN } },
      body: { rep_lane: 1, rest_lane: 7.5 },
    })
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled()
  })

  it('says nothing is pending once the numbers are the lanes', async () => {
    draw(stored({ state: 'applied' }))
    expect((await reps()).value).toBe('1')
    expect(screen.getByRole('status')).toHaveTextContent('On the track: 6.00 km by the watch, 5.80 km along these lanes.')
    expect(screen.getByRole('status')).not.toHaveTextContent('recompute')
  })

  it('offers Save instead of Remove while another lane is chosen', async () => {
    draw(stored({ state: 'applied' }))
    await reps()
    fireEvent.change(rest(), { target: { value: '8' } })
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled())
    fireEvent.change(rest(), { target: { value: '7.5' } })
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled()
  })

  it('removes the lanes, and says the page still shows the corrected numbers', async () => {
    draw(stored({ state: 'applied' }))
    await reps()
    deleteMock.mockResolvedValue(jsonResult(undefined))
    answerWith({ ...NONE, state: 'pending' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/^Removed, but this page still shows the corrected numbers/)).toBeInTheDocument()
    expect((await reps()).value).toBe('')
  })

  it('shows a warning about an unlikely rep lane', async () => {
    const effect = { ...stored().effect!, rep_warning: 'Lane 8 makes the reps 12.0% longer. Check the lane.' }
    draw(stored({ effect }))
    expect(await screen.findByText(/Check the lane/)).toBeInTheDocument()
  })

  it('says an official distance wins', async () => {
    draw(stored({ state: 'overridden', official_distance_m: 5000 }))
    await reps()
    expect(screen.getByRole('status')).toHaveTextContent('official distance of 5.00 km, which wins over any lane')
    expect(screen.getByRole('status')).not.toHaveTextContent('by the watch')
  })

  it('says why no lane can be used, and offers none', async () => {
    draw({ ...NONE, reason: 'the trace does not follow the track' })
    expect(await reps()).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('No lane can be used on this run: the trace does not')
  })

  it('says stored lanes that cannot be used are not on their way, and still removes them', async () => {
    draw(stored({ state: 'not_applied', effect: null, reason: 'the trace does not follow the track' }))
    await reps()
    expect(screen.getByRole('status')).toHaveTextContent('These lanes cannot be used')
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled()
  })

  it("keeps the choice and shows the server's reason when a save is refused", async () => {
    draw(NONE)
    putMock.mockResolvedValue(errorResult('a lane changes it by at most 15%', 422))
    fireEvent.change(await reps(), { target: { value: '8' } })
    await press('Save')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save the lanes: a lane changes it by at most 15%',
    )
    expect((await reps()).value).toBe('8')
  })

  it('neither draws nor asks where the page cannot write', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WritesContext value={false}>
          <TrackLanes activityId={RUN} />
        </WritesContext>
      </QueryClientProvider>,
    )
    expect(screen.queryByLabelText('Reps')).toBeNull()
    expect(getMock).not.toHaveBeenCalled()
  })
})

describe('the warning before a record changes', () => {
  it('names the records the run holds, before Save can be pressed', async () => {
    draw(NONE, { held: ['1k', '1mi', '5k'], may_set: ['400m'] })
    const select = await reps()
    expect(screen.queryByText(/holds your record/)).toBeNull()
    fireEvent.change(select, { target: { value: '1' } })
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(await screen.findByText(/^This run holds your record at 1 km, 1 mile and 5 km\. Saving these lanes changes/)).toBeInTheDocument()
    expect(screen.getByText('With these lanes this run may also set your record at 400 m.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(putMock).not.toHaveBeenCalled()
    expect(getMock).toHaveBeenLastCalledWith(`${PATH}/records`, {
      params: { path: { activity_id: RUN }, query: { rep_lane: 1, rest_lane: 7.5 } },
    })
  })

  it('says nothing when no record is touched', async () => {
    draw(NONE)
    fireEvent.change(await reps(), { target: { value: '2' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled())
    expect(screen.queryByText(/record/)).toBeNull()
  })

  it('warns beside Remove, about removing', async () => {
    draw(stored({ state: 'applied' }), { held: ['5k'], may_set: [] })
    expect(await screen.findByText(/^This run holds your record at 5 km\. Removing the lanes changes/)).toBeInTheDocument()
    expect(getMock).toHaveBeenLastCalledWith(`${PATH}/records`, { params: { path: { activity_id: RUN }, query: {} } })
  })

  it('still lets a lane be saved, saying so, when the records cannot be checked', async () => {
    draw(NONE)
    const select = await reps()
    getMock.mockResolvedValue(errorResult('no store', 503))
    fireEvent.change(select, { target: { value: '1' } })
    expect(await screen.findByText('Could not check whether these lanes change a record.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })
})

describe('LanePrompt', () => {
  const onTrack = activitySummaryFixture({ activity_id: RUN, surface: 'track', recorded_distance_m: null })

  function ask(answer: StoredLanes, run = onTrack, writes = true) {
    answerWith(answer)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    render(
      <QueryClientProvider client={client}>
        <WritesContext value={writes}>
          <LanePrompt run={run} when="Tuesday 22 December" />
        </WritesContext>
      </QueryClientProvider>,
    )
    return client
  }
  const prompt = () => screen.queryByRole('group', { name: 'Average lane Tuesday 22 December' })

  it('asks for the lane, and stays to say it was saved', async () => {
    ask(NONE)
    putMock.mockResolvedValue(jsonResult(stored()))
    fireEvent.change(await reps(), { target: { value: '1' } })
    await press('Save')
    expect(await screen.findByText(/^Saved, but not in this page's numbers yet/)).toBeInTheDocument()
    expect(prompt()).not.toBeNull()
  })

  it.each([
    ['a lane is saved already', stored()],
    ['an official distance wins', { ...NONE, state: 'overridden' as const, official_distance_m: 5000 }],
    ['no lane can be used', { ...NONE, reason: 'the trace does not follow the track' }],
    ['the lanes were just removed', { ...NONE, state: 'pending' as const }],
  ])('asks nothing when %s', async (_, answer) => {
    const client = ask(answer)
    await waitFor(() => expect(getMock).toHaveBeenCalled())
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(prompt()).toBeNull()
  })

  it.each([
    ['a road run', activitySummaryFixture({ surface: 'road' }), true],
    ['a corrected track run', activitySummaryFixture({ surface: 'track', recorded_distance_m: 5100 }), true],
    ['a page that cannot write', onTrack, false],
  ])('does not even look for %s', (_, run, writes) => {
    ask(NONE, run, writes)
    expect(prompt()).toBeNull()
    expect(getMock).not.toHaveBeenCalled()
  })
})
