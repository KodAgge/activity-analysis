import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import {
  archivedByAccepting,
  calendarWeeks,
  changedSessionIds,
  checkpointSessions,
  currentAndPending,
  dataAgeDays,
  daysToRace,
  displayedGoal,
  expectedLine,
  latestBestEffortsBand,
  latestBestEffortsS,
  measuredFrom,
  goalChangesFirst,
  countedRuns,
  isDone,
  isMissed,
  nextSession,
  sessionStates,
  nextWeek,
  outcomeBySession,
  paceRange,
  planSpan,
  raceSetsEstimate,
  otherSportFigures,
  otherSportKind,
  otherSportName,
  runsByLocalDay,
  splitRuns,
  sessionEntries,
  sessionEntry,
  sessionTarget,
  shownVersion,
  timeTrialDate,
  weeklyDistance,
} from './planMath'
import { activitySummaryFixture } from '../../testFixtures'
import goalContract from './displayedGoalContract.json'
import countedContract from './countedRunsContract.json'

type S = components['schemas']
type Session = S['Session']
type PlanVersion = S['PlanVersion']
type PlanSummary = S['PlanSummary']
type PlanDetail = S['PlanDetail']
type ActivitySummary = S['ActivitySummary']

function session(id: string, date: string, over: Partial<Session> = {}): Session {
  return { id, date, kind: 'easy', title: id, description: '', rules: [], steps: [], ...over }
}

function version(
  sessions: Session[],
  over: {
    weeks?: S['Week'][]
    snapshot?: S['SnapshotPrediction'][]
    number?: number
    checkpoints?: S['Checkpoint'][]
    dataThrough?: string | null
  } = {},
): PlanVersion {
  return {
    goal: { distance_m: 10000, target_time_s: 3000, race_date: '2027-03-13' },
    weeks: over.weeks ?? [
      { start_date: '2027-02-01', phase: 'build', focus: '', planned_distance_m: 30000, detailed: true, sessions },
    ],
    changes: [],
    outcomes: [],
    checkpoints: over.checkpoints ?? [],
    provenance: {
      number: over.number ?? 1,
      revises: null,
      created_at: '2027-01-24T10:00:00Z',
      data_through: over.dataThrough === undefined ? '2027-01-23' : over.dataThrough,
      snapshot: over.snapshot ?? [],
    },
  } as unknown as PlanVersion
}

function summary(over: Partial<PlanSummary>): PlanSummary {
  return {
    goal_id: 'g',
    status: 'active',
    distance_m: 10000,
    target_time_s: 3000,
    race_date: '2027-03-13',
    accepted_version: 1,
    pending_version: null,
    ...over,
  }
}

function run(id: string, start: string, offset: number | null, distance: number): ActivitySummary {
  return activitySummaryFixture({ activity_id: id, start_time_utc: start, utc_offset_s: offset, distance_m: distance })
}

/**
 * `displayedGoalContract.json`: `tests/test_plan_snapshot.py` holds the
 * phone page's `displayed_goal` to the same cases, so the app and the
 * phone open the same goal.
 */
describe('displayedGoal', () => {
  it.each(goalContract.cases)('$name', ({ plans, goal }) => {
    const summaries = plans.map((p) => summary({ ...p, status: p.status as PlanSummary['status'] }))
    expect(displayedGoal(summaries)?.goal_id ?? null).toBe(goal)
  })
})

describe('currentAndPending', () => {
  it('picks the accepted and the proposed version', () => {
    const detail = {
      goal_id: 'g',
      status: 'active',
      versions: [
        { number: 1, status: 'superseded', plan: version([], { number: 1 }) },
        { number: 2, status: 'accepted', plan: version([], { number: 2 }) },
        { number: 3, status: 'proposed', plan: version([], { number: 3 }) },
      ],
    } as PlanDetail
    const { accepted, pending } = currentAndPending(detail)
    expect(accepted?.provenance.number).toBe(2)
    expect(pending?.provenance.number).toBe(3)
  })
})

describe('changedSessionIds', () => {
  const a = session('a', '2027-02-01', {
    steps: [{ kind: 'work', repeat: 1 } as unknown as S['Step']],
  })
  const b = session('b', '2027-02-02')
  const c = session('c', '2027-02-03')

  it('finds a changed step, an added session and a removed one', () => {
    const accepted = version([a, b])
    const changedA = { ...a, steps: [{ repeat: 2, kind: 'work' } as unknown as S['Step']] }
    const pending = version([changedA, c])
    expect([...changedSessionIds(accepted, pending)].sort()).toEqual(['a', 'b', 'c'])
  })

  it('leaves out a session whose rule ids alone differ, and keeps one that also changed distance', () => {
    const accepted = version([a, b])
    const pending = version([
      { ...a, rules: ['single-run'] },
      { ...b, rules: ['single-run'], planned_distance_m: 9000 },
    ])
    expect([...changedSessionIds(accepted, pending)]).toEqual(['b'])
  })

  it('is empty for identical versions regardless of key order, and without an accepted version', () => {
    const reordered = { rules: a.rules, steps: a.steps, description: '', title: 'a', kind: 'easy', date: '2027-02-01', id: 'a' } as Session
    expect(changedSessionIds(version([a, b]), version([reordered, b])).size).toBe(0)
    expect(changedSessionIds(null, version([a])).size).toBe(0)
  })
})

