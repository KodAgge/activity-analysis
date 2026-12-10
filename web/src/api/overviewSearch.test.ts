import { describe, expect, it } from 'vitest'
import { overviewSearchRedirectTarget, validateOverviewSearch } from './overviewSearch'

describe('validateOverviewSearch', () => {
  it('keeps a week or a year grouping', () => {
    expect(validateOverviewSearch({ zones: 'week' })).toEqual({ zones: 'week' })
    expect(validateOverviewSearch({ zones: 'year' })).toEqual({ zones: 'year' })
  })

  it('keeps the time scale and drops the default share', () => {
    expect(validateOverviewSearch({ zoneScale: 'time' })).toEqual({ zoneScale: 'time' })
    expect(validateOverviewSearch({ zones: 'week', zoneScale: 'time' })).toEqual({ zones: 'week', zoneScale: 'time' })
    expect(validateOverviewSearch({ zoneScale: 'share' })).toEqual({})
    expect(validateOverviewSearch({ zoneScale: 'percent' })).toEqual({})
  })

  it('drops the default, an unknown grouping and an unknown key', () => {
    expect(validateOverviewSearch({ zones: 'month' })).toEqual({})
    expect(validateOverviewSearch({ zones: 'day' })).toEqual({})
    expect(validateOverviewSearch({ zones: 7 })).toEqual({})
    expect(validateOverviewSearch({ period: 'all' })).toEqual({})
  })
})

describe('overviewSearchRedirectTarget', () => {
  it('is null for a URL that already says what the view shows', () => {
    expect(overviewSearchRedirectTarget({})).toBeNull()
    expect(overviewSearchRedirectTarget({ zones: 'week' })).toBeNull()
  })

  it('names the clean search for one that does not', () => {
    expect(overviewSearchRedirectTarget({ zones: 'month' })).toEqual({})
    expect(overviewSearchRedirectTarget({ zones: 'year', x: '1' })).toEqual({ zones: 'year' })
    expect(overviewSearchRedirectTarget({ zoneScale: 'share' })).toEqual({})
  })
})
