import { describe, expect, it } from 'vitest'
import { localCalendarDay } from '../format'
import {
  bandPolygon,
  bandRuns,
  DEFAULT_PLOT_HEIGHT,
  DEFAULT_PLOT_WIDTH,
  PLOT_INSET,
  DIAMOND_HALF_DIAGONAL_PER_RADIUS,
  SMOOTHING_WINDOW_DAYS,
  breakAtGaps,
  diamondPath,
  durationAxisScale,
  inPaintOrder,
  timeAxisGutter,
  withinRecordRange,
  pointStyle,
  readoutFlipsBelow,
  scatterLayout,
  staircase,
  type EffortDatum,
  placeBandLabels,
} from './progressionMath'

function day(date: string): number {
  return localCalendarDay(`${date}T12:00:00Z`, 0)
}

function effort(date: string, elapsed: number, isRecord = false): EffortDatum {
  return { t: day(date), valueS: elapsed, isRecord }
}

describe('placeBandLabels', () => {
  const plot = { left: 0, right: 400, top: 20, bottom: 300 }
  const level = (y: number) => [{ x: 0, y }, { x: 400, y }]
  const band = (y: number) => ({ text: 'Age grade 60%', line: level(y) })

  it('labels a band over its line at the left end, where nothing is drawn', () => {
    expect(placeBandLabels([band(100)], plot, [], [])).toEqual([{ text: 'Age grade 60%', left: 4, baseline: 96 }])
  })

  it('moves the label along or under its line, off the records an improving athlete has there', () => {
    const [label] = placeBandLabels([band(100)], plot, [], [{ x: 20, y: 95 }, { x: 20, y: 108 }])
    expect(label?.left).toBeGreaterThan(26)
    const [under] = placeBandLabels([band(100)], plot, [level(92)], [])
    expect(under).toMatchObject({ left: 4, baseline: 113 })
  })

  it('keeps two close bands\' labels apart, and every label in the plot', () => {
    const [first, second] = placeBandLabels([band(100), band(104)], plot, [], [])
    expect(first?.left !== second?.left || Math.abs((first?.baseline ?? 0) - (second?.baseline ?? 0)) >= 15).toBe(true)
    // Under a band at the foot is out of the plot, so a line over it is accepted.
    expect(placeBandLabels([band(298)], plot, [level(290)], [])[0]?.baseline).toBe(294)
  })
})

describe('scatterLayout', () => {
  const efforts = [effort('2025-01-01', 1500), effort('2025-06-01', 1400), effort('2025-12-01', 1450)]
  const layout = scatterLayout(efforts)

  it('puts a faster effort higher on the chart, so improvement climbs', () => {
    // SVG y grows downward, so "higher on the chart" is a *smaller* y.
    expect(layout.y(1400)).toBeLessThan(layout.y(1450))
    expect(layout.y(1450)).toBeLessThan(layout.y(1500))
  })

  it('is one continuous linear axis, never broken or clipped', () => {
    // Equal time gaps map to equal pixel gaps everywhere on the axis.
    const step = layout.y(1400) - layout.y(1450)
    expect(layout.y(1450) - layout.y(1500)).toBeCloseTo(step, 9)
  })

  it('keeps every point inside the plot box', () => {
    for (const e of efforts) {
      expect(layout.x(e.t)).toBeGreaterThanOrEqual(layout.plot.left)
      expect(layout.x(e.t)).toBeLessThanOrEqual(layout.plot.right)
      expect(layout.y(e.valueS)).toBeGreaterThanOrEqual(layout.plot.top)
      expect(layout.y(e.valueS)).toBeLessThanOrEqual(layout.plot.bottom)
    }
    // And the box is the panel minus the stated chrome, with the ladder's
    // column solved from what the ladder says.
    expect(layout.plot.left).toBe(PLOT_INSET.left)
    expect(layout.plot.top).toBe(PLOT_INSET.top)
    expect(layout.plot.bottom).toBe(DEFAULT_PLOT_HEIGHT - PLOT_INSET.bottom)
    expect(layout.plot.right).toBeLessThan(DEFAULT_PLOT_WIDTH)
  })

  it('runs time left to right', () => {
    expect(layout.x(day('2025-12-01'))).toBeGreaterThan(layout.x(day('2025-01-01')))
  })

  it('widens the date axis, and only the date axis, to the extra days', () => {
    const own = scatterLayout([effort('2025-01-01', 1500)])
    const wider = scatterLayout([effort('2025-01-01', 1500)], DEFAULT_PLOT_WIDTH, DEFAULT_PLOT_HEIGHT, [], [day('2025-06-01')])
    expect(wider.xDomain[1] - day('2025-06-01')).toBe(own.xDomain[1] - day('2025-01-01'))
    expect(wider.xDomain[0]).toBe(own.xDomain[0])
    expect(wider.yDomain).toEqual(own.yDomain)
  })

  it('gives a single effort a drawable position rather than dividing by zero', () => {
    const single = scatterLayout([effort('2025-01-01', 1500)])
    expect(Number.isFinite(single.x(day('2025-01-01')))).toBe(true)
    expect(Number.isFinite(single.y(1500))).toBe(true)
  })

  it('does not anchor the time axis at zero', () => {
    // A 5 km ladder lives within a few percent of its best time; on an axis
    // from zero it would be a few pixels of the panel.
    expect(layout.yDomain[0]).toBeGreaterThan(1000)
    expect(layout.yDomain[0]).toBeLessThan(1400)
    expect(layout.yDomain[1]).toBeGreaterThan(1500)
  })
})

