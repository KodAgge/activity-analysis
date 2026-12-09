import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { activitySummaryFixture } from '../../testFixtures'
import { alignLaps, judgeStep, plannedSpeed, repCounts, repsHeadline, sessionTotals } from './planActualMath'
import type { Lap } from './planActualMath'

type Session = components['schemas']['Session']
type Step = components['schemas']['Step']

function step(role: Step['role'], over: Partial<Step> = {}): Step {
  return { role, repeat: 1, distance_m: null, duration_s: null, speed: null, heart_rate: null, note: null, ...over }
}

function session(steps: Step[]): Session {
  return { id: 's', date: '2027-02-02', kind: 'intervals', title: 'S', description: '', steps } as Session
}

/** Laps of the given distances, each run at 4 m/s, numbered in order, lapped by hand unless `triggers` says. */
function laps(distances: number[], triggers: string[] = []): Lap[] {
  return distances.map((d, i) => ({
    lap_index: i,
    start_time_utc: '2027-02-02T07:00:00Z',
    trigger: triggers[i] ?? 'manual',
    elapsed_time_s: d / 4,
    distance_m: d,
    avg_speed_mps: 4,
    avg_hr_bpm: 150,
    max_hr_bpm: 160,
    avg_cadence_spm: null,
    ascent_m: null,
    descent_m: null,
    calories: null,
  }))
}

/** Six 800 m reps with 400 m recoveries between a 2.5 km warm-up with strides and a 1.5 km cool-down. */
const SIX_BY_800 = session([
  step('warmup', { distance_m: 2500 }),
  step('strides', { repeat: 4, duration_s: 20 }),
  step('work', { repeat: 6, distance_m: 800 }),
  step('recovery', { repeat: 6, distance_m: 400 }),
  step('cooldown', { distance_m: 1500 }),
])

/** Which laps each step took, as `role rep: lap indices`. */
function described(result: ReturnType<typeof alignLaps>): string[] {
  if (!result.lined) return [result.reason]
  return result.steps.map((s) => `${s.role} ${String(s.rep)}: ${s.laps.map((l) => l.lap_index).join(',')}`)
}

