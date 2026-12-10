import { describe, expect, it } from 'vitest'
import {
  NO_VALUE,
  ageBandLabel,
  ageGradeBand,
  ageGradePercent,
  athleteSourceLabel,
  percentileBound,
  percentileLabel,
  sexGroupLabel,
} from '.'

describe('age grades', () => {
  it('writes the API fraction as a percentage to one decimal', () => {
    expect(ageGradePercent(0.55)).toBe('55.0%')
    expect(ageGradePercent(0.61249)).toBe('61.2%')
    expect(ageGradePercent(null)).toBe(NO_VALUE)
    expect(ageGradePercent(Number.NaN)).toBe(NO_VALUE)
  })

  it('names the conventional bands from 60% up, inclusive at each edge, and nothing below', () => {
    expect(ageGradeBand(0.5999)).toBeNull()
    expect(ageGradeBand(0.6)).toBe('Local class')
    expect(ageGradeBand(0.7)).toBe('Regional class')
    expect(ageGradeBand(0.85)).toBe('National class')
    expect(ageGradeBand(0.9)).toBe('World class')
    expect(ageGradeBand(1.02)).toBe('World class')
    expect(ageGradeBand(undefined)).toBeNull()
  })
})

describe('population percentiles', () => {
  it('reads a percentile as approximate, and one past the table as a bound', () => {
    expect(percentileLabel(36.87, null)).toBe('about the 37th percentile')
    expect(percentileLabel(81.2, null)).toBe('about the 81st percentile')
    expect(percentileLabel(90, 'above')).toBe('above the 90th percentile')
    expect(percentileLabel(10, 'below')).toBe('below the 10th percentile')
    expect(percentileLabel(12.4, null)).toBe('about the 12th percentile')
    // NHANES' table stops at the 2.5th and the 97.5th: the bound is named as it is.
    expect(percentileLabel(97.5, 'above')).toBe('above the 97.5th percentile')
    expect(percentileLabel(2.5, 'below')).toBe('below the 2.5th percentile')
    expect(percentileBound(1)).toBe('1st')
  })

  it('names the group compared with, and an open band', () => {
    expect(sexGroupLabel('male')).toBe('men')
    expect(sexGroupLabel('female')).toBe('women')
    expect(ageBandLabel(25, 29)).toBe('25-29')
    expect(ageBandLabel(70, null)).toBe('70 and over')
  })

  it('says where the sex or birth date came from', () => {
    expect(athleteSourceLabel('setting')).toBe('set with activity-analysis athlete')
    expect(athleteSourceLabel('garmin_export')).toBe("from the Garmin export's profile")
    expect(athleteSourceLabel('fit')).toBe("from the watch's user profile")
    expect(athleteSourceLabel(null)).toBe(NO_VALUE)
  })
})
