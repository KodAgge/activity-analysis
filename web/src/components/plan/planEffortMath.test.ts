import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate, calendarDayOfLocalDate } from '../../format'
import { activitySummaryFixture } from '../../testFixtures'
import { lastRevision, plannedEffort, runsToRate } from './planEffortMath'
import type { Revision } from './planEffortMath'

type S = components['schemas']

const day = calendarDayOfDate

function session(id: string, date: string, over: Partial<S['Session']> = {}): S['Session'] {
  return { id, date, kind: 'easy', title: id, description: '', rules: [], steps: [], ...over }
}

function plan(sessions: S['Session'][], provenance: Partial<S['Provenance']> = {}): S['PlanVersion'] {
  return {
    goal: { distance_m: 5000, target_time_s: 1200, race_date: '2027-02-21' },
    weeks: [{ start_date: '2027-01-25', phase: 'build', focus: '', detailed: true, sessions }],
    changes: [],
    outcomes: [],
    checkpoints: [],
    provenance: {
      number: 1,
      revises: null,
      created_at: '2027-01-24T12:00:00Z',
      data_through: '2027-01-23',
      snapshot: [],
      ...provenance,
    },
  } as unknown as S['PlanVersion']
}

function detail(versions: { number: number; status: S['PlanVersionEntry']['status']; plan: S['PlanVersion'] }[]): S['PlanDetail'] {
  return {
    goal_id: '5k-2027-02-21',
    status: 'active',
    versions: versions.map((v) => ({ ...v, expected_prediction: [], expected_race_time: { points: [], missing: 'no_estimate' } })),
  }
}

/** A run starting at `time` UTC on `date`, an hour behind the athlete's wall clock. */
function run(id: string, date: string, time = '07:00:00') {
  return activitySummaryFixture({ activity_id: id, start_time_utc: `${date}T${time}Z`, utc_offset_s: 3600 })
}

describe('lastRevision', () => {
  it("is the newest version's data_through, whatever its status", () => {
    const d = detail([
      { number: 1, status: 'superseded', plan: plan([], { number: 1, data_through: '2027-01-10' }) },
      {
        number: 3,
        status: 'rejected',
        plan: plan([], { number: 3, data_through: '2027-01-30', created_at: '2027-01-31T09:00:00Z' }),
      },
      { number: 2, status: 'accepted', plan: plan([], { number: 2, data_through: '2027-01-20' }) },
    ])
    expect(lastRevision(d)).toEqual({ day: day('2027-01-30') })
  })

  it('is the local day the version was written on when its context held no run', () => {
    const d = detail([{ number: 1, status: 'proposed', plan: plan([], { data_through: null }) }])
    expect(lastRevision(d)?.day).toBe(calendarDayOfLocalDate(new Date('2027-01-24T12:00:00Z')))
  })

  it('is null for a goal with no versions', () => {
    expect(lastRevision(detail([]))).toBeNull()
  })
})

/** A revision that read runs up to `through`. */
function revisedOn(through: string): Revision {
  return { day: day(through) }
}

function effort(id: string): S['RunEffort'] {
  return { activity_id: id, rpe: 5, note: null, recorded_at: '2027-01-28T18:00:00Z' }
}

const NONE = new Map<string, S['RunEffort']>()

