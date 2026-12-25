import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../format'
import type { Accumulated } from '../components/plan/planProgressMath'
import { PlanAccumulated } from './PlanAccumulated'
import type { PlanAccumulatedProps } from './PlanAccumulated'
import { dayX, hoverSvgAt, leaveSvg, readoutRows } from './svgHoverTestUtils'

const day = calendarDayOfDate
const FIRST = day('2027-01-25')
const LAST = day('2027-02-21')
const TODAY = day('2027-02-03')

const DISTANCE: Accumulated = {
  planned: [
    { day: day('2027-01-26'), value: 8000 },
    { day: day('2027-02-01'), value: 18000 },
    { day: day('2027-02-10'), value: 30000 },
  ],
  run: [
    { day: day('2027-01-26'), value: 8200 },
    { day: day('2027-02-02'), value: 18400 },
  ],
  plannedTotal: 30000,
  plannedByToday: 18000,
  runSoFar: 18400,
  other: [],
  firstDay: FIRST,
  lastDay: LAST,
  unplannedWeeks: 0,
}

const LOAD: Accumulated = {
  ...DISTANCE,
  planned: [{ day: day('2027-01-26'), value: 400 }],
  run: [{ day: day('2027-01-26'), value: 450 }],
  plannedTotal: 2100,
  plannedByToday: 1100,
  runSoFar: 1240,
  unplannedWeeks: 1,
}

function draw(over: Partial<PlanAccumulatedProps> = {}) {
  return render(<PlanAccumulated unit="distance" series={DISTANCE} todayDay={TODAY} runsNote={null} {...over} />)
}

const figures = (container: HTMLElement) => Array.from(container.querySelectorAll('dl > div')).map((d) => d.textContent)

