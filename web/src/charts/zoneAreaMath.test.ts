import { describe, expect, it } from 'vitest'
import { NO_VALUE } from '../format'
import {
  periodHeading,
  periodHoldsToday,
  periodSeconds,
  periodTickLabel,
  shareOf,
  shareTops,
  sideReadoutLeft,
  stackedTops,
  zoneAreaSummary,
  zoneLayers,
  zoneTimeLabel,
  zoneTimeScale,
  zoneTimeTick,
  type ZonePeriod,
} from './zoneAreaMath'

function period(period_start: string, seconds: number[], runs = 1, runs_with_zone_time = runs): ZonePeriod {
  return {
    period_start,
    runs,
    runs_with_zone_time,
    zones: seconds.map((seconds_s, zone_index) => ({ zone_index, seconds_s })),
  }
}

const BOUNDARIES = [104, 124, 145, 166, 186, 207]

describe('zoneLayers', () => {
  it('stacks the served zones bottom up, each with its colour token and its range under today\'s boundaries', () => {
    const layers = zoneLayers([period('2026-01-01', [1, 2, 3, 4, 5, 6])], BOUNDARIES)
    expect(layers.map((l) => l.name)).toEqual(['Z0', 'Z1', 'Z2', 'Z3', 'Z4', 'Z5'])
    expect(layers.map((l) => l.token)).toEqual(['--zone-below', '--zone-1', '--zone-2', '--zone-3', '--zone-4', '--zone-5'])
    expect(layers.map((l) => l.edges)).toEqual(['below 104', '104-124', '124-145', '145-166', '166-186', '186-207'])
  })

  it('reads the zones from the series, so the band above the last boundary, which the API leaves out, is not drawn', () => {
    // Six boundaries make seven zones; the series carries six of them.
    const layers = zoneLayers([period('2026-01-01', [0, 0, 0, 0, 0, 0])], BOUNDARIES)
    expect(layers.map((l) => l.zoneIndex)).not.toContain(6)
  })

  it('still draws a zone the boundaries do not reach, with no range', () => {
    const layers = zoneLayers([period('2026-01-01', [1, 2, 3])], [120])
    expect(layers.map((l) => l.edges)).toEqual(['below 120', '120+', NO_VALUE])
  })

  it('is empty for an empty series', () => {
    expect(zoneLayers([], BOUNDARIES)).toEqual([])
  })
})

describe('stackedTops', () => {
  it('gives each band its top as the running total from the bottom, the last being each period\'s total', () => {
    const periods = [period('2026-01-05', [10, 20, 30]), period('2026-01-12', [0, 5, 0])]
    const layers = zoneLayers(periods, [100, 150])
    expect(stackedTops(periods, layers)).toEqual([
      [10, 0],
      [30, 5],
      [60, 5],
    ])
    expect(periods.map((p) => periodSeconds(p, layers))).toEqual([60, 5])
  })
})

describe('shareTops', () => {
  it('scales each period to its own total, and leaves a period with no time as null', () => {
    expect(
      shareTops([
        [10, 0, 0],
        [30, 5, 0],
        [40, 5, 0],
      ]),
    ).toEqual([
      [25, 0, null],
      [75, 100, null],
      [100, 100, null],
    ])
  })

  it('is empty for no bands', () => {
    expect(shareTops([])).toEqual([])
  })
})

describe('zoneTimeScale', () => {
  it('speaks hours from two hours up, on three round rules', () => {
    const scale = zoneTimeScale(5.1 * 3600)
    expect(scale.unit).toBe('h')
    expect(scale.splits.map((s) => s / 3600)).toEqual([0, 3, 6])
    expect(scale.max).toBe(6 * 3600)
  })

  it('speaks minutes under two hours', () => {
    const scale = zoneTimeScale(40 * 60)
    expect(scale.unit).toBe('min')
    expect(scale.splits.map((s) => s / 60)).toEqual([0, 20, 40])
  })

  it('labels a rule in its unit', () => {
    expect(zoneTimeTick(2.5 * 3600, 'h')).toBe('2.5 h')
    expect(zoneTimeTick(30 * 60, 'min')).toBe('30 min')
    expect(zoneTimeTick(0, 'h')).toBe('0 h')
  })
})

describe('zoneTimeLabel', () => {
  it('is whole minutes, with hours from an hour up', () => {
    expect(zoneTimeLabel(0)).toBe('0 min')
    expect(zoneTimeLabel(45 * 60 + 20)).toBe('45 min')
    expect(zoneTimeLabel(2 * 3600 + 5 * 60)).toBe('2 h 05 min')
    expect(zoneTimeLabel(118 * 3600)).toBe('118 h 00 min')
  })
})

describe('shareOf', () => {
  it('is a whole percentage, and nothing of nothing', () => {
    expect(shareOf(1, 3)).toBe(33)
    expect(shareOf(0, 0)).toBeNull()
  })
})

describe('periods', () => {
  it('knows the period holding today, whatever the grouping', () => {
    expect(periodHoldsToday('week', '2026-12-07', '2026-12-13')).toBe(true)
    expect(periodHoldsToday('week', '2026-12-07', '2026-12-14')).toBe(false)
    expect(periodHoldsToday('month', '2026-12-01', '2026-12-31')).toBe(true)
    expect(periodHoldsToday('month', '2026-11-01', '2026-12-01')).toBe(false)
    expect(periodHoldsToday('year', '2026-01-01', '2026-12-09')).toBe(true)
    expect(periodHoldsToday('year', '2025-01-01', '2026-01-01')).toBe(false)
  })

  it('heads the readout with the period\'s name, and says so far on the one still running', () => {
    expect(periodHeading('week', '2026-08-17', '2026-12-09')).toBe('Week of 17 August 2026')
    expect(periodHeading('month', '2026-08-01', '2026-12-09')).toBe('August 2026')
    expect(periodHeading('year', '2025-01-01', '2026-12-09')).toBe('2025')
    expect(periodHeading('year', '2026-01-01', '2026-12-09')).toBe('2026, so far')
  })

  it('ticks a week or a month with its month and year, a year with the year alone', () => {
    expect(periodTickLabel('week', '2026-08-17')).toBe('Aug 2026')
    expect(periodTickLabel('month', '2026-08-01')).toBe('Aug 2026')
    expect(periodTickLabel('year', '2026-01-01')).toBe('2026')
  })
})

describe('sideReadoutLeft', () => {
  it('sits right of the pointer when it fits', () => {
    expect(sideReadoutLeft(100, 150, 600, 12)).toBe(112)
  })

  it('sits left of the pointer near the right edge', () => {
    expect(sideReadoutLeft(500, 150, 600, 12)).toBe(338)
  })

  it('stays inside the panel when neither side has room', () => {
    expect(sideReadoutLeft(100, 180, 200, 12)).toBe(20)
    expect(sideReadoutLeft(100, 300, 200, 12)).toBe(0)
  })
})

describe('zoneAreaSummary', () => {
  it('states the time in all and each zone\'s share, top zone first', () => {
    const periods = [period('2025-01-01', [0, 1800, 1800]), period('2026-01-01', [0, 0, 3600])]
    const layers = zoneLayers(periods, [100, 150])
    expect(zoneAreaSummary('year', periods, layers)).toBe(
      '2 h 00 min with heart rate over 2 years: 75% in Z2, 25% in Z1, 0% in Z0.',
    )
  })
})
