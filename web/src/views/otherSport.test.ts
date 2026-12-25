import { describe, expect, it } from 'vitest'
import { activitySummaryFixture } from '../testFixtures'
import { MAX_GAP_S, meaningfulFigures, withGaps } from './otherSport'

const figures = (sport: string | null, distance_m: number | null = 5000, avg_speed_mps: number | null = 1.5) =>
  meaningfulFigures(activitySummaryFixture({ sport, distance_m, avg_speed_mps }))

describe('meaningfulFigures', () => {
  it('keeps distance, pace and cadence for a sport on foot', () => {
    expect(figures('walking')).toEqual({ distance: true, pace: true, cadence: true })
    expect(figures('hiking')).toEqual({ distance: true, pace: true, cadence: true })
  })

  it('hides all three on a court, on a field or in the gym, whatever the GPS added up', () => {
    const sports = [
      'tennis',
      'racket',
      'training',
      'hiit',
      'rock_climbing',
      'mixed_martial_arts',
      'meditation',
      'american_football',
      'baseball',
      'cricket',
      'hockey',
      'lacrosse',
      'rugby',
    ]
    for (const sport of sports) {
      expect(figures(sport), sport).toEqual({ distance: false, pace: false, cadence: false })
    }
  })

  it('keeps the distance of a round of golf or a day of skiing, whose pace is mostly waiting', () => {
    expect(figures('golf')).toMatchObject({ distance: true, pace: false })
    expect(figures('disc_golf')).toMatchObject({ distance: true, pace: false })
    expect(figures('alpine_skiing')).toMatchObject({ distance: true, pace: false })
  })

  it('hides a distance of zero, or none, as an indoor ride records', () => {
    expect(figures('cycling', 0, 0)).toEqual({ distance: false, pace: false, cadence: false })
    expect(figures('cycling', null, null)).toEqual({ distance: false, pace: false, cadence: false })
    expect(figures('cycling', 6000, null)).toMatchObject({ distance: true, pace: false })
  })

  it('shows the distance of a sport it does not know, or one with no name', () => {
    expect(figures('kitesurfing')).toMatchObject({ distance: true, pace: true })
    expect(figures(null)).toMatchObject({ distance: true, pace: true })
  })
})

describe('withGaps', () => {
  it('breaks the line only past the longest gap a watch leaves while recording', () => {
    expect(withGaps([0, MAX_GAP_S], [90, 95])).toEqual({ t: [0, MAX_GAP_S], hr: [90, 95] })
    expect(withGaps([0, 200], [90, 95])).toEqual({ t: [0, 100, 200], hr: [90, null, 95] })
    expect(withGaps([], [])).toEqual({ t: [], hr: [] })
  })
})
