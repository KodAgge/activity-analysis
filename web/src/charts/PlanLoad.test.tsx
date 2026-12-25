import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PREDATES_PLANNED_TRIMP, PREDATES_HR_PLANNING } from '../components/plan/planLoadMath'
import { PlanLoad } from './PlanLoad'
import { barHeight } from './planBarTestUtils'
import { chartSvg, hoverSvgAt, readoutNotes, readoutRows, weekCentreX } from './svgHoverTestUtils'
import { explanationOf, inTheOpen } from '../testAbout'

const WEEKS = [
  { start: '2026-11-16', planned: 320, run: 280, other: 0 },
  { start: '2026-11-23', planned: 360, run: 0, other: 0 },
  { start: '2026-11-30', planned: 400, run: null, other: null },
]

const FIRST_WEEK = { kind: 'week', start: '2026-11-16' } as const

function bars(container: HTMLElement, kind: 'planned' | 'run' | 'other'): Element[] {
  return Array.from(container.querySelectorAll(`[data-bar="${kind}"]`))
}

describe('PlanLoad', () => {
  it("leads with this week's TRIMP against its plan, or alone where the week's load was not planned", () => {
    const { container, rerender } = render(<PlanLoad moment={FIRST_WEEK} weeks={WEEKS} plannedNote={null} runsNote={null} />)
    const figures = () => Array.from(container.querySelectorAll('dl > div')).map((d) => inTheOpen(d).join(''))
    expect(figures()).toEqual(['This week280 of 320 TRIMP'])
    expect(explanationOf('About This week').textContent).toBe('1,080 TRIMP planned, 400 TRIMP in the biggest week')
    const unplanned = WEEKS.map((w) => ({ ...w, planned: null }))
    rerender(<PlanLoad moment={FIRST_WEEK} weeks={unplanned} plannedNote={PREDATES_HR_PLANNING} runsNote={null} />)
    expect(figures()).toEqual(['This week280 TRIMP'])
    expect(container.textContent).not.toMatch(/biggest week/)
    // A week whose runs could not be weighed has no figure.
    rerender(<PlanLoad moment={{ kind: 'week', start: '2026-11-30' }} weeks={WEEKS} plannedNote={null} runsNote={null} />)
    expect(figures()).toEqual([])
    const why = 'No run this week has heart rate, so no running load is drawn for it.'
    expect(screen.getByRole('status')).toHaveTextContent(why)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(why)
    // The other weeks keep their bars.
    expect(bars(container, 'run')).toHaveLength(2)
  })

  it('after the plan gives what was run in all', () => {
    const { container } = render(
      <PlanLoad moment={{ kind: 'after' }} weeks={WEEKS} plannedNote={null} runsNote={null} />,
    )
    const figures = () => Array.from(container.querySelectorAll('dl > div')).map((d) => inTheOpen(d).join(''))
    expect(figures()).toEqual(['In all280 TRIMP'])
  })

  it('PlanLoad draws planned and run bars per week', () => {
    const { container } = render(<PlanLoad moment={FIRST_WEEK} weeks={WEEKS} plannedNote={null} runsNote={null} />)

    expect(bars(container, 'planned').map((b) => b.getAttribute('data-week'))).toEqual(['1', '2', '3'])
    // A begun week with nothing run has its bar at zero; a week not begun has none.
    expect(bars(container, 'run').map((b) => b.getAttribute('data-week'))).toEqual(['1', '2'])
    expect(barHeight(bars(container, 'run')[1])).toBe(0)
    expect(barHeight(bars(container, 'run')[0])).toBeGreaterThan(0)
    // The ladder tops out at 400, so 320 is four fifths of 400's bar.
    const planned = bars(container, 'planned').map(barHeight)
    expect(planned[0]).toBeCloseTo(((planned[2] ?? 0) * 320) / 400, 6)
    for (const label of ['W1', 'W2', 'W3']) expect(screen.getByText(label)).toBeInTheDocument()

    const name = screen.getByRole('img', { name: /^Weekly load, planned against run/ }).getAttribute('aria-label')
    expect(name).toContain('W1: 320 planned, 280 run.')
    expect(name).toContain('W2: 360 planned, 0 run.')
    expect(name).toContain('W3: 400 planned.')
  })

  it("stands a week's other cardio on its run bar, apart from the figure and the plan", () => {
    const weeks = WEEKS.map((w, i) => ({ ...w, other: [100, 60, null][i] ?? null }))
    const { container } = render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={null} runsNote={null} />)
    expect(Array.from(container.querySelectorAll('dl > div')).map((d) => inTheOpen(d).join(''))).toEqual(['This week280 of 320 TRIMP'])
    expect(container.querySelector('[data-part="key"]')).toHaveTextContent(/^PlannedRunOther cardio$/)
    // A week of tennis alone has its bar on the axis, and no run bar.
    expect(bars(container, 'run').map((b) => b.getAttribute('data-week'))).toEqual(['1'])
    expect(bars(container, 'other').map((b) => b.getAttribute('data-week'))).toEqual(['1', '2'])
    expect(barHeight(bars(container, 'other')[0])).toBeCloseTo((barHeight(bars(container, 'other')[1]) * 100) / 60, 6)
    const name = screen.getByRole('img').getAttribute('aria-label')
    expect(name).toContain('W1: 320 planned, 280 run, 100 other cardio.')
    hoverSvgAt(chartSvg(/Weekly load/), weekCentreX(3, 0))
    expect(readoutRows(screen.getByTestId('plan-load-readout'))['other']).toEqual(['Other cardio', '100 TRIMP'])
  })

  it('draws the other cardio, scaled to its own ladder, when the runs could not be weighed', () => {
    const text = 'No run so far has heart rate, so no running load is drawn.'
    const weeks = WEEKS.map((w, i) => ({ ...w, planned: null, run: null, other: [100, 60, null][i] ?? null }))
    const { container } = render(
      <PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={null} runsNote={{ text, loading: false }} />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(text)
    expect(bars(container, 'run')).toHaveLength(0)
    expect(bars(container, 'other').map((b) => b.getAttribute('data-week'))).toEqual(['1', '2'])
    expect(container.querySelector('[data-part="key"]')).toHaveTextContent(/^Other cardio$/)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('W1: 100 other cardio.')
    hoverSvgAt(chartSvg(/Weekly load/), weekCentreX(3, 0))
    expect(readoutRows(screen.getByTestId('plan-load-readout'))).toEqual({ other: ['Other cardio', '100 TRIMP'] })
  })

  it('marks the thousands of a week over 999 in its spoken summary and on the ladder', () => {
    const weeks = WEEKS.map((w, i) => (i === 0 ? { ...w, planned: 1200, run: 1050 } : w))
    render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={null} runsNote={null} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('W1: 1,200 planned, 1,050 run.')
    expect(screen.queryByText(/^\d{4,}$/)).toBeNull()
  })

  it('a plan without zone minutes draws no planned load', () => {
    const weeks = WEEKS.map((w) => ({ ...w, planned: null }))
    const { container } = render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={PREDATES_HR_PLANNING} runsNote={null} />)

    expect(bars(container, 'planned')).toHaveLength(0)
    expect(bars(container, 'run')).toHaveLength(2)
    expect(screen.getByText('This version predates heart-rate planning.')).toBeInTheDocument()
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('W1: 280 run.')
  })

  it('draws no run bars while the runs are unknown, and says why', () => {
    const { container } = render(<PlanLoad moment={FIRST_WEEK} weeks={WEEKS} plannedNote={null} runsNote={{ text: "The runs' heart rate could not be loaded.", loading: false }} />)

    expect(bars(container, 'planned')).toHaveLength(3)
    expect(bars(container, 'run')).toHaveLength(0)
    expect(screen.getByRole('status')).toHaveTextContent("The runs' heart rate could not be loaded.")
  })

  it('states both reasons when it has nothing to draw', () => {
    const weeks = WEEKS.map((w) => ({ ...w, planned: null }))
    render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={PREDATES_HR_PLANNING} runsNote={{ text: "Loading.", loading: true }} />)

    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('This version predates heart-rate planning. Loading.')).toBeInTheDocument()
  })

  it('states the absence rather than drawing an empty frame when nothing was planned or run', () => {
    const weeks = WEEKS.map((w) => ({ ...w, planned: null, run: w.run === null ? null : 0 }))
    render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={PREDATES_HR_PLANNING} runsNote={null} />)

    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('This version predates heart-rate planning.')).toBeInTheDocument()
  })

  it('a version without the TRIMP per minute stamp draws no planned bars and says so', () => {
    const weeks = WEEKS.map((w) => ({ ...w, planned: null }))
    const { container } = render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={PREDATES_PLANNED_TRIMP} runsNote={null} />)

    expect(bars(container, 'planned')).toHaveLength(0)
    expect(bars(container, 'run')).toHaveLength(2)
    expect(screen.getByRole('status')).toHaveTextContent(PREDATES_PLANNED_TRIMP)
  })

  it('draws the planned bars it has beside a note on the weeks it lacks', () => {
    const weeks = WEEKS.map((w, i) => (i === 1 ? { ...w, planned: null } : w))
    const note = 'A week has no planned bar.'
    const { container } = render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={note} runsNote={null} />)

    expect(bars(container, 'planned').map((b) => b.getAttribute('data-week'))).toEqual(['1', '3'])
    expect(screen.getByRole('status')).toHaveTextContent(note)
  })

  it('states an absence for a plan with no weeks', () => {
    render(<PlanLoad moment={FIRST_WEEK} weeks={[]} plannedNote={null} runsNote={null} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText(/no weeks/i)).toBeInTheDocument()
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('plan-load-readout')

    it("states a week's planned and run TRIMP, and why either is missing", () => {
      const weeks = [...WEEKS, { start: '2026-12-07', planned: null, run: null, other: null }]
      render(<PlanLoad moment={FIRST_WEEK} weeks={weeks} plannedNote={PREDATES_PLANNED_TRIMP} runsNote={null} />)
      const svg = chartSvg(/Weekly load/)
      hoverSvgAt(svg, weekCentreX(4, 0))
      expect(readout().querySelector('p')).toHaveTextContent('W1 · week of 16 Nov')
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '320 TRIMP'], run: ['Run', '280 TRIMP'] })
      hoverSvgAt(svg, weekCentreX(4, 2))
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '400 TRIMP'] })
      expect(readoutNotes(readout())).toEqual(['No TRIMP run: not begun, or no heart rate'])
      hoverSvgAt(svg, weekCentreX(4, 3))
      expect(readoutRows(readout())).toEqual({})
      expect(readoutNotes(readout())).toEqual(['No planned TRIMP', 'No TRIMP run: not begun, or no heart rate'])
    })
  })
})
