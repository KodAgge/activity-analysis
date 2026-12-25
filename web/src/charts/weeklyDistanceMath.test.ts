import { describe, expect, it } from 'vitest'
import {
  distanceRules,
  monthLabels,
  weeklyDistanceDescription,
  weeklyDistancePlot,
  weekPositions,
  WEEKS_SHOWN,
  type DistanceWeek,
} from './weeklyDistanceMath'

/** `count` consecutive weeks from a Monday, `distance_m` metres in each. */
function weeksFrom(monday: string, count: number, distance_m = 10_000): DistanceWeek[] {
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(`${monday}T00:00:00Z`)
    day.setUTCDate(day.getUTCDate() + 7 * i)
    return {
      period_start: day.toISOString().slice(0, 10),
      runs: distance_m > 0 ? 2 : 0,
      distance_m,
      moving_time_s: distance_m * 0.36,
    }
  })
}

describe('weekPositions', () => {
  it('puts 16 weeks from edge to edge at one step', () => {
    const xs = weekPositions(WEEKS_SHOWN, 0, 300)
    expect(xs[0]).toBe(0)
    expect(xs.at(-1)).toBe(300)
    expect((xs[1] ?? 0) - (xs[0] ?? 0)).toBeCloseTo(20)
  })

  it('keeps the step on a shorter history, which ends at the right', () => {
    expect(weekPositions(3, 0, 300)).toEqual([260, 280, 300])
    expect(weekPositions(1, 0, 300)).toEqual([300])
    expect(weekPositions(0, 0, 300)).toEqual([])
  })
})

describe('distanceRules', () => {
  it('rules at zero, half the highest week and the highest week', () => {
    const weeks = [...weeksFrom('2026-05-04', 2, 12_000), ...weeksFrom('2026-05-18', 1, 37_000)]
    expect(distanceRules(weeks)).toEqual({
      max: 37_000,
      rules: [
        { metres: 0, label: '0 km' },
        { metres: 18_500, label: '18.5 km' },
        { metres: 37_000, label: '37.0 km' },
      ],
    })
  })

  it('has the zero rule alone when no week has a distance', () => {
    expect(distanceRules(weeksFrom('2026-05-04', 16, 0))).toEqual({ max: 1, rules: [{ metres: 0, label: '0 km' }] })
  })

  it('tells the half from the top under a kilometre', () => {
    expect(distanceRules(weeksFrom('2026-05-04', 1, 100)).rules.map((r) => r.label)).toEqual(['0 km', '0.05 km', '0.10 km'])
  })
})

describe('monthLabels', () => {
  const labelled = (weeks: DistanceWeek[], width = 266) =>
    monthLabels(weeks, weekPositions(weeks.length, 0, width)).map((l) => l.text)

  it('names each month once, at the first week that starts in it', () => {
    const weeks = weeksFrom('2026-05-04', 16)
    const xs = weekPositions(16, 0, 300)
    expect(monthLabels(weeks, xs)).toEqual([
      { key: '2026-05', text: 'May', x: 0 },
      // 1 June, 6 July and 3 August are the first Mondays of their months.
      { key: '2026-06', text: 'Jun', x: xs[4] },
      { key: '2026-07', text: 'Jul', x: xs[9] },
      { key: '2026-08', text: 'Aug', x: xs[13] },
    ])
  })

  it('crosses the year', () => {
    expect(labelled(weeksFrom('2026-11-02', 16))).toEqual(['Nov', 'Dec', 'Jan', 'Feb'])
  })

  it('drops the cut-off first month where the next follows too closely, and only there', () => {
    // 25 May is the last Monday of May, one step before June's first.
    const weeks = weeksFrom('2026-05-25', 16)
    expect(labelled(weeks)).toEqual(['Jun', 'Jul', 'Aug', 'Sep'])
    expect(labelled(weeks, 900)).toEqual(['May', 'Jun', 'Jul', 'Aug', 'Sep'])
  })

  it('never lets two names meet nor one run past the chart, whichever week the window ends on', () => {
    // A 390 px phone's panel, and every Monday of two years.
    const width = 326
    const plot = weeklyDistancePlot(width)
    const nameWidth = 26
    for (const { period_start } of weeksFrom('2026-01-05', 104)) {
      const labels = monthLabels(weeksFrom(period_start, 16), weekPositions(16, plot.left, plot.right))
      expect(new Set(labels.map((l) => l.text)).size).toBe(labels.length)
      labels.forEach((label, i) => {
        expect(label.x + nameWidth).toBeLessThanOrEqual(labels[i + 1]?.x ?? width)
      })
    }
  })
})

describe('weeklyDistanceDescription', () => {
  it('states every week, and that the current one is unfinished', () => {
    const weeks = [
      { period_start: '2026-12-21', runs: 0, distance_m: 0, moving_time_s: 0 },
      { period_start: '2026-12-28', runs: 3, distance_m: 20_000, moving_time_s: 6000 },
      { period_start: '2027-01-04', runs: 1, distance_m: 5000, moving_time_s: 1500 },
    ]
    expect(weeklyDistanceDescription(weeks, '2027-01-06')).toBe(
      'Distance run each week: week of 21 December 2026: no runs; ' +
        'week of 28 December 2026: 20.00 km, 1:40:00 moving, 3 runs; ' +
        'week of 4 January 2027, so far: 5.00 km, 25:00 moving, 1 run.',
    )
  })
})
