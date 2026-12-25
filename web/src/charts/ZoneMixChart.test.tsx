import { act, render, screen } from '@testing-library/react'
import type uPlot from 'uplot'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'
import { ZoneMixChart } from './ZoneMixChart'
import { lastInstance, uPlotInstances } from '../testFixtures'

type LoadWeek = components['schemas']['LoadWeek']

/** `TrainingLoadChart.test.tsx`'s harness: uPlot needs a layout engine jsdom lacks. */
vi.mock('uplot', async () => ({ default: (await import('../testFixtures')).MockUPlot }))
vi.mock('uplot/dist/uPlot.min.css', () => ({}))
// A token resolves to its own name, so a test can say which token a mark took.
vi.mock('./cssVar', () => ({ cssVar: (name: string) => name }))

beforeEach(() => {
  uPlotInstances.length = 0
})

function week(weekStart: string, zoneMinutes: number[] | null, overrides: Partial<LoadWeek> = {}): LoadWeek {
  return {
    week_start: weekStart,
    days: 7,
    trimp: 300,
    trimp_running: null,
    ctl_mean: 40,
    atl_mean: 50,
    form_mean: -10,
    distance_m: 30000,
    decayed_days: 0,
    trimp_estimated: 0,
    zone_minutes: zoneMinutes,
    ...overrides,
  }
}

const WEEKS = [
  week('2026-10-26', [60, 30, 30, 20, 10]),
  // Runs without estimated zones: no stack.
  week('2026-11-02', null),
  // Easy running only: one band.
  week('2026-11-09', [45, 0, 0, 0, 0], { days: 3 }),
]
const FIRST_DAY = calendarDayOfDate('2026-10-26')

interface Paint {
  x: number
  y: number
  height: number
  fillStyle: string
  rounded: boolean
}

/** Runs the `drawAxes` hook against a fake uPlot, a day a pixel and a minute a pixel, and records the bars. */
function painted(): Paint[] {
  const paints: Paint[] = []
  let path: number[][] = []
  const ctx = {
    save: () => {},
    restore: () => {},
    clip: () => {},
    rect: () => {},
    fillStyle: '',
    beginPath: () => {
      path = []
    },
    moveTo: (x: number, y: number) => path.push([x, y]),
    lineTo: (x: number, y: number) => path.push([x, y]),
    arcTo: () => {},
    closePath: () => {},
    fill: () => {
      const ys = path.map((p) => p[1] ?? 0)
      const top = Math.min(...ys)
      paints.push({ x: path[0]?.[0] ?? 0, y: top, height: Math.max(...ys) - top, fillStyle: ctx.fillStyle, rounded: true })
    },
    fillRect: (x: number, y: number, _w: number, height: number) =>
      paints.push({ x, y, height, fillStyle: ctx.fillStyle, rounded: false }),
  }
  const fake = {
    ctx,
    bbox: { left: 0, top: 0, width: 600, height: 300 },
    valToPos: (value: number, scale: string) => (scale === 'x' ? value - FIRST_DAY : 300 - value),
  } as unknown as uPlot
  for (const hook of lastInstance().opts.hooks?.drawAxes ?? []) {
    if (typeof hook === 'function') hook(fake)
  }
  // The zero rule is the last fill, in the rules' token.
  return paints.filter((p) => p.fillStyle !== '--chart-rule')
}

function hoverAt(day: string) {
  const hook = lastInstance().opts.hooks?.setCursor?.[0]
  if (typeof hook !== 'function') throw new Error('no setCursor hook')
  act(() => {
    hook({
      cursor: { left: 10 },
      over: { offsetLeft: 0 },
      width: 600,
      posToVal: () => calendarDayOfDate(day) + 0.5,
    } as unknown as uPlot)
  })
}

describe('ZoneMixChart', () => {
  it('stacks zones 1-2, 3 and 4-5 bottom up in the zone ramp, the top band rounded', () => {
    render(<ZoneMixChart days={[]} weeks={WEEKS} ariaLabel="Heart-rate mix" today="2026-11-11" />)
    const first = painted().filter((p) => p.x < 7)
    expect(first.map((p) => p.fillStyle)).toEqual(['--zone-1', '--zone-3', '--zone-5'])
    expect(first.map((p) => p.rounded)).toEqual([false, false, true])
    // 90, 30 and 30 minutes on a minute a pixel, each lower band giving a pixel to the hairline.
    expect(first[0]?.height).toBeCloseTo(89)
    expect(first[1]?.height).toBeCloseTo(29)
    expect(first[2]?.y).toBeCloseTo(300 - 150)
  })

  it('draws no stack for a week without estimated zones, and one band for a week of one', () => {
    render(<ZoneMixChart days={[]} weeks={WEEKS} ariaLabel="Heart-rate mix" today="2026-11-11" />)
    const paints = painted()
    expect(paints.filter((p) => p.x >= 7 && p.x < 14)).toEqual([])
    const last = paints.filter((p) => p.x >= 14)
    expect(last.map((p) => [p.fillStyle, p.rounded])).toEqual([['--zone-1', true]])
  })

  it('keys the three bands and sums the period for assistive technology', () => {
    render(<ZoneMixChart days={[]} weeks={WEEKS} ariaLabel="Heart-rate mix" today="2026-11-11" />)
    expect(screen.getByRole('list', { name: 'Heart-rate mix legend' })).toHaveTextContent('Zones 1-2Zone 3Zones 4-5Minutes a week')
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'Heart-rate mix. 3 h 15 min with heart rate over 3 weeks: 69% in zones 1-2, 15% in zone 3, 15% in zones 4-5.',
    )
  })

  it('reads a week’s minutes and shares, an unknown week as such, and the week in progress as so far', () => {
    render(<ZoneMixChart days={[]} weeks={WEEKS} ariaLabel="Heart-rate mix" today="2026-11-11" />)
    hoverAt('2026-10-28')
    const readout = screen.getByTestId('zone-mix-readout')
    expect(readout).toHaveTextContent('Week of 26 October 2026')
    expect(readout).toHaveTextContent('Zones 4-530 min, 20%')
    expect(readout).toHaveTextContent('Zones 1-21 h 30 min, 60%')
    expect(readout).toHaveTextContent('In all2 h 30 min')
    hoverAt('2026-11-03')
    expect(screen.getByTestId('zone-mix-readout')).toHaveTextContent('No estimated zones')
    hoverAt('2026-11-10')
    expect(screen.getByTestId('zone-mix-readout')).toHaveTextContent('Week of 9 November 2026, so far')
  })
})
