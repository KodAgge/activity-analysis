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
    moving_time_s: null,
    distance_m: d,
    moving_distance_m: null,
    avg_speed_mps: 4,
    avg_hr_bpm: 150,
    max_hr_bpm: 160,
    avg_cadence_spm: null,
    ascent_m: null,
    descent_m: null,
    calories: null,
  }))
}

/** Laps of the given distances and triggers, each run at `speed` m/s, numbered in order. */
function triggered(spec: [number, string][], speed = 4): Lap[] {
  return spec.map(([d, trigger], i) => ({
    ...laps([d])[0],
    lap_index: i,
    trigger,
    elapsed_time_s: d / speed,
    avg_speed_mps: speed,
  })) as Lap[]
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

  it('has no reps to line up in an easy run whose laps do not add up to it, with or without strides', () => {
    const easy = step('work', { distance_m: 6000 })
    const long = laps([1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 200])
    const none = { lined: false, reason: 'nothing-to-line-up' }
    expect(alignLaps(session([easy]), long)).toEqual(none)
    expect(alignLaps(session([easy, step('strides', { repeat: 4, duration_s: 20 })]), long)).toEqual(none)
    // Laps that do fit still line up, and a tempo between a warm-up and a cool-down keeps its advice.
    expect(alignLaps(session([easy]), laps([6000])).lined).toBe(true)
    const tempo = session([step('warmup', { distance_m: 2000 }), step('work', { distance_m: 5000 }), step('cooldown', { distance_m: 1000 })])
    expect(alignLaps(tempo, laps([2000, 3000, 1000]))).toEqual({ lined: false, reason: 'no-fit' })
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
      // After a warm-up of auto-lapped kilometres and strides the watch also
      // auto-lapped, a step written as a duration leaves no auto-lap a step
      // change, so nothing marks where its 20 min start.
      const triggers = [auto, auto, auto, auto, auto, auto, auto, auto, auto, auto, 'session_end']
      const run = laps([1000, 1000, 300, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 500], triggers).map((l, i) =>
        i >= 3 && i <= 6 ? { ...l, elapsed_time_s: 300 } : l,
      )
      expect(alignLaps(threshold, run)).toEqual({ lined: false, reason: 'unmarked-change' })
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

  it('keeps a 1 km rep on its auto-lap when a recovery of a few metres is pressed after it', () => {
    // Five 1 km reps on a 1 km auto-lap, each followed by a 45 s standing
    // rest pressed after 40 m: the last kilometre and its rest together are
    // within 10% of 1 km and end on a press, but the rest is the recovery.
    const fiveByKm = session([
      step('warmup', { distance_m: 2000 }),
      step('work', { repeat: 5, distance_m: 1000 }),
      step('recovery', { repeat: 5, duration_s: 45 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    const rest = (): Lap[] => triggered([[40, 'manual']], 40 / 45)
    const run = [
      ...triggered([[2000, 'manual']]),
      ...[1, 2, 3, 4, 5].flatMap(() => [...triggered([[1000, 'distance']]), ...rest()]),
      ...triggered([[2000, 'session_end']]),
    ].map((l, i) => ({ ...l, lap_index: i }))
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

  it('keeps the laps of interval sessions lapped by hand around auto-lapped kilometres', () => {
    // The two interval sessions this view judged before a rep could span
    // several laps, with the triggers the watch recorded: each must keep
    // the laps it had.
    const eightHundreds = triggered([
      [1000, 'distance'], [1000, 'distance'], [498, 'manual'], [661, 'manual'],
      [805, 'manual'], [450, 'manual'], [832, 'manual'], [451, 'manual'], [840, 'manual'], [454, 'manual'],
      [837, 'manual'], [454, 'manual'], [830, 'manual'], [458, 'manual'], [832, 'manual'], [386, 'manual'],
      [1000, 'distance'], [504, 'session_end'],
    ])
    expect(described(alignLaps(SIX_BY_800, eightHundreds))).toEqual([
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
    const fiveByKm = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 4, duration_s: 20 }),
      step('work', { repeat: 5, distance_m: 1000 }),
      step('recovery', { repeat: 5, duration_s: 120 }),
      step('cooldown', { distance_m: 1500 }),
    ])
    // Each rep pressed at its start and ended by the 1 km auto-lap, the
    // recoveries jogged, and the strides' lap mostly walking back.
    const rep = (): Lap[] => triggered([[1000, 'distance']], 3.9)
    const jog = (d: number): Lap[] => triggered([[d, 'manual']], 2.3)
    const kilometres = [
      ...triggered([[1000, 'distance'], [839, 'manual']], 2.5),
      ...triggered([[356, 'manual']], 1.2),
      ...rep(), ...jog(289), ...rep(), ...jog(279), ...rep(), ...jog(270), ...rep(), ...jog(250), ...rep(),
      ...triggered([[1000, 'distance'], [649, 'session_end']], 2.5),
    ].map((l, i) => ({ ...l, lap_index: i }))
    expect(described(alignLaps(fiveByKm, kilometres))).toEqual([
      'warmup 1: 0,1',
      'strides 1: 2',
      'work 1: 3',
      'recovery 1: 4',
      'work 2: 5',
      'recovery 2: 6',
      'work 3: 7',
      'recovery 3: 8',
      'work 4: 9',
      'recovery 4: 10',
      'work 5: 11',
      'cooldown 1: 12,13',
    ])
  })

  it('judges a threshold rep the watch split into auto-laps between two presses', () => {
    // 20 minutes at 4:00-4:10/km, lapped at both ends: the watch split it
    // into four 1 km auto-laps and the 900 m to the closing press.
    const threshold = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 2, duration_s: 20 }),
      step('work', { duration_s: 1200, speed: { low_mps: 1000 / 250, high_mps: 1000 / 240 } }),
      step('cooldown', { distance_m: 2500 }),
    ])
    const run = [
      ...triggered([[1000, 'distance'], [1000, 'distance'], [327, 'manual']], 3),
      // 4900 m in 1201 s, 4:05/km.
      ...triggered([[1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [900, 'manual']], 4900 / 1201),
      ...triggered([[1000, 'distance'], [1000, 'distance'], [883, 'session_end']], 3),
    ].map((l, i) => ({ ...l, lap_index: i }))
    const result = alignLaps(threshold, run)
    expect(described(result)).toEqual(['warmup 1: 0,1', 'strides 1: 2', 'work 1: 3,4,5,6,7', 'cooldown 1: 8,9,10'])
    if (!result.lined) throw new Error('not lined up')
    const work = result.steps.find((s) => s.role === 'work')
    const workStep = threshold.steps[2]
    if (work === undefined || workStep === undefined) throw new Error('no work')
    expect(judgeStep(workStep, work.laps).pace).toEqual({ verdict: 'in', gapS: 0 })
  })

  it('splits an unlapped run where an auto-lap falls on a planned step change', () => {
    // 13 km easy then 3 km steady at 4:40-4:50/km, never lapped: 16 auto-laps
    // and a 44 m tail. The steady 3 km starts on the thirteenth auto-lap.
    const long = session([
      step('work', { distance_m: 13000, heart_rate: { low_bpm: null, high_bpm: 150 } }),
      step('work', { distance_m: 3000, speed: { low_mps: 1000 / 290, high_mps: 1000 / 280 } }),
    ])
    const run = [
      ...triggered(new Array<[number, string]>(13).fill([1000, 'distance']), 1000 / 360),
      ...triggered([[1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [44, 'session_end']], 1000 / 285),
    ].map((l, i) => ({ ...l, lap_index: i }))
    const result = alignLaps(long, run)
    expect(described(result)).toEqual(['work 1: 0,1,2,3,4,5,6,7,8,9,10,11,12', 'work 1: 13,14,15,16'])
    if (!result.lined) throw new Error('not lined up')
    const steady = result.steps[1]
    const steadyStep = long.steps[1]
    if (steady === undefined || steadyStep === undefined) throw new Error('no steady')
    expect(judgeStep(steadyStep, steady.laps).pace).toEqual({ verdict: 'in', gapS: 0 })
    // A 300 m jog home before the watch is stopped is 100 s of running, not
    // the stop: it is not read as the steady 3 km's last 10%.
    const jogHome = [...run.slice(0, 16), ...triggered([[300, 'session_end']], 3)].map((l, i) => ({ ...l, lap_index: i }))
    expect(alignLaps(long, jogHome)).toEqual({ lined: false, reason: 'no-fit' })
    // The easy part overrun to 13.5 km and the steady run to the watch's
    // stop: the change falls inside the fourteenth kilometre, on no mark.
    const overrun = [...run.slice(0, 16), ...triggered([[500, 'session_end']], 4)].map((l, i) => ({ ...l, lap_index: i }))
    expect(alignLaps(long, overrun)).toEqual({ lined: false, reason: 'unmarked-change' })
  })

  it('places a long rep between two blocks on one auto-lap, not on the auto-laps either side', () => {
    // 10% of 12 km is more than an auto-lap: the auto-laps a kilometre
    // either side of each change must not be read as it.
    const long = session([
      step('warmup', { distance_m: 2000 }),
      step('work', { distance_m: 12000 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    const run = triggered([...new Array<[number, string]>(16).fill([1000, 'distance']), [44, 'session_end']])
    expect(described(alignLaps(long, run))).toEqual([
      'warmup 1: 0,1',
      'work 1: 2,3,4,5,6,7,8,9,10,11,12,13',
      'cooldown 1: 14,15,16',
    ])
  })

  it('ends a rep pressed at its start on the auto-lap at its planned distance', () => {
    const twoKms = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 4, duration_s: 20 }),
      step('work', { repeat: 3, distance_m: 2000 }),
      step('recovery', { repeat: 3, duration_s: 120 }),
      step('cooldown', { distance_m: 1500 }),
    ])
    // Each rep pressed at its start, after the strides or the jog, and
    // ended by the watch's second 1 km auto-lap.
    const rep = (): Lap[] => triggered([[1000, 'distance'], [1000, 'distance']], 4)
    const jog = (): Lap[] => triggered([[300, 'manual']], 2.5)
    const run = [
      ...triggered([[1000, 'distance'], [1000, 'distance']], 3),
      ...triggered([[400, 'manual']], 1.5),
      ...rep(), ...jog(), ...rep(), ...jog(), ...rep(),
      ...triggered([[1000, 'distance'], [600, 'session_end']], 3),
    ].map((l, i) => ({ ...l, lap_index: i }))
    expect(described(alignLaps(twoKms, run))).toEqual([
      'warmup 1: 0,1',
      'strides 1: 2',
      'work 1: 3,4',
      'recovery 1: 5',
      'work 2: 6,7',
      'recovery 2: 8',
      'work 3: 9,10',
      'cooldown 1: 11,12',
    ])
    // Not pressed at its start, a rep has nothing to measure its length from.
    const unpressed = run.map((l, i) => (i === 2 ? { ...l, trigger: 'distance' } : l))
    expect(alignLaps(twoKms, unpressed)).toEqual({ lined: false, reason: 'unmarked-change' })
  })

  it('leaves a short jog pressed at its end to the recovery when the next rep follows it', () => {
    const threeKms = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 4, duration_s: 20 }),
      step('work', { repeat: 3, distance_m: 3000 }),
      step('recovery', { repeat: 3, duration_s: 120 }),
      step('cooldown', { distance_m: 1500 }),
    ])
    // Each rep pressed at its start and ended by the third 1 km auto-lap;
    // the 2 minute jogs come to 276 m, so a rep and its jog together are
    // within 10% of 3 km too, but the jog is the recovery the next rep needs.
    const rep = (): Lap[] => triggered([[1000, 'distance'], [1000, 'distance'], [1000, 'distance']], 4)
    const jog = (): Lap[] => triggered([[276, 'manual']], 2.3)
    const run = [
      ...triggered([[1000, 'distance'], [1000, 'distance']], 3),
      ...triggered([[400, 'manual']], 1.5),
      ...rep(), ...jog(), ...rep(), ...jog(), ...rep(),
      ...triggered([[1000, 'distance'], [500, 'session_end']], 3),
    ].map((l, i) => ({ ...l, lap_index: i }))
    expect(described(alignLaps(threeKms, run))).toEqual([
      'warmup 1: 0,1',
      'strides 1: 2',
      'work 1: 3,4,5',
      'recovery 1: 6',
      'work 2: 7,8,9',
      'recovery 2: 10',
      'work 3: 11,12,13',
      'cooldown 1: 14,15',
    ])
    // The last rep's jog pressed at the cool-down's start too: the last
    // recovery takes it, rather than the rep, which a run 3276 m long would
    // judge slow.
    const lastJogPressed = [...run.slice(0, 14), ...jog(), ...run.slice(14)].map((l, i) => ({ ...l, lap_index: i }))
    expect(described(alignLaps(threeKms, lastJogPressed))).toEqual([
      'warmup 1: 0,1',
      'strides 1: 2',
      'work 1: 3,4,5',
      'recovery 1: 6',
      'work 2: 7,8,9',
      'recovery 2: 10',
      'work 3: 11,12,13',
      'recovery 3: 14',
      'cooldown 1: 15,16',
    ])
  })

  it('does not start a rep on the press that ended the warm-up when the strides may follow it', () => {
    const tempo = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 4, duration_s: 20 }),
      step('work', { distance_m: 3000 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    // The warm-up pressed at its end, the strides run, and the press at
    // the tempo's start forgotten: the tempo could start at either end of
    // the strides, so nothing says which laps it ran.
    const forgotten = triggered([
      [1000, 'distance'], [839, 'manual'],
      [1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [1000, 'distance'],
      [500, 'session_end'],
    ])
    expect(alignLaps(tempo, forgotten)).toEqual({ lined: false, reason: 'unmarked-change' })
    // Pressed after the strides too: the tempo starts there and ends on the
    // third auto-lap after it.
    const pressed = triggered([
      [1000, 'distance'], [839, 'manual'], [356, 'manual'],
      [1000, 'distance'], [1000, 'distance'], [1000, 'distance'],
      [1000, 'distance'], [1000, 'distance'], [144, 'session_end'],
    ])
    expect(described(alignLaps(tempo, pressed))).toEqual([
      'warmup 1: 0,1',
      'strides 1: 2',
      'work 1: 3,4,5',
      'cooldown 1: 6,7,8',
    ])
  })

  it('takes an auto-lap as a step change only where the distances on both sides fit the plan', () => {
    const tempo = session([
      step('warmup', { distance_m: 2000 }),
      step('work', { distance_m: 3000 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    // Never lapped, run as planned: the 3 km starts on the second auto-lap.
    const asPlanned = triggered([...new Array<[number, string]>(6).fill([1000, 'distance']), [950, 'session_end']])
    expect(described(alignLaps(tempo, asPlanned))).toEqual(['warmup 1: 0,1', 'work 1: 2,3,4', 'cooldown 1: 5,6'])
    // A cool-down run 2 km long leaves nothing to say where the 3 km was.
    const longer = triggered([...new Array<[number, string]>(9).fill([1000, 'distance']), [100, 'session_end']])
    expect(alignLaps(tempo, longer)).toEqual({ lined: false, reason: 'unmarked-change' })
    // Strides plan no distance, so no auto-lap after them is a step change.
    const withStrides = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 4, duration_s: 20 }),
      step('work', { distance_m: 3000 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    expect(alignLaps(withStrides, asPlanned)).toEqual({ lined: false, reason: 'unmarked-change' })
  })

  it('starts a several-lap rep after a press, not after an auto-lap the plan does not place', () => {
    const threshold = session([
      step('warmup', { distance_m: 2000 }),
      step('strides', { repeat: 2, duration_s: 20 }),
      step('work', { distance_m: 4000 }),
      step('cooldown', { distance_m: 2000 }),
    ])
    // The press at the start of the rep forgotten: it starts after an
    // auto-lap, which the strides leave unplaced.
    const run = triggered([
      [1000, 'distance'], [1000, 'distance'], [1000, 'distance'],
      [1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [1000, 'distance'], [50, 'manual'],
      [1000, 'distance'], [1000, 'distance'], [200, 'session_end'],
    ])
    expect(alignLaps(threshold, run)).toEqual({ lined: false, reason: 'unmarked-change' })
    // Pressed: the rep is the auto-laps between the two presses.
    const pressed = run.map((l, i) => (i === 2 ? { ...l, trigger: 'manual' } : l))
    expect(described(alignLaps(threshold, pressed))).toEqual([
      'warmup 1: 0,1',
      'strides 1: 2',
      'work 1: 3,4,5,6,7',
      'cooldown 1: 8,9,10',
    ])
  })

  it('does not read a jog run on before a forgotten press as part of a rep', () => {
    const reps = session([
      step('warmup', { distance_m: 2000 }),
      step('work', { repeat: 3, distance_m: 1500 }),
      step('recovery', { repeat: 3, distance_m: 400 }),
      step('cooldown', { distance_m: 1000 }),
    ])
    // Each 1.5 km rep is a 1 km auto-lap and the 500 m to its closing press;
    // the last was pressed only after 300 m of jogging, 20% long.
    const run = triggered([
      [1000, 'distance'], [1000, 'manual'],
      [1000, 'distance'], [500, 'manual'], [400, 'manual'],
      [1000, 'distance'], [500, 'manual'], [400, 'manual'],
      [1000, 'distance'], [800, 'manual'],
      [1000, 'distance'], [100, 'session_end'],
    ])
    expect(alignLaps(reps, run)).toEqual({ lined: false, reason: 'no-fit' })
    const pressedInTime = triggered([
      [1000, 'distance'], [1000, 'manual'],
      [1000, 'distance'], [500, 'manual'], [400, 'manual'],
      [1000, 'distance'], [500, 'manual'], [400, 'manual'],
      [1000, 'distance'], [500, 'manual'], [300, 'manual'],
      [1000, 'distance'], [100, 'session_end'],
    ])
    expect(described(alignLaps(reps, pressedInTime)).filter((d) => d.startsWith('work'))).toEqual([
      'work 1: 2,3',
      'work 2: 5,6',
      'work 3: 8,9',
    ])
  })

  it('says no lap was pressed where a step change falls between auto-laps', () => {
    // 12.5 km then 3.5 km, never lapped: the change falls inside the
    // thirteenth kilometre, on no press and no auto-lap.
    const long = session([step('work', { distance_m: 12500 }), step('work', { distance_m: 3500 })])
    const run = triggered([...new Array<[number, string]>(16).fill([1000, 'distance']), [44, 'session_end']])
    expect(alignLaps(long, run)).toEqual({ lined: false, reason: 'unmarked-change' })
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
    // A stop inside a rep is not run slower, nor the 16 m the odometer drifted
    // in it run faster; the time and distance beside it are still the watch's.
    const stopped = judgeStep(REP, [{ ...lap(1016, 320.4), moving_time_s: 260.4, moving_distance_m: 1000 }])
    expect(stopped).toMatchObject({ pace: { verdict: 'in', gapS: 0 }, elapsedS: 320.4, distanceM: 1016 })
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
  it('sums the runs and weighs their heart rates by time, recorded rests counted', () => {
    const a = activitySummaryFixture({ distance_m: 6000, moving_time_s: 1200, session_time_s: 1800, avg_hr_bpm: 140, max_hr_bpm: 160 })
    const b = activitySummaryFixture({ distance_m: 4000, session_time_s: 600, avg_hr_bpm: 180, max_hr_bpm: 190 })
    expect(sessionTotals([a, b])).toEqual({ distanceM: 10000, timeS: 2400, speedMps: 10000 / 2400, avgHr: 150, peakHr: 190 })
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
