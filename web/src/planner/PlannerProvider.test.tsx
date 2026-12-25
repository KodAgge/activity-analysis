import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ApiError } from '../api/errors'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlannerEvent } from './plannerApi'
import { SESSION_STORAGE_KEY, usePlanner } from './plannerContext'
import { PlannerProvider } from './PlannerProvider'

const api = vi.hoisted(() => ({
  fetchOffer: vi.fn(),
  createSession: vi.fn(),
  fetchSession: vi.fn(),
  sendMessage: vi.fn(),
  follow: vi.fn(),
  decide: vi.fn(),
}))
vi.mock('./plannerApi', () => api)

const SESSION = {
  session_id: 's1',
  events: [],
  next_seq: 0,
  cost_usd: 0,
  rounds: 0,
  round_cap: 80,
  busy: false,
  closed: false,
}

/** Shows the log's kinds and sends what its button says. */
function Probe() {
  const planner = usePlanner()
  if (planner === null) return <p>no planner</p>
  return (
    <>
      <p data-testid="kinds">{planner.log.items.map((i) => i.kind).join(',')}</p>
      <p data-testid="texts">{planner.log.items.map((i) => ('text' in i ? i.text : '')).join('|')}</p>
      <p data-testid="busy">{String(planner.log.busy)}</p>
      <p data-testid="error">{planner.sendError}</p>
      <button type="button" onClick={planner.startOver}>
        start over
      </button>
      <button type="button" onClick={() => planner.send('Revise my plan')}>
        send
      </button>
      <button type="button" onClick={() => void planner.decide('g', 'accept', 1).catch(() => undefined)}>
        accept
      </button>
    </>
  )
}

function renderProvider() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <PlannerProvider>
        <Probe />
      </PlannerProvider>
    </QueryClientProvider>,
  )
  return { queryClient, invalidate }
}

