/// <reference types="node" />
import { act, render, screen, within } from '@testing-library/react'
import type uPlot from 'uplot'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'
import { TrainingLoadChart } from './TrainingLoadChart'
import { lastInstance, uPlotInstances } from '../testFixtures'

type LoadDay = components['schemas']['LoadDay']
type LoadWeek = components['schemas']['LoadWeek']

/** Same harness as `VolumeBars.test.tsx`: uPlot needs a layout engine jsdom lacks, so it is replaced with the shared `MockUPlot`. */
vi.mock('uplot', async () => ({ default: (await import('../testFixtures')).MockUPlot }))
vi.mock('uplot/dist/uPlot.min.css', () => ({}))
// A token resolves to its own name, so a test can say which token a mark took.
vi.mock('./cssVar', () => ({ cssVar: (name: string) => name }))

beforeEach(() => {
  uPlotInstances.length = 0
})

function week(weekStart: string, overrides: Partial<LoadWeek> = {}): LoadWeek {
  return { week_start: weekStart, days: 7, trimp: 300, trimp_running: null, ctl_mean: 40, atl_mean: 50, form_mean: -10, distance_m: 30000, decayed_days: 0, trimp_estimated: 0, zone_minutes: null, ...overrides }
}

function daysOf(monday: string): LoadDay[] {
  const start = calendarDayOfDate(monday)
  return Array.from({ length: 7 }, (_, i) => ({
    local_date: new Date((start + i) * 86_400_000).toISOString().slice(0, 10),
    trimp: 0,
    trimp_running: null,
    ctl: 40,
    atl: 50,
    form: -10,
    distance_m: 0,
    decayed: false,
  }))
}

const WEEKS = [
  week('2026-10-26', { trimp: 420, ctl_mean: 45, atl_mean: 55, form_mean: -10 }),
  // A week off: no bar, and its means still drawn.
  week('2026-11-02', { trimp: 0, ctl_mean: 43, atl_mean: 40, form_mean: 3 }),
  week('2026-11-09', { trimp: 510, trimp_running: 400, ctl_mean: 47, atl_mean: 66, form_mean: -19 }),
]
const DAYS = [...daysOf('2026-10-26'), ...daysOf('2026-11-02'), ...daysOf('2026-11-09')]

/** The plotting area a fake uPlot reports, in canvas pixels. */
/** Inside the last of `WEEKS`. */
const TODAY = '2026-11-11'
const BBOX = { left: 0, top: 10, width: 600, height: 300 }

interface Stroke {
  points: [number, number][]
  strokeStyle: string
}

interface Fill {
  xs: number[]
  ys: number[]
  fillStyle: string
}

/** What a clipped fill may paint, top and bottom, and its colour. */
interface Clip {
  top: number
  bottom: number
  fillStyle: string
}

/** Runs every `drawAxes` and `draw` hook against a fake uPlot and records what was filled and stroked. */
interface Rect {
  x: number
  width: number
  fillStyle: string
}