describe('splitRuns', () => {
  it('keeps the runs for the plan and sets every other sport aside, an unknown sport included', () => {
    const run = activitySummaryFixture({ activity_id: 'run' })
    const ride = activitySummaryFixture({ activity_id: 'ride', sport: 'cycling' })
    const unknown = activitySummaryFixture({ activity_id: 'gpx', sport: null })
    const { runs, others } = splitRuns([ride, run, unknown])
    expect(runs.map((a) => a.activity_id)).toEqual(['run'])
    expect(others.map((a) => a.activity_id)).toEqual(['ride', 'gpx'])
  })

  it('leaves walks out of both, a run counted as a walk included', () => {
    const run = activitySummaryFixture({ activity_id: 'run' })
    const walk = activitySummaryFixture({ activity_id: 'walk', sport: 'walking', recorded_sport: 'walking' })
    const slowRun = activitySummaryFixture({ activity_id: 'slow', sport: 'walking', recorded_sport: 'running' })
    const { runs, others } = splitRuns([walk, run, slowRun])
    expect(runs.map((a) => a.activity_id)).toEqual(['run'])
    expect(others).toEqual([])
  })
})

describe('the other sports', () => {
  const ride = activitySummaryFixture({
    sport: 'cycling',
    recorded_sport: 'cycling',
    sub_sport: 'generic',
    distance_m: 21340,
    timer_time_s: 3600,
    elapsed_time_s: 3700,
    moving_time_s: null,
    avg_hr_bpm: 131.6,
  })

  it('names the sub-sport where the device names one, else the sport', () => {
    expect(otherSportName(ride)).toBe('Cycling')
    expect(otherSportName({ ...ride, sub_sport: 'indoor_cycling' })).toBe('Indoor cycling')
    expect(otherSportName({ ...ride, sport: 'training', recorded_sport: 'training', sub_sport: 'strength_training' })).toBe('Strength training')
    expect(otherSportName({ ...ride, sport: 'racket', recorded_sport: 'racket', sub_sport: 'padel' })).toBe('Padel')
    expect(otherSportName({ ...ride, sport: null, sub_sport: null })).toBe('Unknown')
    // fitdecode hands over a sub-sport it cannot name as its raw enum number.
    expect(otherSportName({ ...ride, sport: 'racket', recorded_sport: 'racket', sub_sport: '84' })).toBe('Racket')
    // A walk counted from a treadmill run is a walk, not a treadmill.
    expect(otherSportName({ ...ride, sport: 'walking', recorded_sport: 'running', sub_sport: 'treadmill' })).toBe('Walking')
  })

  it('takes the gym from strength training and everything else as cardio', () => {
    expect(otherSportKind({ ...ride, sport: 'training', sub_sport: 'strength_training' })).toBe('strength')
    expect(otherSportKind({ ...ride, sport: 'training', sub_sport: 'breathing' })).toBe('cardio')
    expect(otherSportKind(ride)).toBe('cardio')
  })

  it('states a cardio session by its distance and heart rate, its time where it has no distance', () => {
    expect(otherSportFigures(ride)).toEqual(['21.3 km', '132 bpm'])
    expect(otherSportFigures({ ...ride, distance_m: 0 })).toEqual(['1:00:00', '132 bpm'])
    expect(otherSportFigures({ ...ride, distance_m: null, timer_time_s: null })).toEqual(['1:01:40', '132 bpm'])
    expect(otherSportFigures({ ...ride, avg_hr_bpm: null })).toEqual(['21.3 km', '1:00:00'])
    expect(otherSportFigures({ ...ride, distance_m: 0, avg_hr_bpm: null })).toEqual(['1:00:00'])
  })

  it('states the gym by its time and heart rate, never a distance', () => {
    const gym = { ...ride, sport: 'training', recorded_sport: 'training', sub_sport: 'strength_training', timer_time_s: 2700 }
    expect(otherSportFigures(gym)).toEqual(['45:00', '132 bpm'])
  })
})

describe('runsByLocalDay', () => {
  it('files each run under the day the athlete saw, with a day\'s runs in start order', () => {
    const late = run('late', '2026-03-28T22:30:00Z', 3600, 1000)
    const next = run('next', '2026-03-28T23:30:00Z', 3600, 1000)
    const evening = run('evening', '2026-03-29T18:00:00Z', 3600, 1000)
    const morning = run('morning', '2026-03-29T07:00:00Z', 3600, 1000)
    const map = runsByLocalDay([evening, next, morning, late])
    const d28 = Date.UTC(2026, 2, 28) / 86_400_000
    expect(map.get(d28)?.map((r) => r.activity_id)).toEqual(['late'])
    expect(map.get(d28 + 1)?.map((r) => r.activity_id)).toEqual(['next', 'morning', 'evening'])
  })
})

describe('outcomeBySession', () => {
  it('indexes outcomes by session id', () => {
    const v = version([])
    v.outcomes = [{ session_id: 's1', verdict: 'done', activity_ids: [], note: '' }]
    expect(outcomeBySession(v).get('s1')?.verdict).toBe('done')
  })
})

describe('weeklyDistance', () => {
  it('sums runs per Monday week and leaves future weeks null', () => {
    const weeks: S['Week'][] = [
      { start_date: '2027-02-01', phase: 'build', focus: '', planned_distance_m: 30000, detailed: false, rules: [], sessions: [] },
      { start_date: '2027-02-08', phase: 'build', focus: '', planned_distance_m: 32000, detailed: false, rules: [], sessions: [] },
    ]
    const v = version([], { weeks })
    const runs = runsByLocalDay([
      run('1', '2027-02-01T07:00:00Z', 3600, 8000),
      run('2', '2027-02-07T07:00:00Z', 3600, 12000),
      run('3', '2027-02-08T07:00:00Z', 3600, 5000),
    ])
    expect(weeklyDistance(v, runs, new Date(2027, 1, 6))).toEqual([
      { startDate: '2027-02-01', plannedM: 30000, runM: 20000 },
      { startDate: '2027-02-08', plannedM: 32000, runM: null },
    ])
    expect(weeklyDistance(v, runs, new Date(2027, 1, 8))[1]?.runM).toBe(5000)
  })

  it('lists the weeks in date order, as the calendar numbers them', () => {
    const weeks: S['Week'][] = [
      { start_date: '2027-02-08', phase: 'build', focus: '', planned_distance_m: 32000, detailed: true, rules: [], sessions: [] },
      { start_date: '2027-02-01', phase: 'build', focus: '', planned_distance_m: 30000, detailed: true, rules: [], sessions: [] },
    ]
    const v = version([], { weeks })
    expect(weeklyDistance(v, new Map(), new Date(2027, 1, 6)).map((w) => w.startDate)).toEqual([
      '2027-02-01',
      '2027-02-08',
    ])
  })
})

