import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { chartSvg, hoverSvgAt, leaveSvg, readoutNotes, readoutRows } from './svgHoverTestUtils'
import { WeeklyDistance } from './WeeklyDistance'
import { weeklyDistancePlot, type DistanceWeek } from './weeklyDistanceMath'

const TODAY = '2026-08-19'

const WEEKS: DistanceWeek[] = [
  { period_start: '2026-07-27', runs: 4, distance_m: 20_000, moving_time_s: 6000 },
  { period_start: '2026-08-03', runs: 0, distance_m: 0, moving_time_s: 0 },
  { period_start: '2026-08-10', runs: 3, distance_m: 30_000, moving_time_s: 9000 },
  { period_start: '2026-08-17', runs: 1, distance_m: 7500, moving_time_s: 2250 },
]
const NO_RUNS = WEEKS.map((w) => ({ ...w, runs: 0, distance_m: 0, moving_time_s: 0 }))

const PLOT = weeklyDistancePlot(600)

const chart = () => chartSvg(/Distance run each week/)
const marks = (mark: string) => Array.from(chart().querySelectorAll(`[data-mark="${mark}"]`))
const attr = (element: Element | undefined, name: string) => Number(element?.getAttribute(name))
const labels = (kind: string) => Array.from(chart().querySelectorAll(`[data-label="${kind}"]`), (t) => t.textContent)
const panel = () => screen.getByRole('group', { name: 'Weekly distance' })
const readout = () => screen.queryByTestId('weekly-distance-readout')
const heading = () => readout()?.querySelector('p')?.textContent

describe('WeeklyDistance', () => {
  it('draws one mark per week, the week off on zero and the highest week on the top rule', () => {
    render(<WeeklyDistance weeks={WEEKS} today={TODAY} />)
    const weeks = marks('week')
    expect(weeks).toHaveLength(3)
    expect(attr(weeks[1], 'cy')).toBe(PLOT.bottom)
    expect(attr(weeks[2], 'cy')).toBe(PLOT.top)
    expect(marks('rule')).toHaveLength(3)
    expect(labels('distance')).toEqual(['0 km', '15.0 km', '30.0 km'])
  })

  it('marks the latest week with a halo and a line down to the axis', () => {
    render(<WeeklyDistance weeks={WEEKS} today={TODAY} />)
    const [latest] = marks('latest')
    const [drop] = marks('drop')
    expect(attr(latest, 'cx')).toBe(PLOT.right)
    expect(attr(marks('halo')[0], 'cy')).toBe(attr(latest, 'cy'))
    expect(attr(drop, 'y1')).toBe(attr(latest, 'cy'))
    expect(attr(drop, 'y2')).toBe(PLOT.bottom)
  })

  it('draws a history without runs as points on one zero rule', () => {
    render(<WeeklyDistance weeks={NO_RUNS} today={TODAY} />)
    expect(labels('distance')).toEqual(['0 km'])
    for (const mark of [...marks('week'), ...marks('latest')]) expect(attr(mark, 'cy')).toBe(PLOT.bottom)
  })

  it('draws a single week as the latest one', () => {
    render(<WeeklyDistance weeks={WEEKS.slice(-1)} today={TODAY} />)
    expect(marks('week')).toHaveLength(0)
    expect(attr(marks('latest')[0], 'cx')).toBe(PLOT.right)
    expect(labels('month')).toEqual(['Aug'])
  })

  it('reads the week under the pointer, and that the current one is unfinished', () => {
    render(<WeeklyDistance weeks={WEEKS} today={TODAY} />)
    hoverSvgAt(chart(), PLOT.right)
    expect(heading()).toBe('Week of 17 August 2026, so far')
    expect(readoutRows(readout() as HTMLElement)).toEqual({
      distance: ['Distance', '7.50 km'],
      'moving-time': ['Moving time', '37:30'],
      runs: ['Runs', '1'],
    })

    const step = PLOT.right / 15
    hoverSvgAt(chart(), PLOT.right - 2 * step)
    expect(heading()).toBe('Week of 3 August 2026')
    expect(readoutNotes(readout() as HTMLElement)).toEqual(['No runs'])

    // The latest week's dot reads on its right half too, and the ladder beside it does not.
    hoverSvgAt(chart(), PLOT.right + 5)
    expect(heading()).toBe('Week of 17 August 2026, so far')
    hoverSvgAt(chart(), PLOT.right + 30)
    expect(readout()).toBeNull()

    hoverSvgAt(chart(), PLOT.right)
    leaveSvg(chart())
    expect(readout()).toBeNull()
  })

  it('says a current week without a run has none yet', () => {
    render(<WeeklyDistance weeks={NO_RUNS} today={TODAY} />)
    hoverSvgAt(chart(), PLOT.right)
    expect(readoutNotes(readout() as HTMLElement)).toEqual(['No runs yet'])
  })

  it('reads week by week from the keyboard, stopping at both ends', () => {
    render(<WeeklyDistance weeks={WEEKS} today={TODAY} />)
    // jsdom never matches `:focus-visible`, so what focus alone reads is
    // `tests/weeklyDistance.spec.ts`'s; the keys start from the latest week.
    act(() => panel().focus())
    fireEvent.keyDown(panel(), { key: 'ArrowRight' })
    expect(heading()).toBe('Week of 17 August 2026, so far')
    fireEvent.keyDown(panel(), { key: 'ArrowLeft' })
    expect(heading()).toBe('Week of 10 August 2026')
    fireEvent.keyDown(panel(), { key: 'Home' })
    fireEvent.keyDown(panel(), { key: 'ArrowLeft' })
    expect(heading()).toBe('Week of 27 July 2026')
    fireEvent.keyDown(panel(), { key: 'End' })
    expect(heading()).toBe('Week of 17 August 2026, so far')
    act(() => panel().blur())
    expect(readout()).toBeNull()
  })

  it('steps from the week under the pointer, and gives the pointer back its week when it moves', () => {
    render(<WeeklyDistance weeks={WEEKS} today={TODAY} />)
    hoverSvgAt(chart(), PLOT.right)
    fireEvent.keyDown(panel(), { key: 'ArrowLeft' })
    expect(heading()).toBe('Week of 10 August 2026')
    hoverSvgAt(chart(), PLOT.right)
    expect(heading()).toBe('Week of 17 August 2026, so far')
  })

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])('leaves a key pressed with %s to the browser', (modifier) => {
    render(<WeeklyDistance weeks={WEEKS} today={TODAY} />)
    act(() => panel().focus())
    fireEvent.keyDown(panel(), { key: 'ArrowLeft' })
    expect(heading()).toBe('Week of 10 August 2026')
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      // `fireEvent` answers false when the handler prevented the default.
      expect(fireEvent.keyDown(panel(), { key, [modifier]: true })).toBe(true)
      expect(heading()).toBe('Week of 10 August 2026')
    }
    expect(fireEvent.keyDown(panel(), { key: 'ArrowLeft' })).toBe(false)
    expect(heading()).toBe('Week of 3 August 2026')
  })
})
