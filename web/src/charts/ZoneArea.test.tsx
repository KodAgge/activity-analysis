import { act, render, screen, within } from '@testing-library/react'
import type uPlot from 'uplot'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ZoneArea } from './ZoneArea'
import type { ZonePeriod, ZoneScale } from './zoneAreaMath'
import { MockUPlot, lastInstance, uPlotInstances } from '../testFixtures'

/** uPlot needs a layout engine jsdom lacks, so its constructor is recorded rather than run. */
vi.mock('uplot', async () => ({ default: (await import('../testFixtures')).MockUPlot }))
vi.mock('uplot/dist/uPlot.min.css', () => ({}))

beforeEach(() => {
  uPlotInstances.length = 0
})

const BOUNDARIES = [104, 124, 145, 166, 186, 207]

function month(period_start: string, seconds: number[], runs = 4, runs_with_zone_time = runs): ZonePeriod {
  return {
    period_start,
    runs,
    runs_with_zone_time,
    zones: seconds.map((seconds_s, zone_index) => ({ zone_index, seconds_s })),
  }
}

const HOUR = 3600
const MONTHS = [
  month('2026-10-01', [0, HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, HOUR]),
  month('2026-11-01', [0, 0, 0, 0, 0, 0], 0),
  month('2026-12-01', [600, 0, HOUR, 0, 0, 0], 3, 2),
]

function renderMonths(periods: ZonePeriod[] = MONTHS, scale: ZoneScale = 'time') {
  return render(
    <ZoneArea periods={periods} grouping="month" scale={scale} boundariesBpm={BOUNDARIES} today="2026-12-09" />,
  )
}

function hoverAt(index: number) {
  const chart = lastInstance()
  const setCursor = chart.opts.hooks?.setCursor?.[0]
  act(() =>
    setCursor?.({
      cursor: { idx: index, left: 100 },
      over: { offsetLeft: 0 },
      width: 600,
      valToPos: () => 100,
    } as unknown as uPlot),
  )
  return screen.getByTestId('zone-area-readout')
}