describe('runsToRate', () => {
  const version = plan([
    session('tue', '2027-01-26', {
      kind: 'intervals',
      title: '5 × 1000 m',
      steps: [
        { role: 'warmup', repeat: 1, distance_m: 2000, note: '3/10' },
        { role: 'work', repeat: 5, distance_m: 1000, note: 'Hard: 8-9/10' },
      ],
    }),
    session('tue-strides', '2027-01-26', { title: 'Strides' }),
    session('sat', '2027-01-30', { kind: 'long', title: '14 km easy' }),
  ])

  it('lists the runs after the revision through today, oldest first, each with its day and session', () => {
    // `before` is the revision's own day, rated at its check-in.
    const rated = new Map([['before', effort('before')]])
    const runs = [
      run('sat', '2027-01-30'),
      run('before', '2027-01-23'),
      run('tue-late', '2027-01-26', '19:00:00'),
      run('tue', '2027-01-26', '06:00:00'),
      run('wed', '2027-01-27'),
      run('tomorrow', '2027-01-31'),
    ]
    const rows = runsToRate(runs, version, rated, revisedOn('2027-01-23'), day('2027-01-30'))
    expect(rows.map((r) => r.run.activity_id)).toEqual(['tue', 'tue-late', 'wed', 'sat'])
    expect(rows.map((r) => r.session?.id ?? null)).toEqual(['tue', 'tue', null, 'sat'])
    expect(rows.map((r) => r.planned)).toEqual(['8-9/10', '8-9/10', null, null])
    expect(rows[0]?.day).toBe(day('2027-01-26'))
  })

  it("files a run by the athlete's local day, not the UTC one", () => {
    // 23:30 UTC on the 25th is 00:30 on the 26th an hour ahead of UTC.
    const late = run('late', '2027-01-25', '23:30:00')
    const rows = runsToRate([late], version, NONE, revisedOn('2027-01-25'), day('2027-01-30'))
    expect(rows.map((r) => [r.day, r.session?.id])).toEqual([[day('2027-01-26'), 'tue']])
  })

  it('also lists each earlier run of the last 28 days still without an effort', () => {
    // Revised 22 January, today 9 February: the window reaches back to 13
    // January, 28 days with today.
    const runs = [
      run('too-old', '2027-01-12'),
      run('oldest', '2027-01-13'),
      run('skipped', '2027-01-20'),
      run('rated-at-check-in', '2027-01-21'),
      run('after', '2027-01-25'),
    ]
    const efforts = new Map([['rated-at-check-in', effort('rated-at-check-in')]])
    const rows = runsToRate(runs, version, efforts, revisedOn('2027-01-22'), day('2027-02-09'))
    expect(rows.map((r) => r.run.activity_id)).toEqual(['oldest', 'skipped', 'after'])
  })

  it('drops a run once it has an effort, one since the revision as much as an earlier one', () => {
    const runs = [run('earlier', '2027-01-20'), run('wed', '2027-01-27'), run('sat', '2027-01-30')]
    const rated = new Map([
      ['earlier', effort('earlier')],
      ['wed', effort('wed')],
    ])
    const rows = runsToRate(runs, version, rated, revisedOn('2027-01-23'), day('2027-01-30'))
    expect(rows.map((r) => r.run.activity_id)).toEqual(['sat'])
  })

  it('is empty once the last run still without an effort is rated, and lists it again when its effort is removed', () => {
    const runs = [run('wed', '2027-01-27')]
    const args = [version, revisedOn('2027-01-23'), day('2027-01-30')] as const
    expect(runsToRate(runs, args[0], new Map([['wed', effort('wed')]]), args[1], args[2])).toEqual([])
    expect(runsToRate(runs, args[0], NONE, args[1], args[2]).map((r) => r.run.activity_id)).toEqual(['wed'])
  })

  it('lists the unrated runs of the last 28 days on the day of a revision, when none has come since', () => {
    const rows = runsToRate(
      [run('skipped', '2027-01-20'), run('today', '2027-01-23')],
      version,
      NONE,
      revisedOn('2027-01-23'),
      day('2027-01-23'),
    )
    expect(rows.map((r) => r.run.activity_id)).toEqual(['skipped', 'today'])
  })
})

describe('plannedEffort', () => {
  it("reads the first work step's effort before a warm-up's", () => {
    const s = session('q', '2027-01-26', {
      steps: [
        { role: 'warmup', repeat: 1, distance_m: 2000, note: 'Easy, 3/10' },
        { role: 'work', repeat: 6, distance_m: 800, note: '7-8/10' },
      ],
    })
    expect(plannedEffort(s)).toBe('7-8/10')
  })

  it('falls back to any step, then to the description', () => {
    expect(
      plannedEffort(session('e', '2027-01-26', { steps: [{ role: 'warmup', repeat: 1, distance_m: 1, note: '2 / 10' }] })),
    ).toBe('2/10')
    expect(plannedEffort(session('e', '2027-01-26', { description: 'Relaxed, about 3-4/10 throughout.' }))).toBe('3-4/10')
    expect(plannedEffort(session('e', '2027-01-26', { description: 'Hard at 9 – 10 / 10.' }))).toBe('9-10/10')
  })

  it('is null when nothing states an effort out of ten', () => {
    expect(plannedEffort(session('e', '2027-01-26', { description: 'Conversational, 6 x 100 m strides.' }))).toBeNull()
    expect(plannedEffort(session('e', '2027-01-26', { description: 'Score 0/10 or 11/10.' }))).toBeNull()
  })
})
