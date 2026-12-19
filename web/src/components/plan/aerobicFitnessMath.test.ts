import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../../format'
import { bareTrendPoint } from '../../testFixtures'
import { COMPARISON_WINDOW_DAYS, aerobicFitness, aerobicSeries, changeWords } from './aerobicFitnessMath'

const point = bareTrendPoint
const hr = (date: string, bpm: number) => point(date, { hr_at_median_smoothed_bpm: bpm })
const day = calendarDayOfDate

describe('aerobicFitness', () => {
  it('reads now, 4 and 12 weeks back from the newest run', () => {
    const items = [hr('2026-09-08', 150), hr('2026-11-03', 146), hr('2026-12-01', 144)]
    expect(aerobicFitness(items)).toEqual({
      now: { day: day('2026-12-01'), value: 144 },
      earlier: [
        { weeks: 4, kind: 'reading', reading: { day: day('2026-11-03'), value: 146 } },
        { weeks: 12, kind: 'reading', reading: { day: day('2026-09-08'), value: 150 } },
      ],
      decoupling: null,
    })
  })

  it('takes the newest reading on or before the day, within the window', () => {
    // 4 weeks before 1 December is 3 November: the run on the 1st stands
    // for it, the one on the 5th is after it.
    const items = [hr('2026-10-20', 149), hr('2026-11-01', 147), hr('2026-11-05', 145), hr('2026-12-01', 144)]
    expect(aerobicFitness(items).earlier[0]).toEqual({
      weeks: 4,
      kind: 'reading',
      reading: { day: day('2026-11-01'), value: 147 },
    })
  })

  it('says the history is too short when it starts after the day', () => {
    const items = [hr('2026-10-01', 148), hr('2026-11-01', 146), hr('2026-12-01', 144)]
    const { earlier } = aerobicFitness(items)
    expect(earlier[0]?.kind).toBe('reading')
    expect(earlier[1]).toEqual({ weeks: 12, kind: 'short' })
  })

  it('says there is a gap when the nearest earlier run is outside the window', () => {
    // 12 weeks before 1 December is 8 September; a run one day further back
    // than the window lies outside it.
    const tooOld = calendarDayOfDate('2026-09-08') - COMPARISON_WINDOW_DAYS - 1
    const date = new Date(tooOld * 86_400_000).toISOString().slice(0, 10)
    const items = [hr(date, 151), hr('2026-11-03', 146), hr('2026-12-01', 144)]
    expect(aerobicFitness(items).earlier[1]).toEqual({ weeks: 12, kind: 'gap' })
  })

  it('files a run by its local day', () => {
    // 23:30 UTC on 2 November is 00:30 on 3 November an hour east, which is
    // exactly 4 weeks before 1 December.
    const late = point('2026-11-02', { start_time_utc: '2026-11-02T23:30:00Z', hr_at_median_smoothed_bpm: 146 })
    const items = [late, hr('2026-12-01', 144)]
    expect(aerobicFitness(items).earlier[0]).toEqual({
      weeks: 4,
      kind: 'reading',
      reading: { day: day('2026-11-03'), value: 146 },
    })
  })

  it('skips runs without a reading, cadence alone included', () => {
    const items = [
      hr('2026-11-03', 146),
      hr('2026-12-01', 144),
      point('2026-12-03', { cadence_at_median_smoothed_spm: 172 }),
    ]
    expect(aerobicFitness(items).now).toEqual({ day: day('2026-12-01'), value: 144 })
  })

  it('reads the newest smoothed decoupling, which only long runs carry', () => {
    const items = [
      point('2026-11-15', { decoupling_smoothed_pct: 6.1, is_aerobic_long_run: true }),
      point('2026-11-22', { decoupling_smoothed_pct: 5.4, is_aerobic_long_run: true }),
      hr('2026-12-01', 144),
    ]
    expect(aerobicFitness(items).decoupling).toEqual({ day: day('2026-11-22'), value: 5.4 })
  })

  it('has nothing to say over no runs', () => {
    expect(aerobicFitness([])).toEqual({ now: null, earlier: [], decoupling: null })
  })
})

describe('changeWords', () => {
  it('compares the whole beats shown', () => {
    expect(changeWords(144.4, 146.6)).toBe('3 bpm lower now')
    expect(changeWords(147, 145)).toBe('2 bpm higher now')
    expect(changeWords(144.4, 143.6)).toBe('Same as now')
  })
})

describe('aerobicSeries', () => {
  const longRun = (date: string, pct: number) => point(date, { decoupling_smoothed_pct: pct, is_aerobic_long_run: true })

  it('keeps the readings inside the axis, oldest first, ends included', () => {
    const items = [hr('2026-09-30', 151), hr('2026-10-01', 150), hr('2026-11-03', 146), hr('2027-01-10', 141), hr('2027-01-11', 140)]
    expect(aerobicSeries(items, day('2026-10-01'), day('2027-01-10')).heartRate).toEqual([
      [
        { day: day('2026-10-01'), value: 150 },
        { day: day('2026-11-03'), value: 146 },
      ],
      // 68 days after 3 November: past the 42-day window, so a line of its own.
      [{ day: day('2027-01-10'), value: 141 }],
    ])
  })

  it('joins decoupling across its own 90-day window, which heart rate would break', () => {
    const items = [longRun('2026-10-01', 4), longRun('2026-12-20', 5), longRun('2027-03-30', 6)]
    expect(aerobicSeries(items, day('2026-09-01'), day('2027-04-30')).decoupling).toEqual([
      [
        { day: day('2026-10-01'), value: 4 },
        { day: day('2026-12-20'), value: 5 },
      ],
      [{ day: day('2027-03-30'), value: 6 }],
    ])
  })

  it('is empty without a reading in the axis', () => {
    expect(aerobicSeries([hr('2026-08-01', 150)], day('2026-10-01'), day('2027-01-10'))).toEqual({
      heartRate: [],
      decoupling: [],
    })
  })
})
