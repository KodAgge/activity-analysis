import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../../format'
import { MAX_AGE_DAYS, ceilingPace, ceilingPaceText, hasCeilingAlone, sessionCeilingPace } from './ceilingPace'
import type { CeilingPaces } from './ceilingPace'
import type { Session } from './planMath'

type Step = Session['steps'][number]

const TODAY = calendarDayOfDate('2026-11-20')
/** 150 bpm at 6:12/km, or 6:35/km for over an hour; 151 with too few long runs. */
const PACES: CeilingPaces = {
  newest_run_date: '2026-11-18',
  runs: 12,
  long_runs: 4,
  items: [
    { ceiling_bpm: 150, speed_mps: 1000 / 372, long_speed_mps: 1000 / 395 },
    { ceiling_bpm: 151, speed_mps: 1000 / 370, long_speed_mps: null },
  ],
}

const step = (over: Partial<Step> = {}): Step => ({ role: 'work', repeat: 1, distance_m: 8000, heart_rate: { high_bpm: 150 }, ...over })
const session = (over: Partial<Session> = {}): Session => ({
  id: 'w1', date: '2026-11-21', kind: 'easy', title: 'Easy', description: '', rules: [], steps: [step()], ...over,
})
const read = (s: Step, source: Parameters<typeof ceilingPace>[2] = PACES, day = TODAY) =>
  ceilingPace(session({ steps: [s] }), s, source, day)

describe('ceilingPace', () => {
  it('reads the pace of the ceiling, rounded to the slower ten seconds', () => {
    expect(ceilingPaceText(read(step()))).toBe('about 6:20/km')
    // Exactly ten seconds is not pushed to the next.
    expect(ceilingPaceText(read(step({ heart_rate: { high_bpm: 151 } })))).toBe('about 6:10/km')
    // A ceiling between two beats is read at the lower.
    expect(ceilingPaceText(read(step({ heart_rate: { high_bpm: 150.9 } })))).toBe('about 6:20/km')
  })

  it('reads a run likely to take over an hour from the runs that long', () => {
    // 9.6 km at 6:12 is 59:31, 9.7 km is 60:08.
    expect(ceilingPaceText(read(step({ distance_m: 9600 })))).toBe('about 6:20/km')
    expect(ceilingPaceText(read(step({ distance_m: 9700 })))).toBe('about 6:40/km')
    expect(ceilingPaceText(read(step({ distance_m: null, duration_s: 3600 })))).toBe('about 6:20/km')
    expect(ceilingPaceText(read(step({ distance_m: null, duration_s: 1900, repeat: 2 })))).toBe('about 6:40/km')
    expect(read(step({ distance_m: 12_000, heart_rate: { high_bpm: 151 } }))).toEqual({ missing: 'few_long_runs' })
  })

  it('decides whether a run takes over an hour from the whole session', () => {
    const paces = (over: Partial<Session>) => {
      const s = session(over)
      return s.steps.map((st) => ceilingPaceText(ceilingPace(s, st, PACES, TODAY)))
    }
    // 9 km and 5 km at 6:12 are 56 and 31 minutes, 87 together.
    const parts = [step({ distance_m: 9000 }), step({ distance_m: 5000 })]
    expect(paces({ kind: 'long', steps: parts })).toEqual(['about 6:40/km', 'about 6:40/km'])
    // The warm-up's 2 km count, and so do its minutes.
    expect(paces({ steps: [step({ role: 'warmup', distance_m: 2000 }), step({ distance_m: 9000 })] })).toEqual([null, 'about 6:40/km'])
    expect(
      paces({ steps: [step({ role: 'warmup', distance_m: null, duration_s: 600 }), step({ distance_m: 9000 })] }),
    ).toEqual([null, 'about 6:40/km'])
    // The planned time goes before the steps' sum, both ways.
    expect(paces({ planned_duration_s: 3600, steps: parts })).toEqual(['about 6:20/km', 'about 6:20/km'])
    expect(paces({ planned_duration_s: 3700 })).toEqual(['about 6:40/km'])
  })

  it('says why there is none', () => {
    expect(read(step(), 'loading')).toEqual({ missing: 'loading' })
    expect(read(step(), 'failed')).toEqual({ missing: 'failed' })
    expect(read(step(), { newest_run_date: null, runs: 0, long_runs: 0, items: [] })).toEqual({ missing: 'few_runs' })
    expect(read(step({ heart_rate: { high_bpm: 149 } }))).toEqual({ missing: 'outside' })
    const newest = calendarDayOfDate('2026-11-18')
    expect(read(step(), PACES, newest + MAX_AGE_DAYS)).toHaveProperty('paceS')
    expect(read(step(), PACES, newest + MAX_AGE_DAYS + 1)).toEqual({ missing: 'old_runs' })
    expect(ceilingPaceText({ missing: 'outside' })).toBeNull()
  })

  it('is for the work of an easy or a long run with a ceiling and nothing else', () => {
    expect(hasCeilingAlone(session(), step())).toBe(true)
    expect(hasCeilingAlone(session({ kind: 'long' }), step())).toBe(true)
    expect(hasCeilingAlone(session({ kind: 'intervals' }), step())).toBe(false)
    expect(hasCeilingAlone(session(), step({ role: 'warmup' }))).toBe(false)
    expect(hasCeilingAlone(session(), step({ speed: { low_mps: 2.6, high_mps: 2.8 } }))).toBe(false)
    expect(hasCeilingAlone(session(), step({ heart_rate: { low_bpm: 140, high_bpm: 150 } }))).toBe(false)
    expect(hasCeilingAlone(session(), step({ heart_rate: null }))).toBe(false)
    const strides = step({ role: 'strides', distance_m: null, duration_s: 20, heart_rate: null })
    expect(sessionCeilingPace(session({ steps: [strides, step()] }), PACES, TODAY)).toHaveProperty('paceS', 380)
    expect(sessionCeilingPace(session({ steps: [strides] }), PACES, TODAY)).toBeNull()
  })
})
