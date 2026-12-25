import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlanIntensity } from './PlanIntensity'
import type { MixWeek } from './planShapeMath'
import { chartSvg, hoverSvgAt, readoutRows, weekCentreX } from './svgHoverTestUtils'

const WEEKS: MixWeek[] = [
  { startDate: '2026-03-02', easyM: 20000, qualityM: 6000, raceM: 0, outlineM: null },
  { startDate: '2026-03-09', easyM: 18000, qualityM: 4000, raceM: 3000, outlineM: null },
  { startDate: '2026-03-16', easyM: 0, qualityM: 0, raceM: 0, outlineM: 30000 },
]

const FIRST_WEEK = { kind: 'week', start: '2026-03-02' } as const

function segments(container: HTMLElement, week: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of Array.from(container.querySelectorAll(`[data-week="${week}"]`))) {
    out[r.getAttribute('data-segment') ?? ''] = Number(r.getAttribute('height'))
  }
  return out
}

describe('PlanIntensity', () => {
  it('stacks each detailed week by intensity and draws an outline week as one bar', () => {
    const { container } = render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
    const w1 = segments(container, '1')
    expect(Object.keys(w1).sort()).toEqual(['easy', 'quality'])
    expect((w1.easy ?? 0) / (w1.quality ?? 1)).toBeCloseTo(20 / 6, 6)
    expect(Object.keys(segments(container, '2')).sort()).toEqual(['easy', 'quality', 'race'])
    expect(Object.keys(segments(container, '3'))).toEqual(['outline'])
    expect(screen.getByText('W3')).toBeInTheDocument()
  })

  it('stacks the segments without gaps, easy at the bottom', () => {
    const { container } = render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
    const rect = (s: string) => container.querySelector(`[data-week="2"][data-segment="${s}"]`)
    const easyTop = Number(rect('easy')?.getAttribute('y'))
    const qualityBottom = Number(rect('quality')?.getAttribute('y')) + Number(rect('quality')?.getAttribute('height'))
    expect(qualityBottom).toBeCloseTo(easyTop, 6)
  })

  it('keys the three intensities, and not yet detailed when a week is an outline', () => {
    const { container } = render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
    const key = Array.from(container.querySelectorAll('ul li')).map((li) => li.textContent)
    expect(key).toEqual(['Easy', 'Quality', 'Race or trial', 'Not yet detailed'])
  })

  it("leads with this week's planned distance and its kinds, over the detailed weeks' kilometres of each", () => {
    const { container, rerender } = render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
    const figures = () => Array.from(container.querySelectorAll('dl > div')).map((d) => d.textContent)
    expect(figures()).toEqual(['This week26.0 km planned20.0 easy, 6.0 quality'])
    expect(screen.getByText('Written out so far: 38.0 km easy, 10.0 quality, 3.0 race or trial')).toBeInTheDocument()
    rerender(<PlanIntensity moment={{ kind: 'week', start: '2026-03-16' }} weeks={WEEKS} />)
    expect(figures()).toEqual(['This week30.0 km plannednot yet detailed'])
    rerender(<PlanIntensity moment={{ kind: 'after' }} weeks={WEEKS} />)
    expect(figures()).toEqual([])
  })

  it('has an accessible name and states every week', () => {
    render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
    const label = screen.getByRole('img', { name: /^Weekly intensity mix/ }).getAttribute('aria-label') ?? ''
    expect(label).toContain('W1: 26.0 km, 20.0 km easy, 6.0 km quality')
    expect(label).toContain('W2: 25.0 km, 18.0 km easy, 4.0 km quality, 3.0 km race or trial')
    expect(label).toContain('W3: 30.0 km, not yet detailed')
  })

  it('states an absence for a plan with no weeks', () => {
    render(<PlanIntensity moment={FIRST_WEEK} weeks={[]} />)
    expect(screen.queryByRole('img')).toBeNull()
  })

  describe('the hover readout', () => {
    const readout = () => screen.getByTestId('plan-intensity-readout')

    it("lists a detailed week's intensities top first with each one's share, and the week in all", () => {
      render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
      hoverSvgAt(chartSvg(/Weekly intensity mix/), weekCentreX(3, 1))
      expect(readout().querySelector('p')).toHaveTextContent('W2 · week of 9 Mar')
      expect(readoutRows(readout())).toEqual({
        race: ['Race or trial', '3.0 km', '12%'],
        quality: ['Quality', '4.0 km', '16%'],
        easy: ['Easy', '18.0 km', '72%'],
        total: ['In all', '25.0 km', ''],
      })
    })

    it('reads an outline week as its one bar, not yet detailed', () => {
      render(<PlanIntensity moment={FIRST_WEEK} weeks={WEEKS} />)
      hoverSvgAt(chartSvg(/Weekly intensity mix/), weekCentreX(3, 2))
      expect(readoutRows(readout())).toEqual({ outline: ['Not yet detailed', '30.0 km'] })
    })
  })
})
