import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate } from '../../format'
import { activitySummaryFixture, lapFixture } from '../../testFixtures'
import type { Lap } from './planActualMath'
import type { ActivitySummary, SessionState } from './planMath'
import {
  isQualitySession,
  qualityLapsIds,
  qualityWeeks,
  repsInRangeWords,
  unjudgedWords,
} from './planQualityMath'
import type { LapsResult, QualitySession } from './planQualityMath'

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

function statusOf(s: QualitySession | undefined): string {
  if (s === undefined) return 'absent'
  return s.status === 'unjudged' ? `unjudged: ${s.reason}` : s.status
}

describe('isQualitySession', () => {
  it('takes intervals, tempo and threshold with a work step, never strides, a time trial or a race', () => {
    expect(isQualitySession(intervals('a', '2027-02-02'))).toBe(true)
    expect(isQualitySession({ ...intervals('a', '2027-02-02'), kind: 'tempo' })).toBe(true)
    expect(isQualitySession({ ...intervals('a', '2027-02-02'), kind: 'threshold' })).toBe(true)
    expect(isQualitySession({ ...intervals('a', '2027-02-02'), kind: 'strides' })).toBe(false)
    expect(isQualitySession({ ...intervals('a', '2027-02-02'), kind: 'time_trial' })).toBe(false)
    expect(isQualitySession({ ...intervals('a', '2027-02-02'), kind: 'race' })).toBe(false)
    expect(isQualitySession(session('t', '2027-02-02', { kind: 'tempo' }))).toBe(false)
  })
})

