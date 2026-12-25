import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate } from '../../format'
import { activitySummaryFixture, lapFixture } from '../../testFixtures'
import type { Lap } from './planActualMath'
import type { ActivitySummary, SessionState } from './planMath'
import { keyLapsIds, keySessionRows } from './keySessionMath'
import type { LapsResult } from './keySessionMath'

type S = components['schemas']

/** 4:00-4:10/km. */
const REP_SPEED = { low_mps: 4.0, high_mps: 4.1667 }

function session(id: string, date: string, over: Partial<S['Session']> = {}): S['Session'] {
  return { id, date, kind: 'easy', title: id, description: '', steps: [], ...over } as S['Session']
}

/** Two 1 km reps at 4:00-4:10/km with a 400 m recovery between, after a 2 km warm-up. */
function intervals(id: string, date: string, speed: S['SpeedRange'] | null = REP_SPEED): S['Session'] {
  return session(id, date, {
    kind: 'intervals',
    title: '2 × 1 km',
    steps: [
      { role: 'warmup', repeat: 1, distance_m: 2000 },
      { role: 'work', repeat: 2, distance_m: 1000, speed },
      { role: 'recovery', repeat: 1, distance_m: 400 },
    ] as S['Step'][],
  })
}

function week(start: string, sessions: S['Session'][], over: Partial<S['Week']> = {}): S['Week'] {
  return { start_date: start, phase: 'build', focus: '', detailed: true, sessions, ...over } as S['Week']
}

function plan(weeks: S['Week'][], over: Partial<S['PlanVersion']> = {}): S['PlanVersion'] {
  return {
    goal: { distance_m: 5000, target_time_s: 1200, race_date: '2027-02-21' },
    weeks,
    changes: [],
    outcomes: [],
    checkpoints: [],
    provenance: { number: 1, revises: null, created_at: '2027-01-24T10:00:00Z', data_through: '2027-01-23', snapshot: [] },
    ...over,
  } as unknown as S['PlanVersion']
}

function run(id: string): ActivitySummary {
  return activitySummaryFixture({ activity_id: id })
}

function ran(...runs: ActivitySummary[]): SessionState {
  return { state: 'ran', runs }
}

function lap(index: number, distance: number, seconds: number): Lap {
  return lapFixture({ lap_index: index, distance_m: distance, elapsed_time_s: seconds })
}

/** The warm-up, a rep at 4:05/km, the recovery, and a rep of 1.03 km at 4:12/km: one in range, one slow by 2 s/km. */
const ONE_IN_ONE_SLOW = [lap(0, 2000, 720), lap(1, 1000, 245), lap(2, 400, 150), lap(3, 1030, 260)]
/** Both reps at 4:05/km. */
const BOTH_IN = [lap(0, 2000, 720), lap(1, 1000, 245), lap(2, 400, 150), lap(3, 1000, 245)]
/** A run auto-lapped every 5 km, which the reps cannot sit on. */
const AUTO_LAPPED = [lap(0, 5000, 1500)]

function lapsOf(byId: Record<string, LapsResult>): (id: string) => LapsResult {
  return (id) => byId[id] ?? { status: 'pending' }
}

function ok(laps: Lap[]): LapsResult {
  return { status: 'success', laps }
}

const TODAY = calendarDayOfDate('2027-02-08')

/** Each row's key with what its reps came to, `1 of 2` or the state in its place, null for one with none to judge. */
function inRange(version: S['PlanVersion'], states: Map<string, SessionState>, runs: ActivitySummary[], laps: (id: string) => LapsResult) {
  return keySessionRows(version, states, runs, laps, null, TODAY).map((r) => [
    r.key,
    r.inRange?.status === 'judged' ? `${String(r.inRange.hits)} of ${String(r.inRange.reps)}` : (r.inRange?.status ?? null),
  ])
}

function trial(id: string, date: string): S['Session'] {
  return session(id, date, { kind: 'time_trial', steps: [{ role: 'work', repeat: 1, distance_m: 3000 }] as S['Step'][] })
}

