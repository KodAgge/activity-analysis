import { describe, expect, it } from 'vitest'
import { recordsSearchRedirectTarget, validateRecordsSearch } from './recordsSearch'

describe('validateRecordsSearch', () => {
  it('keeps a year, parsed or typed', () => {
    expect(validateRecordsSearch({ year: 2025 })).toEqual({ year: 2025 })
    expect(validateRecordsSearch({ year: '2025' })).toEqual({ year: 2025 })
  })

  it('drops what is not a year, and an unknown key', () => {
    expect(validateRecordsSearch({ year: 2025.5 })).toEqual({})
    expect(validateRecordsSearch({ year: -2025 })).toEqual({})
    expect(validateRecordsSearch({ year: 'last' })).toEqual({})
    expect(validateRecordsSearch({ year: '' })).toEqual({})
    expect(validateRecordsSearch({ distance: '5k' })).toEqual({})
  })
})

describe('recordsSearchRedirectTarget', () => {
  it('is null for a URL that already says what the view shows', () => {
    expect(recordsSearchRedirectTarget({})).toBeNull()
    expect(recordsSearchRedirectTarget({ year: 2025 })).toBeNull()
  })

  it('names the clean search for one that does not', () => {
    expect(recordsSearchRedirectTarget({ year: 'soon', sort: 'time' })).toEqual({})
    expect(recordsSearchRedirectTarget({ year: '2024' })).toEqual({ year: 2024 })
  })
})