describe('PlanAccumulated', () => {
  it('leads with what was run so far against what was planned by today, over the plan in all', () => {
    const { container, unmount } = draw()
    expect(figures(container)).toEqual(['Run so far18.4 of 18.0 km planned by today'])
    expect(screen.getByText('30.0 km planned in all')).toBeInTheDocument()
    expect(container.querySelector('[data-series="run"]')).not.toBeNull()
    expect(container.querySelector('[data-mark="today"]')).not.toBeNull()
    unmount()
    // After the plan there is no planned by today: what was run in all, beside the plan's own total.
    expect(figures(draw({ todayDay: LAST + 1 }).container)).toEqual(['In all18.4 km'])
  })

  it('draws load in TRIMP and says which weeks its planned line leaves out', () => {
    const { container } = draw({ unit: 'load', series: LOAD })
    expect(figures(container)).toEqual(['Run so far1,240 of 1,100 TRIMP planned by today'])
    expect(screen.getByText('One week has no planned TRIMP and adds none.')).toBeVisible()
    expect(container.querySelector('[data-part="key"]')).toHaveTextContent(/^PlannedRun$/)
  })

  it('draws other cardio as a line of its own and leaves it out of the figure', () => {
    const series = { ...LOAD, other: [{ day: day('2027-01-28'), value: 90 }, { day: day('2027-02-01'), value: 170 }] }
    const { container } = draw({ unit: 'load', series })
    expect(figures(container)).toEqual(['Run so far1,240 of 1,100 TRIMP planned by today'])
    expect(container.querySelector('[data-series="other"]')).not.toBeNull()
    expect(container.querySelector('[data-part="key"]')).toHaveTextContent(/^PlannedRunOther cardio$/)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('170 TRIMP of other cardio so far')
    hoverSvgAt(screen.getByRole('img'), dayX(day('2027-01-29'), FIRST, LAST))
    expect(readoutRows(screen.getByTestId('accumulated-load-readout'))['other']).toEqual(['Other cardio', '90 TRIMP'])
  })

  it('measures the run against no plan when no week has a planned load', () => {
    const series = { ...LOAD, planned: [], plannedTotal: 0, plannedByToday: 0, unplannedWeeks: 4 }
    const { container, rerender } = draw({ unit: 'load', series })
    expect(figures(container)).toEqual(['Run so far1,240 TRIMP'])
    expect(screen.getByText('4 weeks have no planned TRIMP and add none.')).toBeVisible()
    expect(container).not.toHaveTextContent('planned in all')
    expect(container.querySelector('[data-part="key"]')).toHaveTextContent(/^Run$/)
    expect(container.querySelector('[data-series="planned"]')).toBeNull()
    expect(container.querySelector('[data-series="run"]')).not.toBeNull()
    expect(screen.getByRole('img')).toHaveAccessibleName(
      'Accumulated load, run, 25 Jan to 21 Feb: 1,240 TRIMP run so far.',
    )
    hoverSvgAt(screen.getByRole('img'), dayX(day('2027-02-02'), FIRST, LAST))
    const readout = screen.getByTestId('accumulated-load-readout')
    expect(readoutRows(readout)).toEqual({ run: ['Run', '450 TRIMP'] })
    expect(readout).toHaveTextContent('No planned load')

    // With no run to draw either, the reasons stand alone.
    const text = 'No run so far has heart rate, so no running load is drawn.'
    rerender(<PlanAccumulated unit="load" series={series} todayDay={TODAY} runsNote={{ text, loading: false }} />)
    expect(container).toHaveTextContent(`4 weeks have no planned TRIMP and add none. ${text}`)
    expect(screen.queryByRole('img')).toBeNull()

    // Other cardio that was weighed is drawn beside the reason.
    const played = { ...series, run: [], runSoFar: 0, other: [{ day: day('2027-01-28'), value: 90 }] }
    rerender(<PlanAccumulated unit="load" series={played} todayDay={TODAY} runsNote={{ text, loading: false }} />)
    expect(screen.getByRole('status')).toHaveTextContent(text)
    expect(container.querySelector('[data-series="run"]')).toBeNull()
    expect(container.querySelector('[data-series="other"]')).not.toBeNull()
    expect(container.querySelector('[data-part="key"]')).toHaveTextContent(/^Other cardio$/)
    expect(figures(container)).toEqual([])
    expect(screen.getByRole('img')).toHaveAccessibleName(
      `Accumulated load, other cardio, 25 Jan to 21 Feb: 90 TRIMP of other cardio so far. ${text}`,
    )
    hoverSvgAt(screen.getByRole('img'), dayX(day('2027-02-02'), FIRST, LAST))
    expect(readoutRows(screen.getByTestId('accumulated-load-readout'))).toEqual({ other: ['Other cardio', '90 TRIMP'] })
  })

  it('draws the plan alone while the runs are not in, and says why', () => {
    const { container } = draw({ runsNote: { text: 'Loading the runs.', loading: true } })
    expect(container.querySelector('[data-series="run"]')).toBeNull()
    expect(container.querySelector('[data-series="planned"]')).not.toBeNull()
    expect(container).toHaveTextContent('Loading the runs.')
    expect(screen.getByRole('img')).toHaveAccessibleName(/Loading the runs\.$/)
    // The figure keeps its place without a value.
    expect(figures(container)).toEqual(['Run so far– of 18.0 km planned by today'])
  })

  it('steps the run line on each run day and ends it today', () => {
    const { container } = draw()
    const xs = (series: string) =>
      (container.querySelector(`[data-series="${series}"]`)?.getAttribute('points') ?? '')
        .split(' ')
        .map((p) => Number(p.split(',')[0]))
    // The run line ends at today's x, short of the planned line's end at the race.
    expect(Math.max(...xs('run'))).toBeLessThan(Math.max(...xs('planned')))
    // Start, two steps of two vertices each, end.
    expect(xs('run')).toHaveLength(6)
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('accumulated-distance-readout')
    const svg = () => screen.getByRole('img')

    it('states the totals planned and run by the day under the pointer', () => {
      draw()
      hoverSvgAt(svg(), dayX(day('2027-02-02'), FIRST, LAST))
      expect(readout().querySelector('p')).toHaveTextContent('2 February 2027')
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '18.0 km'], run: ['Run', '18.4 km'] })
      // The first day, before either line has stepped, reads zeros.
      hoverSvgAt(svg(), dayX(FIRST, FIRST, LAST))
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '0.0 km'], run: ['Run', '0.0 km'] })
      leaveSvg(svg())
      expect(screen.queryByTestId('accumulated-distance-readout')).toBeNull()
    })

    it('states no run past today, where the run line ends', () => {
      draw()
      hoverSvgAt(svg(), dayX(day('2027-02-10'), FIRST, LAST))
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '30.0 km'] })
    })

    it('reads the load view in TRIMP', () => {
      draw({ unit: 'load', series: LOAD })
      hoverSvgAt(svg(), dayX(day('2027-01-26'), FIRST, LAST))
      expect(readoutRows(screen.getByTestId('accumulated-load-readout'))).toEqual({
        planned: ['Planned', '400 TRIMP'],
        run: ['Run', '450 TRIMP'],
      })
    })
  })
})