describe('keySessionRows', () => {
  it('takes quality, trial, race and checkpoint sessions in date order, and the race last until it is written out', () => {
    const weeks = [
      week('2027-02-01', [
        session('easy', '2027-02-01'),
        intervals('int', '2027-02-02'),
        { ...intervals('thr', '2027-02-04'), kind: 'threshold' },
        session('strides', '2027-02-05', { kind: 'strides' }),
        session('long', '2027-02-07', { kind: 'long' }),
      ]),
      week('2027-02-08', [trial('tt', '2027-02-10')]),
    ]
    const keys = (v: S['PlanVersion']) => keySessionRows(v, new Map(), [], lapsOf({}), null, TODAY).map((r) => r.key)
    const checkpoints = [{ session_id: 'long', description: '', target_time_s: null }] as S['Checkpoint'][]
    expect(keys(plan(weeks))).toEqual(['int', 'thr', 'tt', 'race'])
    expect(keys(plan(weeks, { checkpoints }))).toEqual(['int', 'thr', 'long', 'tt', 'race'])
    const race = week('2027-02-15', [session('r', '2027-02-21', { kind: 'race' })])
    expect(keys(plan([...weeks, race]))).toEqual(['int', 'thr', 'tt', 'r'])
  })

  it("gives each work step's own range in step order, and none to a session run to a time or on feel", () => {
    const two = intervals('two', '2027-02-02')
    two.steps.push({ role: 'work', repeat: 1, distance_m: 1000, speed: { low_mps: 3.5, high_mps: 3.7 } } as S['Step'])
    const rows = keySessionRows(
      plan([week('2027-02-01', [two, intervals('feel', '2027-02-04', null), trial('tt', '2027-02-05')])]),
      new Map(),
      [],
      lapsOf({}),
      null,
      TODAY,
    )
    expect(rows.map((r) => r.ranges)).toEqual([[REP_SPEED, { low_mps: 3.5, high_mps: 3.7 }], [], [], []])
  })

  it('gives a trial and the race one range over their pacing steps, from the slowest to the fastest', () => {
    const paced = [
      [3.3, 3.4],
      [3.2, 3.35],
      [3.4, 3.6],
    ].map(([low_mps, high_mps]) => ({ role: 'work', repeat: 1, distance_m: 1000, speed: { low_mps, high_mps } })) as S['Step'][]
    const weeks = [
      week('2027-02-01', [{ ...trial('tt', '2027-02-03'), steps: paced }]),
      week('2027-02-15', [session('r', '2027-02-21', { kind: 'race', steps: paced })]),
    ]
    const rows = keySessionRows(plan(weeks), new Map(), [], lapsOf({}), null, TODAY)
    expect(rows.map((r) => r.ranges)).toEqual([[{ low_mps: 3.2, high_mps: 3.6 }], [{ low_mps: 3.2, high_mps: 3.6 }]])
  })

  it("holds a checkpoint to its target and the time Claude records, and the race to the goal's and its result", () => {
    const rows = (over: Partial<S['PlanVersion']>, states: [string, SessionState][], result: S['RaceResult'] | null = null) =>
      keySessionRows(
        plan([week('2027-02-01', [trial('tt', '2027-02-03')])], over),
        new Map(states),
        [],
        lapsOf({}),
        result,
        TODAY,
      ).map((r) => [r.key, r.targetS, r.ranS, r.status])
    const checkpoint = (result_time_s: number | null) =>
      ({ checkpoints: [{ session_id: 'tt', description: '', target_time_s: 690, result_time_s }] }) as Partial<S['PlanVersion']>
    const race = ['race', 1200, null, 'upcoming']
    expect(rows(checkpoint(null), [['tt', ran(run('r'))]])).toEqual([['tt', 690, null, 'ran'], race])
    expect(rows(checkpoint(684.4), [['tt', ran(run('r'))]])).toEqual([['tt', 690, 684.4, 'ran'], race])
    expect(rows(checkpoint(null), [['tt', { state: 'missed' }]])).toEqual([['tt', 690, null, 'missed'], race])
    // Its day has passed with no run known.
    expect(rows(checkpoint(null), [])).toEqual([['tt', 690, null, 'due'], race])
    // A trial no checkpoint names has no target, and a run is not its time.
    expect(rows({}, [['tt', ran(run('r'))]])).toEqual([['tt', null, null, 'ran'], race])
    const result = { achieved: true, time_s: 1190, note: '' } as S['RaceResult']
    expect(rows({}, [], result).at(-1)).toEqual(['race', 1200, 1190, 'ran'])
  })

  it("counts the reps inside their range as the session's dialog judges them, a partly run session's too", () => {
    const version = plan([week('2027-02-01', [intervals('a', '2027-02-02'), intervals('part', '2027-02-04')])])
    const states = new Map<string, SessionState>([
      ['a', ran(run('r1'))],
      ['part', { state: 'judged', outcome: { session_id: 'part', verdict: 'partial', activity_ids: ['p'], note: '' } }],
    ])
    const laps = lapsOf({ r1: ok(ONE_IN_ONE_SLOW), p: ok(BOTH_IN) })
    expect(inRange(version, states, [run('r1'), run('p')], laps)).toEqual([
      ['a', '1 of 2'],
      ['part', '2 of 2'],
      ['race', null],
    ])
  })

  it('never reads reps it could not judge as missed ones', () => {
    const version = plan([
      week('2027-02-01', [
        intervals('auto', '2027-02-01'),
        intervals('two', '2027-02-02'),
        intervals('nopace', '2027-02-03', null),
        intervals('failed', '2027-02-04'),
        intervals('waiting', '2027-02-05'),
        intervals('missed', '2027-02-06'),
      ]),
    ])
    const states = new Map<string, SessionState>([
      ['auto', ran(run('x'))],
      ['two', ran(run('t1'), run('t2'))],
      ['nopace', ran(run('p'))],
      ['failed', ran(run('f'))],
      ['waiting', ran(run('w'))],
      ['missed', { state: 'missed' }],
    ])
    const runs = ['x', 't1', 't2', 'p', 'f', 'w'].map(run)
    expect(inRange(version, states, runs, lapsOf({ x: ok(AUTO_LAPPED), f: { status: 'error' } }))).toEqual([
      ['auto', 'unjudged'],
      ['two', 'unjudged'],
      ['nopace', null],
      ['failed', 'failed'],
      ['waiting', 'loading'],
      ['missed', null],
      ['race', null],
    ])
  })
})

describe('keyLapsIds', () => {
  it("asks for the one run of each run quality session that sets a pace, each run once", () => {
    const version = plan([
      week('2027-02-01', [
        intervals('a', '2027-02-01'),
        intervals('two', '2027-02-02'),
        intervals('nopace', '2027-02-03', null),
        session('easy', '2027-02-04'),
      ]),
    ])
    const states = new Map([
      ['a', ran(run('r1'))],
      ['two', ran(run('t1'), run('t2'))],
      ['nopace', ran(run('p'))],
      ['easy', ran(run('e'))],
    ])

    expect(keyLapsIds(version, states, [run('r1'), run('t1'), run('t2'), run('p'), run('e')])).toEqual(['r1'])
  })
})