describe('staircase', () => {
  it('steps through the records in time order and holds the last one to the end of the history', () => {
    const efforts = [
      effort('2025-01-01', 1500, true),
      effort('2025-03-01', 1550),
      effort('2025-06-01', 1400, true),
      effort('2025-12-01', 1450),
    ]
    const layout = scatterLayout(efforts)
    const steps = staircase(efforts, layout)
    expect(steps).toEqual([
      { x: layout.x(day('2025-01-01')), y: layout.y(1500) },
      { x: layout.x(day('2025-06-01')), y: layout.y(1500) },
      { x: layout.x(day('2025-06-01')), y: layout.y(1400) },
      { x: layout.x(day('2025-12-01')), y: layout.y(1400) },
    ])
  })

  it('is empty with no records', () => {
    const efforts = [effort('2025-01-01', 1500), effort('2025-03-01', 1550)]
    expect(staircase(efforts, scatterLayout(efforts))).toEqual([])
  })

  it('is a single horizontal hold for a distance with one record', () => {
    // The first eligible effort at a distance counts as a record, so a
    // distance with one effort has one step: the record, held to the end.
    const efforts = [effort('2025-01-01', 1500, true), effort('2025-03-01', 1550)]
    const layout = scatterLayout(efforts)
    expect(staircase(efforts, layout)).toEqual([
      { x: layout.x(day('2025-01-01')), y: layout.y(1500) },
      { x: layout.x(day('2025-03-01')), y: layout.y(1500) },
    ])
  })
})

/**
 * The invariant every case here runs through: **the ticks are the bounds.**
 *
 * A shared helper rather than a repeated assertion, on `trendChartMath`'s
 * own advice after the same bug: a later case that forgets to check coverage
 * is exactly how a chart ends up drawing 98% of its marks below its lowest
 * labelled rule, which is what this one did.
 */
function axisCovering(minS: number, maxS: number) {
  const axis = durationAxisScale(minS, maxS)
  const first = axis.ticks[0]
  const last = axis.ticks.at(-1)
  if (first === undefined || last === undefined) throw new Error('an axis with no ticks')
  // Every mark is inside a labelled band.
  expect(first).toBeLessThanOrEqual(minS)
  expect(last).toBeGreaterThanOrEqual(maxS)
  // And the overhang is on the scale, never on the ticks, so the outermost
  // rules sit inside the plot rather than on its edge.
  expect(axis.range[0]).toBeLessThan(first)
  expect(axis.range[1]).toBeGreaterThan(last)
  // An axis is a band, not a point.
  expect(axis.ticks.length).toBeGreaterThanOrEqual(2)
  return axis
}

