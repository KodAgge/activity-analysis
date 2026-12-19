import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../format'
import { PlanAerobic } from './PlanAerobic'
import { dayX, hoverSvgAt, readoutNotes, readoutRows } from './svgHoverTestUtils'

const day = calendarDayOfDate
const FIRST = day('2026-07-06')
const LAST = day('2026-09-20')

/** Two heart rate lines with a gap between them, and one lone decoupling reading. */
const HEART_RATE = [
  [
    { day: day('2026-08-10'), value: 156.4 },
    { day: day('2026-08-17'), value: 155 },
  ],
  [{ day: day('2026-09-01'), value: 153.2 }],
]
const DECOUPLING = [[{ day: day('2026-08-17'), value: 6.25 }]]

describe('PlanAerobic', () => {
  const readout = () => screen.getByTestId('plan-aerobic-readout')
  const svg = () => screen.getByRole('img', { name: /Aerobic fitness/ })

  it('states both series on a day each has a reading', () => {
    render(<PlanAerobic heartRate={HEART_RATE} decoupling={DECOUPLING} firstDay={FIRST} lastDay={LAST} />)
    hoverSvgAt(svg(), dayX(day('2026-08-17'), FIRST, LAST))
    expect(readout().querySelector('p')).toHaveTextContent('17 August 2026')
    expect(readoutRows(readout())).toEqual({
      'heart-rate': ['Heart rate', '155 bpm', '42-day mean'],
      decoupling: ['Decoupling, long runs', '+6.3%', '90-day mean'],
    })
    expect(readoutNotes(readout())).toEqual(['At the median reference pace'])
  })

  it('states only the series with a reading that day, across a gap in the line', () => {
    render(<PlanAerobic heartRate={HEART_RATE} decoupling={DECOUPLING} firstDay={FIRST} lastDay={LAST} />)
    hoverSvgAt(svg(), dayX(day('2026-08-28'), FIRST, LAST))
    expect(readout().querySelector('p')).toHaveTextContent('1 September 2026')
    expect(readoutRows(readout())).toEqual({ 'heart-rate': ['Heart rate', '153 bpm', '42-day mean'] })
  })

  it('reads a lone decoupling reading without the heart rate note', () => {
    render(<PlanAerobic heartRate={[]} decoupling={DECOUPLING} firstDay={FIRST} lastDay={LAST} />)
    hoverSvgAt(svg(), 60)
    expect(readoutRows(readout())).toEqual({ decoupling: ['Decoupling, long runs', '+6.3%', '90-day mean'] })
    expect(readoutNotes(readout())).toEqual([])
  })
})
