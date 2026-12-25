import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate } from '../../format'
import { activitySummaryFixture } from '../../testFixtures'
import {
  accumulatedDistance,
  accumulatedLoad,
  bestEffortsRate,
  expectedAt,
  expectedRate,
  gapWords,
  kilometres,
  marginWords,
  planGap,
  plannedShares,
  raceDayState,
  sessionMark,
  weekSessionMarks,
  trendWords,
} from './planProgressMath'
import type { RunLoad } from './planLoadMath'
import type { SessionState } from './planMath'

type S = components['schemas']

const day = calendarDayOfDate

function session(id: string, date: string, over: Partial<S['Session']> = {}): S['Session'] {
  return { id, date, kind: 'easy', title: id, description: '', rules: [], steps: [], ...over }
}

function week(start: string, sessions: S['Session'][], over: Partial<S['Week']> = {}): S['Week'] {
  return { start_date: start, phase: 'build', focus: '', planned_distance_m: 0, detailed: true, rules: [], sessions, ...over }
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

function point(date: string, bestEffortsS: number | null): S['PredictionHistoryPoint'] {
  return {
    activity_id: date,
    start_time_utc: `${date}T08:00:00Z`,
    utc_offset_s: 3600,
    best_efforts_vdot: null,
    best_efforts_s: bestEffortsS,
    best_efforts_low_s: null,
    best_efforts_high_s: null,
    ordinary_runs_s: null,
    ordinary_runs_low_s: null,
    ordinary_runs_high_s: null,
  }
}

function runLoad(date: string, trimp: number | null, sport = 'running'): RunLoad {
  return {
    activity_id: date,
    local_date: date,
    lthr_bpm: 170,
    sport,
    trimp,
    trimp_estimated: 0,
    hr_left_out_s: null,
    rest_bpm: 50,
    max_bpm: 200,
    rest_from_setting: false,
    max_from_setting: false,
    zone_seconds: [0, 0, 0, 0, 0],
    hr_bpm: [],
    hr_seconds: [],
  } as RunLoad
}

const judged = (verdict: S['Outcome']['verdict'], ids: string[] = []): SessionState => ({
  state: 'judged',
  outcome: { session_id: 'x', verdict, activity_ids: ids, note: '' },
})

describe('expectedAt', () => {
  const line = [
    { date: '2027-01-01', valueS: 1300 },
    { date: '2027-01-11', valueS: 1280 },
  ]

  it('is a point on its own day and straight between two', () => {
    expect(expectedAt(line, day('2027-01-01'))).toBe(1300)
    expect(expectedAt(line, day('2027-01-06'))).toBe(1290)
    expect(expectedAt(line, day('2027-01-11'))).toBe(1280)
  })

  it('is null outside the line', () => {
    expect(expectedAt(line, day('2026-12-31'))).toBeNull()
    expect(expectedAt(line, day('2027-01-12'))).toBeNull()
  })
})

describe('planGap', () => {
  const line = [
    { date: '2027-01-01', valueS: 1300 },
    { date: '2027-01-11', valueS: 1280 },
  ]

  it('reads the newest point against the line on its own day, positive when slower', () => {
    const gap = planGap(line, [point('2027-01-02', 1310), point('2027-01-06', 1293)])
    expect(gap).toEqual({ day: day('2027-01-06'), measuredS: 1293, expectedS: 1290, gapS: 3 })
  })

  it('reads the last point on or before the race once runs have come after it', () => {
    const gap = planGap(line, [point('2027-01-06', 1293), point('2027-01-11', 1278), point('2027-01-12', 1270)])
    expect(gap).toEqual({ day: day('2027-01-11'), measuredS: 1278, expectedS: 1280, gapS: -2 })
  })

  it('is on plan for a version just written, on the run its line starts from', () => {
    expect(planGap(line, [point('2027-01-01', 1300)])).toEqual({ day: day('2027-01-01'), measuredS: 1300, expectedS: 1300, gapS: 0 })
  })

  it('is null without a run on the line, and when the newest on it has no best-efforts time', () => {
    for (const history of [[], [point('2026-12-31', 1310), point('2027-01-12', 1270)], [point('2027-01-01', null)]]) {
      expect(planGap(line, history)).toBeNull()
    }
    const unmeasured = [point('2027-01-02', 1310), point('2027-01-06', null)]
    expect(planGap(line, unmeasured)).toBeNull()
    expect(planGap([], [point('2027-01-02', 1310)])).toBeNull()
  })
})

describe('expectedRate', () => {
  it('is the seconds a week the line gains from a day to its end', () => {
    const line = [
      { date: '2027-01-01', valueS: 1300 },
      { date: '2027-01-15', valueS: 1280 },
    ]
    expect(expectedRate(line, day('2027-01-01'))).toBeCloseTo(10)
    expect(expectedRate(line, day('2027-01-15'))).toBeNull()
  })
})

describe('bestEffortsRate', () => {
  it('is the least-squares slope over the last 28 days, positive when faster', () => {
    // 2 s a day faster over the window; an older point far off the line is outside it.
    const history = [
      point('2026-11-01', 2000),
      point('2027-01-01', 1300),
      point('2027-01-08', 1286),
      point('2027-01-15', 1272),
      point('2027-01-22', 1258),
    ]
    expect(bestEffortsRate(history)).toBeCloseTo(14)
  })

  it('fits through every point, so one outlier does not set the rate alone', () => {
    const history = [point('2027-01-01', 1300), point('2027-01-08', 1300), point('2027-01-15', 1300), point('2027-01-22', 1286)]
    // The first and last points alone would say 14 s over three weeks, 4.7 s a week.
    expect(bestEffortsRate(history)).toBeCloseTo(4.2)
  })

  it('needs three points over two weeks', () => {
    expect(bestEffortsRate([point('2027-01-01', 1300), point('2027-01-22', 1280)])).toBeNull()
    expect(bestEffortsRate([point('2027-01-10', 1300), point('2027-01-15', 1290), point('2027-01-22', 1280)])).toBeNull()
  })
})

describe('words', () => {
  it('says the gap, the rates and the margin', () => {
    expect(gapWords(1.1)).toBe('1 s behind plan')
    expect(gapWords(-8)).toBe('8 s ahead of plan')
    expect(gapWords(0.3)).toBe('On plan')
    expect(gapWords(65)).toBe('1:05 behind plan')
    expect(gapWords(-3725)).toBe('1:02:05 ahead of plan')
    expect(trendWords(8.4, 1.2)).toBe(
      'The plan expects the trend to improve 8 s a week from here to the race. The trend improved 1 s a week over the last 4 weeks.',
    )
    expect(trendWords(-9.6, -2)).toBe(
      'The plan expects the trend to slow 10 s a week from here to the race. The trend slowed 2 s a week over the last 4 weeks.',
    )
    expect(trendWords(0.3, 0.2)).toBe(
      'The plan expects the trend to hold level from here to the race. The trend held level over the last 4 weeks.',
    )
    expect(trendWords(null, null)).toBe('')
    expect(marginWords(690, 685.4)).toBe('5 s inside target')
    expect(marginWords(690, 702)).toBe('12 s outside target')
    expect(marginWords(690, 690.3)).toBe('on target')
  })
})

describe('sessionMark', () => {
  it('sets partial and missed apart from done', () => {
    expect(sessionMark(undefined)).toBe('todo')
    expect(sessionMark({ state: 'upcoming' })).toBe('todo')
    expect(sessionMark({ state: 'ran', runs: [] })).toBe('done')
    expect(sessionMark({ state: 'missed' })).toBe('missed')
    expect(sessionMark(judged('done'))).toBe('done')
    expect(sessionMark(judged('moved'))).toBe('done')
    expect(sessionMark(judged('replaced'))).toBe('done')
    expect(sessionMark(judged('partial'))).toBe('partial')
    expect(sessionMark(judged('missed'))).toBe('missed')
  })
})

describe('weekSessionMarks', () => {
  it('gives each detailed week its running sessions in date order, by its Monday', () => {
    const version = plan([
      week('2027-01-25', [session('b', '2027-01-27'), session('a', '2027-01-25'), session('r', '2027-01-26', { kind: 'rest' })]),
      week('2027-02-01', [], { detailed: false, planned_distance_m: 30000 }),
    ])
    const states = new Map<string, SessionState>([['a', judged('partial')]])
    const marks = weekSessionMarks(version, states)
    expect([...marks.entries()]).toEqual([[day('2027-01-25'), ['partial', 'todo']]])
  })
})

describe('accumulatedDistance', () => {
  const version = plan([
    week('2027-01-25', [
      session('a', '2027-01-25', { steps: [{ role: 'work', repeat: 1, distance_m: 5000 }] }),
      session('b', '2027-01-27', { steps: [{ role: 'work', repeat: 1, distance_m: 8000 }] }),
      session('r', '2027-01-28', { kind: 'rest' }),
    ]),
    week('2027-02-01', [], { detailed: false, planned_distance_m: 20000 }),
  ])

  it('steps the plan on session dates and an outline week on its Sunday', () => {
    const acc = accumulatedDistance(version, null, day('2027-01-27'))
    expect(acc?.planned).toEqual([
      { day: day('2027-01-25'), value: 5000 },
      { day: day('2027-01-27'), value: 13000 },
      { day: day('2027-02-07'), value: 33000 },
    ])
    expect(acc?.plannedTotal).toBe(33000)
    // Today's 8 km is not yet planned by today while today has no run.
    expect(acc?.plannedByToday).toBe(5000)
    expect(acc?.run).toBeNull()
    expect(acc?.runSoFar).toBeNull()
  })

  it('adds the runs up to today, leaving out runs before the plan', () => {
    const runsByDay = new Map([
      [day('2027-01-20'), [activitySummaryFixture({ distance_m: 9000 })]],
      [day('2027-01-25'), [activitySummaryFixture({ distance_m: 5200 }), activitySummaryFixture({ distance_m: 1000 })]],
      [day('2027-01-27'), [activitySummaryFixture({ distance_m: 7900 })]],
    ])
    const acc = accumulatedDistance(version, runsByDay, day('2027-01-26'))
    expect(acc?.run).toEqual([{ day: day('2027-01-25'), value: 6200 }])
    expect(acc?.runSoFar).toBe(6200)
  })

  it("counts today's planned distance once today has a run", () => {
    const before = new Map([[day('2027-01-25'), [activitySummaryFixture({ distance_m: 5000 })]]])
    expect(accumulatedDistance(version, before, day('2027-01-27'))?.plannedByToday).toBe(5000)
    const ran = new Map([...before, [day('2027-01-27'), [activitySummaryFixture({ distance_m: 8000 })]]])
    expect(accumulatedDistance(version, ran, day('2027-01-27'))?.plannedByToday).toBe(13000)
  })

  it('is none run before the plan begins, and null for a plan with no weeks', () => {
    expect(accumulatedDistance(version, new Map(), day('2027-01-20'))?.runSoFar).toBe(0)
    expect(accumulatedDistance(plan([]), null, day('2027-01-20'))).toBeNull()
  })
})

describe('accumulatedLoad', () => {
  it("shares each week's planned TRIMP over its sessions by planned time", () => {
    const version = plan(
      [
        week(
          '2027-01-25',
          [
            session('a', '2027-01-25', { planned_duration_s: 1800 }),
            session('b', '2027-01-27', { planned_duration_s: 3600 }),
          ],
          { planned_zone_minutes: [90, 0, 0, 0, 0] },
        ),
        week('2027-02-01', [], { detailed: false, planned_zone_minutes: [60, 0, 0, 0, 0] }),
        week('2027-02-08', [], { detailed: false }),
      ],
      {
        provenance: {
          number: 1,
          revises: null,
          created_at: '2027-01-24T10:00:00Z',
          data_through: '2027-01-23',
          snapshot: [],
          trimp_per_minute: [1, 2, 3, 4, 5],
        },
      } as Partial<S['PlanVersion']>,
    )
    const acc = accumulatedLoad(version, [runLoad('2027-01-25', 40), runLoad('2027-01-26', null)], day('2027-01-26'))
    expect(acc?.planned).toEqual([
      { day: day('2027-01-25'), value: 30 },
      { day: day('2027-01-27'), value: 90 },
      { day: day('2027-02-07'), value: 150 },
    ])
    expect(acc?.unplannedWeeks).toBe(1)
    expect(acc?.plannedByToday).toBe(30)
    expect(acc?.runSoFar).toBe(40)
    expect(acc?.other).toEqual([])

    // Tennis on the day of the plan's second run: a load of its own, and no
    // run that would count that day's planned one as due.
    const tennis = [runLoad('2027-01-25', 40), runLoad('2027-01-20', 70, 'tennis'), runLoad('2027-01-27', 95, 'tennis')]
    const played = accumulatedLoad(version, tennis, day('2027-01-27'))
    expect(played?.runSoFar).toBe(40)
    expect(played?.other).toEqual([{ day: day('2027-01-27'), value: 95 }])
    expect(played?.plannedByToday).toBe(30)
  })

  it('shares evenly when no session states a planned time', () => {
    expect(plannedShares([session('a', '2027-01-25'), session('b', '2027-01-26')])).toEqual([0.5, 0.5])
  })
})

describe('kilometres', () => {
  it('rounds metres to a tenth of a kilometre', () => {
    expect(kilometres(42_349)).toBe('42.3')
    expect(kilometres(0)).toBe('0.0')
  })
})

describe('raceDayState', () => {
  const result = { achieved: true, time_s: 1190, note: '' } as S['RaceResult']

  it('counts down to the race and says race day on the day', () => {
    expect(raceDayState('active', null, 22)).toEqual({ kind: 'toGo', days: 22 })
    expect(raceDayState('active', null, 0)).toEqual({ kind: 'today' })
  })

  it('asks an active goal for its result once the race has passed, and a goal never accepted for nothing', () => {
    expect(raceDayState('active', null, -1)).toEqual({ kind: 'askResult' })
    expect(raceDayState('proposed', null, -1)).toEqual({ kind: 'none' })
  })

  it("states the result once recorded, and an archived goal's status before or after its race", () => {
    expect(raceDayState('active', result, -3)).toEqual({ kind: 'result', result })
    expect(raceDayState('archived', null, 10)).toEqual({ kind: 'archived' })
    expect(raceDayState('archived', null, -10)).toEqual({ kind: 'archived' })
  })
})
