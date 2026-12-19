import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../format'
import type { Accumulated } from '../components/plan/planProgressMath'
import { LOAD_ASSUMPTION, PlanAccumulated } from './PlanAccumulated'
import { dayX, hoverSvgAt, leaveSvg, readoutRows } from './svgHoverTestUtils'

const day = calendarDayOfDate
const FIRST = day('2027-01-25')
const RACE = day('2027-02-21')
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
  firstDay: FIRST,
  raceDay: RACE,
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

function draw(over: { distanceNote?: string | null; loadNote?: string | null } = {}) {
  return render(
    <PlanAccumulated
      distance={DISTANCE}
      load={LOAD}
      todayDay={TODAY}
      distanceNote={over.distanceNote ?? null}
      loadNote={over.loadNote ?? null}
    />,
  )
}

describe('PlanAccumulated', () => {
  it('shows distance by default, run so far against planned by today and in all', () => {
    draw()
    const distance = screen.getByTestId('accumulated-distance')
    expect(screen.getByRole('radio', { name: 'Distance' })).toBeChecked()
    expect(distance.closest('[data-view]')).toHaveAttribute('data-view', 'distance')
    expect(distance).toHaveTextContent('Run so far18.4 km')
    expect(distance).toHaveTextContent('Planned by today18.0 km')
    expect(distance).toHaveTextContent('Planned in all30.0 km')
    expect(distance.querySelector('[data-series="run"]')).not.toBeNull()
    expect(distance.querySelector('[data-mark="today"]')).not.toBeNull()
  })

  it('swaps to load in place and states the assumption its planned line rests on', () => {
    draw()
    fireEvent.click(screen.getByRole('radio', { name: 'Load' }))
    const load = screen.getByTestId('accumulated-load')
    expect(load.closest('[data-view]')).toHaveAttribute('data-view', 'load')
    expect(load).toHaveTextContent('Run so far1,240 TRIMP')
    // The weeks the line leaves out are read now; how it is priced folds.
    expect(within(load).getByText('One week has no planned TRIMP and adds none.')).toBeVisible()
    const assumption = within(load).getByText(LOAD_ASSUMPTION)
    expect(assumption).not.toBeVisible()
    expect(assumption.closest('details')).not.toBeNull()
  })

  it('draws the plan alone while the runs are not in, and says why', () => {
    draw({ distanceNote: 'Loading the runs.' })
    const distance = screen.getByTestId('accumulated-distance')
    expect(distance.querySelector('[data-series="run"]')).toBeNull()
    expect(distance.querySelector('[data-series="planned"]')).not.toBeNull()
    expect(distance).toHaveTextContent('Loading the runs.')
    expect(distance).not.toHaveTextContent('Run so far')
  })

  it('steps the run line on each run day and ends it today', () => {
    draw()
    const run = screen.getByTestId('accumulated-distance').querySelector('[data-series="run"]')
    const xs = (run?.getAttribute('points') ?? '').split(' ').map((p) => Number(p.split(',')[0]))
    const planned = screen.getByTestId('accumulated-distance').querySelector('[data-series="planned"]')
    const plannedXs = (planned?.getAttribute('points') ?? '').split(' ').map((p) => Number(p.split(',')[0]))
    // The run line ends at today's x, short of the planned line's end at the race.
    expect(Math.max(...xs)).toBeLessThan(Math.max(...plannedXs))
    // Start, two steps of two vertices each, end.
    expect(xs).toHaveLength(6)
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('accumulated-distance-readout')
    const svg = () => within(screen.getByTestId('accumulated-distance')).getByRole('img')

    it('states the totals planned and run by the day under the pointer', () => {
      draw()
      hoverSvgAt(svg(), dayX(day('2027-02-02'), FIRST, RACE))
      expect(readout().querySelector('p')).toHaveTextContent('2 February 2027')
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '18.0 km'], run: ['Run', '18.4 km'] })
      // The first day, before either line has stepped, reads zeros.
      hoverSvgAt(svg(), dayX(FIRST, FIRST, RACE))
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '0.0 km'], run: ['Run', '0.0 km'] })
      leaveSvg(svg())
      expect(screen.queryByTestId('accumulated-distance-readout')).toBeNull()
    })

    it('states no run past today, where the run line ends', () => {
      draw()
      hoverSvgAt(svg(), dayX(day('2027-02-10'), FIRST, RACE))
      expect(readoutRows(readout())).toEqual({ planned: ['Planned', '30.0 km'] })
    })

    it('reads the load view in TRIMP', () => {
      draw()
      const load = within(screen.getByTestId('accumulated-load')).getByRole('img')
      hoverSvgAt(load, dayX(day('2027-01-26'), FIRST, RACE))
      expect(readoutRows(screen.getByTestId('accumulated-load-readout'))).toEqual({
        planned: ['Planned', '400 TRIMP'],
        run: ['Run', '450 TRIMP'],
      })
    })
  })
})
