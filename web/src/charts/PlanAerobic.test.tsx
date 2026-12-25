import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../format'
import { PlanAerobic } from './PlanAerobic'
import type { PlanAerobicProps } from './PlanAerobic'
import { dayX, hoverSvgAt, readoutNotes, readoutRows } from './svgHoverTestUtils'

const day = calendarDayOfDate

/** Two heart rate lines with a gap between them, a lone VO2max reading and the plan's forecast from the same day. */
const PROPS: PlanAerobicProps = {
  heartRate: [
    [
      { day: day('2026-08-10'), value: 156.4 },
      { day: day('2026-08-17'), value: 155 },
    ],
    [{ day: day('2026-09-01'), value: 153.2 }],
  ],
  vo2max: [[{ day: day('2026-08-17'), value: 47 }]],
  forecast: [
    { day: day('2026-08-17'), value: 46.8 },
    { day: day('2026-09-20'), value: 48.1 },
  ],
  firstDay: day('2026-07-06'),
  raceDay: day('2026-09-20'),
}

describe('PlanAerobic', () => {
  const readout = () => screen.getByTestId('plan-aerobic-readout')
  const hover = (date: string) =>
    hoverSvgAt(screen.getByRole('img', { name: /Aerobic fitness/ }), dayX(day(date), PROPS.firstDay, PROPS.raceDay))

  it('states every series with a value that day, measured before expected', () => {
    render(<PlanAerobic {...PROPS} />)
    hover('2026-08-17')
    expect(readout().querySelector('p')).toHaveTextContent('17 August 2026')
    expect(readoutRows(readout())).toEqual({
      'heart-rate': ['Heart rate', '155 bpm', '42-day mean'],
      'measured-vo2max': ['Garmin VO2max', '47', 'measured'],
      'expected-vo2max': ['Garmin VO2max', '46.8', 'expected'],
    })
    expect(readoutNotes(readout())).toEqual(['At the median reference pace'])
  })

  it('states the forecast alone on race day, without the heart rate note', () => {
    render(<PlanAerobic {...PROPS} />)
    hover('2026-09-20')
    expect(readoutRows(readout())).toEqual({ 'expected-vo2max': ['Garmin VO2max', '48.1', 'expected'] })
    expect(readoutNotes(readout())).toEqual([])
  })

  it('is as tall with one panel, either of them, or none yet as with both', () => {
    const drawn = (over: Partial<PlanAerobicProps>) => {
      const { container, unmount } = render(<PlanAerobic {...PROPS} {...over} />)
      const found = {
        height: Number(screen.getByRole('img').getAttribute('viewBox')?.split(' ')[3]),
        panels: Array.from(container.querySelectorAll('[data-panel]'), (p) => p.getAttribute('data-panel')),
        key: container.querySelector('[data-part="key"]')?.textContent ?? null,
      }
      unmount()
      return found
    }
    const loading = { text: 'Loading.', loading: true }
    const none = { heartRate: [], vo2max: [], forecast: [] }
    expect(drawn({})).toEqual({ height: 224, panels: ['heart-rate', 'vo2max'], key: 'Expected' })
    expect(drawn({ vo2max: [], forecast: [] })).toEqual({ height: 224, panels: ['heart-rate'], key: null })
    expect(drawn({ heartRate: [], forecast: [] })).toEqual({ height: 224, panels: ['vo2max'], key: null })
    expect(drawn({ ...none, heartRateStatus: loading, vo2maxStatus: loading })).toEqual({
      height: 224,
      panels: ['heart-rate', 'vo2max'],
      key: null,
    })
  })
})
