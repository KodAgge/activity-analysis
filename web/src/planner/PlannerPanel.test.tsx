import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_LOG } from './chatLog'
import type { ChatLog } from './chatLog'
import type { Planner } from './plannerContext'
import { PlannerPanel } from './PlannerPanel'
import { explanationOf } from '../testAbout'

const READY = {
  mounted: true,
  status: { available: true, reason: null, model: 'claude-opus-5-5', round_cap: 80 },
}

function planner(over: Partial<Planner> = {}): Planner {
  return {
    offer: READY,
    offerError: null,
    open: true,
    setOpen: vi.fn(),
    log: EMPTY_LOG,
    sendError: null,
    send: vi.fn(),
    startOver: vi.fn(),
    decide: vi.fn(),
    ...over,
  }
}

/** The panel inside a router, since a proposal links to its version. */
function renderInRouter(node: ReactNode) {
  const rootRoute = createRootRoute()
  const at = (path: string) => createRoute({ getParentRoute: () => rootRoute, path, component: () => node })
  const router = createRouter({
    routeTree: rootRoute.addChildren([at('/plan'), at('/plan/$goalId')]),
    history: createMemoryHistory({ initialEntries: ['/plan'] }),
  })
  return render(<RouterProvider router={router} />)
}

const CONVERSATION: ChatLog = {
  ...EMPTY_LOG,
  nextSeq: 9,
  costUsd: 1.2,
  rounds: 3,
  items: [
    { kind: 'assistant', seq: 1, text: 'Any niggle or pain since the last revision?', streaming: false },
    { kind: 'user', seq: 2, text: 'Left calf, about 2 out of 10 on Thursday' },
    {
      kind: 'tool',
      seq: 3,
      id: 't1',
      name: 'log_body',
      summary: 'logged left calf, niggle, severity 2',
      output: 'Logged.',
      isError: false,
    },
    { kind: 'tool', seq: 5, id: 't2', name: 'check_draft', summary: null, output: null, isError: false },
    { kind: 'proposal', seq: 7, goalId: '5k-2027-03-13', number: 5 },
  ],
}

describe('PlannerPanel', () => {
  it('draws the conversation, its steps as chips, the proposal and the cost', async () => {
    renderInRouter(<PlannerPanel planner={planner({ log: CONVERSATION })} />)
    expect(await screen.findByRole('heading', { name: 'Plan with Claude' })).toBeInTheDocument()
    expect(screen.getByText('Left calf, about 2 out of 10 on Thursday')).toBeInTheDocument()
    const chip = screen.getByText('logged left calf, niggle, severity 2')
    expect(chip.closest('details')).not.toHaveAttribute('open')
    expect(screen.getByText('checking the draft…')).toBeInTheDocument()
    const open = screen.getByRole('link', { name: 'Open it' })
    expect(open).toHaveAttribute('href', '/plan/5k-2027-03-13?version=5')
    expect(screen.getByText('This session: about $1.20')).toBeInTheDocument()
  })

  it('makes room on the page while it is drawn, and only then', async () => {
    const { unmount } = renderInRouter(<PlannerPanel planner={planner()} />)
    await screen.findByRole('heading', { name: 'Plan with Claude' })
    expect(document.documentElement).toHaveAttribute('data-planner-open')
    unmount()
    expect(document.documentElement).not.toHaveAttribute('data-planner-open')
  })

  it('says what the chat is and what it sends behind the mark by its title', async () => {
    renderInRouter(<PlannerPanel planner={planner()} />)
    await screen.findByRole('heading', { name: 'Plan with Claude' })
    const about = explanationOf('About this chat')
    expect(about).toHaveTextContent('are sent to Anthropic')
    expect(about).toHaveTextContent('only ever the button')
  })

  it('sends on Enter and keeps Shift+Enter for a new line', async () => {
    const send = vi.fn()
    renderInRouter(<PlannerPanel planner={planner({ send })} />)
    const box = await screen.findByRole('textbox', { name: 'Your message' })
    fireEvent.change(box, { target: { value: 'Revise my plan' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(send).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('Revise my plan')
    expect(box).toHaveValue('')
  })

  it('takes no message while a turn runs', async () => {
    renderInRouter(<PlannerPanel planner={planner({ log: { ...CONVERSATION, busy: true, waiting: true } })} />)
    const box = await screen.findByRole('textbox', { name: 'Your message' })
    fireEvent.change(box, { target: { value: 'More' } })
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByLabelText('Claude is working')).toBeInTheDocument()
  })

  it('offers a new conversation during a turn only once the turn can no longer be followed', async () => {
    const log = { ...CONVERSATION, busy: true }
    const { unmount } = renderInRouter(<PlannerPanel planner={planner({ log })} />)
    expect(await screen.findByRole('button', { name: 'New conversation' })).toBeDisabled()
    unmount()
    const startOver = vi.fn()
    renderInRouter(<PlannerPanel planner={planner({ log, startOver, sendError: 'Failed to fetch' })} />)
    fireEvent.click(await screen.findByRole('button', { name: 'New conversation' }))
    expect(startOver).toHaveBeenCalledTimes(1)
  })

  it('says how to add a key when there is none, and nothing else', async () => {
    const reason = 'no Claude API key: set ANTHROPIC_API_KEY or put the key in /home/x/anthropic/key.txt'
    renderInRouter(
      <PlannerPanel
        planner={planner({ offer: { mounted: true, status: { ...READY.status, available: false, reason } } })}
      />,
    )
    expect(await screen.findByText(/set ANTHROPIC_API_KEY/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your message' })).toBeDisabled()
  })

  it('names the command when this server does not run the planner', async () => {
    renderInRouter(<PlannerPanel planner={planner({ offer: { mounted: false, status: null } })} />)
    expect(await screen.findByText('uv run activity-analysis serve --planner')).toBeInTheDocument()
  })

  it('closes on Escape and from its button', async () => {
    const setOpen = vi.fn()
    renderInRouter(<PlannerPanel planner={planner({ setOpen })} />)
    const close = await screen.findByRole('button', { name: 'Close the chat' })
    expect(close).toHaveFocus()
    fireEvent.keyDown(close, { key: 'Escape' })
    fireEvent.click(close)
    expect(setOpen).toHaveBeenCalledTimes(2)
    expect(setOpen).toHaveBeenCalledWith(false)
  })
})