describe('PlannerProvider', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    api.fetchOffer.mockResolvedValue({ mounted: true, status: { available: true } })
    api.createSession.mockResolvedValue(SESSION)
    api.follow.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('opens a session on the first message, streams the turn and refetches after a write', async () => {
    api.sendMessage.mockImplementation((_id: string, _text: string, onEvent: (e: PlannerEvent) => void) => {
      onEvent({ seq: 0, type: 'user', text: 'Revise my plan' })
      onEvent({ seq: 1, type: 'tool_start', id: 't', name: 'log_body' })
      onEvent({ seq: 2, type: 'tool', id: 't', name: 'log_body', summary: 'logged', output: '', is_error: false, wrote: true })
      onEvent({ seq: 3, type: 'turn_end', cost_usd: 0.1, rounds: 1, closed: false })
      return Promise.resolve()
    })
    const { invalidate } = renderProvider()
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('kinds')).toHaveTextContent('user,tool'))
    expect(api.createSession).toHaveBeenCalledTimes(1)
    expect(api.sendMessage).toHaveBeenCalledWith('s1', 'Revise my plan', expect.any(Function))
    expect(window.sessionStorage.getItem(SESSION_STORAGE_KEY)).toBe('s1')
    expect(invalidate).toHaveBeenCalledTimes(1)
    // The turn ended in the stream, so nothing follows it.
    expect(api.follow).not.toHaveBeenCalled()
  })

  it('follows a turn whose stream broke off before it ended', async () => {
    api.sendMessage.mockImplementation((_id: string, _text: string, onEvent: (e: PlannerEvent) => void) => {
      onEvent({ seq: 0, type: 'user', text: 'Revise my plan' })
      return Promise.resolve()
    })
    api.follow.mockImplementation((_id: string, after: number, onEvent: (e: PlannerEvent) => void) => {
      expect(after).toBe(1)
      onEvent({ seq: 1, type: 'assistant', text: 'Done.' })
      onEvent({ seq: 2, type: 'turn_end', cost_usd: 0.1, rounds: 1, closed: false })
      return Promise.resolve()
    })
    renderProvider()
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('kinds')).toHaveTextContent('user,assistant'))
    expect(api.follow).toHaveBeenCalledTimes(1)
  })

  it('restores the conversation a reload left', async () => {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, 's1')
    api.fetchSession.mockResolvedValue({
      ...SESSION,
      events: [{ seq: 0, type: 'user', text: 'Hi' }, { seq: 1, type: 'assistant', text: 'Hello.' }],
      next_seq: 2,
    })
    renderProvider()
    await waitFor(() => expect(screen.getByTestId('kinds')).toHaveTextContent('user,assistant'))
  })

  it('follows a turn a reload left running, from the event after the last restored', async () => {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, 's1')
    api.fetchSession.mockResolvedValue({
      ...SESSION,
      events: [{ seq: 0, type: 'user', text: 'Hi' }],
      next_seq: 2,
      busy: true,
    })
    api.follow.mockImplementation((_id: string, after: number, onEvent: (e: PlannerEvent) => void) => {
      expect(after).toBe(2)
      onEvent({ seq: 2, type: 'assistant', text: 'Hello.' })
      onEvent({ seq: 3, type: 'turn_end', cost_usd: 0.1, rounds: 1, closed: false })
      return Promise.resolve()
    })
    renderProvider()
    await waitFor(() => expect(screen.getByTestId('kinds')).toHaveTextContent('user,assistant'))
    expect(api.follow).toHaveBeenCalledTimes(1)
  })

  it('starts afresh when the server dropped the conversation, as after a restart', async () => {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, 'gone')
    // The restore is still on its way when the message goes.
    api.fetchSession.mockReturnValue(new Promise(() => undefined))
    api.sendMessage.mockRejectedValue(new ApiError({ detail: 'no conversation gone' }, 404))
    renderProvider()
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('a new one starts with your next message'))
    expect(window.sessionStorage.getItem(SESSION_STORAGE_KEY)).toBeNull()
    expect(api.createSession).not.toHaveBeenCalled()
  })

  /** A conversation restored at event 60, which the server then drops. */
  function restoreLongConversation(busy: boolean) {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, 'old')
    api.fetchSession.mockResolvedValue({
      ...SESSION,
      session_id: 'old',
      events: [{ seq: 0, type: 'user', text: 'Old question' }],
      next_seq: 60,
      busy,
    })
  }

  /** The next message opens a session numbered from 0, and all of its turn shows. */
  async function expectNextMessageToShow() {
    api.sendMessage.mockImplementation((_id: string, text: string, onEvent: (e: PlannerEvent) => void) => {
      onEvent({ seq: 0, type: 'user', text })
      onEvent({ seq: 1, type: 'assistant', text: 'Hello.' })
      onEvent({ seq: 2, type: 'turn_end', cost_usd: 0.1, rounds: 1, closed: false })
      return Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('texts').textContent).toBe('Revise my plan|Hello.'))
    expect(api.sendMessage).toHaveBeenLastCalledWith('s1', 'Revise my plan', expect.any(Function))
    expect(screen.getByTestId('busy')).toHaveTextContent('false')
  }

  it('shows the new conversation after the server dropped a longer one', async () => {
    restoreLongConversation(false)
    api.sendMessage.mockRejectedValue(new ApiError({ detail: 'no conversation old' }, 404))
    renderProvider()
    await waitFor(() => expect(screen.getByTestId('texts')).toHaveTextContent('Old question'))
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('a new one starts with your next message'))
    await expectNextMessageToShow()
  })

  it('starts afresh when the server dropped the conversation during a turn', async () => {
    restoreLongConversation(true)
    api.follow.mockRejectedValue(new ApiError({ detail: 'no conversation old' }, 404))
    renderProvider()
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('a new one starts with your next message'))
    expect(screen.getByTestId('busy')).toHaveTextContent('false')
    expect(window.sessionStorage.getItem(SESSION_STORAGE_KEY)).toBeNull()
    await expectNextMessageToShow()
  })

  it('says so when a running turn cannot be followed, and can start over', async () => {
    api.sendMessage.mockImplementation((_id: string, _text: string, onEvent: (e: PlannerEvent) => void) => {
      onEvent({ seq: 0, type: 'user', text: 'Lost question' })
      return Promise.reject(new TypeError('network error'))
    })
    api.follow.mockRejectedValue(new TypeError('Failed to fetch'))
    renderProvider()
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Failed to fetch'))
    fireEvent.click(screen.getByRole('button', { name: 'start over' }))
    await expectNextMessageToShow()
  })

  it('says so when the stream of a running turn keeps ending early', async () => {
    restoreLongConversation(true)
    renderProvider()
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('keeps breaking off'))
  })

  it('keeps a late event of the old conversation out of the new one', async () => {
    restoreLongConversation(true)
    let late: (event: PlannerEvent) => void = () => undefined
    api.follow.mockImplementation((_id: string, _after: number, onEvent: (e: PlannerEvent) => void) => {
      late = onEvent
      return new Promise(() => undefined)
    })
    renderProvider()
    await waitFor(() => expect(api.follow).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'start over' }))
    act(() => late({ seq: 60, type: 'assistant', text: 'Old answer' }))
    expect(screen.getByTestId('texts')).toBeEmptyDOMElement()
    await expectNextMessageToShow()
  })

  it('forgets a conversation the server no longer holds', async () => {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, 'gone')
    api.fetchSession.mockResolvedValue(null)
    renderProvider()
    await waitFor(() => expect(window.sessionStorage.getItem(SESSION_STORAGE_KEY)).toBeNull())
  })

  it('says why a message could not be sent', async () => {
    api.createSession.mockRejectedValue(new Error('no Claude API key'))
    renderProvider()
    fireEvent.click(screen.getByRole('button', { name: 'send' }))
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('no Claude API key'))
  })

  it('refetches what the page shows after a refused decision too, since the page may be stale', async () => {
    api.decide.mockRejectedValue(new ApiError({ detail: 'v1 of g is no longer the pending version' }, 409))
    const { invalidate } = renderProvider()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'accept' }))
      await Promise.resolve()
    })
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1))
  })

  it('refetches what the page shows after a decision', async () => {
    api.decide.mockResolvedValue({ goal_id: 'g', number: 1, status: 'accepted', snapshot: null })
    const { invalidate } = renderProvider()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'accept' }))
      await Promise.resolve()
    })
    expect(api.decide).toHaveBeenCalledWith('g', 'accept', 1)
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1))
  })
})