describe('nextSession', () => {
  it('skips a rest session today and returns the first running one after', () => {
    const v = version([
      session('past', '2027-02-04'),
      session('rest', '2027-02-06', { kind: 'rest' }),
      session('go', '2027-02-07'),
    ])
    expect(nextSession(v, new Date(2027, 1, 6))?.id).toBe('go')
    expect(nextSession(v, new Date(2027, 1, 8))).toBeNull()
  })
})

describe('sessionStates', () => {
  const v = (outcomes: S['Outcome'][] = []): PlanVersion => ({
    ...version([
      session('tue', '2027-02-02'),
      session('wed', '2027-02-03', { kind: 'rest' }),
      session('thu', '2027-02-04', { kind: 'cross_training' }),
      session('fri', '2027-02-05'),
      session('sat', '2027-02-06'),
    ]),
    outcomes,
  })
  // 06:30 UTC at +01:00 on Tuesday 2 February, and late on Friday 5 February local.
  const tueRun = activitySummaryFixture({ activity_id: 'a', start_time_utc: '2027-02-02T06:30:00Z', utc_offset_s: 3600 })
  const friRun = activitySummaryFixture({ activity_id: 'b', start_time_utc: '2027-02-05T22:30:00Z', utc_offset_s: 3600 })

  it('is ran with a run on the day, missed on a past day without one, and upcoming otherwise', () => {
    const states = sessionStates(v(), runsByLocalDay([tueRun]), new Date(2027, 1, 5))
    expect(states.get('tue')).toEqual({ state: 'ran', runs: [tueRun] })
    expect(states.get('wed')).toEqual({ state: 'upcoming' })
    expect(states.get('thu')).toEqual({ state: 'upcoming' })
    // Today without a run yet, and a later day.
    expect(states.get('fri')).toEqual({ state: 'upcoming' })
    expect(states.get('sat')).toEqual({ state: 'upcoming' })
    // Friday has passed, but no later day has a run either: its runs may
    // not be in yet, so it is not missed until a later run shows they are.
    const later = sessionStates(v(), runsByLocalDay([tueRun]), new Date(2027, 1, 7))
    expect(later.get('fri')).toEqual({ state: 'upcoming' })
    const satRun = activitySummaryFixture({ activity_id: 'c', start_time_utc: '2027-02-06T08:00:00Z', utc_offset_s: 3600 })
    const evidenced = sessionStates(v(), runsByLocalDay([tueRun, satRun]), new Date(2027, 1, 7))
    expect(evidenced.get('fri')).toEqual({ state: 'missed' })
    expect(evidenced.get('sat')).toEqual({ state: 'ran', runs: [satRun] })
  })

  it("files a run by its local day, so a 23:30 run does that day's session", () => {
    const states = sessionStates(v(), runsByLocalDay([friRun]), new Date(2027, 1, 6))
    expect(states.get('fri')).toEqual({ state: 'ran', runs: [friRun] })
  })

  it("lets Claude's outcome stand over the runs, whichever verdict", () => {
    const missed = { session_id: 'tue', verdict: 'missed' as const, activity_ids: [], note: '' }
    const states = sessionStates(v([missed]), runsByLocalDay([tueRun]), new Date(2027, 1, 5))
    expect(states.get('tue')).toEqual({ state: 'judged', outcome: missed })
    expect(isDone(states.get('tue'))).toBe(false)
    expect(isMissed(states.get('tue'))).toBe(true)
  })

  it('reads nothing as run or missed while the runs are not known', () => {
    const states = sessionStates(v(), null, new Date(2027, 1, 20))
    expect([...states.values()].every((s) => s.state === 'upcoming')).toBe(true)
  })

  it('counts a ran session done, and partial, moved and replaced verdicts too', () => {
    expect(isDone({ state: 'ran', runs: [tueRun] })).toBe(true)
    for (const verdict of ['done', 'partial', 'moved', 'replaced'] as const) {
      expect(isDone({ state: 'judged', outcome: { session_id: 'x', verdict, activity_ids: [], note: '' } })).toBe(true)
    }
    expect(isDone({ state: 'missed' })).toBe(false)
    expect(isDone({ state: 'upcoming' })).toBe(false)
  })

  it("counts a ran session's runs, and the runs a verdict names", () => {
    expect(countedRuns({ state: 'ran', runs: [tueRun] }, [tueRun, friRun])).toEqual([tueRun])
    const outcome = { session_id: 'x', verdict: 'moved' as const, activity_ids: ['b'], note: '' }
    expect(countedRuns({ state: 'judged', outcome }, [tueRun, friRun])).toEqual([friRun])
    expect(countedRuns({ state: 'judged', outcome: { ...outcome, verdict: 'missed' } }, [friRun])).toEqual([])
    expect(countedRuns({ state: 'missed' }, [tueRun])).toEqual([])
  })

  it('moves the next session past one done today', () => {
    const states = sessionStates(v(), runsByLocalDay([tueRun]), new Date(2027, 1, 2))
    expect(nextSession(v(), new Date(2027, 1, 2), states)?.id).toBe('thu')
    expect(nextSession(v(), new Date(2027, 1, 2))?.id).toBe('tue')
  })
})

