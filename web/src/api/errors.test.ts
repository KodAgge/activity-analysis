import { describe, expect, it } from 'vitest'
import { ApiError, describeApiError, isNotFoundError } from './errors'

describe('describeApiError', () => {
  it('says an unknown error rather than nothing for an Error with no message or an empty body', () => {
    expect(describeApiError(new Error(''))).toBe('an unknown error')
    expect(describeApiError('')).toBe('an unknown error')
    expect(describeApiError({ detail: '' })).toBe('an unknown error')
  })

  it('reads a plain string detail, the shape of a 404 or 503 body', () => {
    // docs/reference/api.md: a 503 body names the ingest --force or
    // recompute that fixes it, so this is the case that matters most.
    expect(describeApiError({ detail: "DuckDB: file not found, run 'recompute'" })).toBe(
      "DuckDB: file not found, run 'recompute'",
    )
  })

  it('joins a 422 validation error array into one readable message', () => {
    const error = {
      detail: [
        {
          loc: ['query', 'limit'],
          msg: 'Input should be less than or equal to 200',
          type: 'less_than_equal',
        },
      ],
    }
    expect(describeApiError(error)).toBe('Input should be less than or equal to 200')
  })

  it('joins multiple validation errors', () => {
    const error = {
      detail: [
        { loc: ['query', 'limit'], msg: 'first problem', type: 'x' },
        { loc: ['query', 'sort'], msg: 'second problem', type: 'y' },
      ],
    }
    expect(describeApiError(error)).toBe('first problem; second problem')
  })

  it('reads an Error instance\'s own message - the shape a network failure actually takes', () => {
    // openapi-fetch does not catch a rejected fetch(); it rethrows it. A
    // backend that isn't running surfaces as a plain Error, never as a
    // {"detail": ...} body, so this is the common failure during
    // development, not an edge case.
    expect(describeApiError(new TypeError('fetch failed'))).toBe('fetch failed')
  })

  it('reads an ApiError the same way as a plain Error - the message it was built from', () => {
    const error = new ApiError({ detail: 'no such activity' }, 404)
    expect(describeApiError(error)).toBe('no such activity')
  })
})

describe('isNotFoundError (M9)', () => {
  it('is true for an ApiError carrying status 404, the one status this application ever treats as an absence', () => {
    expect(isNotFoundError(new ApiError({ detail: 'no such activity' }, 404))).toBe(true)
  })

  it('is false for an ApiError carrying any other status - a 503 is a failure, not an absence', () => {
    expect(isNotFoundError(new ApiError({ detail: 'store unavailable' }, 503))).toBe(false)
  })

  it('is false for a plain Error - the shape a network failure takes, which never reaches an HTTP status at all', () => {
    expect(isNotFoundError(new TypeError('fetch failed'))).toBe(false)
  })
})
