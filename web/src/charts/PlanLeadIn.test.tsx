import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../format'
import { PlanLeadIn } from './PlanLeadIn'
import type { LeadInWeek } from './planShapeMath'
import { chartSvg, hoverSvgAt, readoutNotes, readoutRows, weekCentreX } from './svgHoverTestUtils'

const START = calendarDayOfDate('2026-01-05')

function week(i: number, over: Partial<LeadInWeek> = {}): LeadInWeek {
  return {
    startDay: START + 7 * i,
    byCategory: { easy: 0, long: 0, intervals: 0, all_out: 0, unclassified: 0 },
    totalM: 0,
    runCount: 0,
    qualityCount: 0,
    longestM: null,
    records: [],
    ...over,
  }
}

const WEEKS: LeadInWeek[] = [
  week(0, {
    byCategory: { easy: 12000, long: 16000, intervals: 8000, all_out: 0, unclassified: 0 },
    totalM: 36000,
    runCount: 3,
    qualityCount: 1,
    longestM: 16000,
  }),
  week(1, {
    byCategory: { easy: 10000, long: 0, intervals: 0, all_out: 5000, unclassified: 2000 },
    totalM: 17000,
    runCount: 3,
    qualityCount: 1,
    longestM: 10000,
    records: [{ activityId: 'b', distanceM: 5000, distanceKeys: ['5k'] }],
  }),
  ...[2, 3, 4, 5, 6, 7].map((i) => week(i)),
]

describe('PlanLeadIn', () => {
  it('stacks each week by effort and keeps an empty week as an empty slot', () => {
    const { container } = render(<PlanLeadIn weeks={WEEKS} />)
    const kinds = (w: string) =>
      Array.from(container.querySelectorAll(`[data-week="${w}"][data-segment]`)).map((r) => r.getAttribute('data-segment'))
    expect(kinds('1')).toEqual(['easy', 'long', 'intervals'])
    expect(kinds('2')).toEqual(['easy', 'all_out', 'unclassified'])
    expect(kinds('3')).toEqual([])
    // Every week keeps its slot and its label.
    expect(container.querySelectorAll('[data-slot]')).toHaveLength(8)
  })

  it('marks a week holding a record run with that run\'s distance', () => {
    const { container } = render(<PlanLeadIn weeks={WEEKS} />)
    expect(container.querySelectorAll('[data-mark="record"]')).toHaveLength(1)
    expect(container.querySelector('[data-mark="record"]')?.getAttribute('data-week')).toBe('2')
    expect(screen.getByText('PR 5.0 km')).toBeInTheDocument()
  })

  it('has an accessible name and states every week', () => {
    render(<PlanLeadIn weeks={WEEKS} />)
    const label = screen.getByRole('img', { name: /^Run distance per week/ }).getAttribute('aria-label') ?? ''
    expect(label).toContain('week of 5 Jan: 36.0 km in 3 runs, 12.0 km easy, 16.0 km long, 8.0 km intervals')
    expect(label).toContain('week of 12 Jan: 17.0 km in 3 runs')
    expect(label).toContain('a record over 5 km on a 5.0 km run')
    expect(label).toContain('week of 19 Jan: no runs')
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('plan-lead-in-readout')

    it("lists a week's efforts top first with their shares, its runs and its records", () => {
      render(<PlanLeadIn weeks={WEEKS} />)
      hoverSvgAt(chartSvg(/Run distance per week/), weekCentreX(8, 1))
      expect(readout().querySelector('p')).toHaveTextContent('Week of 12 Jan')
      expect(readoutRows(readout())).toEqual({
        unclassified: ['Unclassified', '2.0 km', '12%'],
        all_out: ['All-out', '5.0 km', '29%'],
        easy: ['Easy or steady', '10.0 km', '59%'],
        total: ['In all', '17.0 km', ''],
      })
      expect(readoutNotes(readout())[0]).toBe('3 runs')
      expect(readoutNotes(readout())[1]).toMatch(/^Record over .+ on a 5.0 km run$/)
    })

    it('says a week off had no runs', () => {
      render(<PlanLeadIn weeks={WEEKS} />)
      hoverSvgAt(chartSvg(/Run distance per week/), weekCentreX(8, 5))
      expect(readoutRows(readout())).toEqual({})
      expect(readoutNotes(readout())).toEqual(['No runs'])
    })
  })
})