function drawn(): { fills: Fill[]; strokes: Stroke[]; texts: string[]; rects: Rect[]; clips: Clip[] } {
  const hooks = [...(lastInstance().opts.hooks?.drawAxes ?? []), ...(lastInstance().opts.hooks?.draw ?? [])]
  const fills: Fill[] = []
  const strokes: Stroke[] = []
  const texts: string[] = []
  const rects: Rect[] = []
  const clips: Clip[] = []
  let clip = { top: 0, bottom: 0 }
  let xs: number[] = []
  let ys: number[] = []
  const ctx = {
    save: () => {},
    restore: () => {},
    clip: () => {},
    rect: (_x: number, top: number, _width: number, height: number) => {
      clip = { top, bottom: top + height }
    },
    setLineDash: () => {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    beginPath: () => {
      xs = []
      ys = []
    },
    moveTo: (x: number, y: number) => {
      xs.push(x)
      ys.push(y)
    },
    lineTo: (x: number, y: number) => {
      xs.push(x)
      ys.push(y)
    },
    arcTo: () => {},
    arc: () => {},
    closePath: () => {},
    fill: () => {
      fills.push({ xs, ys, fillStyle: ctx.fillStyle })
      clips.push({ ...clip, fillStyle: ctx.fillStyle })
    },
    fillRect: (x: number, _y: number, width: number) => rects.push({ x, width, fillStyle: ctx.fillStyle }),
    stroke: () => strokes.push({ points: xs.map((x, i) => [x, ys[i] ?? Number.NaN]), strokeStyle: ctx.strokeStyle }),
    fillText: (text: string) => texts.push(text),
  }
  const fake = {
    ctx,
    bbox: BBOX,
    data: lastInstance().data,
    // x: a day is a pixel; each scale its own simple linear map.
    valToPos: (value: number, scale: string) => {
      if (scale === 'x') return value - calendarDayOfDate('2026-10-26')
      if (scale === 'form') return 280 - value
      return 200 - value / 10
    },
  } as unknown as uPlot
  for (const hook of hooks) {
    if (typeof hook === 'function') hook(fake)
  }
  return { fills, strokes, texts, rects, clips }
}

describe('TrainingLoadChart', () => {
  it('draws weekly bars, two lines on their scale, and form under them', () => {
    render(<TrainingLoadChart days={DAYS} weeks={WEEKS} ariaLabel="Training load" today={TODAY} measuredThrough={null} />)
    const { opts, data } = lastInstance()
    const labels = (opts.series ?? []).slice(1).map((s) => s.label)
    expect(labels).toEqual([
      'TRIMP per week',
      'Fitness (CTL) × 7',
      'Fatigue (ATL) × 7',
      'Form',
      'Fitness (CTL) × 7, nothing loaded',
      'Fatigue (ATL) × 7, nothing loaded',
      'Form, nothing loaded',
    ])

    const defined = (row: number) => (data[row] as (number | null | undefined)[]).filter((v) => v !== undefined)
    // Weekly values, one per week, fitness and fatigue per day times seven.
    expect(defined(1)).toEqual([420, 0, 510])
    expect(defined(2)).toEqual([45 * 7, 43 * 7, 47 * 7])
    expect(defined(3)).toEqual([55 * 7, 40 * 7, 66 * 7])
    expect(opts.axes?.find((a) => a.scale === 'y')?.side).toBe(1)

    // Fitness and fatigue share the bars' scale; each series keeps its slot's colour.
    expect(opts.series?.[2]?.scale).toBe('y')
    expect(opts.series?.[3]?.scale).toBe('y')
    expect(opts.series?.slice(1).map((s) => s.stroke)).toEqual([
      '--series-1',
      '--series-2',
      '--series-3',
      '--series-5',
      // The decayed lines, dashed in their measured line's colour.
      '--series-2',
      '--series-3',
      '--series-5',
    ])

    // The bars are drawn by hand, under the lines: one per week with TRIMP,
    // none for the week off.
    const bars = drawn().fills.filter((f) => f.fillStyle === '--series-1')
    expect(bars).toHaveLength(2)
    // The tallest is the 510 week, as tall as its value on the y scale.
    const tops = bars.map((b) => Math.min(...b.ys))
    expect(Math.min(...tops)).toBeCloseTo(200 - 51)
    // That week's 110 of other cardio is the bar's top, clipped at the runs' 400.
    expect(drawn().fills.filter((f) => f.fillStyle === '--other-cardio')).toHaveLength(1)
    const [other] = drawn().clips.filter((c) => c.fillStyle === '--other-cardio')
    expect(other?.top).toBeCloseTo(200 - 51)
    expect(other?.bottom).toBeCloseTo(200 - 40)
  })

  it('the form panel draws a zero line', () => {
    render(<TrainingLoadChart days={DAYS} weeks={WEEKS} ariaLabel="Training load" today={TODAY} measuredThrough={null} />)
    const { opts } = lastInstance()
    expect(opts.series?.[4]?.scale).toBe('form')
    const zeroY = 280
    const zero = drawn().strokes.filter(
      (s) => s.strokeStyle === '--ink-dim' && s.points.length === 2 && s.points.every(([, y]) => Math.abs(y - zeroY) <= 1),
    )
    expect(zero).toHaveLength(1)
    // Across the whole plot.
    const xs = zero[0]?.points.map(([x]) => x) ?? []
    expect(Math.min(...xs)).toBe(BBOX.left)
    expect(Math.max(...xs)).toBe(BBOX.left + BBOX.width)
  })

  it('labels the form panel and its ladder, which uPlot has no axis for', () => {
    render(<TrainingLoadChart days={DAYS} weeks={WEEKS} ariaLabel="Training load" today={TODAY} measuredThrough={null} />)
    const { texts } = drawn()
    expect(texts).toContain('Form')
    expect(texts).toContain('0')
  })

  it('keys every series, the bars as a bar and the lines as lines', () => {
    render(<TrainingLoadChart days={DAYS} weeks={WEEKS} ariaLabel="Training load" today={TODAY} measuredThrough={null} />)
    const legend = screen.getByRole('list', { name: 'Training load legend' })
    const items = within(legend).getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual(['Runs, TRIMP per week', 'Other cardio', 'Fitness (CTL) × 7', 'Fatigue (ATL) × 7', 'Form (below)'])
  })

  it('marks the week in progress as so far in the readout, and a first partial week by its days', () => {
    const weeks = [week('2026-10-28', { days: 5 }), week('2026-11-02'), week('2026-11-09', { days: 3 })]
    render(<TrainingLoadChart days={[]} weeks={weeks} ariaLabel="Training load" today="2026-11-11" measuredThrough={null} />)
    const hook = lastInstance().opts.hooks?.setCursor?.[0]
    if (typeof hook !== 'function') throw new Error('no setCursor hook')
    const xs = lastInstance().data[0] as number[]
    const hoverAt = (index: number) =>
      act(() => {
        hook({ cursor: { idx: index, left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
      })
    hoverAt(xs.length - 1)
    expect(screen.getByTestId('load-readout')).toHaveTextContent('Week of 9 November 2026, so far')
    hoverAt(0)
    expect(screen.getByTestId('load-readout')).toHaveTextContent('Week of 28 October 2026, 5 days')
    hoverAt(1)
    expect(screen.getByTestId('load-readout').querySelector('p')?.textContent).toBe('Week of 2 November 2026')
  })

  it('names a day whose week is not served and gives its own figures, in the readout', () => {
    // A period that starts on a Thursday: its first days have no week row.
    const early = daysOf('2026-10-26').slice(3).map((d) => ({ ...d, trimp: 90, trimp_running: 60, ctl: 41, atl: 52, form: -11 }))
    const entry = {
      id: '1',
      date: '2026-10-30',
      site: 'left calf',
      status: 'niggle' as const,
      severity: 3,
      note: null,
      recorded_at: '2026-10-30T20:00:00Z',
    }
    render(
      <TrainingLoadChart
        days={early}
        weeks={[]}
        entries={[entry]}
        ariaLabel="Training load"
        today={TODAY}
        measuredThrough={null}
      />,
    )
    const hook = lastInstance().opts.hooks?.setCursor?.[0]
    if (typeof hook !== 'function') throw new Error('no setCursor hook')
    act(() => {
      hook({ cursor: { idx: 1, left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
    })
    const rows = Array.from(screen.getByTestId('load-readout').querySelectorAll('p')).map((p) => p.textContent)
    expect(rows).toEqual([
      '30 October 2026',
      'TRIMP90',
      'Of it other cardio30',
      'Fitness × 7287',
      'Fatigue × 7364',
      'Form-11',
      'Left calf, niggle 3/10',
    ])
  })

  it('reads a short last week that ended before today by its days, not as so far', () => {
    // A custom period, or a store whose last run was weeks ago: the series
    // ends at the last run's week, which is short but over.
    const weeks = [week('2026-11-02'), week('2026-11-09', { days: 3 })]
    render(<TrainingLoadChart days={[]} weeks={weeks} ariaLabel="Training load" today="2026-12-01" measuredThrough={null} />)
    const hook = lastInstance().opts.hooks?.setCursor?.[0]
    if (typeof hook !== 'function') throw new Error('no setCursor hook')
    const xs = lastInstance().data[0] as number[]
    act(() => {
      hook({ cursor: { idx: xs.length - 1, left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
    })
    expect(screen.getByTestId('load-readout').querySelector('p')?.textContent).toBe(
      'Week of 9 November 2026, 3 days',
    )
  })

  describe('the days after the last loaded session', () => {
    // The last run is Wednesday 11 November; the series is decayed through
    // Tuesday 17 November, so the week of the 9th is partly decayed and the
    // week of the 16th wholly.
    const MEASURED_THROUGH = '2026-11-11'
    const decayedDays = (): LoadDay[] =>
      [...daysOf('2026-11-09'), ...daysOf('2026-11-16').slice(0, 2)].map((d) => ({
        ...d,
        decayed: d.local_date > MEASURED_THROUGH,
      }))
    const decayedWeeks = (): LoadWeek[] => [
      week('2026-11-02', { ctl_mean: 43, atl_mean: 40 }),
      week('2026-11-09', { ctl_mean: 47, atl_mean: 60, decayed_days: 4 }),
      week('2026-11-16', { days: 2, trimp: 0, ctl_mean: 45, atl_mean: 30, decayed_days: 2 }),
    ]

    function renderDecayed(): void {
      render(
        <TrainingLoadChart
          days={[...daysOf('2026-11-02'), ...decayedDays()]}
          weeks={decayedWeeks()}
          ariaLabel="Training load"
          today="2026-11-17"
          measuredThrough={MEASURED_THROUGH}
        />,
      )
    }

    it('draws them as dashed series of their own, joined to the last measured point', () => {
      renderDecayed()
      const { opts, data } = lastInstance()
      const defined = (row: number) => (data[row] as (number | null | undefined)[]).filter((v) => v !== undefined)
      // Measured fitness: the one week the stored series holds whole.
      expect(defined(2)).toEqual([43 * 7])
      // Decayed fitness: from the last measured week through the decayed weeks.
      expect(defined(5)).toEqual([43 * 7, 47 * 7, 45 * 7])
      expect(defined(6)).toEqual([40 * 7, 60 * 7, 30 * 7])
      for (const series of (opts.series ?? []).slice(5)) expect(series.dash).toEqual([4, 4])
      for (const series of (opts.series ?? []).slice(1, 5)) expect(series.dash).toBeUndefined()
    })

    it('shades the plot from the first decayed day to its right edge', () => {
      renderDecayed()
      const band = drawn().rects.filter((r) => r.fillStyle === '--grid')
      expect(band).toHaveLength(1)
      const firstDecayed = calendarDayOfDate('2026-11-12') - calendarDayOfDate('2026-10-26')
      expect(band[0]?.x).toBe(firstDecayed)
      expect((band[0]?.x ?? 0) + (band[0]?.width ?? 0)).toBe(BBOX.left + BBOX.width)
    })

    it('keys them and says in the readout from which day they assume no training', () => {
      renderDecayed()
      const legend = screen.getByRole('list', { name: 'Training load legend' })
      expect(within(legend).getByText('Nothing loaded, assumes no training')).toBeInTheDocument()
      const hook = lastInstance().opts.hooks?.setCursor?.[0]
      if (typeof hook !== 'function') throw new Error('no setCursor hook')
      const xs = lastInstance().data[0] as number[]
      act(() => {
        hook({ cursor: { idx: xs.length - 1, left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
      })
      expect(screen.getByTestId('load-readout')).toHaveTextContent('Assumes no training after 11 Nov')
      act(() => {
        hook({ cursor: { idx: 0, left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
      })
      expect(screen.getByTestId('load-readout')).not.toHaveTextContent('Assumes no training')
    })

    it('draws neither band nor key entry when nothing is decayed', () => {
      render(<TrainingLoadChart days={DAYS} weeks={WEEKS} ariaLabel="Training load" today={TODAY} measuredThrough="2026-11-15" />)
      expect(drawn().rects.filter((r) => r.fillStyle === '--grid')).toHaveLength(0)
      expect(screen.queryByText('Nothing loaded, assumes no training')).toBeNull()
    })
  })

  describe('body entries', () => {
    type BodyEntry = components['schemas']['BodyEntry']
    const entry = (date: string, status: BodyEntry['status'], site: string, note: string | null = null): BodyEntry => ({
      id: `${date}-1`,
      date,
      site,
      status,
      severity: status === 'resolved' ? 0 : 5,
      note,
      recorded_at: '2026-11-20T19:00:00Z',
    })
    const ENTRIES = [
      entry('2026-10-28', 'niggle', 'left calf', 'Tight from the first kilometre'),
      { ...entry('2026-11-04', 'injury', 'left calf'), id: '2026-11-04-1' },
      { ...entry('2026-11-04', 'niggle', 'right knee'), id: '2026-11-04-2' },
      entry('2026-11-12', 'resolved', 'left calf'),
    ]

    function renderWithEntries() {
      render(
        <TrainingLoadChart
          days={DAYS}
          weeks={WEEKS}
          ariaLabel="Training load"
          today={TODAY}
          measuredThrough={null}
          entries={ENTRIES}
        />,
      )
    }

    it('rules each day holding an entry in the tone of its most severe status', () => {
      renderWithEntries()
      const rules = drawn().strokes.filter(
        (s) => s.points.length === 2 && s.points[0]?.[0] === s.points[1]?.[0] && s.strokeStyle !== '--chart-rule',
      )
      const start = calendarDayOfDate('2026-10-26')
      const at = (date: string) => Math.round(calendarDayOfDate(date) - start + 0.5) + 0.5
      expect(rules.map((r) => [r.points[0]?.[0], r.strokeStyle])).toEqual([
        [at('2026-10-28'), '--ink-dim'],
        [at('2026-11-04'), '--ink'],
      ])
      const resolved = drawn().strokes.filter((s) => s.points.length === 2 && s.points[0]?.[0] === at('2026-11-12'))
      expect(resolved.map((r) => r.strokeStyle)).toEqual(['--chart-rule'])
    })

    it('keys the statuses the entries hold, most severe first', () => {
      renderWithEntries()
      const legend = screen.getByRole('list', { name: 'Training load legend' })
      const items = within(legend).getAllByRole('listitem').map((li) => li.textContent)
      expect(items.slice(5)).toEqual(['Injury logged', 'Niggle logged', 'Resolved logged'])
    })

    it('lists the hovered day’s entries in the readout, with their notes', () => {
      renderWithEntries()
      const hook = lastInstance().opts.hooks?.setCursor?.[0]
      if (typeof hook !== 'function') throw new Error('no setCursor hook')
      const xs = lastInstance().data[0] as number[]
      const indexOf = (date: string) => xs.indexOf(calendarDayOfDate(date) + 0.5)
      act(() => {
        hook({ cursor: { idx: indexOf('2026-11-04'), left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
      })
      expect(screen.getAllByTestId('load-readout-entry').map((e) => e.textContent)).toEqual([
        'Left calf, injury 5/10',
        'Right knee, niggle 5/10',
      ])
      act(() => {
        hook({ cursor: { idx: indexOf('2026-10-28'), left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
      })
      expect(screen.getByTestId('load-readout-entry')).toHaveTextContent('Left calf, niggle 5/10Tight from the first kilometre')
      act(() => {
        hook({ cursor: { idx: indexOf('2026-10-29'), left: 10 }, over: { offsetLeft: 0 }, width: 600 } as unknown as uPlot)
      })
      expect(screen.queryByTestId('load-readout-entry')).toBeNull()
    })

    it('draws no mark and keys nothing without entries', () => {
      render(<TrainingLoadChart days={DAYS} weeks={WEEKS} ariaLabel="Training load" today={TODAY} measuredThrough={null} />)
      expect(screen.queryByText('Injury logged')).toBeNull()
      expect(drawn().strokes.filter((s) => s.strokeStyle === '--ink')).toHaveLength(0)
    })
  })
})