/**
 * `countedRunsContract.json`: `tests/test_plan_snapshot.py` holds the
 * phone page's `counted_runs` to the same cases, so the app and the phone
 * compare a session with the same run.
 */
describe('a session run a day early or late', () => {
  it.each(countedContract.cases)('$name', ({ sessions, outcomes, runs, counted }) => {
    const summaries = runs.map((r) => activitySummaryFixture(r))
    const v = { ...version(sessions as unknown as Session[]), outcomes: outcomes as S['Outcome'][] }
    const states = sessionStates(v, runsByLocalDay(summaries), new Date(2027, 2, 31))
    const got = Object.fromEntries(
      sessions.map((s) => [s.id, countedRuns(states.get(s.id), summaries).map((r) => r.activity_id)]),
    )
    expect(got).toEqual(counted)
  })

  it('is done but not missed, the day after, and done early before its day', () => {
    const [first] = countedContract.cases
    const v = version(first?.sessions as unknown as Session[])
    const fri = activitySummaryFixture(first?.runs[0] ?? {})
    const states = sessionStates(v, runsByLocalDay([fri]), new Date(2027, 1, 12))
    expect(states.get('thu-tempo')).toEqual({ state: 'ran', runs: [fri] })
    expect(isMissed(states.get('thu-tempo'))).toBe(false)
    // Saturday's session, run on Friday: done early, so it is not next.
    const sat = version([session('sat-easy', '2027-02-13', { planned_duration_s: 3400 })])
    const early = sessionStates(sat, runsByLocalDay([fri]), new Date(2027, 1, 12))
    expect(early.get('sat-easy')).toEqual({ state: 'ran', runs: [fri] })
    expect(nextSession(sat, new Date(2027, 1, 12), early)).toBeNull()
  })
})

describe('nextWeek', () => {
  function week(start: string, sessions: Session[], detailed = true): S['Week'] {
    return { start_date: start, phase: 'build', focus: '', planned_distance_m: 30000, detailed, rules: [], sessions }
  }
  const v = version([], {
    weeks: [
      week('2027-02-01', [session('a', '2027-02-02')]),
      week('2027-02-08', [session('c', '2027-02-13'), session('b', '2027-02-09')]),
      week('2027-02-15', [], false),
      week('2027-02-22', [session('race', '2027-02-27', { kind: 'race' })]),
    ],
  })

  it('on a Sunday takes the week that starts the next day, its sessions in date order', () => {
    const next = nextWeek(v, new Date(2027, 1, 7))
    expect(next?.week.start_date).toBe('2027-02-08')
    expect(next?.sessions.map((e) => e.session.id)).toEqual(['b', 'c'])
    expect(next?.sessions[0]?.phase).toBe('build')
  })

  it('on a Monday takes the week after the one that has begun', () => {
    expect(nextWeek(v, new Date(2027, 1, 15))?.week.start_date).toBe('2027-02-22')
  })

  it('gives nothing for an outline week, which has no sessions to take', () => {
    expect(nextWeek(v, new Date(2027, 1, 14))).toBeNull()
  })

  it('gives nothing once the last week has begun', () => {
    expect(nextWeek(v, new Date(2027, 1, 22))).toBeNull()
  })
})

describe('sessionEntries', () => {
  it('lists every session in date order with its week phase, keeping a day in file order', () => {
    const v = version([], {
      weeks: [
        {
          start_date: '2027-02-08',
          phase: 'sharpen',
          focus: '',
          planned_distance_m: 0,
          detailed: true,
          rules: [],
          sessions: [session('w2-b', '2027-02-10'), session('w2-a', '2027-02-09'), session('w2-c', '2027-02-10')],
        },
        { start_date: '2027-02-15', phase: 'base', focus: '', planned_distance_m: 0, detailed: false, rules: [], sessions: [] },
        {
          start_date: '2027-02-01',
          phase: 'build',
          focus: '',
          planned_distance_m: 0,
          detailed: true,
          rules: [],
          sessions: [session('w1-a', '2027-02-02')],
        },
      ],
    })
    expect(sessionEntries(v).map((e) => [e.session.id, e.phase])).toEqual([
      ['w1-a', 'build'],
      ['w2-a', 'sharpen'],
      ['w2-b', 'sharpen'],
      ['w2-c', 'sharpen'],
    ])
  })

  it("carries the plan's easy speed and profile scale, so every session's profile is drawn on one scale", () => {
    const easy = session('w1-a', '2027-02-02', {
      kind: 'easy',
      steps: [{ role: 'work', repeat: 1, distance_m: 6000, speed: { low_mps: 2.9, high_mps: 3.1 } }],
    })
    const reps = session('w1-b', '2027-02-04', {
      kind: 'intervals',
      steps: [{ role: 'work', repeat: 4, distance_m: 400, speed: { low_mps: 5.0, high_mps: 5.0 } }],
    })
    const [first, second] = sessionEntries(version([easy, reps]))
    expect(first?.profile?.easyMps).toBeCloseTo(3.0)
    expect(first?.profile?.scale?.topMps).toBe(5.0)
    expect(second?.profile).toEqual(first?.profile)
  })

  it('finds one session by id, and nothing for an id the version has none for', () => {
    const v = version([session('w1-a', '2027-02-02')])
    expect(sessionEntry(v, 'w1-a')?.session.id).toBe('w1-a')
    expect(sessionEntry(v, 'w1-a')?.phase).toBe('build')
    expect(sessionEntry(v, 'w9-z')).toBeNull()
    expect(sessionEntry(v, undefined)).toBeNull()
  })
})