describe('alignLaps', () => {
  it('lines up an interval session lapped by hand around auto-lapped warm-up and cool-down kilometres', () => {
    // 1 km, 1 km and 0.5 km of warm-up, a lap of strides, the six reps
    // measured a little long with their recoveries, the last recovery
    // lapped, and the cool-down as 1 km and 0.5 km.
    const run = laps([
      1000, 1000, 498, 661, 805, 450, 832, 451, 840, 454, 837, 454, 830, 458, 832, 386, 1000, 504,
    ])
    expect(described(alignLaps(SIX_BY_800, run))).toEqual([
      'warmup 1: 0,1,2',
      'strides 1: 3',
      'work 1: 4',
      'recovery 1: 5',
      'work 2: 6',
      'recovery 2: 7',
      'work 3: 8',
      'recovery 3: 9',
      'work 4: 10',
      'recovery 4: 11',
      'work 5: 12',
      'recovery 5: 13',
      'work 6: 14',
      'recovery 6: 15',
      'cooldown 1: 16,17',
    ])
  })

  it('lets the strides and the last recovery go unlapped', () => {
    const run = laps([2500, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    const result = alignLaps(SIX_BY_800, run)
    expect(described(result)).toEqual([
      'warmup 1: 0',
      'work 1: 1',
      'recovery 1: 2',
      'work 2: 3',
      'recovery 2: 4',
      'work 3: 5',
      'recovery 3: 6',
      'work 4: 7',
      'recovery 4: 8',
      'work 5: 9',
      'recovery 5: 10',
      'work 6: 11',
      'cooldown 1: 12',
    ])
  })

  it('leaves a long last lap to the cool-down rather than read it as the last recovery', () => {
    // A 1.2 km lap after the last rep is no 400 m recovery: the cool-down takes it.
    const run = laps([2500, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1200, 300])
    expect(described(alignLaps(SIX_BY_800, run)).slice(-2)).toEqual(['work 6: 11', 'cooldown 1: 12,13'])
  })

  it('takes the warm-up laps nearest its planned length, the rest before the reps being the strides', () => {
    const run = laps([1000, 1000, 500, 300, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    expect(described(alignLaps(SIX_BY_800, run)).slice(0, 2)).toEqual(['warmup 1: 0,1,2', 'strides 1: 3'])
  })

  it('reads the strides as the whole step, and each rep as one of its repeats', () => {
    const run = laps([2500, 300, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    const result = alignLaps(SIX_BY_800, run)
    if (!result.lined) throw new Error('not lined up')
    expect(result.steps.find((s) => s.role === 'strides')).toMatchObject({ whole: true, stepIndex: 1 })
    expect(result.steps.find((s) => s.role === 'work' && s.rep === 6)).toMatchObject({ repeats: 6, whole: false })
  })

  it('does not line up a run with a rep missing or a rep too far from its length', () => {
    const fiveReps = laps([2500, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    expect(alignLaps(SIX_BY_800, fiveReps)).toEqual({ lined: false, reason: 'no-fit' })
    // A 1 km lap is 25% over 800 m.
    const long = laps([2500, 1000, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    expect(alignLaps(SIX_BY_800, long)).toEqual({ lined: false, reason: 'no-fit' })
  })

  it('does not line up a run auto-lapped every kilometre against reps that are not kilometres', () => {
    const auto = laps([1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 300])
    expect(alignLaps(SIX_BY_800, auto)).toEqual({ lined: false, reason: 'no-fit' })
  })

  it('calls a lone rep that more than one lap could be ambiguous', () => {
    const tempo = session([
      step('warmup', { distance_m: 2000 }),
      step('work', { distance_m: 1000 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    expect(alignLaps(tempo, laps([1000, 1000, 1000, 1000, 1000]))).toEqual({ lined: false, reason: 'ambiguous' })
    // Lapped as planned, with the warm-up and cool-down auto-lapped at 2 km: one way only.
    expect(described(alignLaps(tempo, laps([2000, 1000, 2000])))).toEqual([
      'warmup 1: 0',
      'work 1: 1',
      'cooldown 1: 2',
    ])
  })

  it('holds a step written as a duration against the lap time', () => {
    const minutes = session([
      step('warmup', { duration_s: 600 }),
      step('work', { repeat: 3, duration_s: 300 }),
      step('recovery', { repeat: 2, duration_s: 120 }),
      step('cooldown', { duration_s: 600 }),
    ])
    // At 4 m/s: 2400 m is 600 s, 1200 m 300 s and 480 m 120 s.
    expect(described(alignLaps(minutes, laps([2400, 1200, 480, 1260, 480, 1140, 2400])))).toEqual([
      'warmup 1: 0',
      'work 1: 1',
      'recovery 1: 2',
      'work 2: 3',
      'recovery 2: 4',
      'work 3: 5',
      'cooldown 1: 6',
    ])
  })

  it('lines up recoveries run shorter or longer than planned, while the reps hold their length', () => {
    const fiveByKm = session([
      step('warmup', { distance_m: 2500 }),
      step('work', { repeat: 5, distance_m: 1000 }),
      step('recovery', { repeat: 5, duration_s: 150 }),
      step('cooldown', { distance_m: 1500 }),
    ])
    // At 4 m/s: 2:00 recoveries for a planned 2:30, the shortest 480 s / 4 = 119.9 s,
    // 20.07% short, and one taken long at 3:30, 40% over.
    const run = laps([2500, 1000, 479.6, 1000, 482, 1000, 840, 1000, 490, 1000, 1500])
    expect(described(alignLaps(fiveByKm, run))).toEqual([
      'warmup 1: 0',
      'work 1: 1',
      'recovery 1: 2',
      'work 2: 3',
      'recovery 2: 4',
      'work 3: 5',
      'recovery 3: 6',
      'work 4: 7',
      'recovery 4: 8',
      'work 5: 9',
      'cooldown 1: 10',
    ])
    // A recovery past half its planned length again is not that recovery.
    const tooLong = laps([2500, 1000, 480, 1000, 480, 1000, 920, 1000, 480, 1000, 1500])
    expect(alignLaps(fiveByKm, tooLong)).toEqual({ lined: false, reason: 'no-fit' })
  })

  describe('a rep longer than the auto-lap', () => {
    /** Three 1600 m reps with 3:00 recoveries, between a 2 km warm-up with strides and a 1.5 km cool-down. */
    const threeBy1600 = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 4, duration_s: 20 }),
      step('work', { repeat: 3, distance_m: 1600 }),
      step('recovery', { repeat: 3, duration_s: 180 }),
      step('cooldown', { distance_m: 1500 }),
    ])
    // Auto-lapped every kilometre, with a lap pressed at the end of each rep
    // and recovery: the watch splits each rep into 1 km and the 0.6 km after
    // it. At 4 m/s a 3:00 recovery is 720 m.
    const distances = [1000, 1000, 110, 5, 1000, 610, 720, 1000, 605, 700, 1000, 600, 800, 1000, 450]
    const auto = 'distance'
    const triggers = [auto, auto, 'manual', 'manual', auto, 'manual', 'manual', auto, 'manual', 'manual', auto, 'manual', 'manual', auto, 'session_end']

    it('takes the auto-lapped kilometre and the lap pressed at its end as one rep', () => {
      expect(described(alignLaps(threeBy1600, laps(distances, triggers)))).toEqual([
        'warmup 1: 0,1',
        'strides 1: 2,3',
        'work 1: 4,5',
        'recovery 1: 6',
        'work 2: 7,8',
        'recovery 2: 9',
        'work 3: 10,11',
        'recovery 3: 12',
        'cooldown 1: 13,14',
      ])
    })

    it('does not join laps pressed by hand into one rep', () => {
      // The same distances lapped by hand are the runner's own splits, each a step of its own.
      expect(alignLaps(threeBy1600, laps(distances))).toEqual({ lined: false, reason: 'no-fit' })
    })

    describe('a 2 km rep with 2:00 recoveries', () => {
      const twoBy2000 = session([
        step('warmup', { distance_m: 2000 }),
        step('work', { repeat: 2, distance_m: 2000 }),
        step('recovery', { repeat: 2, duration_s: 120 }),
        step('cooldown', { distance_m: 2000 }),
      ])
      const lined = ['warmup 1: 0', 'work 1: 1,2', 'recovery 1: 3', 'work 2: 4,5', 'recovery 2: 6', 'cooldown 1: 7']

      it('ends on the auto-lap that completes it, leaving the pressed recovery to the recovery', () => {
        // Nothing pressed at the rep's end: the second kilometre's auto-lap
        // ends it, and the lap pressed after it is the 300 m, 75 s recovery.
        const distances = [2000, 1000, 1000, 300, 1000, 1000, 300, 2000]
        const triggers = ['manual', 'distance', 'distance', 'manual', 'distance', 'distance', 'manual', 'session_end']
        expect(described(alignLaps(twoBy2000, laps(distances, triggers)))).toEqual(lined)
      })

      it('ends on the lap pressed at its end', () => {
        const distances = [2000, 1000, 1000, 300, 1000, 1000, 300, 2000]
        const triggers = ['manual', 'distance', 'manual', 'manual', 'distance', 'manual', 'manual', 'session_end']
        expect(described(alignLaps(twoBy2000, laps(distances, triggers)))).toEqual(lined)
      })
    })

    it.each([90, 60])(
      'splits a 1200 m rep into its auto-lapped kilometre and the 0.2 km after it, with %i s recoveries',
      (recoveryS) => {
        // The kilometre alone is within 20% of 1200 m, but the 0.2 km pressed
        // after it is the rep's end, not a recovery: at 4 m/s it lasts 50 s.
        const threeBy1200 = session([
          step('warmup', { distance_m: 2000 }),
          step('work', { repeat: 3, distance_m: 1200 }),
          step('recovery', { repeat: 3, duration_s: recoveryS }),
          step('cooldown', { distance_m: 2000 }),
        ])
        const recoveryM = recoveryS * 4
        const distances = [2000, ...[1, 2, 3].flatMap(() => [1000, 200, recoveryM]), 2000]
        const triggers = ['manual', ...[1, 2, 3].flatMap(() => ['distance', 'manual', 'manual']), 'session_end']
        expect(described(alignLaps(threeBy1200, laps(distances, triggers)))).toEqual([
          'warmup 1: 0',
          'work 1: 1,2',
          'recovery 1: 3',
          'work 2: 4,5',
          'recovery 2: 6',
          'work 3: 7,8',
          'recovery 3: 9',
          'cooldown 1: 10',
        ])
      },
    )
  })

  describe('a step planned by time and longer than the auto-lap', () => {
    // A 20 min threshold at 4 m/s is 4.8 km: the 1 km auto-lap splits it
    // into four kilometres and the 0.8 km to the lap pressed at its end.
    const threshold = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 2, duration_s: 20 }),
      step('work', { duration_s: 1200, speed: { low_mps: 3.9, high_mps: 4.1 } }),
      step('cooldown', { distance_m: 2500 }),
    ])
    const auto = 'distance'

    it('takes the auto-lapped kilometres and the lap pressed at its end as the step', () => {
      const distances = [1000, 1000, 300, 1000, 1000, 1000, 1000, 800, 1000, 1000, 500]
      const triggers = [auto, auto, 'manual', auto, auto, auto, auto, 'manual', auto, auto, 'session_end']
      expect(described(alignLaps(threshold, laps(distances, triggers)))).toEqual([
        'warmup 1: 0,1',
        'strides 1: 2',
        'work 1: 3,4,5,6,7',
        'cooldown 1: 8,9,10',
      ])
    })

    it('ends on the auto-lap that brings it to its planned time when nothing is pressed', () => {
      // Started from the first lap, four 5 min kilometres make its 20 min,
      // and the cool-down's kilometres after them are not taken into it.
      const fromTheStart = session([threshold.steps[2] as Step, step('cooldown', { distance_m: 2500 })])
      const triggers = [auto, auto, auto, auto, auto, auto, 'session_end']
      const run = laps([1000, 1000, 1000, 1000, 1000, 1000, 500], triggers).map((l, i) =>
        i <= 3 ? { ...l, elapsed_time_s: 300 } : l,
      )
      expect(described(alignLaps(fromTheStart, run))).toEqual(['work 1: 0,1,2,3', 'cooldown 1: 4,5,6'])
    })

    it('cannot tell where it starts when no lap around it is pressed', () => {
      // After a warm-up of auto-lapped kilometres, starting a lap later also
      // makes 20 min within 20%, so the laps fit in two ways.
      const triggers = [auto, auto, 'manual', auto, auto, auto, auto, auto, auto, auto, 'session_end']
      const run = laps([1000, 1000, 300, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 500], triggers).map((l, i) =>
        i >= 3 && i <= 6 ? { ...l, elapsed_time_s: 300 } : l,
      )
      expect(alignLaps(threshold, run)).toEqual({ lined: false, reason: 'ambiguous' })
    })
  })

  describe('the lap the watch writes when it is stopped', () => {
    // A long run by heart rate with its last 3 km steady, and nothing after
    // it to take the few metres run before the watch was stopped.
    const longWithSteady = session([
      step('work', { distance_m: 13000 }),
      step('work', { distance_m: 3000, speed: { low_mps: 3.1, high_mps: 3.25 } }),
    ])
    const kilometres = Array.from({ length: 16 }, () => 1000)
    const triggers = [...kilometres.map(() => 'distance'), 'session_end']

    it('joins the step before it when it lasts a minute or less', () => {
      // 44 m at 4 m/s is 11 s.
      const result = alignLaps(longWithSteady, laps([...kilometres, 44], triggers))
      expect(described(result)).toEqual([
        'work 1: 0,1,2,3,4,5,6,7,8,9,10,11,12',
        'work 1: 13,14,15,16',
      ])
    })

    it('is not joined when it lasts over a minute', () => {
      // 300 m at 4 m/s is 75 s: a stretch of running, not the stop.
      expect(alignLaps(longWithSteady, laps([...kilometres, 300], triggers))).toEqual({ lined: false, reason: 'no-fit' })
    })

    it('stays a lap of its own when the plan has a step to take it', () => {
      const withCooldown = session([...longWithSteady.steps, step('cooldown', { distance_m: 1000 })])
      const result = alignLaps(withCooldown, laps([...kilometres, 44], triggers))
      expect(described(result)).toContain('cooldown 1: 16')
    })
  })

  it('keeps a 1 km rep on its auto-lap when a short recovery is pressed after it', () => {
    // Five 1 km reps on a 1 km auto-lap with 45 s standing recoveries: the
    // kilometre and the 180 m recovery after it would together fit 1 km
    // within 20%, but a rep of 1 km never joins laps, so the last rep stays
    // on its own kilometre and the last recovery takes the 180 m.
    const fiveByKm = session([
      step('warmup', { distance_m: 2000 }),
      step('work', { repeat: 5, distance_m: 1000 }),
      step('recovery', { repeat: 5, duration_s: 45 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    const distances = [2000, ...[1, 2, 3, 4, 5].flatMap(() => [1000, 180]), 2000]
    const triggers = ['manual', ...[1, 2, 3, 4, 5].flatMap(() => ['distance', 'manual']), 'session_end']
    expect(described(alignLaps(fiveByKm, laps(distances, triggers)))).toEqual([
      'warmup 1: 0',
      'work 1: 1',
      'recovery 1: 2',
      'work 2: 3',
      'recovery 2: 4',
      'work 3: 5',
      'recovery 3: 6',
      'work 4: 7',
      'recovery 4: 8',
      'work 5: 9',
      'recovery 5: 10',
      'cooldown 1: 11',
    ])
  })

  it('says why when there are no laps or nothing to fix them', () => {
    expect(alignLaps(SIX_BY_800, [])).toEqual({ lined: false, reason: 'no-laps' })
    const easy = session([step('warmup', { distance_m: 2000 }), step('cooldown', { distance_m: 2000 })])
    expect(alignLaps(easy, laps([1000, 1000, 1000, 1000]))).toEqual({ lined: false, reason: 'nothing-to-line-up' })
  })

  it('reads the laps in lap order whatever order they arrive in', () => {
    const run = laps([2500, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500]).reverse()
    expect(alignLaps(SIX_BY_800, run).lined).toBe(true)
  })

  it('does not line up a lap with no distance against a step written as one', () => {
    const run = laps([2500, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    const blank = run.map((l, i) => (i === 3 ? { ...l, distance_m: null } : l))
    expect(alignLaps(SIX_BY_800, blank)).toEqual({ lined: false, reason: 'no-fit' })
  })
})

function lap(distance: number, seconds: number, maxHr: number | null = 180): Lap {
  return { ...laps([distance])[0], elapsed_time_s: seconds, avg_speed_mps: distance / seconds, max_hr_bpm: maxHr } as Lap
}

/** 4:15-4:20/km and 185-196 bpm, as 3.9216 and 3.8462 m/s. */
const REP = step('work', {
  repeat: 6,
  distance_m: 800,
  speed: { low_mps: 3.8462, high_mps: 3.9216 },
  heart_rate: { low_bpm: 185, high_bpm: 196 },
})

describe('judgeStep', () => {
  it("judges a rep's pace on the watch's distance, against its range as printed", () => {
    // 832 m in 213.7 s is 4:17/km: in range, where 800 m in that time is 4:27.
    expect(judgeStep(REP, [lap(832, 213.7)]).pace).toEqual({ verdict: 'in', gapS: 0 })
    // 830 m in 217.5 s is 4:22/km, 2 s past 4:20.
    expect(judgeStep(REP, [lap(830, 217.5)]).pace).toEqual({ verdict: 'slow', gapS: 2 })
    // 800 m in 200 s is 4:10/km, 5 s inside 4:15.
    expect(judgeStep(REP, [lap(800, 200)]).pace).toEqual({ verdict: 'fast', gapS: 5 })
  })

  it('reads a pace that prints as the range end as inside it', () => {
    // 1000/3.8462 is 259.998 s, printed 4:20; a rep at 260.4 s/km prints 4:20 too.
    expect(judgeStep(REP, [lap(1000, 260.4)]).pace).toEqual({ verdict: 'in', gapS: 0 })
  })

  it('judges heart rate on the peak, against a range and a ceiling', () => {
    expect(judgeStep(REP, [lap(800, 206, 188)]).hr).toEqual({ verdict: 'in', edgeBpm: 196 })
    expect(judgeStep(REP, [lap(800, 206, 182)]).hr).toEqual({ verdict: 'below', edgeBpm: 185 })
    expect(judgeStep(REP, [lap(800, 206, 197)]).hr).toEqual({ verdict: 'above', edgeBpm: 196 })
    const warmup = step('warmup', { distance_m: 2500, heart_rate: { low_bpm: null, high_bpm: 167 } })
    // The highest of its laps' maxima.
    expect(judgeStep(warmup, [lap(1000, 398, 126), lap(1000, 375, 159), lap(500, 225, 160)])).toMatchObject({
      distanceM: 2500,
      elapsedS: 998,
      peakHr: 160,
      hr: { verdict: 'in', edgeBpm: 167 },
      pace: null,
    })
    expect(judgeStep(warmup, [lap(1000, 430, 171)]).hr).toEqual({ verdict: 'above', edgeBpm: 167 })
  })

  it('judges nothing a step does not set, or laps do not carry', () => {
    const strides = step('strides', { repeat: 4, duration_s: 20 })
    expect(judgeStep(strides, [lap(661, 282)])).toMatchObject({ pace: null, hr: null })
    expect(judgeStep(REP, [lap(800, 206, null)]).hr).toBeNull()
    expect(judgeStep(REP, [{ ...lap(800, 206), distance_m: null }]).pace).toBeNull()
  })
})

describe('sessionTotals', () => {
  it('sums the runs and weighs their heart rates by moving time', () => {
    const a = activitySummaryFixture({ distance_m: 6000, moving_time_s: 1800, avg_hr_bpm: 140, max_hr_bpm: 160 })
    const b = activitySummaryFixture({ distance_m: 4000, moving_time_s: 600, avg_hr_bpm: 180, max_hr_bpm: 190 })
    expect(sessionTotals([a, b])).toEqual({ distanceM: 10000, movingS: 2400, speedMps: 10000 / 2400, avgHr: 150, peakHr: 190 })
    expect(sessionTotals([{ ...a, avg_hr_bpm: null }]).avgHr).toBeNull()
  })
})

describe('plannedSpeed', () => {
  it('is the planned distance over the planned time, when both are planned', () => {
    expect(plannedSpeed(session([]))).toBeNull()
    expect(plannedSpeed({ ...session([]), planned_distance_m: 10000, planned_duration_s: 4000 })).toBe(2.5)
    // A session with steps goes as far as they add up to: 2 km, then 2 × 3 km with one 1 km recovery between.
    const steps = session([
      { role: 'warmup', repeat: 1, distance_m: 2000 },
      { role: 'work', repeat: 2, distance_m: 3000 },
      { role: 'recovery', repeat: 2, distance_m: 1000 },
    ] as Step[])
    expect(plannedSpeed({ ...steps, planned_duration_s: 3600 })).toBe(9000 / 3600)
  })
})

describe('repCounts and repsHeadline', () => {
  it('counts the reps by verdict and says it in a line', () => {
    const run = laps([2500, 800, 400, 800, 400, 800, 400, 800, 400, 800, 400, 800, 1500])
    // Six reps at 4:17, 4:17, 4:22, 4:21, 4:10 and 4:17/km, peaks 188 to 182.
    const reps: [number, number][] = [[205.6, 188], [205.6, 196], [209.6, 191], [208.8, 193], [200, 191], [205.6, 182]]
    let r = 0
    const timed = run.map((l, i) => {
      if (i % 2 === 0 || i === run.length - 1) return l
      const [t, hr] = reps[r++] ?? [0, 0]
      return { ...l, elapsed_time_s: t, max_hr_bpm: hr }
    })
    const sixBy800 = session([step('warmup', { distance_m: 2500 }), REP, step('recovery', { repeat: 6, distance_m: 400 }), step('cooldown', { distance_m: 1500 })])
    const result = alignLaps(sixBy800, timed)
    if (!result.lined) throw new Error('not lined up')
    const counts = repCounts(sixBy800, result.steps)
    expect(counts).toMatchObject({ reps: 6, paced: 6, onPace: 3, slow: [2, 1], fast: [5], hrJudged: 6, hrIn: 5 })
    expect(repsHeadline(counts)).toEqual({
      pace: 'Reps: 3 of 6 on pace, 2 slow by 1-2 s/km, 1 fast by 5 s/km',
      hr: 'Heart rate in range in 5 of 6 reps.',
    })
  })

  it('says nothing of what no rep sets', () => {
    expect(repsHeadline({ reps: 2, paced: 0, onPace: 0, slow: [], fast: [], hrJudged: 0, hrIn: 0 })).toEqual({
      pace: null,
      hr: null,
    })
  })
})
