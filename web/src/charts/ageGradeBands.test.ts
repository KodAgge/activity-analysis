import { describe, expect, it } from 'vitest'
import { ageGradeBandLines } from './progressionMath'

/** A standard of 1000 s, the time that grades 100%: 60% is 1666.7 s, 70% 1428.6 s, 80% 1250 s, 90% 1111.1 s. */
const STANDARD_S = 1000

describe('ageGradeBandLines', () => {
  it('draws every band the efforts cross, and the next one above the best grade', () => {
    // Efforts from 1300 s to 1700 s, the best graded 1000/1300 = 76.9%.
    const lines = ageGradeBandLines(
      [
        { t: 10, standardS: STANDARD_S, grade: STANDARD_S / 1700 },
        { t: 20, standardS: STANDARD_S, grade: STANDARD_S / 1300 },
      ],
      [1700, 1500, 1300],
      [10, 20],
    )
    // 60% (1666.7 s) and 70% (1428.6 s) lie inside the efforts; 80% is the next step up; 90% is left out.
    expect(lines.map((line) => line.grade)).toEqual([0.6, 0.7, 0.8])
    expect(lines.map((line) => line.name)).toEqual(['Local class', 'Regional class', 'National class'])
    const local = lines[0]
    expect(local?.steps[0]?.v).toBeCloseTo(1666.667, 2)
  })

  it('holds the line across the efforts span and steps where the standard moves', () => {
    const lines = ageGradeBandLines(
      [
        { t: 10, standardS: 1000, grade: 0.65 },
        { t: 30, standardS: 1010, grade: 0.65 },
      ],
      // Efforts either side of 60%, so that band crosses them.
      [1550, 1700],
      [0, 40],
    )
    const local = lines.find((line) => line.grade === 0.6)
    expect(local?.steps.map((q) => [q.t, Math.round(q.v * 10) / 10])).toEqual([
      [0, 1666.7],
      [30, 1666.7],
      [30, 1683.3],
      [40, 1683.3],
    ])
  })

  it('draws nothing without a graded effort', () => {
    expect(ageGradeBandLines([], [1500], [0, 1])).toEqual([])
  })

  it('draws no band above world class: there is no next step past it', () => {
    const lines = ageGradeBandLines([{ t: 1, standardS: 1000, grade: 0.95 }], [1052], [1, 1])
    expect(lines.map((line) => line.grade)).toEqual([])
  })
})
