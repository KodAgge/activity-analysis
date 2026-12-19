import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChartReadout, READOUT_GAP_PX } from './ChartReadout'
import { readoutNotes, readoutRows } from './svgHoverTestUtils'

/** jsdom lays nothing out: give every element the readout's width. */
function withWidth(widthPx: number): void {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(widthPx)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ChartReadout', () => {
  it('names the period and lists each row with its value, in two columns when no row has a third', () => {
    render(
      <ChartReadout
        heading="W2 · week of 24 Aug"
        rows={[
          { key: 'planned', name: 'Planned', value: '28.5 km' },
          { key: 'run', name: 'Run', value: '20.8 km' },
        ]}
        anchorPx={100}
        panelWidthPx={400}
        testId="readout"
      />,
    )
    const readout = screen.getByTestId('readout')
    expect(readout).toHaveAttribute('aria-hidden', 'true')
    expect(readout.querySelector('p')).toHaveTextContent('W2 · week of 24 Aug')
    expect(readoutRows(readout)).toEqual({ planned: ['Planned', '28.5 km'], run: ['Run', '20.8 km'] })
  })

  it('gives every row the third column once one has it, with a total and notes under the rows', () => {
    render(
      <ChartReadout
        heading="August 2026"
        rows={[
          { key: 'z2', name: 'Zone 2', value: '1 h 00 min', extra: '60%' },
          { key: 'z1', name: 'Zone 1', value: '40 min' },
        ]}
        total={{ key: 'total', name: 'In all', value: '1 h 40 min' }}
        notes={['4 runs']}
        anchorPx={100}
        panelWidthPx={400}
        testId="readout"
      />,
    )
    const readout = screen.getByTestId('readout')
    expect(readoutRows(readout)).toEqual({
      z2: ['Zone 2', '1 h 00 min', '60%'],
      z1: ['Zone 1', '40 min', ''],
      total: ['In all', '1 h 40 min', ''],
    })
    expect(readoutNotes(readout)).toEqual(['4 runs'])
  })

  it('draws no grid for a period with nothing to list, only its note', () => {
    render(<ChartReadout heading="Week of 20 Jul" rows={[]} notes={['No runs']} anchorPx={0} panelWidthPx={300} testId="readout" />)
    const readout = screen.getByTestId('readout')
    expect(readout.querySelector('[data-columns]')).toBeNull()
    expect(readoutNotes(readout)).toEqual(['No runs'])
  })

  it('stands right of the anchor, left of it near the right edge, and inside the panel on a narrow phone', () => {
    withWidth(150)
    const { rerender } = render(
      <ChartReadout heading="h" rows={[]} anchorPx={40} panelWidthPx={328} testId="readout" />,
    )
    const left = () => screen.getByTestId('readout').style.left
    expect(left()).toBe(`${String(40 + READOUT_GAP_PX)}px`)
    rerender(<ChartReadout heading="h" rows={[]} anchorPx={300} panelWidthPx={328} testId="readout" />)
    expect(left()).toBe(`${String(300 - READOUT_GAP_PX - 150)}px`)
    // Fits on neither side of a pointer in the middle: kept inside the panel.
    rerender(<ChartReadout heading="h" rows={[]} anchorPx={160} panelWidthPx={200} testId="readout" />)
    expect(left()).toBe('50px')
  })
})