describe('daysToRace', () => {
  it('counts down and goes negative after the race', () => {
    expect(daysToRace('2027-03-13', new Date(2027, 1, 6))).toBe(35)
    expect(daysToRace('2027-03-13', new Date(2027, 2, 14))).toBe(-1)
  })
})

describe('expectedLine', () => {
  type History = S['PredictionHistoryPoint']
  function point(start: string, offset: number | null, bestS: number | null): History {
    return {
      activity_id: start,
      start_time_utc: start,
      utc_offset_s: offset,
      best_efforts_vdot: bestS === null ? null : 50,
      best_efforts_s: bestS,
      best_efforts_low_s: null,
      best_efforts_high_s: null,
      ordinary_runs_s: 3100,
      ordinary_runs_low_s: 3000,
      ordinary_runs_high_s: 3200,
    }
  }
  function entry(over: { estimateS?: number | null; dataThrough?: string | null; expected?: S['ExpectedPredictionPoint'][] }) {
    const plan = version([], { dataThrough: over.dataThrough })
    return {
      number: 1,
      status: 'accepted',
      plan: { ...plan, assessment: { estimate_s: over.estimateS === undefined ? 2950 : over.estimateS } },
      expected_prediction: over.expected ?? [
        { local_date: '2027-02-07', time_s: 3040 },
        { local_date: '2027-03-13', time_s: 3000 },
      ],
    } as unknown as S['PlanVersionEntry']
  }

  it('starts the expected line on the measured value at data_through', () => {
    // data_through is 23 January. The run at 23:30Z on the 23rd is on the
    // 24th at UTC+1, so the newest point on or before the 23rd is the 20th's.
    const history = [
      point('2027-01-20T08:00:00Z', 3600, 3060),
      point('2027-01-23T23:30:00Z', 3600, 3020),
    ]
    expect(expectedLine(entry({}), history)).toEqual([
      { date: '2027-01-23', valueS: 3060 },
      { date: '2027-02-07', valueS: 3040 },
      { date: '2027-03-13', valueS: 3000 },
    ])
  })

  it('reads a run just before local midnight on data_through as that day', () => {
    // 23:30 local at UTC-2 is 01:30Z on the 24th.
    const history = [point('2027-01-20T08:00:00Z', null, 3060), point('2027-01-24T01:30:00Z', -7200, 3050)]
    expect(expectedLine(entry({}), history)[0]).toEqual({ date: '2027-01-23', valueS: 3050 })
  })

  it('starts an old version without a series value at its estimate', () => {
    // Every run is after data_through, or the newest one before has no best-efforts value.
    expect(expectedLine(entry({}), [point('2027-02-01T08:00:00Z', 0, 3030)])[0]).toEqual({
      date: '2027-01-23',
      valueS: 2950,
    })
    expect(expectedLine(entry({}), [point('2027-01-20T08:00:00Z', 0, 3060), point('2027-01-22T08:00:00Z', 0, null)])[0]).toEqual({
      date: '2027-01-23',
      valueS: 2950,
    })
  })

  it('drops the weeks a revision was written after, so the line does not run back from its start', () => {
    // A revision written on Sunday 14 February: the weeks ending 7 and 14
    // February have ended and keep their expected_vdot.
    const expected = [
      { local_date: '2027-02-07', time_s: 3040 },
      { local_date: '2027-02-14', time_s: 3030 },
      { local_date: '2027-02-21', time_s: 3020 },
      { local_date: '2027-03-13', time_s: 3000 },
    ]
    const history = [point('2027-02-13T08:00:00Z', 0, 3025)]
    expect(expectedLine(entry({ dataThrough: '2027-02-14', expected }), history)).toEqual([
      { date: '2027-02-14', valueS: 3025 },
      { date: '2027-02-21', valueS: 3020 },
      { date: '2027-03-13', valueS: 3000 },
    ])
  })

  it('leaves the start out with neither a series value nor an estimate, or without data_through', () => {
    expect(expectedLine(entry({ estimateS: null }), []).map((p) => p.date)).toEqual(['2027-02-07', '2027-03-13'])
    expect(expectedLine(entry({ dataThrough: null }), []).map((p) => p.date)).toEqual(['2027-02-07', '2027-03-13'])
  })

  it('leaves the start out while the history is not known, rather than starting at the estimate', () => {
    expect(expectedLine(entry({}), null).map((p) => p.date)).toEqual(['2027-02-07', '2027-03-13'])
  })

  it('is empty for a version without expected_prediction, start and all', () => {
    expect(expectedLine(entry({ expected: [] }), [point('2027-01-20T08:00:00Z', 0, 3060)])).toEqual([])
  })
})

describe('checkpointSessions', () => {
  it('dates each checkpoint by its session, in date order, and skips one naming no session', () => {
    const v = version(
      [
        session('tt', '2027-02-04', {
          kind: 'time_trial',
          planned_distance_m: 7000,
          steps: [
            { role: 'warmup', repeat: 1, distance_m: 2000 },
            { role: 'work', repeat: 1, distance_m: 3000 },
            { role: 'cooldown', repeat: 1, distance_m: 2000 },
          ],
        }),
        session('long', '2027-02-02', { kind: 'long' }),
      ],
      {
        checkpoints: [
          { session_id: 'tt', description: '3 km time trial', target_time_s: 690 },
          { session_id: 'long', description: 'Long run at goal effort' },
          { session_id: 'gone', description: 'A session the plan no longer has', target_time_s: 100 },
        ],
      },
    )
    expect(checkpointSessions(v)).toEqual([
      {
        sessionId: 'long',
        date: '2027-02-02',
        kind: 'long',
        title: 'long',
        targetDistanceM: null,
        description: 'Long run at goal effort',
        targetS: null,
      },
      {
        sessionId: 'tt',
        date: '2027-02-04',
        kind: 'time_trial',
        title: 'tt',
        targetDistanceM: 3000,
        description: '3 km time trial',
        targetS: 690,
      },
    ])
  })
})

