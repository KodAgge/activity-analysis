import { describe, expect, it } from 'vitest'
import { nearestIndex } from './useSvgHover'

describe('nearestIndex', () => {
  it('picks the position nearest the pointer, the first of two as near', () => {
    expect(nearestIndex([10, 50, 90], 31, 0, 100)).toBe(1)
    expect(nearestIndex([10, 50, 90], 29, 0, 100)).toBe(0)
    expect(nearestIndex([10, 50, 90], 30, 0, 100)).toBe(0)
  })

  it('reads a single position anywhere over the plot', () => {
    expect(nearestIndex([42], 0, 0, 100)).toBe(0)
    expect(nearestIndex([42], 100, 0, 100)).toBe(0)
  })

  it('reads nothing outside the plot, over the ladder gutter, or with no position', () => {
    expect(nearestIndex([10, 50, 90], 101, 0, 100)).toBeNull()
    expect(nearestIndex([10, 50, 90], -1, 0, 100)).toBeNull()
    expect(nearestIndex([], 50, 0, 100)).toBeNull()
  })
})