describe('durationAxisScale', () => {
  it('covers a 5 km history shaped like the real one, which is the case that was broken', () => {
    // 24:02.5 to 58:00, the slowest 2.4 times the fastest. An axis ticking
    // 30:00, 40:00, 50:00 and 1:00:00 puts the fastest effort - the one the
    // screen is about - 357.5 s below the lowest rule, which is how the
    // real history once drew 98% of its mark ink under it.
    const axis = axisCovering(1442.5, 3480)
    expect(axis.ticks[0]).toBeLessThanOrEqual(1442.5)
    expect(axis.ticks.map((s) => s % 60)).toEqual(axis.ticks.map(() => 0))
  })

  it('picks a round step in seconds so every tick reads as a time', () => {
    const axis = axisCovering(1442, 1600)
    expect(axis.ticks.every((s) => s % 30 === 0)).toBe(true)
    expect(axis.ticks.length).toBeGreaterThanOrEqual(3)
    expect(axis.ticks.length).toBeLessThanOrEqual(8)
  })

  it('steps finely over a 400 m band and coarsely over a half marathon one', () => {
    const short = axisCovering(85, 130)
    const long = axisCovering(7200, 8400)
    const stepOf = (ticks: number[]) => (ticks[1] ?? 0) - (ticks[0] ?? 0)
    expect(stepOf(short.ticks)).toBeLessThan(stepOf(long.ticks))
    expect(short.ticks.length).toBeGreaterThanOrEqual(3)
  })

  it('covers a band whose ends are already whole increments', () => {
    // The off-by-one that a `<= last` loop bound hides: both ends land
    // exactly on a tick, so nothing has to be rounded outward and the last
    // tick is the one most easily dropped.
    axisCovering(1800, 3600)
  })

  it('gives a distance with a single effort a readable band rather than a five-second one', () => {
    const axis = axisCovering(1442.5, 1442.5)
    const span = (axis.ticks.at(-1) ?? 0) - (axis.ticks[0] ?? 0)
    expect(span).toBeGreaterThanOrEqual(60)
  })

  it('never labels a negative time, however narrow the band around a fast effort', () => {
    const axis = axisCovering(12, 12)
    expect(axis.ticks[0]).toBeGreaterThanOrEqual(0)
  })

  it('holds the invariant across the whole span of distances', () => {
    // 400 m through the half marathon, plus a 5 km band stretched by a
    // walked effort, which is the awkward one.
    for (const [lo, hi] of [
      [90, 250],
      [240, 420],
      [420, 720],
      [1442.5, 3480],
      [2880, 4200],
      [7200, 8400],
    ] as [number, number][]) {
      axisCovering(lo, hi)
    }
  })
})

describe('readoutFlipsBelow', () => {
  /** The readout with a date, a name, four rows and the record line, measured in Chromium. */
  const READOUT_H = 150
  /** Any measured panel. The height is the "has this been measured" flag now, not a divisor. */
  const MEASURED_PANEL_H = 240

  it('flips a point too near the top edge to fit the readout above it', () => {
    // The point's y is the pixel it is drawn at, because the viewBox is the
    // panel's own measured size - see `DEFAULT_PLOT_WIDTH`.
    expect(readoutFlipsBelow(60, MEASURED_PANEL_H, READOUT_H)).toBe(true)
  })

  it('leaves a point with room above it above the point', () => {
    expect(readoutFlipsBelow(200, MEASURED_PANEL_H, READOUT_H)).toBe(false)
  })

  it('decides in panel pixels, so a short panel and a tall one are told apart by where the point lands', () => {
    // The regression the old rule could not see: it took the point's y as a
    // fraction of a fixed 800x360 viewBox, so 30% down was judged the same
    // on a 360px panel and on the roughly 157px one a 390px viewport gives,
    // where it is 47px from the top and a 150px readout ran off above the
    // panel and over the legend. With the viewBox measured, the same effort
    // simply has a different y on the two panels, and this function only has
    // to compare two pixel counts.
    const onTallPanel = scatterLayout([effort('2025-01-01', 1500)], 800, 360).y(1500)
    const onShortPanel = scatterLayout([effort('2025-01-01', 1500)], 350, 157).y(1500)
    expect(readoutFlipsBelow(onTallPanel, 360, READOUT_H)).toBe(false)
    expect(readoutFlipsBelow(onShortPanel, 157, READOUT_H)).toBe(true)
  })

  it('counts the 10px gap the stylesheet leaves between the point and the readout', () => {
    // Exactly the readout's height above the point is not enough room: the
    // transform offsets it by another 10px.
    expect(readoutFlipsBelow(READOUT_H, MEASURED_PANEL_H, READOUT_H)).toBe(true)
    expect(readoutFlipsBelow(READOUT_H + 11, MEASURED_PANEL_H, READOUT_H)).toBe(false)
  })

  it('does not flip while nothing has been measured, which is jsdom and the first paint of a hover', () => {
    // An unmeasured height is not a reason to move the readout off the
    // placement a roomy panel already had.
    expect(readoutFlipsBelow(0, 0, 0)).toBe(false)
    expect(readoutFlipsBelow(30, MEASURED_PANEL_H, 0)).toBe(false)
    expect(readoutFlipsBelow(30, 0, READOUT_H)).toBe(false)
  })
})