describe('checkpointSessions target distance', () => {
  const target = (s: Session) =>
    checkpointSessions(version([s], { checkpoints: [{ session_id: s.id, description: 'x', target_time_s: 1 }] }))[0]
      ?.targetDistanceM

  it('is the work step of a time trial, not the whole session with its warm-up and cool-down', () => {
    expect(
      target(
        session('tt', '2027-02-04', {
          kind: 'time_trial',
          planned_distance_m: 9000,
          steps: [
            { role: 'warmup', repeat: 1, distance_m: 2000 },
            { role: 'work', repeat: 1, distance_m: 5000 },
            { role: 'cooldown', repeat: 1, distance_m: 2000 },
          ],
        }),
      ),
    ).toBe(5000)
  })

  it('is the whole effort of a time trial paced in parts, and null for repeats, broken up work or none', () => {
    const run = (steps: Session['steps']) =>
      target(session('tt', '2027-02-04', { kind: 'time_trial', planned_distance_m: 9000, steps }))
    expect(run([{ role: 'work', repeat: 3, distance_m: 1000 }])).toBeNull()
    expect(
      run([
        { role: 'warmup', repeat: 1, distance_m: 2000 },
        { role: 'work', repeat: 1, distance_m: 1000 },
        { role: 'work', repeat: 1, distance_m: 2000 },
      ]),
    ).toBe(3000)
    expect(
      run([
        { role: 'work', repeat: 1, distance_m: 1000 },
        { role: 'recovery', repeat: 1, duration_s: 90 },
        { role: 'work', repeat: 1, distance_m: 2000 },
      ]),
    ).toBeNull()
    expect(run([])).toBeNull()
    expect(run([{ role: 'work', repeat: 1, duration_s: 1200 }])).toBeNull()
  })

  it('is the work step of a race with steps, and the whole race without them', () => {
    expect(
      target(
        session('race', '2027-02-04', {
          kind: 'race',
          steps: [
            { role: 'warmup', repeat: 1, distance_m: 2000 },
            { role: 'work', repeat: 1, distance_m: 5000 },
          ],
        }),
      ),
    ).toBe(5000)
    expect(target(session('race', '2027-02-04', { kind: 'race', planned_distance_m: 5000 }))).toBe(5000)
  })

  it('stays the planned distance for another kind', () => {
    expect(target(session('long', '2027-02-04', { kind: 'long', planned_distance_m: 13000 }))).toBe(13000)
  })
})

describe('timeTrialDate', () => {
  it('is the date of the first time trial a checkpoint names', () => {
    const v = version(
      [
        session('tt2', '2027-02-06', { kind: 'time_trial' }),
        session('tt1', '2027-02-04', { kind: 'time_trial' }),
        session('long', '2027-02-02', { kind: 'long' }),
      ],
      {
        checkpoints: [
          { session_id: 'long', description: 'Long run' },
          { session_id: 'tt2', description: 'Second trial' },
          { session_id: 'tt1', description: 'First trial' },
        ],
      },
    )
    expect(timeTrialDate(v, new Date(2027, 0, 24))).toBe('2027-02-04')
    // On the first trial's own day it is still the upcoming one.
    expect(timeTrialDate(v, new Date(2027, 1, 4))).toBe('2027-02-04')
  })

  it('skips a trial already run for the next one, and falls back to the latest once all have passed', () => {
    const v = version(
      [session('tt1', '2027-02-04', { kind: 'time_trial' }), session('tt2', '2027-02-06', { kind: 'time_trial' })],
      {
        checkpoints: [
          { session_id: 'tt1', description: 'First trial' },
          { session_id: 'tt2', description: 'Second trial' },
        ],
      },
    )
    expect(timeTrialDate(v, new Date(2027, 1, 5))).toBe('2027-02-06')
    expect(timeTrialDate(v, new Date(2027, 1, 12))).toBe('2027-02-06')
  })

  it('leaves out a trial on or before the data the version was written from', () => {
    const sessions = [
      session('tt1', '2027-02-04', { kind: 'time_trial' }),
      session('tt2', '2027-02-06', { kind: 'time_trial' }),
    ]
    const judged = version(sessions, {
      checkpoints: [{ session_id: 'tt1', description: 'First trial' }],
      dataThrough: '2027-02-04',
    })
    expect(timeTrialDate(judged, new Date(2027, 1, 5))).toBeNull()
    const both = version(sessions, {
      checkpoints: [
        { session_id: 'tt1', description: 'First trial' },
        { session_id: 'tt2', description: 'Second trial' },
      ],
      dataThrough: '2027-02-04',
    })
    expect(timeTrialDate(both, new Date(2027, 1, 5))).toBe('2027-02-06')
  })

  it('is null when no checkpoint names a time trial, even if the plan has one', () => {
    const v = version([session('tt', '2027-02-04', { kind: 'time_trial' })], {
      checkpoints: [],
    })
    expect(timeTrialDate(v, new Date(2027, 0, 24))).toBeNull()
  })
})

