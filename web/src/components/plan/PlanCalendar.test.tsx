import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { components } from '../../api/schema'
import { PlanCalendar } from './PlanCalendar'
import { runsByLocalDay } from './planMath'
import { activitySummaryFixture } from '../../testFixtures'

type S = components['schemas']
type Session = S['Session']
type PlanVersion = S['PlanVersion']
type ActivitySummary = S['ActivitySummary']

/*
 * Four synthetic Monday weeks from 16 November: weeks 1 to 3 detailed,
 * week 4 an outline. Week 1 holds a Tuesday interval session, a Wednesday
 * rest day and a Sunday long run.
 */
function session(id: string, date: string, over: Partial<Session> = {}): Session {
  return { id, date, kind: 'easy', title: 'Easy', description: '', rules: [], steps: [], ...over }
}

const INTERVALS = session('w1-int', '2026-11-17', {
  kind: 'intervals',
  title: '6 × 800 m',
  steps: [
    { role: 'warmup', repeat: 1, duration_s: 900 },
    { role: 'work', repeat: 6, distance_m: 800, speed: { low_mps: 3.8462, high_mps: 3.9216 } },
  ],
})

/**
 * A detailed week goes as far as its sessions: week 1 is the intervals,
 * 7.23 km of a 900 s warm-up at 2.7 m/s and 6 × 800 m, and a 12 km long run.
 */
function version(outcomes: S['Outcome'][] = []): PlanVersion {
  return {
    goal: { distance_m: 10000, target_time_s: 3000, race_date: '2026-12-20' },
    weeks: [
      {
        start_date: '2026-11-16',
        phase: 'build',
        focus: 'Volume',
        detailed: true,
        sessions: [
          INTERVALS,
          session('w1-rest', '2026-11-18', { kind: 'rest', title: 'Rest' }),
          session('w1-long', '2026-11-22', { kind: 'long', title: 'Long run', planned_distance_m: 12000 }),
        ],
      },
      {
        start_date: '2026-11-23',
        phase: 'build',
        focus: 'Volume',
        detailed: true,
        sessions: [session('w2-easy', '2026-11-24', { planned_distance_m: 7000 })],
      },
      {
        start_date: '2026-11-30',
        phase: 'specific',
        focus: 'Race pace',
        detailed: true,
        sessions: [session('w3-easy', '2026-12-01')],
      },
      {
        start_date: '2026-12-07',
        phase: 'sharpen',
        focus: 'Speed and a time trial',
        planned_distance_m: 30000,
        detailed: false,
        sessions: [],
      },
    ],
    outcomes,
  } as unknown as PlanVersion
}

/** `count` Monday weeks from 16 November, each with an easy run on its Tuesday but for the last `outline`, not written out. */
function longVersion(count: number, outline = 0): PlanVersion {
  const day = (n: number) => new Date(Date.UTC(2026, 10, 16 + n)).toISOString().slice(0, 10)
  const weeks = Array.from({ length: count }, (_, i) => ({
    start_date: day(7 * i),
    phase: 'build',
    focus: 'Volume',
    detailed: i < count - outline,
    sessions: i < count - outline ? [session(`w${String(i + 1)}`, day(7 * i + 1))] : [],
  }))
  return { ...version(), weeks } as unknown as PlanVersion
}

function run(id: string, start: string, distance: number): ActivitySummary {
  return activitySummaryFixture({ activity_id: id, start_time_utc: start, utc_offset_s: 3600, distance_m: distance })
}

/**
 * An activity of another sport: a ride, the gym or tennis, with no moving
 * time of its own, 21 km and 132 bpm unless `over` says otherwise.
 */
function other(id: string, start: string, sport: string, timerS: number, over: Partial<ActivitySummary> = {}): ActivitySummary {
  return activitySummaryFixture({
    activity_id: id,
    start_time_utc: start,
    utc_offset_s: 3600,
    sport,
    recorded_sport: sport,
    sub_sport: 'generic',
    distance_m: 21000,
    avg_hr_bpm: 132,
    timer_time_s: timerS,
    elapsed_time_s: timerS + 60,
    moving_time_s: null,
    ...over,
  })
}