describe('qualityWeeks', () => {
  it("counts each judged rep's pace against its range, as the session dialog judges it", () => {
    const version = plan([week('2027-02-01', [intervals('int', '2027-02-02')])])
    const states = new Map([['int', ran(run('r1'))]])
    const weeks = qualityWeeks(version, states, [run('r1')], lapsOf({ r1: ok(ONE_IN_ONE_SLOW) }))

    expect(weeks).toHaveLength(1)
    expect(weeks[0]).toMatchObject({ number: 1, startDay: calendarDayOfDate('2027-02-01'), phase: 'build', hits: 1, reps: 2 })
    const judged = weeks[0]?.sessions[0]
    if (judged?.status !== 'judged') throw new Error('expected a judged session')
    expect(judged.steps).toHaveLength(1)
    expect(judged.steps[0]?.speed).toEqual(REP_SPEED)
    expect(judged.steps[0]?.reps.map((r) => [r.rep, r.verdict, r.gapS])).toEqual([
      [1, 'in', 0],
      [2, 'slow', 2],
    ])
  })

  it('gives each week with a run quality session its own count, in date order', () => {
    const version = plan([
      week('2027-02-01', [intervals('w1', '2027-02-02')]),
      week('2027-02-08', [session('easy', '2027-02-09')]),
      week('2027-02-15', [intervals('w3a', '2027-02-16'), { ...intervals('w3b', '2027-02-18'), kind: 'threshold' }]),
    ])
    const states = new Map([
      ['w1', ran(run('a'))],
      ['easy', ran(run('e'))],
      ['w3a', ran(run('b'))],
      ['w3b', ran(run('c'))],
    ])
    const laps = lapsOf({ a: ok(ONE_IN_ONE_SLOW), b: ok(BOTH_IN), c: ok(ONE_IN_ONE_SLOW) })
    const weeks = qualityWeeks(version, states, [run('a'), run('e'), run('b'), run('c')], laps)

    expect(weeks.map((w) => [w.number, w.hits, w.reps])).toEqual([
      [1, 1, 2],
      [3, 3, 4],
    ])
  })

  it('leaves a session whose laps do not line up unjudged, out of both counts, never a miss', () => {
    const version = plan([week('2027-02-01', [intervals('good', '2027-02-02'), intervals('auto', '2027-02-04')])])
    const states = new Map([
      ['good', ran(run('g'))],
      ['auto', ran(run('x'))],
    ])
    const weeks = qualityWeeks(version, states, [run('g'), run('x')], lapsOf({ g: ok(BOTH_IN), x: ok(AUTO_LAPPED) }))

    expect(weeks[0]?.sessions.map(statusOf)).toEqual(['judged', 'unjudged: no-fit'])
    expect(weeks[0]).toMatchObject({ hits: 2, reps: 2 })
  })

  it('says why a session was not judged: no laps, several runs, no pace range, its laps failed', () => {
    const version = plan([
      week('2027-02-01', [
        intervals('nolaps', '2027-02-01'),
        intervals('two', '2027-02-02'),
        intervals('nopace', '2027-02-03', null),
        intervals('failed', '2027-02-04'),
      ]),
    ])
    const states = new Map([
      ['nolaps', ran(run('n'))],
      ['two', ran(run('t1'), run('t2'))],
      ['nopace', ran(run('p'))],
      ['failed', ran(run('f'))],
    ])
    const runs = [run('n'), run('t1'), run('t2'), run('p'), run('f')]
    const weeks = qualityWeeks(version, states, runs, lapsOf({ n: ok([]), f: { status: 'error' } }))

    expect(weeks[0]?.sessions.map(statusOf)).toEqual([
      'unjudged: no-laps',
      'unjudged: several-runs',
      'unjudged: no-pace',
      'unjudged: laps-failed',
    ])
    expect(weeks[0]).toMatchObject({ hits: 0, reps: 0, loading: false })
  })

  it("is loading while a session's laps are on their way", () => {
    const version = plan([week('2027-02-01', [intervals('int', '2027-02-02')])])
    const weeks = qualityWeeks(version, new Map([['int', ran(run('r'))]]), [run('r')], lapsOf({}))

    expect(weeks[0]?.sessions.map(statusOf)).toEqual(['loading'])
    expect(weeks[0]).toMatchObject({ hits: 0, reps: 0, loading: true })
  })

  it("judges the run Claude's verdict names, a partial one too, and says so when that run is not loaded", () => {
    const version = plan([week('2027-02-01', [intervals('part', '2027-02-02'), intervals('gone', '2027-02-04')])])
    const states = new Map<string, SessionState>([
      ['part', { state: 'judged', outcome: { session_id: 'part', verdict: 'partial', activity_ids: ['p'], note: '' } }],
      ['gone', { state: 'judged', outcome: { session_id: 'gone', verdict: 'done', activity_ids: ['elsewhere'], note: '' } }],
    ])
    const weeks = qualityWeeks(version, states, [run('p')], lapsOf({ p: ok(ONE_IN_ONE_SLOW) }))

    expect(weeks[0]?.sessions.map(statusOf)).toEqual(['judged', 'unjudged: no-run'])
    expect(weeks[0]).toMatchObject({ hits: 1, reps: 2 })
  })

  it('leaves out missed and upcoming quality sessions and every other kind', () => {
    const version = plan([
      week('2027-02-01', [
        intervals('missed', '2027-02-01'),
        intervals('soon', '2027-02-03'),
        { ...intervals('tt', '2027-02-05'), kind: 'time_trial' },
        session('strides', '2027-02-06', { kind: 'strides' }),
      ]),
    ])
    const states = new Map<string, SessionState>([
      ['missed', { state: 'missed' }],
      ['soon', { state: 'upcoming' }],
      ['tt', ran(run('tt'))],
      ['strides', ran(run('s'))],
    ])

    expect(qualityWeeks(version, states, [run('tt'), run('s')], lapsOf({}))).toEqual([])
  })

  it('has no weeks for a plan whose quality sessions are all still to come', () => {
    const version = plan([week('2027-02-01', [intervals('int', '2027-02-02')])])
    expect(qualityWeeks(version, new Map(), [], lapsOf({}))).toEqual([])
  })
})

describe('qualityLapsIds', () => {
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

    expect(qualityLapsIds(version, states, [run('r1'), run('t1'), run('t2'), run('p'), run('e')])).toEqual(['r1'])
  })
})

describe('repsInRangeWords', () => {
  it('counts reps as the plan counts its sessions', () => {
    expect(repsInRangeWords(7, 10)).toBe('7 of 10 reps in range')
    expect(repsInRangeWords(1, 1)).toBe('1 of 1 rep in range')
    expect(repsInRangeWords(0, 3)).toBe('0 of 3 reps in range')
  })
})

describe('unjudgedWords', () => {
  it('says each reason in words', () => {
    expect(unjudgedWords('no-fit')).toBe('its laps do not line up with the planned reps')
    expect(unjudgedWords('unmarked-change')).toBe('no lap was pressed between the planned steps')
    expect(unjudgedWords('several-runs')).toBe('run as several activities, compared as a whole')
  })
})
