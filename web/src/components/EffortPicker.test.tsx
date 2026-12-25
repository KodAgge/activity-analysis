import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunEffort } from '../api/efforts'
import { errorResult, jsonResult } from '../testFixtures'
import { EffortPicker } from './EffortPicker'

const { getMock, putMock, deleteMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  putMock: vi.fn(),
  deleteMock: vi.fn(),
}))
vi.mock('../api/client', () => ({ api: { GET: getMock, PUT: putMock, DELETE: deleteMock } }))

const RUN = 'a1b2c3d4e5f60718'

function effort(rpe: number, note: string | null = null): RunEffort {
  return { activity_id: RUN, rpe, note, recorded_at: '2026-12-13T18:00:00Z' }
}

/** Draws the control over a client whose efforts query already holds `stored`. */
function draw(stored: RunEffort | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['/api/efforts'], { items: stored === null ? [] : [stored] })
  const view = render(
    <QueryClientProvider client={client}>
      <EffortPicker activityId={RUN} effort={stored} label="How hard the run felt" />
    </QueryClientProvider>,
  )
  return { client, view }
}

function value(n: number): HTMLElement {
  return within(screen.getByRole('group', { name: 'How hard the run felt' })).getByRole('button', {
    name: String(n),
  })
}

beforeEach(() => {
  getMock.mockReset()
  putMock.mockReset()
  deleteMock.mockReset()
  getMock.mockResolvedValue(jsonResult({ items: [] }))
})

describe('EffortPicker', () => {
  it('offers ten values under the scale ends, the logged one pressed', () => {
    draw(effort(7))
    const group = screen.getByRole('group', { name: 'How hard the run felt' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
    expect(buttons.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)).toEqual(['7'])
    expect(screen.getByText('Very easy')).toBeInTheDocument()
    expect(screen.getByText('Maximal')).toBeInTheDocument()
  })

  it('presses nothing and offers no Remove for a run without an effort', () => {
    draw(null)
    expect(screen.queryByRole('button', { pressed: true })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('stores a value with one tap, with the note as typed, and invalidates the efforts', async () => {
    let answer: (value: unknown) => void = () => {}
    putMock.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { client } = draw(null)
    fireEvent.change(screen.getByRole('textbox', { name: 'How hard the run felt: note' }), {
      target: { value: 'heavy legs' },
    })
    fireEvent.click(value(6))

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith('/api/activities/{activity_id}/effort', {
        params: { path: { activity_id: RUN } },
        body: { rpe: 6, note: 'heavy legs' },
      }),
    )
    // The tapped value shows at once, and nothing can be tapped until it is stored.
    expect(value(6)).toHaveAttribute('aria-pressed', 'true')
    expect(value(3)).toBeDisabled()

    answer(jsonResult(effort(6, 'heavy legs')))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'))
    expect(client.getQueryData(['/api/efforts'])).toEqual({ items: [effort(6, 'heavy legs')] })
    // Marked stale, so whatever shows the efforts reads them again from the server.
    await waitFor(() => expect(client.getQueryState(['/api/efforts'])?.isInvalidated).toBe(true))
  })

  it('sends no note when the field is blank', async () => {
    putMock.mockResolvedValue(jsonResult(effort(4)))
    draw(null)
    fireEvent.click(value(4))
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: { rpe: 4, note: null } })),
    )
  })

  it('does not store the value that is already logged again', () => {
    draw(effort(5))
    fireEvent.click(value(5))
    expect(putMock).not.toHaveBeenCalled()
  })

  it('saves a changed note with the logged value, by its button', async () => {
    putMock.mockResolvedValue(jsonResult(effort(8, 'windy')))
    draw(effort(8, 'calm'))
    const note = screen.getByRole('textbox', { name: 'How hard the run felt: note' })
    expect(note).toHaveValue('calm')
    expect(screen.queryByRole('button', { name: 'Save note' })).toBeNull()

    fireEvent.change(note, { target: { value: 'windy' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: { rpe: 8, note: 'windy' } })),
    )
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  it('removes the effort and says so', async () => {
    deleteMock.mockResolvedValue({ data: undefined, error: undefined, response: new Response(null, { status: 204 }) })
    const { client } = draw(effort(3))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith('/api/activities/{activity_id}/effort', {
        params: { path: { activity_id: RUN } },
      }),
    )
    expect(await screen.findByText('Removed')).toBeInTheDocument()
    expect(client.getQueryData(['/api/efforts'])).toEqual({ items: [] })
  })

  it("states the server's reason when a value cannot be stored, and leaves the logged one", async () => {
    putMock.mockResolvedValue(errorResult('no activity a1b2c3d4e5f60718 in the store', 404))
    draw(effort(2))
    fireEvent.click(value(9))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save the effort: no activity a1b2c3d4e5f60718 in the store',
    )
    expect(value(2)).toHaveAttribute('aria-pressed', 'true')
  })

  it("states the server's reason when an effort cannot be removed", async () => {
    deleteMock.mockResolvedValue(errorResult('the log does not validate', 503))
    draw(effort(2))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove the effort: the log does not validate')
  })
})
