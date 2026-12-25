import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { weekLoad } from './planLoadMath'
import type { PlanVersion, Session, WeekEntry } from './planMath'
import { SaveMenu } from './SaveMenu'
import { weekText } from './weekText'

const { printPlan } = vi.hoisted(() => ({ printPlan: vi.fn() }))
vi.mock('./printPlan', () => ({ printPlan }))

const GOAL = '5 km under 25:00'
const TODAY = new Date(2026, 7, 23)
const BOUNDARIES = [140, 155, 165, 175]

const capped: Session = {
  id: '2026-08-25-easy',
  date: '2026-08-25',
  kind: 'easy',
  title: 'Easy 8 km',
  description: '',
  rules: [],
  steps: [{ role: 'work', repeat: 1, distance_m: 8000, heart_rate: { high_bpm: 150 } }],
}

const week: WeekEntry = {
  week: {
    start_date: '2026-08-24',
    phase: 'base',
    focus: 'Settle in',
    planned_distance_m: 24000,
    detailed: true,
    rules: [],
    sessions: [capped],
  },
  sessions: [{ session: capped, phase: 'base' }],
}

const version = { goal: { race_date: '2026-09-20' }, weeks: [week.week], provenance: {} } as unknown as PlanVersion

/** The menu, opened. */
function openMenu(next: WeekEntry | null = week): HTMLElement {
  render(<SaveMenu version={version} goal={GOAL} week={next} states={new Map()} today={TODAY} zoneBoundaries={BOUNDARIES} ceilingPaces="loading" />)
  const button = screen.getByRole('button', { name: 'Save or print' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('group')).toBeNull()
  fireEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  return button
}

function stubClipboard(clipboard: unknown): void {
  vi.stubGlobal('navigator', { ...navigator, clipboard })
}

beforeEach(() => printPlan.mockReset())
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SaveMenu', () => {
  it.each([
    ['Print or save as PDF', 'As shown', ['shown', GOAL, undefined]],
    ['Print or save as PDF', 'With every session', ['full', GOAL, undefined]],
    ['Week of 24 Aug', 'PDF', ['week', GOAL, '24 Aug']],
  ])('saves from the group %s with %s, and closes', (group, item, args) => {
    openMenu()
    fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name: item }))
    expect(printPlan).toHaveBeenCalledWith(...args)
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('copies the week with its zones, and stays open to say so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard({ writeText })
    openMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Copy as text' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(weekText(GOAL, week, TODAY, BOUNDARIES, weekLoad(version, week.week)))
    expect(String(writeText.mock.calls[0]?.[0])).toContain('up to 150 bpm (Z2)')
  })

  it.each([
    ['the clipboard refuses it', { writeText: vi.fn().mockRejectedValue(new Error('no')) }],
    ['there is no clipboard at all', undefined],
  ])('says the copy failed when %s', async (_, clipboard) => {
    stubClipboard(clipboard)
    openMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Copy as text' }))
    expect(await screen.findByRole('button', { name: 'Copy failed' })).toBeInTheDocument()
  })

  it('offers no week when there is no next one to take', () => {
    openMenu(null)
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Print or save as PDF'])
  })

  it('closes on Escape, with the focus back on its button, and on a tap elsewhere', () => {
    const button = openMenu()
    fireEvent.keyDown(screen.getByRole('button', { name: 'As shown' }), { key: 'Escape' })
    expect(screen.queryByRole('group')).toBeNull()
    expect(button).toHaveFocus()
    fireEvent.click(button)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('group')).toBeNull()
  })
})
