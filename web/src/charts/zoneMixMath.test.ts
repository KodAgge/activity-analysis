import { describe, expect, it } from 'vitest'
import type { components } from '../api/schema'
import { calendarDayOfDate } from '../format'
import {
  anyZoneMinutes,
  bandShare,
  bandsTotal,
  zoneBands,
  zoneMixScale,
  zoneMixWeekAt,
  zoneMixWeeks,
} from './zoneMixMath'

type LoadWeek = components['schemas']['LoadWeek']

function week(weekStart: string, zoneMinutes: number[] | null): LoadWeek {
  return {
    week_start: weekStart,
    days: 7,
    trimp: 300,
    trimp_running: null,
    ctl_mean: 40,
    atl_mean: 50,
    form_mean: -10,
    distance_m: 30000,
    decayed_days: 0,
    trimp_estimated: 0,
    zone_minutes: zoneMinutes,
  }
}

describe('zoneBands', () => {
  it('groups five zones into 1-2, 3 and 4-5, as the Plan view does', () => {
    expect(zoneBands([10, 20, 30, 40, 50])).toEqual([30, 30, 90])
  })

  it('counts a missing zone as zero', () => {
    expect(zoneBands([10])).toEqual([10, 0, 0])
  })
})

describe('zoneMixWeeks', () => {
  it('places each week at its Thursday, sorted, and keeps an unknown week unknown', () => {
    const placed = zoneMixWeeks([week('2026-11-09', [60, 0, 0, 0, 0]), week('2026-11-02', null)])
    expect(placed.map((w) => w.week.week_start)).toEqual(['2026-11-02', '2026-11-09'])
    expect(placed[0]?.x).toBe(calendarDayOfDate('2026-11-02') + 3.5)
    expect(placed[0]?.bands).toBeNull()
    expect(placed[1]?.bands).toEqual([60, 0, 0])
  })

  it('finds the week holding a day, and none outside the weeks', () => {
    const placed = zoneMixWeeks([week('2026-11-02', [1, 0, 0, 0, 0])])
    expect(zoneMixWeekAt(placed, calendarDayOfDate('2026-11-08') + 0.9)?.week.week_start).toBe('2026-11-02')
    expect(zoneMixWeekAt(placed, calendarDayOfDate('2026-11-09'))).toBeUndefined()
  })
})

describe('anyZoneMinutes', () => {
  it('is false for unknown and rest weeks alone', () => {
    expect(anyZoneMinutes([week('2026-11-02', null), week('2026-11-09', [0, 0, 0, 0, 0])])).toBe(false)
    expect(anyZoneMinutes([week('2026-11-02', null), week('2026-11-09', [0, 0, 5, 0, 0])])).toBe(true)
  })
})

describe('zoneMixScale', () => {
  it('is three rungs from zero over the largest stack', () => {
    const scale = zoneMixScale(zoneMixWeeks([week('2026-11-02', [100, 50, 20, 10, 0]), week('2026-11-09', null)]))
    expect(scale.min).toBe(0)
    expect(scale.splits).toHaveLength(3)
    expect(scale.max).toBeGreaterThanOrEqual(180)
  })
})

describe('bandShare', () => {
  it('is a whole percentage of the week, and null for a week of no minutes', () => {
    expect(bandShare([50, 25, 25], 0)).toBe(50)
    expect(bandsTotal([50, 25, 25])).toBe(100)
    expect(bandShare([0, 0, 0], 0)).toBeNull()
  })
})