describe('raceSetsEstimate', () => {
  // The race is on Saturday 13 March; check 11 in docs/reference/plans.md gives the window.
  const week = (start: string): S['Week'] => ({
    start_date: start,
    phase: 'build',
    focus: '',
    planned_distance_m: 30000,
    detailed: true,
    rules: [],
    sessions: [],
  })

  it('holds in a revision written within two weeks of the race', () => {
    // Data through Monday 8 March: the window runs 9 to 22 March.
    expect(raceSetsEstimate(version([], { dataThrough: '2027-03-08' }))).toBe(true)
    // Data through Sunday 21 February: the window ends 7 March, before the race.
    expect(raceSetsEstimate(version([], { dataThrough: '2027-02-21' }))).toBe(false)
  })

  it('starts from the first week when the data ends before it', () => {
    expect(raceSetsEstimate(version([], { weeks: [week('2027-03-01')] }))).toBe(true)
    expect(raceSetsEstimate(version([], { weeks: [week('2027-02-01')] }))).toBe(false)
  })
})

describe('paceRange', () => {
  it('writes the faster pace first', () => {
    expect(paceRange({ low_mps: 3.8462, high_mps: 3.9216 })).toBe('4:15-4:20')
  })
})

describe('shownVersion', () => {
  const detail = (statuses: S['PlanVersionEntry']['status'][]): PlanDetail =>
    ({
      goal_id: 'g',
      status: 'active',
      versions: statuses.map((status, i) => ({ number: i + 1, status, plan: version([], { number: i + 1 }) })),
    }) as PlanDetail

  it('shows the pending version first, then the accepted one, then the newest', () => {
    expect(shownVersion(detail(['superseded', 'accepted', 'proposed']), undefined)?.number).toBe(3)
    expect(shownVersion(detail(['superseded', 'accepted', 'rejected']), undefined)?.number).toBe(2)
    expect(shownVersion(detail(['rejected', 'withdrawn']), undefined)?.number).toBe(2)
    expect(shownVersion(detail([]), undefined)).toBeNull()
  })

  it('shows a requested version, and falls back to the default for one that does not exist', () => {
    expect(shownVersion(detail(['accepted', 'proposed']), 1)?.number).toBe(1)
    expect(shownVersion(detail(['accepted', 'proposed']), 9)?.number).toBe(2)
  })
})

describe('goalChangesFirst', () => {
  it('moves a goal change to the front and keeps the rest in order', () => {
    const entry = (title: string, goal = false): S['ChangeEntry'] => ({
      title,
      reason: '',
      session_ids: [],
      goal_change: goal,
    })
    const ordered = goalChangesFirst([entry('a'), entry('b'), entry('goal', true), entry('c')])
    expect(ordered.map((c) => c.title)).toEqual(['goal', 'a', 'b', 'c'])
  })
})

describe('dataAgeDays', () => {
  it('counts whole days from the newest run to today, and is null without one', () => {
    expect(dataAgeDays('2027-02-05', new Date(2027, 1, 19))).toBe(14)
    expect(dataAgeDays('2027-02-19', new Date(2027, 1, 19))).toBe(0)
    expect(dataAgeDays(null, new Date(2027, 1, 19))).toBeNull()
  })
})

describe('archivedByAccepting', () => {
  it('names the active goal a never-accepted goal would replace', () => {
    const active = summary({ goal_id: 'old' })
    const fresh = summary({ goal_id: 'new', status: 'proposed', accepted_version: null, pending_version: 1 })
    expect(archivedByAccepting([fresh, active], 'new')).toBe('old')
  })

  it('names nothing for a revision of the active goal, or with no other goal active', () => {
    const active = summary({ goal_id: 'old', pending_version: 2 })
    const fresh = summary({ goal_id: 'new', status: 'proposed', accepted_version: null, pending_version: 1 })
    expect(archivedByAccepting([fresh, active], 'old')).toBeNull()
    expect(archivedByAccepting([fresh], 'new')).toBeNull()
  })
})

describe('planSpan', () => {
  it('runs from the first Monday to the day after the last Sunday, the API\'s exclusive end', () => {
    const weeks: S['Week'][] = [
      { start_date: '2027-02-15', phase: 'build', focus: '', planned_distance_m: 0, detailed: true, rules: [], sessions: [] },
      { start_date: '2027-02-08', phase: 'build', focus: '', planned_distance_m: 0, detailed: true, rules: [], sessions: [] },
      { start_date: '2027-03-08', phase: 'taper', focus: '', planned_distance_m: 0, detailed: false, rules: [], sessions: [] },
    ]
    expect(planSpan(version([], { weeks }))).toEqual({ from: '2027-02-08', to: '2027-03-15' })
  })

  it('is null for a plan with no weeks', () => {
    expect(planSpan(version([], { weeks: [] }))).toBeNull()
  })
})

