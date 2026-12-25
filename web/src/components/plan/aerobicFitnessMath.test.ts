import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate } from '../../format'
import { bareTrendPoint } from '../../testFixtures'
import { COMPARISON_WINDOW_DAYS, aerobicFitness, aerobicSeries, comparisonWords, vo2maxForecast } from './aerobicFitnessMath'

const point = bareTrendPoint
const hr = (date: string, bpm: number) => point(date, { hr_at_median_smoothed_bpm: bpm })
const day = calendarDayOfDate
const END = day('2026-12-31')

describe('aerobicFitness', () => {
  it('reads now, 4 and 12 weeks back from the newest run', () => {
    const items = [hr('2026-09-08', 150), hr('2026-11-03', 146), hr('2026-12-01', 144)]
    expect(aerobicFitness(items, END)).toEqual({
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
    expect(aerobicFitness(items, END).earlier[0]).toEqual({
      weeks: 4,
      kind: 'reading',
      reading: { day: day('2026-11-01'), value: 147 },
    })
  })

  it('says the history is too short when it starts after the day', () => {
    const items = [hr('2026-10-01', 148), hr('2026-11-01', 146), hr('2026-12-01', 144)]
    const { earlier } = aerobicFitness(items, END)
    expect(earlier[0]?.kind).toBe('reading')
    expect(earlier[1]).toEqual({ weeks: 12, kind: 'short' })
  })

  it('says there is a gap when the nearest earlier run is outside the window', () => {
    // 12 weeks before 1 December is 8 September; a run one day further back
    // than the window lies outside it.
    const tooOld = calendarDayOfDate('2026-09-08') - COMPARISON_WINDOW_DAYS - 1
    const date = new Date(tooOld * 86_400_000).toISOString().slice(0, 10)
    const items = [hr(date, 151), hr('2026-11-03', 146), hr('2026-12-01', 144)]
    expect(aerobicFitness(items, END).earlier[1]).toEqual({ weeks: 12, kind: 'gap' })
  })

  it('files a run by its local day', () => {
    // 23:30 UTC on 2 November is 00:30 on 3 November an hour east, which is
    // exactly 4 weeks before 1 December.
    const late = point('2026-11-02', { start_time_utc: '2026-11-02T23:30:00Z', hr_at_median_smoothed_bpm: 146 })
    const items = [late, hr('2026-12-01', 144)]
    expect(aerobicFitness(items, END).earlier[0]).toEqual({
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
    expect(aerobicFitness(items, END).now).toEqual({ day: day('2026-12-01'), value: 144 })
  })

  it('reads the newest smoothed decoupling, which only long runs carry', () => {
    const items = [
      point('2026-11-15', { decoupling_smoothed_pct: 6.1, is_aerobic_long_run: true }),
      point('2026-11-22', { decoupling_smoothed_pct: 5.4, is_aerobic_long_run: true }),
      hr('2026-12-01', 144),
    ]
    expect(aerobicFitness(items, END).decoupling).toEqual({ day: day('2026-11-22'), value: 5.4 })
  })

  it('reads only the runs through its last day, a past plan\'s race', () => {
    const items = [hr('2026-11-03', 146), hr('2026-12-01', 144)]
    expect(aerobicFitness(items, day('2026-11-30')).now).toEqual({ day: day('2026-11-03'), value: 146 })
  })

  it('has nothing to say over no runs', () => {
    expect(aerobicFitness([], END)).toEqual({ now: null, earlier: [], decoupling: null })
  })
})

describe('comparisonWords', () => {
  const at = (weeks: number, value: number) => ({ weeks, kind: 'reading', reading: { day: 0, value } }) as const
  const now = { day: 84, value: 144.4 }

  it('compares the whole beats shown, naming the unit of time once', () => {
    expect(comparisonWords(now, [at(4, 146.6), at(12, 143)])).toEqual(['3 lower than 4 weeks ago, 1 higher than 12'])
    expect(comparisonWords(now, [at(4, 143.6), at(12, 146)])).toEqual(['same as 4 weeks ago, 2 lower than 12'])
  })

  it('says on a line of its own why a comparison has no reading', () => {
    expect(comparisonWords(now, [at(4, 146), { weeks: 12, kind: 'short' }])).toEqual([
      '2 lower than 4 weeks ago',
      '12 weeks ago: no runs that far back',
    ])
    expect(comparisonWords(now, [{ weeks: 4, kind: 'gap' }, at(12, 146)])).toEqual([
      '2 lower than 12 weeks ago',
      '4 weeks ago: no run near then',
    ])
  })
})

describe('aerobicSeries', () => {
  const device = (date: string, reported: number) => ({ calendar_date: date, vo2max: reported + 0.3, vo2max_reported: reported })

  it('keeps the readings inside the days asked for, ends included, in lines broken past 42 days', () => {
    const items = [hr('2026-09-30', 151), hr('2026-10-01', 150), hr('2026-11-03', 146), hr('2027-01-10', 141), hr('2027-01-11', 140)]
    const vo2max = [device('2026-09-30', 45), device('2026-10-01', 46), device('2026-11-12', 47), device('2026-12-25', 48), device('2027-01-11', 49)]
    expect(aerobicSeries(items, vo2max, day('2026-10-01'), day('2027-01-10'))).toEqual({
      heartRate: [
        [
          { day: day('2026-10-01'), value: 150 },
          { day: day('2026-11-03'), value: 146 },
        ],
        [{ day: day('2027-01-10'), value: 141 }],
      ],
      // The whole number the watch shows; 42 days apart is joined, 43 is not.
      vo2max: [
        [
          { day: day('2026-10-01'), value: 46 },
          { day: day('2026-11-12'), value: 47 },
        ],
        [{ day: day('2026-12-25'), value: 48 }],
      ],
    })
  })
})

describe('vo2maxForecast', () => {
  const plan = (weeks: [string, number | null][]) =>
    ({
      goal: { race_date: '2027-01-16' },
      weeks: weeks.map(([start_date, expected_garmin_vo2max]) => ({ start_date, expected_garmin_vo2max })),
    }) as unknown as components['schemas']['PlanVersion']

  it("puts each week's value on its Sunday, the race week's on the race, and leaves out a week without one", () => {
    expect(vo2maxForecast(plan([['2027-01-11', 47.4], ['2026-12-28', null], ['2027-01-04', 47.1]]))).toEqual([
      { day: day('2027-01-10'), value: 47.1 },
      { day: day('2027-01-16'), value: 47.4 },
    ])
  })
})
