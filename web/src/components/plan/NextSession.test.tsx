import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { NextSession } from './NextSession'
import { runsByLocalDay } from './planMath'
import type { Session, SessionEntry } from './planMath'

const LONG: Session = {
  id: 'w1-long',
  date: '2026-11-22',
  kind: 'long',
  title: '13 km easy',
  description: 'Keep it conversational.\n\nFinish with four strides.',
  planned_duration_s: 4500,
  steps: [],
}

function renderNext(entry: SessionEntry | null) {
  const root = createRootRoute({
    component: () => (
      <NextSession
        entry={entry}
        outcome={null}
        runsByDay={runsByLocalDay([])}
        today={new Date(2026, 10, 20)}
        zoneBoundaries={null}
        runLoads={[]}
      />
    ),
  })
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ['/'] }) })
  return render(<RouterProvider router={router} />)
}

function card(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 2, name })
  const section = heading.closest('section')
  if (section === null) throw new Error(`no card ${name}`)
  return section
}

describe('NextSession', () => {
  it("folds Claude's description into a closed disclosure on its own card", async () => {
    renderNext({ session: LONG, phase: 'build' })
    await screen.findByRole('heading', { level: 2, name: 'Description' })

    const description = card('Description')
    const fold = description.querySelector('details')
    expect(fold).not.toBeNull()
    expect(fold?.open).toBe(false)
    const summary = within(description).getByText('Read the description')
    expect(summary.tagName).toBe('SUMMARY')
    // The text stays in the document, so paper can print it, and opens in place.
    expect(fold).toHaveTextContent('Keep it conversational.')
    fireEvent.click(summary)
    expect(fold?.open).toBe(true)
    // Nowhere else on the page: the workout card does not repeat it.
    expect(card('Next session')).not.toHaveTextContent('Keep it conversational.')
  })

  it('has no description card for a session with no description', async () => {
    renderNext({ session: { ...LONG, description: '  \n ' }, phase: 'build' })
    await screen.findByRole('heading', { level: 2, name: 'Next session' })
    expect(screen.queryByRole('heading', { name: 'Description' })).toBeNull()
    expect(document.querySelectorAll('details')).toHaveLength(0)
  })

  it('says so when no session is left, with no description card', async () => {
    renderNext(null)
    expect(await screen.findByText('No session is left in this plan.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Description' })).toBeNull()
  })
})
