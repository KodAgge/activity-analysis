import { describe, expect, it } from 'vitest'
import type { components } from '../api/schema'
import {
  NORMAL_CURVE_SEGMENTS,
  X_MAX_INTERVALS,
  bandCurve,
  normalPercentile,
  normalQuantile,
  percentileTick,
  shortPercentileLabel,
  spreadLabels,
  vo2maxAxis,
} from './populationCurvesMath'

type Vo2maxBand = components['schemas']['Vo2maxBand']

/** HUNT 3's men 20-29, as `/api/fitness/populations` serves the band. */
const NORMAL: Vo2maxBand = {
  population_id: 'hunt3_treadmill',
  sex: 'male',
  from_age: 20,
  to_age: 29,
  n: 199,
  mean: 54.4,
  sd: 8.4,
  anchors: [],
  lowest_percentile: 1,
  highest_percentile: 99,
}

/** A synthetic anchored band: six boundaries at the Swedish tables' percentiles. */
const ANCHORED: Vo2maxBand = {
  population_id: 'hpi_astrand_cycle',
  sex: 'male',
  from_age: 25,
  to_age: 29,
  n: 1000,
  mean: null,
  sd: null,
  anchors: [
    { vo2max: 30, percentile: 10 },
    { vo2max: 35, percentile: 25 },
    { vo2max: 39, percentile: 40 },
    { vo2max: 44, percentile: 60 },
    { vo2max: 49, percentile: 75 },
    { vo2max: 56, percentile: 90 },
  ],
  lowest_percentile: 10,
  highest_percentile: 90,
}

describe('normalPercentile', () => {
  it('reads a normal distribution as the analysis layer does', () => {
    // To the fit's 1.2e-7 relative error: a drawing tolerance, not a reading.
    expect(normalPercentile(54.4, 54.4, 8.4)).toBeCloseTo(50, 4)
    // One standard deviation above the mean is the 84.1st.
    expect(normalPercentile(54.4 + 8.4, 54.4, 8.4)).toBeCloseTo(84.134, 2)
    // `vo2max-percentiles.md`'s worked example: 50.0 among men 20-29 is the 30.0th.
    expect(normalPercentile(50, 54.4, 8.4)).toBeCloseTo(30.0, 1)
  })

  it('is inverted by normalQuantile', () => {
    for (const p of [1, 10, 50, 90, 99]) {
      expect(normalPercentile(normalQuantile(p, 54.4, 8.4), 54.4, 8.4)).toBeCloseTo(p, 6)
    }
  })
})

describe('bandCurve', () => {
  it('draws a normal band from its 1st to its 99th percentile and no further, rising', () => {
    const curve = bandCurve(NORMAL)
    expect(curve).toHaveLength(NORMAL_CURVE_SEGMENTS + 1)
    expect(curve[0]?.percentile).toBe(1)
    expect(curve.at(-1)?.percentile).toBe(99)
    // z of the 99th is 2.326.
    expect(curve.at(-1)?.vo2max).toBeCloseTo(54.4 + 2.3263 * 8.4, 2)
    for (let i = 1; i < curve.length; i += 1) {
      expect(curve[i]?.vo2max ?? 0).toBeGreaterThan(curve[i - 1]?.vo2max ?? 0)
      expect(curve[i]?.percentile ?? 0).toBeGreaterThan(curve[i - 1]?.percentile ?? 0)
    }
  })

  it('draws an anchored band as its anchors, from the first to the last', () => {
    expect(bandCurve(ANCHORED)).toEqual(ANCHORED.anchors)
  })
})

describe('vo2maxAxis', () => {
  it('holds every curve and the reading on whole ticks', () => {
    const curves = [bandCurve(NORMAL), bandCurve(ANCHORED)]
    const axis = vo2maxAxis(curves, 80, 600)
    if (axis === null) throw new Error('no axis')
    expect(axis.min).toBeLessThanOrEqual(30)
    expect(axis.max).toBeGreaterThanOrEqual(80)
    expect(axis.splits[0]).toBe(axis.min)
    expect(axis.splits.at(-1)).toBe(axis.max)
  })

  it('cuts a wide panel into no more than its cap, and a narrow one into fewer', () => {
    const curves = [bandCurve(NORMAL), bandCurve(ANCHORED)]
    const wide = vo2maxAxis(curves, 50, 2000)
    const narrow = vo2maxAxis(curves, 50, 300)
    expect((wide?.splits.length ?? 0) - 1).toBeLessThanOrEqual(X_MAX_INTERVALS)
    expect((narrow?.splits.length ?? 0) - 1).toBeLessThanOrEqual(6)
  })
})

describe('spreadLabels', () => {
  it('leaves labels already apart where they are', () => {
    expect(spreadLabels([20, 60, 100], 15, 0, 200)).toEqual([20, 60, 100])
  })

  it('pushes crowded labels apart, keeping their order and the given order of the output', () => {
    const placed = spreadLabels([100, 95, 102], 15, 0, 200)
    // The second input is the highest on the panel, then the first, then the third.
    expect(placed[1]).toBeLessThan(placed[0] ?? 0)
    expect(placed[0]).toBeLessThan(placed[2] ?? 0)
    const sorted = [...placed].sort((a, b) => a - b)
    expect((sorted[1] ?? 0) - (sorted[0] ?? 0)).toBeGreaterThanOrEqual(15)
    expect((sorted[2] ?? 0) - (sorted[1] ?? 0)).toBeGreaterThanOrEqual(15)
  })

  it('keeps every label within the room, pulling a set at the bottom back up', () => {
    const placed = spreadLabels([198, 199, 200], 15, 0, 200)
    expect(Math.max(...placed)).toBeLessThanOrEqual(200)
    expect(Math.min(...placed)).toBe(170)
  })

  it('spaces a set too tall for the room evenly across it', () => {
    expect(spreadLabels([5, 5, 5], 15, 0, 20)).toEqual([0, 10, 20])
  })
})

describe('labels', () => {
  it('spells a served percentile short, saying when it is past the table', () => {
    expect(shortPercentileLabel(37.8, null)).toBe('38th')
    expect(shortPercentileLabel(90, 'above')).toBe('over 90th')
    expect(shortPercentileLabel(10, 'below')).toBe('under 10th')
  })

  it('keeps the half of a bound that has one, which rounding would move to a percentile the table lacks', () => {
    expect(shortPercentileLabel(97.5, 'above')).toBe('over 97.5th')
    expect(shortPercentileLabel(2.5, 'below')).toBe('under 2.5th')
    // A placement inside the table is still read to the whole percentile.
    expect(shortPercentileLabel(97.5, null)).toBe('98th')
  })

  it('spells the ladder as ranks from zero', () => {
    expect([0, 25, 50, 75, 100].map(percentileTick)).toEqual(['0', '25th', '50th', '75th', '100th'])
  })
})