describe('calendarWeeks', () => {
  const day = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8))) / 86_400_000

  it('lays each detailed week out Monday to Sunday with its sessions and runs, numbered in date order', () => {
    const weeks: S['Week'][] = [
      {
        start_date: '2027-02-08',
        phase: 'build',
        focus: '',
        planned_distance_m: 30000,
        detailed: true,
        rules: [],
        sessions: [session('w2-long', '2027-02-14', { kind: 'long' })],
      },
      {
        start_date: '2027-02-01',
        phase: 'build',
        focus: '',
        planned_distance_m: 28000,
        detailed: true,
        rules: [],
        sessions: [session('w1-easy', '2027-02-02'), session('w1-strides', '2027-02-02', { kind: 'strides' })],
      },
    ]
    const runs = runsByLocalDay([run('r1', '2027-02-02T07:00:00Z', 3600, 8000), run('r2', '2027-02-04T07:00:00Z', 3600, 5000)])
    const [first, second] = calendarWeeks(version([], { weeks }), runs)

    expect(first?.number).toBe(1)
    expect(first?.week.start_date).toBe('2027-02-01')
    expect(first?.days.map((d) => d.day)).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => day('2027-02-01') + i))
    expect(first?.days[1]?.sessions.map((s) => s.id)).toEqual(['w1-easy', 'w1-strides'])
    expect(first?.days[1]?.runs.map((r) => r.activity_id)).toEqual(['r1'])
    // An unplanned run on a day with no session still has its day.
    expect(first?.days[3]?.sessions).toEqual([])
    expect(first?.days[3]?.runs.map((r) => r.activity_id)).toEqual(['r2'])
    expect(second?.number).toBe(2)
    expect(second?.days[6]?.sessions.map((s) => s.id)).toEqual(['w2-long'])
  })

  it('gives an outline week no days, but keeps the runs done in it', () => {
    const weeks: S['Week'][] = [
      { start_date: '2027-02-01', phase: 'base', focus: 'Volume', planned_distance_m: 30000, detailed: false, rules: [], sessions: [] },
    ]
    const runs = runsByLocalDay([run('r1', '2027-02-07T07:00:00Z', 3600, 8000), run('r0', '2027-01-31T07:00:00Z', 3600, 5000)])
    const [outline] = calendarWeeks(version([], { weeks }), runs)
    expect(outline?.days).toEqual([])
    expect(outline?.outlineRuns.map((r) => r.activity_id)).toEqual(['r1'])
  })
})

describe('sessionTarget', () => {
  it('is the work step\'s pace range when it has a speed', () => {
    const s = session('i', '2027-02-02', {
      kind: 'intervals',
      steps: [
        { role: 'warmup', repeat: 1, duration_s: 900, speed: { low_mps: 2.5, high_mps: 2.8 } },
        { role: 'work', repeat: 6, distance_m: 800, speed: { low_mps: 3.8462, high_mps: 3.9216 } },
      ],
    })
    expect(sessionTarget(s)).toBe('4:15-4:20')
  })

  it('is the work step\'s amount when it has no speed', () => {
    const s = session('t', '2027-02-02', {
      steps: [{ role: 'work', repeat: 1, duration_s: 1200, heart_rate: { low_bpm: 160, high_bpm: 170 } }],
    })
    expect(sessionTarget(s)).toBe('20 min')
  })

  it('falls back to the session\'s planned distance, then nothing', () => {
    expect(sessionTarget(session('e', '2027-02-02', { planned_distance_m: 7000 }))).toBe('7 km')
    expect(sessionTarget(session('r', '2027-02-02', { kind: 'rest' }))).toBeNull()
  })
})

describe('latestBestEffortsS', () => {
  const point = (start: string, bestS: number | null): S['PredictionHistoryPoint'] => ({
    activity_id: start,
    start_time_utc: start,
    utc_offset_s: 0,
    best_efforts_vdot: bestS === null ? null : 50,
    best_efforts_s: bestS,
    best_efforts_low_s: null,
    best_efforts_high_s: null,
    ordinary_runs_s: 3100,
    ordinary_runs_low_s: 3000,
    ordinary_runs_high_s: 3200,
  })

  it('reads the newest point, the row /api/predictions serves, whatever it holds', () => {
    expect(latestBestEffortsS([point('2027-01-01T08:00:00Z', null), point('2027-01-05T08:00:00Z', 3050)])).toBe(3050)
    // The newest run has no best-efforts value, so neither has the table: no older value stands in.
    expect(latestBestEffortsS([point('2027-01-01T08:00:00Z', 3050), point('2027-01-05T08:00:00Z', null)])).toBeNull()
    expect(latestBestEffortsS([point('2027-01-01T08:00:00Z', null)])).toBeNull()
    expect(latestBestEffortsS([])).toBeNull()
  })
})

describe('latestBestEffortsBand', () => {
  const point = (
    start: string,
    bestS: number | null,
    band: [number, number] | null,
  ): S['PredictionHistoryPoint'] => ({
    activity_id: start,
    start_time_utc: start,
    utc_offset_s: 0,
    best_efforts_vdot: bestS === null ? null : 50,
    best_efforts_s: bestS,
    best_efforts_low_s: band?.[0] ?? null,
    best_efforts_high_s: band?.[1] ?? null,
    ordinary_runs_s: 3100,
    ordinary_runs_low_s: 3000,
    ordinary_runs_high_s: 3200,
  })

  it('reads the band on the newest point, beside latestBestEffortsS', () => {
    expect(latestBestEffortsBand([point('2027-01-01T08:00:00Z', 3000, [2900, 3200]), point('2027-01-05T08:00:00Z', 3050, [2950, 3250])])).toEqual({
      low: 2950,
      high: 3250,
    })
    // No band on a short history, and none without the prediction it surrounds.
    expect(latestBestEffortsBand([point('2027-01-05T08:00:00Z', 3050, null)])).toBeNull()
    expect(latestBestEffortsBand([point('2027-01-05T08:00:00Z', null, [2950, 3250])])).toBeNull()
    expect(latestBestEffortsBand([])).toBeNull()
  })
})

describe('measuredFrom', () => {
  it('reaches a smoothing window before the first week or data_through, whichever is earlier', () => {
    // The first week starts 1 February; data_through is 23 January.
    expect(measuredFrom(version([]))).toBe('2026-12-12')
    expect(measuredFrom(version([], { dataThrough: '2027-02-10' }))).toBe('2026-12-21')
    expect(measuredFrom(version([], { dataThrough: null }))).toBe('2026-12-21')
  })

  it('reaches back from the race for a version with no weeks', () => {
    expect(measuredFrom(version([], { weeks: [], dataThrough: null }))).toBe('2027-01-30')
  })
})