/** Renders the calendar inside a router, since every run is a `Link`. */
function renderCalendar(props: {
  version: PlanVersion
  runs?: ActivitySummary[]
  others?: ActivitySummary[]
  changed?: Set<string>
  today?: Date
  runsLoading?: boolean
  runsError?: string | null
  openWeek?: string
  openSession?: string
  onToggleWeek?: (startDate: string, open: boolean) => void
  onOpenSession?: (id: string) => void
}) {
  const rootRoute = createRootRoute({
    component: () => (
      <PlanCalendar
        version={props.version}
        runsByDay={runsByLocalDay(props.runs ?? [])}
        othersByDay={runsByLocalDay(props.others ?? [])}
        changed={props.changed ?? new Set()}
        today={props.today ?? new Date(2026, 10, 27)}
        runsLoading={props.runsLoading}
        runsError={props.runsError}
        openWeek={props.openWeek}
        openSession={props.openSession}
        onToggleWeek={props.onToggleWeek}
        onOpenSession={props.onOpenSession ?? (() => {})}
      />
    ),
  })
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/'] }) })
  return render(<RouterProvider router={router} />)
}

/** A day, by its ISO date: a folded week's too, whose days are in the document and hidden. */
async function findDay(iso: string): Promise<HTMLElement> {
  await screen.findByRole('list', { name: 'Key' })
  const day = document.querySelector<HTMLElement>(`time[datetime="${iso}"]`)?.closest('li')
  if (day === null || day === undefined) throw new Error(`no day ${iso}`)
  return day
}

/** A session's block, by its id. */
async function findBlock(id: string): Promise<HTMLElement> {
  await screen.findByRole('list', { name: 'Key' })
  const block = document.querySelector<HTMLElement>(`[data-session-id="${id}"]`)
  if (block === null) throw new Error(`no block ${id}`)
  return block
}

/** A week by its number, open or folded. */
async function findWeek(number: number): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 3, name: new RegExp(`^Week ${String(number)} `) })
  const week = heading.closest<HTMLElement>('[data-week]')
  if (week === null) throw new Error('the heading is in no week')
  return week
}

/** Whether each week can be folded and stands open: null for one with no fold. */
function folds(): (string | null)[] {
  return screen
    .getAllByRole('heading', { level: 3 })
    .map((h) => h.querySelector('button')?.getAttribute('aria-expanded') ?? null)
}

