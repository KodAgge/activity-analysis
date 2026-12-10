import type { components } from '../api/schema'
import type { TrendPointDatum, TrendSeries } from '../charts/trendChartMath'
import { ageBandLabel, calendarDayOfDate, percentileBound, percentileLabel } from '../format'

type Fitness = components['schemas']['Fitness']
type Vo2maxPopulation = components['schemas']['Vo2maxPopulation']
type DeviceVo2maxPercentile = components['schemas']['DeviceVo2maxPercentile']
type DeviceVo2maxPercentileDay = components['schemas']['DeviceVo2maxPercentileDay']
type DeviceVo2maxPoint = components['schemas']['DeviceVo2maxPoint']

/** A categorical palette slot, `--series-1` to `--series-5`. */
export type PaletteSlot = 1 | 2 | 3 | 4 | 5

/**
 * A population's colour, from its place in `Fitness.populations` rather
 * than among the ones placed that day, so a population keeps its hue in
 * both charts whichever others cover the athlete's age. The palette has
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

/** A window of day numbers, either end open: `from` inclusive, `to` exclusive, as the Trends period. */
export interface DayWindow {
  from: number | null
  to: number | null
}

function inWindow(day: number, window: DayWindow): boolean {
  return (window.from === null || day >= window.from) && (window.to === null || day < window.to)
}

export interface PercentileHistory {
  /** One line per population with any placement, in `populations` order, each in its own slot. */
  series: TrendSeries[]
  /** How many days inside the window a population's age band changed on. */
  steps: number
}

/**
 * Every Garmin reading's percentile in each population over time, as
 * `/api/fitness/populations` serves them, for `TrendChart`: one series per
 * population, each point the stored percentile of one day.
 *
 * **A step is the athlete's birthday, not their fitness**: on the first
 * reading in a new age band the percentile jumps with no change in the
 * reading. Each such day carries a note naming the new band, so the hover
 * readout says why the lines moved, and `steps` counts them so the view can
 * say it in the open. A reading past what a population's table resolves is
 * drawn at that bound, the percentile the analysis stored, read out as
 * that bound with its half, and its note says so, since the readout's
 * number alone would read as a placement.
 *
 * A band is compared with the same population's band on the reading
 * before, over every day rather than the window's alone, so a window
 * opening on the day after a birthday does not hide the step.
 */
export function percentileHistory(
  populations: readonly Vo2maxPopulation[],
  days: readonly DeviceVo2maxPercentileDay[],
  window: DayWindow,
): PercentileHistory {
  const latestDay = days.at(-1)
  const marksLatest = latestDay !== undefined && inWindow(calendarDayOfDate(latestDay.calendar_date), window)
  const points = new Map<string, TrendPointDatum[]>()
  const lastBand = new Map<string, number>()
  let steps = 0
  for (const day of days) {
    const t = calendarDayOfDate(day.calendar_date)
    const newBands: string[] = []
    const beyond: string[] = []
    for (const row of day.items) {
      const previous = lastBand.get(row.population_id)
      if (previous !== undefined && previous !== row.band_from_age) {
        const label = ageBandLabel(row.band_from_age, row.band_to_age)
        if (!newBands.includes(label)) newBands.push(label)
      }
      lastBand.set(row.population_id, row.band_from_age)
      if (row.beyond !== null) {
        const name = populations.find((p) => p.population_id === row.population_id)?.name ?? row.population_id
        beyond.push(`${name}: ${percentileLabel(row.percentile, row.beyond)}`)
      }
    }
    if (!inWindow(t, window)) continue
    if (newBands.length > 0) steps += 1
    const notes = [
      ...(newBands.length > 0 ? [`New age band ${newBands.join(', ')}: a birthday, not fitness`] : []),
      ...beyond,
    ]
    const note = notes.length > 0 ? notes.join('. ') : undefined
    for (const row of day.items) {
      const list = points.get(row.population_id) ?? []
      list.push({
        t,
        v: row.percentile,
        ...(note === undefined ? {} : { note }),
        ...(row.beyond === null ? {} : { readout: percentileBound(row.percentile) }),
      })
      points.set(row.population_id, list)
    }
  }
  const placedAtAll = new Set(days.flatMap((day) => day.items.map((row) => row.population_id)))
  const series = populations
    .filter((population) => placedAtAll.has(population.population_id))
    .map(
      (population): TrendSeries => ({
        label: population.name,
        points: points.get(population.population_id) ?? [],
        paletteSlot: populationSlot(populations, population.population_id),
        markLatest: marksLatest,
      }),
    )
  return { series, steps }
}