describe('timeAxisGutter', () => {
  // From the committed font's advances at 11px: a tabular digit is 6.98px and
  // a colon 3.08, so `50:00` is 31.0 and `1:00:00` 41.1, and `Slower`, the
  // wider direction word, is 35.8.
  it('reserves the column from the longest label, not an average one', () => {
    const gutter = timeAxisGutter(['30:00', '40:00', '50:00', '1:00:00'])
    expect(gutter).toBeGreaterThanOrEqual(41.1 + 10)
    expect(gutter).toBeLessThan(41.1 + 12)
  })

  it('is never narrower than the two words that share the column', () => {
    // A 400m ladder's `1:00` is 24px, narrower than `Slower` at 35.8.
    const gutter = timeAxisGutter(['1:00', '2:00', '3:00'])
    expect(gutter).toBeGreaterThanOrEqual(35.8 + 10)
    expect(gutter).toBeLessThan(35.8 + 12)
  })

  it('grows for a ladder that needs more, so the longest tick always clears', () => {
    expect(timeAxisGutter(['10:00:00'])).toBeGreaterThan(timeAxisGutter(['1:00:00']))
  })

  it('has a column even with no ticks at all', () => {
    expect(timeAxisGutter([])).toBeGreaterThan(0)
  })
})

describe('the paint order', () => {
  it('names a point by the analysis layer\'s two flags and never by its time', () => {
    expect(pointStyle(true, true)).toBe('record')
    expect(pointStyle(false, true)).toBe('eligible')
    expect(pointStyle(false, false)).toBe('ineligible')
  })

  it('paints ineligible efforts first and records last, so a record cannot be covered', () => {
    const items = [
      { id: 'record', style: 'record' as const },
      { id: 'ineligible', style: 'ineligible' as const },
      { id: 'eligible', style: 'eligible' as const },
      { id: 'record-2', style: 'record' as const },
    ]
    expect(inPaintOrder(items, (item) => item.style).map((item) => item.id)).toEqual([
      'ineligible',
      'eligible',
      'record',
      'record-2',
    ])
  })

  it('keeps the order it was given within one style, so the payload order survives', () => {
    const items = [
      { id: 'b', style: 'eligible' as const },
      { id: 'a', style: 'eligible' as const },
    ]
    expect(inPaintOrder(items, (item) => item.style).map((item) => item.id)).toEqual(['b', 'a'])
  })
})

describe('diamondPath', () => {
  function vertices(d: string): [number, number][] {
    const numbers = d.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number) ?? []
    const pairs: [number, number][] = []
    for (let i = 0; i + 1 < numbers.length; i += 2) {
      const x = numbers[i]
      const y = numbers[i + 1]
      if (x !== undefined && y !== undefined) pairs.push([x, y])
    }
    return pairs
  }

  it('is centred on the point it marks', () => {
    const vs = vertices(diamondPath(40, 25, 3))
    expect(vs).toHaveLength(4)
    expect(vs.reduce((sum, [x]) => sum + x, 0) / 4).toBeCloseTo(40, 9)
    expect(vs.reduce((sum, [, y]) => sum + y, 0) / 4).toBeCloseTo(25, 9)
  })

  it('carries the same area as the circle of that radius', () => {
    // The shoelace formula over the four vertices.
    const vs = vertices(diamondPath(0, 0, 6))
    let twiceArea = 0
    vs.forEach(([x1, y1], i) => {
      const next = vs[(i + 1) % vs.length]
      if (next === undefined) return
      twiceArea += x1 * next[1] - next[0] * y1
    })
    expect(Math.abs(twiceArea) / 2).toBeCloseTo(Math.PI * 36, 9)
    expect(DIAMOND_HALF_DIAGONAL_PER_RADIUS).toBeCloseTo(1.2533, 4)
  })
})