describe('PlanCalendar', () => {
  it('opens this week and the next, and folds every other to a row of its sessions or its focus', async () => {
    renderCalendar({ version: version(), today: new Date(2026, 10, 24) })

    const week1 = await findWeek(1)
    // The outline week has no session, run or rule to open.
    expect(folds()).toEqual(['false', null, null, null])
    // The rest day is no session to run.
    expect(within(week1).getAllByRole('listitem').map((i) => i.textContent)).toEqual(['6 × 800 m', 'Long run'])
    expect(week1).toHaveTextContent('Week 1 Build 16-22 Nov')
    expect(within(await findWeek(2)).getByRole('button', { name: /^Tuesday 24 November/ })).toBeInTheDocument()
    const week4 = await findWeek(4)
    expect(week4).toHaveTextContent('Week 4 Sharpen 7-13 Dec')
    expect(week4).toHaveTextContent('Speed and a time trial')
    expect(week4).toHaveTextContent('30.0 km')
  })

  it.each([
    ['its first two before it begins', new Date(2026, 9, 1), [null, null, 'false', null]],
    ['none once it is over, the weeks before the final one behind one row', new Date(2027, 0, 20), ['false', null]],
  ])('opens %s', async (_, today, expected) => {
    renderCalendar({ version: version(), today })
    await screen.findByRole('list', { name: 'Key' })
    expect(folds()).toEqual(expected)
  })

  it.each([
    ['before the plan', 10, new Date(2026, 9, 1), ['Week 1', 'Week 2', 'Weeks 3 to 9', 'Week 10']],
    ['in its middle', 10, new Date(2026, 11, 16), ['Weeks 1 to 4', 'Week 5', 'Week 6', 'Weeks 7 to 9', 'Week 10']],
    ['with one week on either side', 5, new Date(2026, 10, 24), ['Week 1', 'Week 2', 'Week 3', 'Week 4', 'Week 5']],
    ['with the final week next', 5, new Date(2026, 11, 8), ['Weeks 1 to 3', 'Week 4', 'Week 5']],
    ['in the final week', 5, new Date(2026, 11, 15), ['Weeks 1 to 4', 'Week 5']],
    ['once it is over', 5, new Date(2027, 5, 1), ['Weeks 1 to 4', 'Week 5']],
    ['of one week', 1, new Date(2026, 10, 17), ['Week 1']],
    ['of two weeks, over', 2, new Date(2027, 5, 1), ['Week 1', 'Week 2']],
  ])('keeps this week, the next and the final one in sight, %s', async (_, count, today, expected) => {
    renderCalendar({ version: longVersion(count), today })
    await screen.findByRole('list', { name: 'Key' })
    const names = screen.getAllByRole('heading', { level: 3 }).map((h) => /^Weeks? \d+( to \d+)?/.exec(h.textContent)?.[0])
    expect(names).toEqual(expected)
  })

  it('shows the rows of the weeks behind a row, with the note above the first not written out', async () => {
    renderCalendar({ version: longVersion(10, 5), today: new Date(2026, 10, 17) })
    const row = await screen.findByRole('button', { name: 'Weeks 3 to 9 30 Nov - 17 Jan' })
    const note = screen.getByText(/^Sessions are written out/)
    expect(note).not.toBeVisible()
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(note).toBeVisible()
    expect(note.closest('li')).toContainElement(await findWeek(6))
    // Weeks 1 and 2 are open, week 3 opens on its own, and the final week stays a row.
    expect(folds()).toEqual([null, null, 'true', 'false', 'false', 'false', null, null, null, null, null])
  })

  it('opens the weeks behind a row for a week or a session the URL names', async () => {
    const props = { version: longVersion(10), today: new Date(2026, 10, 17) }
    const { unmount } = renderCalendar({ ...props, openSession: 'w4' })
    await findWeek(4)
    expect(folds()).toEqual([null, null, 'true', 'false', 'true', 'false', 'false', 'false', 'false', 'false', 'false'])
    unmount()

    renderCalendar({ ...props, openWeek: '2026-12-07' })
    const row = await screen.findByRole('button', { name: /^Weeks 3 to 9/ })
    expect(await findBlock('w4')).toBeVisible()
    fireEvent.click(row)
    expect(await findBlock('w4')).not.toBeVisible()
  })

  it('opens and folds a week from its row, and says which', async () => {
    const onToggleWeek = vi.fn()
    renderCalendar({ version: version(), onToggleWeek })

    const row = await screen.findByRole('button', { name: /^Week 1 / })
    expect(screen.queryByRole('button', { name: /^Tuesday 17 November/ })).toBeNull()
    fireEvent.click(row)
    expect(screen.getByRole('button', { name: /^Tuesday 17 November/ })).toBeInTheDocument()
    // The blocks say what the row did, so the row's titles go.
    expect(within(await findWeek(1)).getAllByText('Long run').filter((e) => e.closest('[hidden]') === null)).toHaveLength(1)
    fireEvent.click(row)
    expect(screen.queryByRole('button', { name: /^Tuesday 17 November/ })).toBeNull()
    expect(onToggleWeek.mock.calls).toEqual([
      ['2026-11-16', true],
      ['2026-11-16', false],
    ])
  })

  it('opens the week the URL names, and the week of the session it names', async () => {
    for (const named of [{ openWeek: '2026-11-16' }, { openSession: 'w1-long' }]) {
      const { unmount } = renderCalendar({ version: version(), ...named })
      await findWeek(1)
      expect(folds()).toEqual(['true', null, null, null])
      unmount()
    }
  })

  it('says on a folded row which session was missed, moved, cut short, run on another day or changed', async () => {
    const said = async (props: Parameters<typeof renderCalendar>[0]) => {
      const { unmount } = renderCalendar({ today: new Date(2026, 11, 10), ...props })
      // Weeks 1 to 3 are behind one row, which counts what they hold while it is closed.
      const group = await screen.findByRole('button', { name: /^Weeks 1 to 3 / })
      const row = group.closest('h3')?.parentElement
      const closed = row?.textContent.replace(group.textContent, '')
      fireEvent.click(group)
      expect(row?.textContent).toBe(group.textContent)
      const items = [1, 2, 3].map(async (n) => within(await findWeek(n)).getAllByRole('listitem').map((i) => i.textContent))
      const texts = (await Promise.all(items)).flat()
      unmount()
      return [closed, ...texts]
    }
    const outcome = (session_id: string, verdict: S['Outcome']['verdict']) => ({ session_id, verdict, activity_ids: [], note: '' })
    expect(
      await said({
        version: version([outcome('w1-int', 'done'), outcome('w1-long', 'missed'), outcome('w2-easy', 'moved'), outcome('w3-easy', 'partial')]),
      }),
    ).toEqual(['1 missed', '6 × 800 m', 'Long run missed', 'Easy moved', 'Easy partial'])
    // Before Claude judges them: the long run a day late, and no other session run.
    expect(
      await said({
        version: version(),
        runs: [run('monday', '2026-11-23T07:00:00Z', 12400), run('later', '2026-12-09T07:00:00Z', 5000)],
        changed: new Set(['w3-easy']),
      }),
    ).toEqual(['3 missed1 changed in this proposal', '6 × 800 m missed', 'Long run run on 23 Nov', 'Easy missed', 'Easy missed, changed in this proposal'])
    // A rest day has a place on the row only when it says something.
    expect(await said({ version: version([outcome('w1-rest', 'replaced')]) })).toContain('Rest replaced')
    expect(await said({ version: version(), changed: new Set(['w1-rest']) })).toContain('Rest changed in this proposal')
    // Nothing out of the ordinary.
    expect((await said({ version: version() }))[0]).toBe('')
  })

  it('draws a mini workout profile in every running session, in a folded week too', async () => {
    renderCalendar({ version: version() })
    await findWeek(1)
    const blocks = Array.from(document.querySelectorAll<HTMLElement>('[data-session-id]'))
    // Intervals, the long run and the week 2 easy run have something to
    // draw; the rest day and the easy run with no distance do not.
    expect(
      blocks.map((b) => [b.dataset.sessionId, b.querySelector('svg[aria-hidden="true"] [data-mark="segment"]') !== null]),
    ).toEqual([
      ['w1-int', true],
      ['w1-rest', false],
      ['w1-long', true],
      ['w2-easy', true],
      ['w3-easy', false],
    ])
  })

  it('fills a session done by a run on its day before Claude judges it, with the run where its target stood', async () => {
    renderCalendar({
      version: version(),
      runs: [{ ...run('run-1', '2026-11-17T17:46:00Z', 12291.85), moving_time_s: 1800, session_time_s: 2520 }],
      today: new Date(2026, 10, 17),
    })
    const block = await screen.findByRole('button', { name: /^Tuesday 17 November, Intervals: 6 × 800 m Done/ })
    expect(block.className).toMatch(/done/)
    expect(block).toHaveTextContent('Run 12.3 km · 42:00')
    // The work step's 3.8462 to 3.9216 m/s, as paces.
    expect(block).not.toHaveTextContent('4:15-4:20')
    // The tick says it, the word is a screen reader's.
    expect(within(block).getByText('✓')).toHaveAttribute('aria-hidden', 'true')
    expect(within(block).getByText('Done').className).toMatch(/hidden/)
    // The run is inside the block, so no chip links to it beside it.
    expect(screen.queryByRole('link', { name: /12\.3 km/ })).toBeNull()
    // The next session to run is the long run, and no other.
    expect(screen.getAllByText('Next')).toHaveLength(1)
    expect(await findBlock('w1-long')).toHaveTextContent('Next')
  })

  it('fills a session run the day after with that run inside it, naming its day, and draws it on no other day', async () => {
    // Sunday's 12 km long run, run on the Monday, which has no session.
    renderCalendar({
      version: version(),
      runs: [run('monday', '2026-11-23T07:00:00Z', 12400)],
      today: new Date(2026, 10, 24),
    })
    const block = await findBlock('w1-long')
    expect(block.className).toMatch(/done/)
    expect(block).not.toHaveTextContent('Missed')
    expect(block).toHaveTextContent('Run 23 Nov 12.4 km')
    expect(screen.queryByRole('link', { name: /12\.4 km/ })).toBeNull()
    // The Monday reads as a day with nothing on it, which is not listed.
    expect(document.querySelector('time[datetime="2026-11-23"]')).toBeNull()
  })

  it('marks a past running session with no run and no verdict missed, and no rest day or later session', async () => {
    // A run on the Monday after shows the days before it are in.
    renderCalendar({ version: version(), runs: [run('late', '2026-11-23T07:00:00Z', 5000)], today: new Date(2026, 10, 25) })

    const missed = await findBlock('w1-int')
    expect(missed.className).toMatch(/missed/)
    expect(missed).toHaveTextContent('Missed')
    // Its target stays, since no run takes its place.
    expect(missed).toHaveTextContent('7.2 km · 4:15-4:20')
    expect(await findBlock('w1-long')).toHaveTextContent('Missed')
    expect(await findBlock('w1-rest')).not.toHaveTextContent('Missed')
    expect(await findBlock('w3-easy')).not.toHaveTextContent('Missed')
  })

  it('reads a past session as missed only once a later day has a run', async () => {
    renderCalendar({ version: version(), runs: [], today: new Date(2026, 10, 25) })
    expect(await findBlock('w1-int')).not.toHaveTextContent('Missed')
  })

  it.each([
    ['load', { runsLoading: true }],
    ['have failed', { runsError: 'HTTP 500' }],
  ])('reads nothing as run or missed while the runs %s, and says so', async (_, state) => {
    renderCalendar({ version: version(), today: new Date(2026, 10, 25), ...state })
    const block = await findBlock('w1-int')
    expect(block.className).not.toMatch(/missed|done/)
    expect(block).not.toHaveTextContent('Missed')
    const week1 = await findWeek(1)
    expect(week1).toHaveTextContent('Distance 19.2 km')
    expect(week1).not.toHaveTextContent('/19.2 km')
    if ('runsLoading' in state) expect(screen.getByRole('status')).toHaveTextContent('Loading the runs')
    else expect(screen.getByRole('alert')).toHaveTextContent('Could not load the runs: HTTP 500')
  })

  it('draws another sport as a small card with its name and figures, which does no session', async () => {
    renderCalendar({
      version: version(),
      // A later run, without which no past session reads as missed.
      runs: [run('later', '2026-11-24T06:30:00Z', 7000)],
      others: [
        other('ride', '2026-11-22T08:00:00Z', 'cycling', 3600),
        other('gym', '2026-11-19T17:00:00Z', 'training', 2700, { sub_sport: 'strength_training', distance_m: 0 }),
        other('trainer', '2026-11-20T17:00:00Z', 'cycling', 2700, { sub_sport: 'indoor_cycling', distance_m: 0 }),
      ],
      today: new Date(2026, 10, 27),
      openWeek: '2026-11-16',
    })

    // Cardio: its distance and average heart rate.
    const sunday = await findDay('2026-11-22')
    const ride = within(sunday).getByRole('link', { name: 'Cycling 21.0 km · 132 bpm' })
    expect(ride).toHaveAttribute('href', '/activities/ride')
    // The ride on the long run's day does not do it.
    expect(sunday).toHaveTextContent('Missed')
    // An indoor ride records no distance, so it states its time.
    expect(within(await findDay('2026-11-20')).getByRole('link')).toHaveTextContent('Indoor cycling 45:00 · 132 bpm')
    // The gym: its time and heart rate, as the store keeps no sets or weight.
    expect(within(await findDay('2026-11-19')).getByRole('link')).toHaveTextContent('Strength training 45:00 · 132 bpm')
    // The two kinds take two colours, and the key names both.
    expect(ride.className).not.toBe(within(await findDay('2026-11-19')).getByRole('link').className)
    const key = screen.getByRole('list', { name: 'Key' })
    expect(key).toHaveTextContent('Other sport')
    expect(key).toHaveTextContent('Gym')
  })

  it('gives every verdict its own mark and word', async () => {
    const sessions = ['w1-int', 'w1-long', 'w2-easy', 'w3-easy', 'w1-rest']
    const verdicts = ['done', 'partial', 'missed', 'moved', 'replaced'] as const
    renderCalendar({
      version: version(sessions.map((id, i) => ({ session_id: id, verdict: verdicts[i] ?? 'done', activity_ids: [], note: '' }))),
      today: new Date(2026, 11, 5),
    })

    expect(await findDay('2026-11-17')).toHaveTextContent('Done')
    expect(await findDay('2026-11-22')).toHaveTextContent('Partial')
    expect(await findDay('2026-11-24')).toHaveTextContent('Missed')
    expect(await findDay('2026-12-01')).toHaveTextContent('Moved')
    expect(await findDay('2026-11-18')).toHaveTextContent('Replaced')
    const glyphs = ['✓', '½', '✗', '→', '⇄']
    for (const glyph of glyphs) {
      // The glyph in its block, and once more in the key, but for missed, which the key draws dashed.
      const drawn = screen.getAllByText(glyph)
      expect(drawn).toHaveLength(glyph === '✗' ? 1 : 2)
      for (const g of drawn) expect(g).toHaveAttribute('aria-hidden', 'true')
    }
  })

  it('keys only what the calendar draws', async () => {
    // A session the proposal removes is drawn nowhere, so it adds no entry.
    const { unmount } = renderCalendar({ version: version(), today: new Date(2026, 9, 1), changed: new Set(['removed']) })
    const words = async () =>
      within(await screen.findByRole('list', { name: 'Key' })).getAllByRole('listitem').map((i) => i.textContent)
    expect(await words()).toEqual(['Intervals', 'Long run', 'Easy or strides', 'Paces per kilometre'])
    unmount()

    const plain = version([{ session_id: 'w1-long', verdict: 'missed', activity_ids: [], note: '' }])
    plain.weeks = plain.weeks.slice(0, 1).map((w) => ({ ...w, sessions: w.sessions.filter((s) => s.id === 'w1-long') }))
    renderCalendar({ version: plain, changed: new Set(['w1-long']) })
    expect(await words()).toEqual(['Long run', 'Missed', 'Changed in this proposal'])
  })

  it("lists a day with only another sport, and opens an outline week for what was done in it", async () => {
    renderCalendar({
      version: version(),
      others: [other('tennis', '2026-11-20T17:00:00Z', 'tennis', 5400), other('later', '2026-12-08T17:00:00Z', 'cycling', 2700)],
    })
    expect(within(await findDay('2026-11-20')).getByText('Tennis')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Week 4 / }))
    expect(within(await findWeek(4)).getByRole('link')).toHaveAttribute('href', '/activities/later')
  })

  it('shows a run no session counts as a chip on its day, each of two', async () => {
    renderCalendar({
      version: version(),
      openWeek: '2026-11-16',
      runs: [
        run('rest', '2026-11-18T16:00:00Z', 5000),
        run('am', '2026-11-19T06:00:00Z', 5000),
        run('pm', '2026-11-19T17:00:00Z', 3000),
      ],
    })
    const links = (day: HTMLElement) => within(day).getAllByRole('link').map((a) => a.getAttribute('href'))
    const wednesday = await findDay('2026-11-18')
    expect(wednesday).toHaveTextContent('Rest')
    expect(wednesday).toHaveTextContent('5.0 km')
    expect(links(wednesday)).toEqual(['/activities/rest'])
    expect(links(await findDay('2026-11-19'))).toEqual(['/activities/am', '/activities/pm'])
  })

  it('a session the proposal changes is marked as changed', async () => {
    renderCalendar({ version: version(), changed: new Set(['w2-easy']) })
    expect(await findBlock('w2-easy')).toHaveAccessibleName(/Changed in this proposal$/)
    expect(await findBlock('w3-easy')).not.toHaveTextContent('Changed in this proposal')
  })

  it('says once, above the first outlined week, when sessions are written out', async () => {
    const two = version()
    const outline = two.weeks[3]
    if (outline === undefined) throw new Error('the fixture has no outline week')
    renderCalendar({ version: { ...two, weeks: [...two.weeks, { ...outline, start_date: '2026-12-14' }] } })

    const note = await screen.findByText('Sessions are written out when the week comes within three weeks.')
    const [first] = screen.getAllByText('Speed and a time trial')
    if (first === undefined) throw new Error('no outline week is drawn')
    expect(screen.getAllByText('Speed and a time trial')).toHaveLength(2)
    expect(note.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // After the last detailed week, not at the top of the calendar.
    const last = screen.getByRole('button', { name: /1 December/ })
    expect(last.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('marks today in words and on its day alone, and lists no empty day for it', async () => {
    const { unmount } = renderCalendar({ version: version(), today: new Date(2026, 10, 17) })
    const today = await findDay('2026-11-17')
    expect(today).toHaveAttribute('aria-current', 'date')
    expect(today).toHaveTextContent(/^Today/)
    expect(today.querySelector('time')).toHaveTextContent('Tuesday 17 November')
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
    unmount()

    renderCalendar({ version: version(), today: new Date(2026, 10, 27) })
    await findWeek(2)
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(0)
  })

  it('a week states its distance, run against planned once it has begun', async () => {
    renderCalendar({
      version: version(),
      runs: [run('run-1', '2026-11-17T06:30:00Z', 8400)],
      today: new Date(2026, 10, 27),
    })
    expect(await findWeek(1)).toHaveTextContent('Distance 8.4 of 19.2 km')
    expect(await findWeek(2)).toHaveTextContent('Distance 0.0 of 7.0 km')
    // A week not begun states the plan's distance alone, and its dates across a month's end.
    const week3 = await findWeek(3)
    expect(week3).toHaveTextContent('30 Nov - 6 Dec')
    expect(week3).toHaveTextContent('Distance 0.0 km')
  })

  it('a session states its planned distance, and the pace of its first paced work step beside it', async () => {
    const v = version()
    const week3 = v.weeks[2]
    if (week3 === undefined) throw new Error('no week 3')
    week3.sessions = [
      session('w3-tempo', '2026-12-01', {
        kind: 'tempo',
        title: 'Long run with 3 km steady',
        planned_distance_m: 17000,
        steps: [
          { role: 'work', repeat: 1, distance_m: 14000 },
          { role: 'work', repeat: 1, distance_m: 3000, speed: { low_mps: 3.125, high_mps: 3.2258 } },
        ],
      } as Partial<Session>),
    ]
    renderCalendar({ version: v })

    expect(await findDay('2026-12-01')).toHaveTextContent('17 km · 5:10-5:20')
    // With no paced step, the distance alone; a session with steps goes as far as they add up to.
    expect(await findDay('2026-11-22')).toHaveTextContent('Long run 12 km')
    expect(await findDay('2026-11-17')).toHaveTextContent('6 × 800 m 7.2 km · 4:15-4:20')
  })

  it('a session is a button named by its date and title, and a click opens it', async () => {
    const opened: string[] = []
    renderCalendar({ version: version(), openWeek: '2026-11-16', onOpenSession: (id) => opened.push(id) })

    const button = await screen.findByRole('button', { name: /^Tuesday 17 November, Intervals: 6 × 800 m/ })
    // A native button, so Enter and Space open it as a click does.
    expect(button.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('type', 'button')
    fireEvent.click(button)
    expect(opened).toEqual(['w1-int'])
    // Every planned session is one, rest days included, beside week 1's row.
    expect(screen.getByRole('button', { name: /^Wednesday 18 November, Rest: Rest/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(6)
  })

  it("keeps a verdict's note as the block's tooltip and its word in sight unless it is done", async () => {
    renderCalendar({
      version: version([
        { session_id: 'w1-int', verdict: 'done', activity_ids: [], note: 'All six on pace.' },
        { session_id: 'w1-long', verdict: 'partial', activity_ids: [], note: 'Cut short.' },
      ]),
    })
    const done = await findBlock('w1-int')
    expect(done).toHaveAttribute('title', 'All six on pace.')
    expect(done).not.toHaveTextContent('All six on pace.')
    const partial = await findBlock('w1-long')
    expect(within(partial).getByText('Partial').className).not.toMatch(/hidden/)
    expect(partial).not.toHaveTextContent('Cut short.')
  })
})