describe('ZoneArea', () => {
  it('stacks the zones from zone 0 up, drawing the top band first so each lower band paints over its share', () => {
    renderMonths()
    const chart = lastInstance()
    // x, then the top of Z5 (the total), Z4, ... down to Z0's own seconds.
    expect(chart.data[0]).toEqual([0, 1, 2])
    expect(chart.data[1]).toEqual([11 * HOUR, 0, 600 + HOUR])
    expect(chart.data[2]).toEqual([10 * HOUR, 0, 600 + HOUR])
    expect(chart.data.at(-1)).toEqual([0, 0, 600])
    expect(chart.opts.series.slice(1).map((s) => s.label)).toEqual(['Z5', 'Z4', 'Z3', 'Z2', 'Z1', 'Z0'])
  })

  it('reads its y rules in hours, from zero to a round top over the tallest stack', () => {
    renderMonths()
    const yAxis = lastInstance().opts.axes?.[1]
    const splits = typeof yAxis?.splits === 'function' ? yAxis.splits({} as uPlot, 1, 0, 1, 1, 1) : []
    expect(splits).toEqual([0, 6 * HOUR, 12 * HOUR])
    const values = yAxis?.values
    expect(typeof values === 'function' ? values({} as uPlot, splits, 1, 1, 1) : []).toEqual(['0 h', '6 h', '12 h'])
  })

  it('labels the x axis with each tick period\'s month, and leaves out a first one the edge would cut', () => {
    renderMonths()
    const xAxis = lastInstance().opts.axes?.[0]
    const splits = typeof xAxis?.splits === 'function' ? xAxis.splits({} as uPlot, 0, 0, 2, 1, 1) : []
    const values = xAxis?.values
    const labels = (firstPx: number) => {
      const chart = { valToPos: (index: number) => firstPx + index * 100 } as unknown as uPlot
      return typeof values === 'function' ? values(chart, splits, 0, 1, 1) : []
    }
    expect(labels(50)).toEqual(['Oct 2026', 'Nov 2026', 'Dec 2026'])
    expect(labels(12)).toEqual(['', 'Nov 2026', 'Dec 2026'])
  })

  it('keys each zone with its colour and its range under today\'s boundaries, and never Z6', () => {
    renderMonths()
    const legend = screen.getByRole('list', { name: 'Zones' })
    const items = within(legend).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Z0below 104',
      'Z1104-124',
      'Z2124-145',
      'Z3145-166',
      'Z4166-186',
      'Z5186-207',
    ])
    expect(screen.queryByText('Z6')).toBeNull()
  })

  it('reads out a hovered period: each zone top first with its share, the total and its runs', () => {
    renderMonths()
    const readout = hoverAt(0)
    expect(readout).toHaveTextContent('October 2026')
    const rows = Array.from(readout.querySelectorAll('[data-row]'), (row) =>
      Array.from(row.children, (cell) => cell.textContent),
    )
    expect(rows).toEqual([
      ['Z5', '1 h 00 min', '9%'],
      ['Z4', '4 h 00 min', '36%'],
      ['Z3', '3 h 00 min', '27%'],
      ['Z2', '2 h 00 min', '18%'],
      ['Z1', '1 h 00 min', '9%'],
      ['Z0', '0 min', '0%'],
      ['In all', '11 h 00 min', ''],
    ])
    expect(readout).toHaveTextContent(/4 runs$/)
  })

  it('says a month with no run had no run, and that the month holding today is not over', () => {
    renderMonths()
    expect(hoverAt(1)).toHaveTextContent(/^November 2026No runs$/)
    const current = hoverAt(2)
    expect(current).toHaveTextContent('December 2026, so far')
    // Three runs, one of them with no zone time: its zeros are not a rest.
    expect(current).toHaveTextContent('3 runs, 1 without heart rate zones')
  })

  it('draws a lone period as a stacked bar, since one point makes no line', () => {
    const bars = vi.spyOn(MockUPlot.paths, 'bars')
    renderMonths(MONTHS.slice(0, 1))
    expect(bars).toHaveBeenCalled()
    bars.mockRestore()
  })

  it('names the chart for assistive technology with the time and each zone\'s share', () => {
    renderMonths()
    expect(screen.getByRole('img')).toHaveAccessibleName(
      'Time in each heart rate zone per month. 12 h 10 min with heart rate over 3 months: 8% in Z5, 33% in Z4, 25% in Z3, 25% in Z2, 8% in Z1, 1% in Z0.',
    )
  })

  it('as shares, stacks every period with time in it to 100 and leaves a period with none without a value', () => {
    renderMonths(MONTHS, 'share')
    const chart = lastInstance()
    expect(chart.data[1]).toEqual([100, null, 100])
    // Z4's top: everything but Z5's hour of October's eleven.
    expect(chart.data[2]).toEqual([(10 / 11) * 100, null, 100])
    expect(chart.data.at(-1)).toEqual([0, null, (600 / (600 + HOUR)) * 100])
  })

  it('as shares, bridges a period with no zone time, which has no split, and keeps time mode unbridged', () => {
    renderMonths(MONTHS, 'share')
    expect(lastInstance().opts.series.slice(1).map((s) => s.spanGaps)).toEqual(Array(6).fill(true))
    renderMonths(MONTHS, 'time')
    expect(lastInstance().opts.series.slice(1).map((s) => s.spanGaps)).toEqual(Array(6).fill(false))
  })

  it('as shares, draws the one period with zone time among empty ones as a stacked bar', () => {
    const empty = (start: string) => month(start, [0, 0, 0, 0, 0, 0], 0)
    const lonely = [empty('2026-10-01'), MONTHS[0] as ZonePeriod, empty('2026-12-01')]
    const bars = vi.spyOn(MockUPlot.paths, 'bars')
    renderMonths(lonely, 'time')
    expect(bars).not.toHaveBeenCalled()
    renderMonths(lonely, 'share')
    expect(bars).toHaveBeenCalled()
    expect(lastInstance().opts.series.slice(1).every((s) => s.spanGaps === true)).toBe(true)
    bars.mockRestore()
  })

  it('as shares, rules its y axis in quarters to 100%', () => {
    renderMonths(MONTHS, 'share')
    const yAxis = lastInstance().opts.axes?.[1]
    const splits = typeof yAxis?.splits === 'function' ? yAxis.splits({} as uPlot, 1, 0, 1, 1, 1) : []
    expect(splits).toEqual([0, 25, 50, 75, 100])
    const values = yAxis?.values
    expect(typeof values === 'function' ? values({} as uPlot, splits, 1, 1, 1) : []).toEqual([
      '0%',
      '25%',
      '50%',
      '75%',
      '100%',
    ])
  })

  it('as shares, says so in its accessible name and still reads out the time', () => {
    renderMonths(MONTHS, 'share')
    expect(screen.getByRole('img')).toHaveAccessibleName(
      "Each heart rate zone's share of the time per month. 12 h 10 min with heart rate over 3 months: 8% in Z5, 33% in Z4, 25% in Z3, 25% in Z2, 8% in Z1, 1% in Z0.",
    )
    const readout = hoverAt(0)
    expect(within(readout).getByText('In all').parentElement).toHaveTextContent('11 h 00 min')
  })

  it('says there is no zone data rather than drawing an empty plot', () => {
    renderMonths([month('2026-12-01', [0, 0, 0, 0, 0, 0], 2, 0)])
    expect(screen.getByText('No heart rate zone data recorded.')).toBeInTheDocument()
    expect(uPlotInstances).toHaveLength(0)
  })
})