describe('breakAtGaps', () => {
  it('puts a null between two values more than the smoothing window apart', () => {
    expect(SMOOTHING_WINDOW_DAYS).toBe(42)
    expect(breakAtGaps([{ t: 0, v: 10 }, { t: 42, v: 11 }, { t: 100, v: 12 }])).toEqual([
      { t: 0, v: 10 },
      { t: 42, v: 11 },
      { t: 71, v: null },
      { t: 100, v: 12 },
    ])
  })

  it('measures from the last value, across a null', () => {
    expect(breakAtGaps([{ t: 0, v: 10 }, { t: 30, v: null }, { t: 50, v: 12 }])).toEqual([
      { t: 0, v: 10 },
      { t: 30, v: null },
      { t: 25, v: null },
      { t: 50, v: 12 },
    ])
  })
})

describe('bandRuns', () => {
  it('keeps the points with both edges, breaking where either is null and across a gap the line breaks at', () => {
    const runs = bandRuns([
      { t: 0, low: 10, high: 20 },
      { t: 1, low: 11, high: 21 },
      { t: 2, low: null, high: 22 },
      { t: 3, low: 13, high: 23 },
      { t: 4, low: 14, high: 24 },
      { t: 60, low: 15, high: 25 },
    ])
    expect(runs.map((run) => run.map((p) => p.t))).toEqual([[0, 1], [3, 4], [60]])
    expect(runs[0]).toEqual([
      { t: 0, low: 10, high: 20 },
      { t: 1, low: 11, high: 21 },
    ])
  })

  it('is empty when no point carries a band', () => {
    expect(bandRuns([{ t: 0, low: null, high: null }])).toEqual([])
  })
})

describe('bandPolygon', () => {
  it('walks the fast edge forward and the slow edge back', () => {
    const run = [
      { t: 1, low: 10, high: 20 },
      { t: 2, low: 11, high: 21 },
    ]
    expect(bandPolygon(run, (t) => t * 100, (v) => v)).toBe('100,10 200,11 200,21 100,20')
  })
})

describe('withinRecordRange', () => {
  const effort = (elapsed_time_s: number, is_record: boolean) => ({ elapsed_time_s, is_record })
  // 5 km: the margin is 30 s/km, so 150 s over the slowest record.

  it('cuts efforts more than 30 s/km slower than the slowest record', () => {
    const efforts = [effort(1500, true), effort(1600, true), effort(1750, false), effort(1751, false)]
    const { kept, omitted } = withinRecordRange(efforts, 5000)
    expect(kept.map((e) => e.elapsed_time_s)).toEqual([1500, 1600, 1750])
    expect(omitted).toBe(1)
  })

  it('keeps an effort exactly 30 s/km slower', () => {
    const { kept, omitted } = withinRecordRange([effort(1000, true), effort(1150, false)], 5000)
    expect(kept).toHaveLength(2)
    expect(omitted).toBe(0)
  })

  it('measures from the only record when there is one', () => {
    const { kept } = withinRecordRange([effort(1000, true), effort(1100, false), effort(1200, false)], 5000)
    expect(kept.map((e) => e.elapsed_time_s)).toEqual([1000, 1100])
  })

  it('cuts nothing when every effort is a record', () => {
    const efforts = [effort(1700, true), effort(1600, true), effort(1500, true)]
    expect(withinRecordRange(efforts, 5000)).toEqual({ kept: efforts, omitted: 0 })
  })

  it('keeps every effort when there is no record', () => {
    const efforts = [effort(1500, false), effort(9000, false)]
    expect(withinRecordRange(efforts, 5000)).toEqual({ kept: efforts, omitted: 0 })
  })

  it('scales the margin with the distance', () => {
    // 400 m: 12 s over the slowest record.
    const { kept } = withinRecordRange([effort(100, true), effort(112, false), effort(113, false)], 400)
    expect(kept.map((e) => e.elapsed_time_s)).toEqual([100, 112])
  })

  it('cuts a slow ineligible effort like any other', () => {
    const slow = { elapsed_time_s: 5000, is_record: false, is_eligible: false }
    expect(withinRecordRange([effort(1500, true), slow], 5000).omitted).toBe(1)
  })
})
