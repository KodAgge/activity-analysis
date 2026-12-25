import type { components } from '../api/schema'

type Fitness = components['schemas']['Fitness']
type Vo2maxPopulation = components['schemas']['Vo2maxPopulation']
type DeviceVo2maxPercentile = components['schemas']['DeviceVo2maxPercentile']
type DeviceVo2maxPoint = components['schemas']['DeviceVo2maxPoint']

/** A categorical palette slot, `--series-1` to `--series-5`. */
export type PaletteSlot = 1 | 2 | 3 | 4 | 5

/**
 * A population's colour, from its place in `Fitness.populations` rather
 * than among the ones placed that day, so a population keeps its hue
 * whichever others cover the athlete's age. The palette has
 * five entries; a sixth population would need a decision of its own, not a
 * cycled hue, and takes the fifth until it gets one.
 */
export function populationSlot(populations: readonly Vo2maxPopulation[], populationId: string): PaletteSlot {
  const index = populations.findIndex((population) => population.population_id === populationId)
  return (Math.min(Math.max(index, 0), 4) + 1) as PaletteSlot
}

export interface Placement {
  population: Vo2maxPopulation
  placed: DeviceVo2maxPercentile
  slot: PaletteSlot
}

export interface LatestPlacements {
  reading: DeviceVo2maxPoint
  /** The sex and age the populations were read at, null with no placement. */
  group: { sex: string; ageYears: number } | null
  /** In the order `populations` lists them. */
  placements: Placement[]
  /** The lowest and highest percentile across the placements, as served. */
  spread: { low: Placement; high: Placement } | null
}

/**
 * Garmin's latest reading and where it sits in each population, read from
 * `/api/fitness` as served: the percentiles were computed at recompute time
 * (`analysis/vo2max_norms.py`) and are served for the latest reading alone,
 * and this only orders them and names the lowest and the highest.
 *
 * Null with no Garmin reading. A reading with no placement - no sex or
 * birth date known, or an age no population's bands cover - comes back
 * with an empty list, so the view can say which.
 */
export function latestPlacements(fitness: Fitness): LatestPlacements | null {
  const reading = fitness.device.at(-1)
  if (reading === undefined) return null
  const latest = fitness.latest_device_percentiles
  const placements = fitness.populations.flatMap((population) => {
    const placed = latest?.items.find((row) => row.population_id === population.population_id)
    return placed === undefined
      ? []
      : [{ population, placed, slot: populationSlot(fitness.populations, population.population_id) }]
  })
  const first = placements[0]
  if (latest === null || first === undefined) return { reading, group: null, placements, spread: null }
  let low = first
  let high = first
  for (const placement of placements) {
    if (placement.placed.percentile < low.placed.percentile) low = placement
    if (placement.placed.percentile > high.placed.percentile) high = placement
  }
  return {
    reading,
    group: { sex: latest.sex, ageYears: latest.age_years },
    placements,
    spread: placements.length > 1 ? { low, high } : null,
  }
}
