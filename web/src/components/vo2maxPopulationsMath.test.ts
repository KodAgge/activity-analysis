import { describe, expect, it } from 'vitest'
import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'
import { latestPlacements, percentileHistory, populationSlot } from './vo2maxPopulationsMath'

type Fitness = components['schemas']['Fitness']
type DeviceVo2maxPercentileDay = components['schemas']['DeviceVo2maxPercentileDay']
type Vo2maxPopulation = components['schemas']['Vo2maxPopulation']

function population(id: string): Vo2maxPopulation {
  return { population_id: id, name: id, population: 'people', test: 'a test', citation: 'c', licence: 'CC BY', url: 'u' }
}

function placed(id: string, percentile: number, beyond: string | null = null) {
  return { population_id: id, band_from_age: 25, band_to_age: 29, percentile, beyond }
}

const FITNESS: Fitness = {
  items: [],
  device: [
    { calendar_date: '2026-11-01', vo2max: 50.2, vo2max_reported: 50 },
    { calendar_date: '2026-11-19', vo2max: 51.6, vo2max_reported: 52 },
  ],
  latest_device_percentiles: {
    calendar_date: '2026-11-19',
    sex: 'male',
    age_years: 29,
    items: [placed('a', 64), placed('b', 37), placed('c', 90, 'above')],
  },
  populations: [population('b'), population('a'), population('c')],
}

describe('latestPlacements', () => {
  it("takes Garmin's latest day, in the populations' own order, with the lowest and highest", () => {
    const latest = latestPlacements(FITNESS)
    expect(latest?.reading.vo2max_reported).toBe(52)
    expect(latest?.group).toEqual({ sex: 'male', ageYears: 29 })
    expect(latest?.placements.map((p) => p.population.population_id)).toEqual(['b', 'a', 'c'])
    expect(latest?.spread?.low.placed.percentile).toBe(37)
    expect(latest?.spread?.high.placed.beyond).toBe('above')
  })

  it('has no reading without Garmin, and no placement without a percentile that day', () => {
    expect(latestPlacements({ ...FITNESS, device: [] })).toBeNull()
    const unplaced = latestPlacements({ ...FITNESS, latest_device_percentiles: null })
    expect(unplaced?.group).toBeNull()
    expect(unplaced?.placements).toEqual([])
    expect(unplaced?.spread).toBeNull()
  })

  it('states no spread for a single population', () => {
    const one = latestPlacements({ ...FITNESS, populations: [population('a')] })
    expect(one?.placements).toHaveLength(1)
    expect(one?.spread).toBeNull()
  })

  it("gives each placement its population's own palette slot, not its rank among those placed", () => {
    const latest = latestPlacements({
      ...FITNESS,
      latest_device_percentiles: { ...FITNESS.latest_device_percentiles!, items: [placed('c', 50)] },
    })
    expect(latest?.placements.map((p) => p.slot)).toEqual([3])
  })
})

describe('populationSlot', () => {
  it('follows the populations order, and folds a sixth into the fifth rather than cycling', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(population)
    expect(six.map((p) => populationSlot(six, p.population_id))).toEqual([1, 2, 3, 4, 5, 5])
  })
})

function day(date: string, rows: [string, number, number | null, number, string | null][]): DeviceVo2maxPercentileDay {
  return {
    calendar_date: date,
    items: rows.map(([population_id, band_from_age, band_to_age, percentile, beyond]) => ({
      population_id,
      band_from_age,
      band_to_age,
      percentile,
      beyond,
    })),
  }
}

const ALL_TIME = { from: null, to: null }

describe('percentileHistory', () => {
  const populations = [population('hunt'), population('eb'), population('astrand')]
  // 29 then 30: every band steps on 2025-03-02.
  const DAYS = [
    day('2025-03-01', [
      ['astrand', 25, 29, 80, null],
      ['eb', 25, 29, 65, null],
      ['hunt', 20, 29, 38, null],
    ]),
    day('2025-03-02', [
      ['astrand', 30, 34, 90, 'above'],
      ['eb', 30, 34, 72, null],
      ['hunt', 30, 39, 55, null],
    ]),
    day('2025-03-05', [
      ['astrand', 30, 34, 88, null],
      ['eb', 30, 34, 71, null],
      ['hunt', 30, 39, 54, null],
    ]),
  ]

  it('draws one line per population in its order and slot, each point the stored percentile', () => {
    const { series } = percentileHistory(populations, DAYS, ALL_TIME)
    expect(series.map((s) => [s.label, s.paletteSlot])).toEqual([
      ['hunt', 1],
      ['eb', 2],
      ['astrand', 3],
    ])
    expect(series[0]?.points.map((p) => p.v)).toEqual([38, 55, 54])
    expect(series[0]?.points[0]?.t).toBe(calendarDayOfDate('2025-03-01'))
    expect(series.every((s) => s.markLatest === true)).toBe(true)
  })

  it('names a birthday step in the readout and counts it, and says when a reading is past a table', () => {
    const { series, steps } = percentileHistory(populations, DAYS, ALL_TIME)
    expect(steps).toBe(1)
    const notes = series[0]?.points.map((p) => p.note)
    expect(notes?.[0]).toBeUndefined()
    expect(notes?.[1]).toBe(
      'New age band 30-34, 30-39: a birthday, not fitness. astrand: above the 90th percentile',
    )
    expect(notes?.[2]).toBeUndefined()
  })

  it("reads a capped point out at its table's bound with its half, and leaves a placed one to the chart", () => {
    // NHANES' table stops at the 97.5th: a reading past it is stored at 97.5,
    // one exactly on that anchor is placed there, and only the first is a bound.
    const nhanes = [
      day('2025-03-01', [['nhanes', 20, 29, 97.5, 'above']]),
      day('2025-03-02', [['nhanes', 20, 29, 97.5, null]]),
      day('2025-03-03', [['nhanes', 20, 29, 2.5, 'below']]),
    ]
    const { series } = percentileHistory([population('nhanes')], nhanes, ALL_TIME)
    expect(series[0]?.points.map((p) => p.readout)).toEqual(['97.5th', undefined, '2.5th'])
  })

  it('keeps a step that opens the window, since the band before it is read outside it', () => {
    const from = calendarDayOfDate('2025-03-02')
    const { series, steps } = percentileHistory(populations, DAYS, { from, to: null })
    expect(series[0]?.points).toHaveLength(2)
    expect(steps).toBe(1)
  })

  it('marks no latest point when the window ends before the latest reading', () => {
    const to = calendarDayOfDate('2025-03-03')
    const { series, steps } = percentileHistory(populations, DAYS, { from: null, to })
    expect(series[0]?.points).toHaveLength(2)
    expect(series.some((s) => s.markLatest === true)).toBe(false)
    expect(steps).toBe(1)
  })

  it('draws only populations placed on some day, and nothing at all with no days', () => {
    const huntOnly = [day('2025-03-01', [['hunt', 70, null, 60, null]])]
    expect(percentileHistory(populations, huntOnly, ALL_TIME).series.map((s) => s.label)).toEqual(['hunt'])
    expect(percentileHistory(populations, [], ALL_TIME)).toEqual({ series: [], steps: 0 })
  })
})
