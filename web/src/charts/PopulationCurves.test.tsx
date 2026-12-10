import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { components } from '../api/schema'
import { PopulationCurves, type PopulationCurve } from './PopulationCurves'

type Vo2maxBand = components['schemas']['Vo2maxBand']

function band(id: string, over: Partial<Vo2maxBand>): Vo2maxBand {
  return {
    population_id: id,
    sex: 'male',
    from_age: 25,
    to_age: 29,
    n: 1000,
    mean: null,
    sd: null,
    anchors: [],
    lowest_percentile: 10,
    highest_percentile: 90,
    ...over,
  }
}

const ANCHORS = [
  { vo2max: 30, percentile: 10 },
  { vo2max: 35, percentile: 25 },
  { vo2max: 39, percentile: 40 },
  { vo2max: 44, percentile: 60 },
  { vo2max: 49, percentile: 75 },
  { vo2max: 56, percentile: 90 },
]

function curve(
  id: string,
  name: string,
  slot: 1 | 2 | 3,
  percentile: number,
  beyond: string | null,
  b: Vo2maxBand,
): PopulationCurve {
  return {
    population: {
      population_id: id,
      name,
      population: `Synthetic people of ${name}`,
      test: `The ${name} test`,
      citation: 'c',
      licence: 'CC BY',
      url: 'u',
    },
    placed: { population_id: id, band_from_age: b.from_age, band_to_age: b.to_age, percentile, beyond },
    slot,
    band: b,
  }
}

const CURVES = [
  curve('hunt', 'Treadmill', 1, 37.8, null, band('hunt', { from_age: 20, n: 199, mean: 54.4, sd: 8.4, lowest_percentile: 1, highest_percentile: 99 })),
  curve('eb', 'Cycle one', 2, 64.6, null, band('eb', { anchors: ANCHORS.map((a) => ({ ...a, vo2max: a.vo2max + 5 })) })),
  curve('astrand', 'Cycle two', 3, 90, 'above', band('astrand', { anchors: ANCHORS })),
]

function renderCurves() {
  return render(<PopulationCurves curves={CURVES} reading={{ vo2max: 51.6, reported: 52 }} ariaLabel="Garmin against three" />)
}

describe('PopulationCurves', () => {
  it('draws one curve and one dot per population, each in its own slot, and labels the reading', () => {
    renderCurves()
    const chart = screen.getByRole('img', { name: 'Garmin against three' })
    const paths = within(chart).getAllByTestId('population-curve')
    expect(paths.map((p) => p.getAttribute('stroke'))).toEqual(['var(--series-1)', 'var(--series-2)', 'var(--series-3)'])
    expect(chart).toHaveTextContent('Garmin 52')
    const dots = within(chart).getAllByTestId('population-dot')
    expect(dots.map((d) => d.textContent)).toEqual(['38th', '65th', 'over 90th'])
    // Past the table: a hollow dot, the page inside a ring of the population's colour.
    const hollow = dots[2]?.querySelector('circle')
    expect(hollow?.getAttribute('fill')).toBe('var(--page)')
    expect(hollow?.getAttribute('stroke')).toBe('var(--series-3)')
    expect(dots[0]?.querySelector('circle')?.getAttribute('fill')).toBe('var(--series-1)')
  })

  it('stops each curve where its band stops resolving', () => {
    renderCurves()
    const [normal, , anchored] = screen.getAllByTestId('population-curve')
    // 65 segments' worth of points for the normal band, six for the anchored one.
    expect(normal?.getAttribute('d')?.split(/[ML]/).filter((s) => s !== '')).toHaveLength(65)
    expect(anchored?.getAttribute('d')?.split(/[ML]/).filter((s) => s !== '')).toHaveLength(6)
  })

  it('keys every population with its test', () => {
    renderCurves()
    const key = screen.getByRole('list', { name: 'Populations' })
    const entries = within(key).getAllByRole('listitem')
    expect(entries.map((e) => e.textContent)).toEqual([
      'TreadmillThe Treadmill test',
      'Cycle oneThe Cycle one test',
      'Cycle twoThe Cycle two test',
    ])
  })

  it('carries every placement in a table for assistive technology', () => {
    renderCurves()
    const table = screen.getByRole('table', { name: 'VO2max against published populations' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getAllByRole('cell').at(-1)?.textContent)).toEqual([
      'about the 38th percentile',
      'about the 65th percentile',
      'above the 90th percentile',
    ])
    expect(rows[0]).toHaveTextContent('men 20-29')
    expect(rows[0]).toHaveTextContent('Synthetic people of Treadmill')
  })

  it('shows who was tested for a population its key entry is focused on, and lifts its curve', () => {
    renderCurves()
    expect(screen.queryByTestId('population-readout')).toBeNull()
    fireEvent.focus(screen.getByRole('button', { name: /Cycle one/ }))
    const readout = screen.getByTestId('population-readout')
    expect(readout).toHaveTextContent('Synthetic people of Cycle one')
    expect(readout).toHaveTextContent('Compared with men 25-29, 1,000 people')
    expect(readout).toHaveTextContent('Garmin 52: about the 65th percentile')
    const groups = screen.getByRole('img', { name: 'Garmin against three' }).querySelectorAll('g[data-population="hunt"]')
    for (const g of Array.from(groups)) expect(g.getAttribute('class')).toMatch(/curveMuted/)
    fireEvent.blur(screen.getByRole('button', { name: /Cycle one/ }))
    expect(screen.queryByTestId('population-readout')).toBeNull()
  })

  it('shows the readout for a curve the pointer is over', () => {
    renderCurves()
    const hit = screen
      .getByRole('img', { name: 'Garmin against three' })
      .querySelector('g[data-population="hunt"] path:last-child')
    if (hit === null) throw new Error('no hit target')
    fireEvent.mouseEnter(hit)
    expect(screen.getByTestId('population-readout')).toHaveTextContent('Treadmill')
    fireEvent.mouseLeave(hit)
    expect(screen.queryByTestId('population-readout')).toBeNull()
  })
})
