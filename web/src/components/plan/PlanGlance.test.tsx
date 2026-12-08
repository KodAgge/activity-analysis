import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlanGlance } from './PlanGlance'
import type { PlanGlanceProps } from './PlanGlance'
import type { PlanProgress } from './PlanHeader'
import type { RaceResult } from './planMath'
import type { PlanGap } from './planProgressMath'

const gap: PlanGap = { day: 0, measuredS: 1490, expectedS: 1486, gapS: 4 }

const progress: PlanProgress = {
  counts: { done: 7, partial: 1, missed: 1, due: 9 },
  runM: 42_349,
  plannedByTodayM: 40_520,
  weekMarks: new Map(),
}

function renderGlance(over: Partial<PlanGlanceProps> = {}) {
  return render(<PlanGlance gap={gap} progress={progress} raceDay={{ kind: 'toGo', days: 22 }} {...over} />)
}

/** The card's figures as label, value and any caption, in reading order. */
function figures(): string[][] {
  const card = screen.getByRole('region', { name: 'Progress at a glance' })
  return within(card)
    .getAllByRole('term')
    .map((term) => {
      const item = term.parentElement
      if (item === null) throw new Error('a term outside its item')
      return Array.from(item.children).map((c) => c.textContent ?? '')
    })
}

/** Stubs `matchMedia`, answering each single-condition query of the comma-separated list. */
function stubMedia(matches: (condition: string) => boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.split(', ').some(matches),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PlanGlance', () => {
  it('states the gap and the countdown over the sessions and the kilometres, in counts rather than percentages', () => {
    renderGlance()
    expect(figures()).toEqual([
      ['Against plan', '4 s behind plan'],
      ['Race day', '22 days to go'],
      ['Sessions done', '7 of 9', '1 partial, 1 missed'],
      ['Run so far', '42.3 km', 'of 40.5 km planned by today'],
    ])
    expect(screen.getByRole('region', { name: 'Progress at a glance' })).not.toHaveTextContent('%')
  })

  it('says ahead of the plan, and on plan once the gap rounds to nothing', () => {
    const { unmount } = renderGlance({ gap: { ...gap, gapS: -8 } })
    expect(figures()[0]).toEqual(['Against plan', '8 s ahead of plan'])
    unmount()
    renderGlance({ gap: { ...gap, gapS: 0.3 } })
    expect(figures()[0]).toEqual(['Against plan', 'On plan'])
  })

  it('leaves the gap out without an expected line or a best-efforts point on it', () => {
    renderGlance({ gap: null })
    expect(figures().map((f) => f[0])).toEqual(['Race day', 'Sessions done', 'Run so far'])
  })

  it('leaves the counts out while the runs load, and the sessions while none is due', () => {
    const { unmount } = renderGlance({ progress: null })
    expect(figures().map((f) => f[0])).toEqual(['Against plan', 'Race day'])
    unmount()
    renderGlance({ progress: { ...progress, counts: { done: 0, partial: 0, missed: 0, due: 0 } } })
    expect(figures().map((f) => f[0])).toEqual(['Against plan', 'Race day', 'Run so far'])
  })

  it('reads race day on the day, and archived for a goal given up', () => {
    const { unmount } = renderGlance({ raceDay: { kind: 'today' } })
    expect(figures()[1]).toEqual(['Race day', 'Today'])
    unmount()
    renderGlance({ raceDay: { kind: 'archived' } })
    expect(figures()[1]).toEqual(['Goal', 'Archived'])
  })

  it('asks for the result once the race has passed, then states it once recorded', () => {
    const { unmount } = renderGlance({ raceDay: { kind: 'askResult' } })
    expect(figures()[1]).toEqual(['Race day', 'Passed', 'Record the result with /training-plan'])
    unmount()
    const achieved = { achieved: true, time_s: 1340, note: 'Strong finish' } as RaceResult
    const { unmount: again } = renderGlance({ raceDay: { kind: 'result', result: achieved } })
    expect(figures()[1]).toEqual(['Result', '22:20', 'Achieved'])
    again()
    const untimed = { achieved: false, time_s: null, note: '' } as RaceResult
    renderGlance({ raceDay: { kind: 'result', result: untimed } })
    expect(figures()[1]).toEqual(['Result', 'Missed'])
  })

  it('leaves the countdown out on a passed race that asks for nothing, and draws nothing with nothing to state', () => {
    const { unmount } = renderGlance({ raceDay: { kind: 'none' } })
    expect(figures().map((f) => f[0])).toEqual(['Against plan', 'Sessions done', 'Run so far'])
    unmount()
    renderGlance({ gap: null, progress: null, raceDay: { kind: 'none' } })
    expect(screen.queryByRole('region', { name: 'Progress at a glance' })).toBeNull()
  })

  it('is drawn on a phone only: not on a desktop, where the header holds these, nor on paper', () => {
    stubMedia((condition) => condition === '(min-width: 60rem)')
    const { unmount } = renderGlance()
    expect(screen.queryByTestId('plan-glance')).toBeNull()
    unmount()
    stubMedia((condition) => condition === 'print')
    renderGlance()
    expect(screen.queryByTestId('plan-glance')).toBeNull()
  })
})
