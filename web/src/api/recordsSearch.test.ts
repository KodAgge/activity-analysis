import { describe, expect, it } from 'vitest'
import { recordsSearchRedirectTarget, validateRecordsSearch } from './recordsSearch'

describe('validateRecordsSearch', () => {
  it('keeps a year, parsed or typed', () => {
    expect(validateRecordsSearch({ year: 2025 })).toEqual({ year: 2025 })
    expect(validateRecordsSearch({ year: '2025' })).toEqual({ year: 2025 })
  })

  it('keeps a named distance, the default one included, and that none is open', () => {
    expect(validateRecordsSearch({ year: 2025, distance: ' 10k ' })).toEqual({ year: 2025, distance: '10k' })
    expect(validateRecordsSearch({ distance: 'none' })).toEqual({ distance: 'none' })
    expect(validateRecordsSearch({ distance: '5k' })).toEqual({ distance: '5k' })
    for (const distance of ['', 5000, null]) expect(validateRecordsSearch({ distance })).toEqual({})
  })
})

describe('recordsSearchRedirectTarget', () => {
  it('is null for a URL that already says what the view shows', () => {
    expect(recordsSearchRedirectTarget({})).toBeNull()
    expect(recordsSearchRedirectTarget({ year: 2025 })).toBeNull()
    expect(recordsSearchRedirectTarget({ distance: '5k' })).toBeNull()
  })

  it('names the clean search for one that does not', () => {
    expect(recordsSearchRedirectTarget({ year: 'soon', sort: 'time' })).toEqual({})
    expect(recordsSearchRedirectTarget({ year: '2024' })).toEqual({ year: 2024 })
  })
})
