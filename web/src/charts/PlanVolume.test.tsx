import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlanVolume } from './PlanVolume'
import { barHeight } from './planBarTestUtils'
import { chartSvg, hoverSvgAt, leaveSvg, readoutNotes, readoutRows, weekCentreX } from './svgHoverTestUtils'
import { explanationOf, inTheOpen } from '../testAbout'

const WEEKS = [
  { startDate: '2026-11-16', plannedM: 30000, runM: 28400 },
  { startDate: '2026-11-23', plannedM: 26000, runM: 0 },
  { startDate: '2026-11-30', plannedM: 33000, runM: null },
]

function bars(container: HTMLElement, kind: 'planned' | 'run'): Element[] {
  return Array.from(container.querySelectorAll(`[data-bar="${kind}"]`))
}

const FIRST_WEEK = { kind: 'week', start: '2026-11-16' } as const

const LOADING = { text: 'Loading the runs done on these days.', loading: true }

describe('PlanVolume', () => {
  it('draws a planned and a run bar for each past week and only a planned bar for a future week', () => {
    const { container } = render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)

    expect(bars(container, 'planned').map((b) => b.getAttribute('data-week'))).toEqual(['1', '2', '3'])
    // A past week with nothing run still has its run bar, at zero.
    expect(bars(container, 'run').map((b) => b.getAttribute('data-week'))).toEqual(['1', '2'])
    expect(barHeight(bars(container, 'run')[1])).toBe(0)
    expect(barHeight(bars(container, 'run')[0])).toBeGreaterThan(0)
  })

  it('labels the weeks W1 to Wn', () => {
    render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)
    for (const label of ['W1', 'W2', 'W3']) expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('scales a bar to its distance on the ladder', () => {
    const { container } = render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)
    // The ladder tops out at 40 km, so 30 km is three quarters of 40 km's bar.
    const planned = bars(container, 'planned').map(barHeight)
    const run = bars(container, 'run').map(barHeight)
    expect(planned[0]).toBeCloseTo(((planned[2] ?? 0) * 30) / 33, 6)
    expect(run[0]).toBeCloseTo(((planned[0] ?? 0) * 28.4) / 30, 6)
    expect(screen.getByText('40 km')).toBeInTheDocument()
  })

  it('has an accessible name and states every week in its text alternative', () => {
    render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)
    const chart = screen.getByRole('img', { name: /Weekly distance, planned against run/ })
    const name = chart.getAttribute('aria-label') ?? ''
    expect(name).toContain('W1: 30.0 km planned, 28.4 km run')
    expect(name).toContain('W2: 26.0 km planned, 0.0 km run')
    expect(name).toContain('W3: 33.0 km planned')
    expect(name).not.toContain('W3: 33.0 km planned,')
  })

  it('draws no run bars while the runs are unknown, and says why, rather than drawing zeros', () => {
    const { container } = render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={LOADING} />)

    expect(bars(container, 'planned')).toHaveLength(3)
    expect(bars(container, 'run')).toHaveLength(0)
    expect(screen.getByRole('status')).toHaveTextContent('Loading the runs done on these days.')
    expect(screen.getByRole('img').getAttribute('aria-label')).not.toContain('run,')
  })

  it("leads with this week's distance against its plan, over what the plan holds", () => {
    const { container, rerender } = render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)
    const figures = () => Array.from(container.querySelectorAll('dl > div')).map((d) => inTheOpen(d).join(''))
    expect(figures()).toEqual(['This week28.4 of 30.0 km'])
    expect(explanationOf('About This week').textContent).toBe('89.0 km planned, 33.0 km in the biggest week')
    // Before the plan there is no week to state, and after it what was run in all.
    rerender(<PlanVolume moment={{ kind: 'before' }} weeks={WEEKS} runsNote={null} />)
    expect(figures()).toEqual([])
    // With no figure to put it by, what the plan holds stands on its own.
    expect(screen.getByText('89.0 km planned, 33.0 km in the biggest week')).toBeVisible()
    rerender(<PlanVolume moment={{ kind: 'after' }} weeks={WEEKS} runsNote={null} />)
    expect(figures()).toEqual(['In all28.4 km'])
  })

  it('keeps the place of what has been run while the runs load, and leaves it out once they failed', () => {
    const { container, rerender } = render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={LOADING} />)
    const figures = () => Array.from(container.querySelectorAll('dl > div')).map((d) => inTheOpen(d).join(''))
    expect(figures()).toEqual(['This week– of 30.0 km'])
    rerender(
      <PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={{ text: 'The runs could not be loaded.', loading: false }} />,
    )
    expect(figures()).toEqual([])
    expect(screen.getByRole('status')).toHaveTextContent('The runs could not be loaded.')
  })

  it('states an absence for a plan with no weeks', () => {
    render(<PlanVolume moment={FIRST_WEEK} weeks={[]} runsNote={null} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText(/no weeks/i)).toBeInTheDocument()
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('plan-volume-readout')

    it("names the week under the pointer and states what was planned and run, in the key's words", () => {
      render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)
      const svg = chartSvg(/Weekly distance/)
      hoverSvgAt(svg, weekCentreX(3, 0))
      expect(readout().querySelector('p')).toHaveTextContent('W1 · week of 16 Nov')
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '30.0 km'], run: ['Run', '28.4 km'] })
      // A begun week with nothing run reads a zero, not a gap.
      hoverSvgAt(svg, weekCentreX(3, 1))
      expect(readoutRows(readout()).run).toEqual(['Run', '0.0 km'])
      leaveSvg(svg)
      expect(screen.queryByTestId('plan-volume-readout')).toBeNull()
    })

    it('says a week not begun is not begun rather than stating a run of nothing', () => {
      render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={null} />)
      hoverSvgAt(chartSvg(/Weekly distance/), weekCentreX(3, 2))
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '33.0 km'] })
      expect(readoutNotes(readout())).toEqual(['Not begun'])
    })

    it('states only the plan while the runs are unknown', () => {
      render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS} runsNote={LOADING} />)
      hoverSvgAt(chartSvg(/Weekly distance/), weekCentreX(3, 0))
      expect(Object.keys(readoutRows(readout()))).toEqual(['planned'])
      expect(readoutNotes(readout())).toEqual([])
    })

    it('reads a single week anywhere over the plot, and nothing over the ladder', () => {
      render(<PlanVolume moment={FIRST_WEEK} weeks={WEEKS.slice(0, 1)} runsNote={null} />)
      const svg = chartSvg(/Weekly distance/)
      hoverSvgAt(svg, 50)
      expect(readout()).toHaveTextContent('W1')
      hoverSvgAt(svg, 590)
      expect(screen.queryByTestId('plan-volume-readout')).toBeNull()
    })
  })
})
