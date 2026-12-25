import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate, calendarDayOfLocalDate } from '../../format'
import { nextSession, sessionStates } from './planMath'
import type { ActivitySummary, PlanVersion, Session } from './planMath'
import { ThisWeek } from './ThisWeek'
import { thisWeek } from './thisWeekMath'

type Week = components['schemas']['Week']

function session(date: string, over: Partial<Session> = {}): Session {
  return {
    id: date,
    date,
    kind: 'easy',
    title: `Easy ${date.slice(-2)}`,
    description: '',
    rules: [],
    steps: [{ role: 'work', repeat: 1, distance_m: 8000 }],
    ...over,
  }
}

const week = (start_date: string, sessions: Session[], over: Partial<Week> = {}): Week => ({
  start_date,
  phase: 'build',
  focus: '',
  planned_distance_m: 26000,
  detailed: true,
  rules: [],
  sessions,
  ...over,
})

/** Monday 1 February 2027 on: a week of four sessions and a rest day, then an outline. */
const VERSION = {
  weeks: [
    week('2027-02-08', [], { detailed: false }),
    week('2027-02-01', [
      session('2027-02-07', { kind: 'long', title: 'Long run' }),
      session('2027-02-01'),
      session('2027-02-02', { kind: 'rest', title: 'Rest' }),
      session('2027-02-03'),
      session('2027-02-05'),
    ]),
  ],
  outcomes: [],
} as unknown as PlanVersion

const run = (date: string, distance_m: number) =>
  ({ activity_id: date, start_time_utc: `${date}T06:30:00Z`, utc_offset_s: 3600, distance_m }) as ActivitySummary

function draw(today: Date, runs: ActivitySummary[] | null, runsNote: string | null = null, version = VERSION) {
  const byDay = runs === null ? null : new Map(runs.map((r) => [calendarDayOfDate(r.start_time_utc.slice(0, 10)), [r]]))
  const states = sessionStates(version, byDay, today)
  return render(
    <ThisWeek
      version={version}
      week={thisWeek(version, byDay, states, today)}
      nextId={nextSession(version, today, states)?.id ?? null}
      todayDay={calendarDayOfLocalDate(today)}
      runsNote={runsNote}
      onOpenSession={() => undefined}
    />,
  )
}

/** Each row's cells as text, and whether it draws a profile. */
const rows = () =>
  screen.getAllByRole('listitem').map((li) => [
    ...Array.from(within(li).getByRole('button').children)
      .slice(0, 4)
      .map((c) => c.textContent),
    li.querySelector('svg') !== null,
  ])

const THURSDAY = new Date(2027, 1, 4)

describe('ThisWeek', () => {
  it('lists the week by date with what was run, and draws a profile for each session from today on', () => {
    // Monday's session run, Wednesday's not, and a run on Thursday that no session planned.
    draw(THURSDAY, [run('2027-02-01', 8240), run('2027-02-04', 3000)])
    const card = screen.getByRole('heading', { level: 2, name: 'This week' }).closest('section') as HTMLElement
    expect(card).toHaveTextContent('1 of 4 sessions 11.2 of 32.0 km')
    expect(rows()).toEqual([
      ['Mon 1', 'Easy 01', '8.2 km run', 'Done✓', false],
      ['Wed 3', 'Easy 03', '8 km', 'Missed✗', false],
      ['Fri 5', 'Easy 05', '8 km', 'Next', true],
      ['Sun 7', 'Long run', '8 km', '', true],
    ])
    expect(within(card).getByRole('button', { name: 'Friday 5 February Easy 05 8 km Next' })).toBeInTheDocument()
  })

  it('states the plan alone while the runs are unknown, on as many rows, and says when they failed', () => {
    const { container } = draw(THURSDAY, null, 'The runs could not be loaded.')
    expect(container).toHaveTextContent('4 sessions 32.0 km')
    expect(container).not.toHaveTextContent(/Done|Missed/)
    expect(rows()).toHaveLength(4)
    expect(container).toHaveTextContent('The runs could not be loaded.')
  })

  it("draws the same profiles before the runs are in as after, today's session run included", () => {
    const friday = new Date(2027, 1, 5)
    const profiles = () => rows().map((r) => r.at(-1))
    const { unmount } = draw(friday, null)
    expect(profiles()).toEqual([false, false, true, true])
    unmount()
    draw(friday, [run('2027-02-01', 8240), run('2027-02-05', 8000)])
    expect(rows()[2]).toContain('Done✓')
    expect(profiles()).toEqual([false, false, true, true])
  })

  it('gives the duration of a cross-training step whose session states none', () => {
    const cross = session('2027-02-06', { kind: 'cross_training', title: 'Bike', steps: [{ role: 'work', repeat: 1, duration_s: 2700 }] })
    const version = { ...VERSION, weeks: [week('2027-02-01', [cross])] }
    draw(THURSDAY, [], null, version)
    expect(rows()[0]?.slice(0, 3)).toEqual(['Sat 6', 'Bike', '45 min'])
  })

  it('shows the first week of a plan not yet begun, an outline as one, and nothing once the plan is over', () => {
    const { container, unmount } = draw(new Date(2027, 0, 28), [run('2027-01-28', 5000)])
    expect(screen.getByRole('heading', { level: 2, name: 'The first week' })).toBeInTheDocument()
    expect(container).toHaveTextContent('4 sessions 32.0 km')
    unmount()
    const outline = draw(new Date(2027, 1, 9), [])
    expect(outline.container).toHaveTextContent('0.0 of 26.0 km')
    expect(outline.container).toHaveTextContent('Its sessions are not written yet')
    outline.unmount()
    expect(draw(new Date(2027, 1, 15), []).container).toBeEmptyDOMElement()
  })
})
