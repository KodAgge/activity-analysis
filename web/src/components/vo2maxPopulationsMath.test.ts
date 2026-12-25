import { describe, expect, it } from 'vitest'
import type { components } from '../api/schema'
import { latestPlacements, populationSlot } from './vo2maxPopulationsMath'

type Fitness = components['schemas']['Fitness']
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
