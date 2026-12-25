import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { validatePlanSearch } from '../api/planSearch'
import type { components } from '../api/schema'
import { EMPTY_LOG } from '../planner/chatLog'
import { PlannerContext } from '../planner/plannerContext'
import type { Planner } from '../planner/plannerContext'
import { bareTrendPoint, raceDayFixture, trendsResult } from '../testFixtures'
import { Plan } from './Plan'
import { explanationOf, figuresInTheOpen, inTheOpen } from '../testAbout'

type S = components['schemas']
type PlanSummary = S['PlanSummary']
type PlanDetail = S['PlanDetail']
type PlanVersion = S['PlanVersion']
type Session = S['Session']

const { getMock, putMock } = vi.hoisted(() => ({ getMock: vi.fn(), putMock: vi.fn() }))
vi.mock('../api/client', () => ({ api: { GET: getMock, PUT: putMock } }))

/*
 * A synthetic 5 km goal, built like `tests/test_plan_models.py`'s
 * `five_week_draft`: five Monday weeks from 8 February to a race on
 * Saturday 13 March, week 4 an outline. Version 1 is accepted with a
 * 25:00 target; version 2 is pending, moves the target to 25:15 and cuts
 * week 2.
 */
const GOAL_ID = '5k-2027-03-13'

function session(id: string, date: string, over: Partial<Session> = {}): Session {
  return { id, date, kind: 'easy', title: 'Easy', description: 'Conversational.', rules: [], steps: [], ...over }
}

function weeks(): S['Week'][] {
  const starts = ['2027-02-08', '2027-02-15', '2027-02-22', '2027-03-01', '2027-03-08']
  return starts.map((start, i) => ({
    start_date: start,
    phase: i === 4 ? 'taper' : 'build',
    focus: 'Volume',
    // Only the outline week states a distance; a detailed week goes as far as its sessions.
    ...(i === 3 ? { planned_distance_m: 30000 } : {}),
    detailed: i !== 3,
    rules: [],
    sessions:
      i === 3
        ? []
        : i === 4
          ? [session('w5-race', '2027-03-13', { kind: 'race', title: 'Race' })]
          : [
              session(`w${String(i + 1)}-easy`, addDays(start, 1)),
              ...(i === 0 ? [INTERVALS] : []),
              session(`w${String(i + 1)}-long`, addDays(start, 6), {
                kind: 'long',
                title: '13 km easy',
                description: 'Keep it conversational, then strides.',
                steps: [
                  { role: 'work', repeat: 1, distance_m: 13000, speed: { low_mps: 2.6667, high_mps: 2.8571 } },
                  { role: 'work', repeat: 4, duration_s: 20, heart_rate: { low_bpm: 150, high_bpm: 170 } },
                ],
              }),
            ],
  }))
}

/** Week 1's Thursday intervals, the session the detail tests open. */
const INTERVALS: Session = {
  id: 'w1-intervals',
  date: '2027-02-11',
  kind: 'intervals',
  title: '6 × 800 m',
  description: 'Warm up with 2 km easy and four strides. Feel: 7-8 out of 10.',
  rules: [],
  steps: [
    { role: 'warmup', repeat: 1, distance_m: 2500 },
    { role: 'work', repeat: 6, distance_m: 800, speed: { low_mps: 3.8462, high_mps: 3.9216 }, note: '7-8/10' },
    { role: 'recovery', repeat: 6, duration_s: 90 },
  ],
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function planVersion(over: {
  number: number
  targetS?: number
  createdAt?: string
  dataThrough?: string | null
  changes?: S['ChangeEntry'][]
  goalId?: string
  distanceM?: number
  raceDate?: string
  estimateS?: number | null
  checkpoints?: S['Checkpoint'][]
  summary?: string
  reasoning?: string
}): PlanVersion {
  const distanceM = over.distanceM ?? 5000
  return {
    goal: {
      goal_id: over.goalId ?? GOAL_ID,
      distance_m: distanceM,
      target_time_s: over.targetS ?? 1500,
      race_date: over.raceDate ?? '2027-03-13',
      surface: 'track',
    },
    constraints: { runs_per_week: 3 },
    assessment: {
      summary: over.summary ?? 'Within reach but not yet likely.',
      estimate_s: over.estimateS === undefined ? 1520 : over.estimateS,
      estimate_reasoning: over.reasoning ?? 'The best-effort prediction improved by 15 s in two weeks.',
      verdict: 'possible',
      rules: [],
      citations: [
        { label: 'Predictions on 5 February', pointer: '/predictions/items/0' },
        { label: 'Weekly distance, weeks 46 and 47', pointer: '/weeks/0' },
      ],
    },
    weeks: weeks(),
    rule_exceptions: [],
    changes: over.changes ?? [],
    outcomes: [],
    checkpoints: over.checkpoints ?? [],
    result: null,
    provenance: {
      number: over.number,
      revises: over.number > 1 ? over.number - 1 : null,
      // Noon UTC, so the browser's local date is the same day in any zone
      // from UTC-11 to UTC+11 and the test does not depend on the machine.
      created_at: over.createdAt ?? '2027-02-06T12:00:00Z',
      data_through: over.dataThrough === undefined ? '2027-02-05' : over.dataThrough,
      snapshot: [
        { distance_key: '5k', distance_m: distanceM, model: 'riegel', predicted_time_s: 1548, low_s: null, high_s: null },
        {
          distance_key: '5k',
          distance_m: distanceM,
          model: 'ordinary_runs',
          predicted_time_s: 1652,
          low_s: 1578,
          high_s: 1730,
        },
      ],
    },
  }
}

const ACCEPTED_V1 = planVersion({ number: 1 })
const PENDING_V2_BASE = planVersion({
  number: 2,
  targetS: 1515,
  createdAt: '2027-02-18T12:00:00Z',
  dataThrough: '2027-02-18',
  changes: [
    { title: 'Week 2 cut from 32 to 26 km', reason: 'The easy run on 18 February was missed.', session_ids: [], goal_change: false },
    { title: 'Threshold replaces tempo reps', reason: 'The third rep faded.', session_ids: [], goal_change: false },
    { title: 'Target moved to 25:15', reason: 'The time trial is the better guide.', session_ids: [], goal_change: true },
  ],
})
/** Version 2 also shortens week 2's Tuesday run, so it changes one session. */
const PENDING_V2: PlanVersion = {
  ...PENDING_V2_BASE,
  weeks: PENDING_V2_BASE.weeks.map((w) => ({
    ...w,
    sessions: w.sessions.map((s) => (s.id === 'w2-easy' ? { ...s, title: 'Easy, shorter' } : s)),
  })),
}

function summary(over: Partial<PlanSummary> = {}): PlanSummary {
  return {
    goal_id: GOAL_ID,
    status: 'active',
    distance_m: 5000,
    target_time_s: 1500,
    race_date: '2027-03-13',
    accepted_version: 1,
    pending_version: 2,
    ...over,
  }
}

/** Version 1's 25:20 estimate and what it could be by the race. */
const RACE_TIME: S['ExpectedRaceTime'] = {
  points: [
    { local_date: '2027-02-06', time_s: 1520, low_s: 1520, high_s: 1520 },
    { local_date: '2027-03-13', time_s: 1490, low_s: 1460, high_s: 1520 },
  ],
  missing: null,
}

/** A version as a fixture states it: without an expected line unless the test gives one. */
type EntryFixture = Pick<S['PlanVersionEntry'], 'number' | 'status' | 'plan'> & Partial<S['PlanVersionEntry']>

function detail(versions: EntryFixture[], over: Partial<PlanDetail> = {}): PlanDetail {
  return {
    goal_id: GOAL_ID,
    status: 'active',
    versions: versions.map((v) => ({ expected_prediction: [], expected_race_time: RACE_TIME, ...v })),
    ...over,
  }
}

const REVISED: PlanDetail = detail([
  { number: 1, status: 'accepted', plan: ACCEPTED_V1 },
  { number: 2, status: 'proposed', plan: PENDING_V2 },
])

/** One run's stored load: its TRIMP, 50 minutes in zones 1 and 2, no histogram. */
function runLoad(id: string, date: string, trimp: number | null): S['RunLoad'] {
  return {
    activity_id: id,
    local_date: date,
    lthr_bpm: 172,
    sport: 'running',
    trimp,
    trimp_estimated: 0,
    hr_left_out_s: null,
    rest_bpm: 50,
    max_bpm: 200,
    rest_from_setting: false,
    max_from_setting: false,
    zone_seconds: trimp === null ? [] : [1800, 1200, 0, 0, 0],
    hr_bpm: [],
    hr_seconds: [],
  }
}

/** A threshold estimate whose zones end at 140, 152, 162 and 172 bpm. */
const THRESHOLD: S['Threshold'] = {
  current: { lthr_bpm: 172, boundaries_bpm: [140, 152, 162, 172] },
}

/** `/api/trends` on a store the efficiency pass fitted nothing in. */
const NO_TRENDS = trendsResult([])

/**
 * `/api/plans` answers `plans`; `/api/plans/{goal_id}` answers the matching
 * detail or a 404; `/api/activities` answers the `runs` whose UTC date is
 * in `[from, to)` and whose sport is the one asked for, or any for `all`,
 * as one page, a run with no sport given counting as running; `/api/training-load` answers `loads` and `weeks`,
 * `/api/threshold` `threshold`, `/api/ceiling-paces` none, `/api/predictions/history` `history` at
 * whatever distance is asked, `/api/fitness` no VO2max at all, and
 * `/api/trends` `trends`, no fitted run by default, and `/api/efforts`
 * `efforts`, none by default.
 */
function mockPlans(
  plans: PlanSummary[],
  details: PlanDetail[],
  runs: S['ActivitySummary'][] = [],
  {
    loads = [],
    weeks = [],
    days = [],
    threshold = THRESHOLD,
    history = [],
    trends = NO_TRENDS,
    efforts = [],
  }: {
    loads?: S['RunLoad'][]
    weeks?: S['LoadWeek'][]
    days?: S['LoadDay'][]
    threshold?: S['Threshold']
    history?: S['PredictionHistoryPoint'][]
    trends?: S['Trends']
    efforts?: S['RunEffort'][]
  } = {},
): void {
  getMock.mockImplementation((path: string, init?: MockInit) => {
    const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: new Response() })
    if (path === '/api/efforts') return ok({ items: efforts })
    if (path === '/api/training-load') return ok({ days, weeks, runs: loads })
    if (path === '/api/predictions/history') {
      return ok({ distance_m: init?.params?.query?.distance_m, points: history, race_day: raceDayFixture(1530) })
    }
    if (path === '/api/threshold') return ok(threshold)
    if (path === '/api/ceiling-paces') return ok({ newest_run_date: null, runs: 0, long_runs: 0, items: [] })
    if (path === '/api/fitness') return ok({ items: [], device: [], latest_device_percentiles: null, populations: [] })
    if (path === '/api/trends') return ok(trends)
    if (path === '/api/activities') {
      const { from, to, sport = 'running' } = init?.params?.query ?? {}
      const items = runs
        .map((r) => ({ ...r, sport: r.sport === undefined ? 'running' : r.sport }))
        .filter((r) => {
          const date = r.start_time_utc.slice(0, 10)
          const inSpan = (from === undefined || date >= from) && (to === undefined || date < to)
          return inSpan && (sport === 'all' || r.sport === sport)
        })
      const page = { total: items.length, limit: 200, offset: 0, items }
      return Promise.resolve({ data: page, error: undefined, response: new Response() })
    }
    if (path === '/api/plans') {
      return Promise.resolve({ data: { items: plans }, error: undefined, response: new Response() })
    }
    if (path === '/api/plans/{goal_id}') {
      const found = details.find((d) => d.goal_id === init?.params?.path?.goal_id)
      if (found !== undefined) return Promise.resolve({ data: found, error: undefined, response: new Response() })
      return Promise.resolve({
        data: undefined,
        error: { detail: 'no plan named that' },
        response: new Response(null, { status: 404 }),
      })
    }
    return Promise.resolve({ data: undefined, error: { detail: `unmocked ${path}` }, response: new Response(null, { status: 404 }) })
  })
}

/** What the mocked client is handed: a path's parameters and a query. */
interface MockInit {
  params?: { path?: { goal_id?: string }; query?: { from?: string; to?: string; sport?: string; distance_m?: number } }
}

/** The app's planner, mounted and with a key; `over` changes what a test is about. */
function plannerStub(over: Partial<Planner> = {}): Planner {
  return {
    offer: { mounted: true, status: { available: true, reason: null, model: 'claude-opus-5-5', round_cap: 80 } },
    offerError: null,
    open: false,
    setOpen: vi.fn(),
    log: EMPTY_LOG,
    sendError: null,
    send: vi.fn(),
    startOver: vi.fn(),
    decide: vi.fn(),
    ...over,
  }
}

/**
 * The Plan view at `path`. `planner` stands in for the app's
 * `PlannerProvider`; without it the view is drawn as the snapshot draws
 * it, with no chat and no buttons.
 */
function renderPlan(path: string, today: Date, planner?: Planner) {
  const rootRoute = createRootRoute()
  const component = () => <Plan today={today} />
  const planRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan',
    validateSearch: validatePlanSearch,
    component,
  })
  const goalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan/$goalId',
    validateSearch: validatePlanSearch,
    component,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([planRoute, goalRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  })
  const result = render(
    <QueryClientProvider client={queryClient}>
      <PlannerContext.Provider value={planner ?? null}>
        <RouterProvider router={router} />
      </PlannerContext.Provider>
    </QueryClientProvider>,
  )
  return { ...result, router, queryClient }
}

/**
 * The page's header block: the `<header>` around the goal's `<h1>`. Not
 * found by the `banner` role, which a `<header>` inside the shell's
 * `<main>` does not carry.
 */
async function findHeader(): Promise<HTMLElement> {
  // Named: a loading page is titled "Plan".
  const title = await screen.findByRole('heading', { level: 1, name: /^(?!Plan$)/ })
  const header = title.closest('header')
  if (header === null) throw new Error('the title is not inside a header')
  return header
}

/**
 * The `<section>` under a card's title. `Card` names no region, so the
 * section is found through its own heading.
 */
/**
 * Matches a step's target by its whole text: a cell sets its unit and zone
 * in spans of their own, `150-170`, ` bpm`, ` (Z4)`.
 */
function targetText(text: string) {
  return (_: string, el: Element | null) => el?.tagName === 'DD' && el.textContent === text
}

/** Switches the page to one of its tabs through the tab bar's link, as a reader would. */
function openTab(name: 'Summary' | 'Progression' | 'Schedule' | 'All plans'): void {
  const tabs = screen.getByRole('navigation', { name: 'Plan pages' })
  fireEvent.click(within(tabs).getByRole('link', { name }))
}

/** The `<h2>` titles of one tab, or its other `headings`, in order, whether or not the tab is on screen. */
function tabTitles(container: HTMLElement, tab: string, headings = 'h2'): string[] {
  const panel = container.querySelector(`[data-plan-panel="${tab}"]`)
  if (panel === null) throw new Error(`no ${tab} tab`)
  return Array.from(panel.querySelectorAll(headings)).map((h) => h.textContent ?? '')
}

/** A goal's row on the All plans card. */
async function findGoalRow(title: string): Promise<HTMLElement> {
  const row = (await screen.findByRole('heading', { level: 3, name: title })).closest('li')
  if (row === null) throw new Error(`${title} is not a row`)
  return row
}

/** The card a title is on: the first heading in it, since a session's own parts carry the same words. */
async function findSection(title: string): Promise<HTMLElement> {
  const headings = await screen.findAllByRole('heading', { name: title })
  const heading = headings.find((h) => h.closest('section')?.querySelector('h2, h3') === h) ?? headings[0]
  if (heading === undefined) throw new Error(`no heading ${title}`)
  const section = heading.closest('section')
  if (section === null) throw new Error(`${title} is not inside a section`)
  return section
}

/** One of the Training done card's six views, named by what it measures and whether it adds up. */
async function findTraining(view: string): Promise<HTMLElement> {
  const card = await findSection('Am I doing the work?')
  const found = card.querySelector<HTMLElement>(`[data-view="${view}"]`)
  if (found === null) throw new Error(`no ${view} view`)
  return found
}

beforeEach(() => {
  getMock.mockReset()
})

/** The load at the end of a day, its form five below zero. */
function loadDay(local_date: string, ctl: number): S['LoadDay'] {
  return { local_date, trimp: 0, trimp_running: 0, ctl, atl: ctl + 5, form: -5, distance_m: 0, decayed: false }
}

/** One run's predictions at the goal distance, in the CET of the runs above. */
function historyPoint(start: string, bestS: number | null, ordinaryS: number | null): S['PredictionHistoryPoint'] {
  return {
    activity_id: start,
    start_time_utc: start,
    utc_offset_s: 3600,
    best_efforts_vdot: bestS === null ? null : 38,
    best_efforts_s: bestS,
    best_efforts_low_s: null,
    best_efforts_high_s: null,
    ordinary_runs_s: ordinaryS,
    ordinary_runs_low_s: ordinaryS === null ? null : ordinaryS - 60,
    ordinary_runs_high_s: ordinaryS === null ? null : ordinaryS + 60,
  }
}

/** One run before the plan's first week, then three in its first two weeks, newest 25:45. */
const HISTORY = [
  historyPoint('2027-02-01T06:30:00Z', 1580, 1665),
  historyPoint('2027-02-09T06:30:00Z', 1555, 1650),
  historyPoint('2027-02-16T06:30:00Z', 1548, 1645),
  historyPoint('2027-02-18T06:30:00Z', 1545, 1640),
]

/** The distances `/api/predictions/history` was asked for, in order. */
function historyRequests(): number[] {
  return getMock.mock.calls
    .filter(([path]) => path === '/api/predictions/history')
    .map(([, init]) => (init as MockInit).params?.query?.distance_m ?? Number.NaN)
}

describe('Plan', () => {
  it('the goal line states the goal and the countdown, over the trend against the plan and Claude\'s estimate', async () => {
    const expected = [{ local_date: '2027-02-21', time_s: 1540 }]
    const revised = detail([
      { number: 1, status: 'accepted', plan: ACCEPTED_V1 },
      { number: 2, status: 'proposed', plan: PENDING_V2, expected_prediction: expected },
    ])
    mockPlans([summary()], [revised], [], { history: HISTORY })
    renderPlan('/plan', new Date(2027, 1, 19))

    // The pending version is shown, so the target is its 25:15.
    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 25:15' })).toBeInTheDocument()
    expect(await findHeader()).toHaveTextContent('13 March · 22 days to go')
    const track = await findSection('Am I on track?')
    // The newest run, on 18 February, is the one the version was written from, so its line starts there.
    await waitFor(() => expect(figuresInTheOpen(track).flat().join('')).toContain("Trend now25:45Against planOn planplan's trend 25:45Still to gain30 starget 25:15"))
    expect(track).not.toHaveTextContent('27:20')
    expect(figuresInTheOpen(track)).toContainEqual(["Claude's estimate", '25:20'])
    expect(await findSection('The plan')).toHaveTextContent(
      'Version 2 (proposed), written 18 February from runs through 18 February.',
    )
  })

  it('a plan with no estimate yet names the time trial that will set it', async () => {
    // The trial is week 2's Tuesday, 16 February, named by a checkpoint.
    const trial = planVersion({
      number: 1,
      estimateS: null,
      checkpoints: [{ session_id: 'w2-easy', description: '3 km time trial', target_time_s: 690 }],
    })
    const plan: PlanVersion = {
      ...trial,
      weeks: trial.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) => (s.id === 'w2-easy' ? { ...s, kind: 'time_trial', title: 'Time trial' } : s)),
      })),
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan }])])
    renderPlan('/plan', new Date(2027, 1, 12))

    const track = await findSection('Am I on track?')
    expect(within(track).getByText("Claude's estimate").nextSibling).toHaveTextContent(
      'Set by the time trial on 16 February',
    )
  })

  it('a race-week revision with no estimate names the race, not the trial it already judged', async () => {
    // The trial was week 2's Tuesday, 16 February; the data runs through Monday 8 March.
    const trial = planVersion({
      number: 2,
      estimateS: null,
      dataThrough: '2027-03-08',
      checkpoints: [{ session_id: 'w2-easy', description: '3 km time trial', target_time_s: 690 }],
    })
    const plan: PlanVersion = {
      ...trial,
      weeks: trial.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) => (s.id === 'w2-easy' ? { ...s, kind: 'time_trial', title: 'Time trial' } : s)),
      })),
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 2, status: 'accepted', plan }])])
    renderPlan('/plan', new Date(2027, 2, 9))

    const track = await findSection('Am I on track?')
    expect(within(track).getByText("Claude's estimate").nextSibling).toHaveTextContent('Set by the race on 13 March')
  })

  it('a plan with a checkpoint lists it among the key sessions, before the race', async () => {
    const trial = planVersion({
      number: 1,
      checkpoints: [{ session_id: 'w2-easy', description: '3 km time trial', target_time_s: 690 }],
    })
    const plan: PlanVersion = {
      ...trial,
      weeks: trial.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) => (s.id === 'w2-easy' ? { ...s, kind: 'time_trial', title: 'Time trial' } : s)),
      })),
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan }])])
    renderPlan('/plan?tab=schedule', new Date(2027, 1, 12))

    const card = await findSection('Key sessions')
    // The goal's pace, 25:00 over 5 km, which the paces are read against.
    expect(card).toHaveTextContent('Target pace 5:00/km')
    await waitFor(() =>
      expect(within(card).getAllByRole('row').slice(1).map((r) => r.querySelector('th')?.textContent)).toEqual([
        '6 × 800 m11 Feb, no run yet',
        'Time trial16 Feb, in 4 days',
        'Race13 Mar, in 29 days',
      ]),
    )
  })

  it('a plan with no estimate and no time trial says there is no estimate yet', async () => {
    const plan = planVersion({ number: 1, estimateS: null })
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan }])])
    renderPlan('/plan', new Date(2027, 1, 12))

    const track = await findSection('Am I on track?')
    expect(within(track).getByText("Claude's estimate").nextSibling).toHaveTextContent('No estimate yet')
  })

  it('the header says the race has passed instead of counting below zero', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan', new Date(2027, 2, 14))

    const header = await findHeader()
    expect(header).toHaveTextContent('Race day has passed. Record the result with /training-plan in Claude Code.')
    expect(header).not.toHaveTextContent(/-\d+ days?/)
    expect(header).not.toHaveTextContent('to go')
  })

  it.each([
    {
      server: 'a server that runs the planner',
      planner: plannerStub(),
      header: 'Race day has passed. Record the result in Plan with Claude.',
      about: 'revising the plan in Plan with Claude records it.',
    },
    {
      server: 'a plain serve',
      planner: plannerStub({ offer: { mounted: false, status: null } }),
      header: 'Race day has passed. Record the result with /training-plan in Claude Code.',
      about: 'revising the plan with /training-plan records it.',
    },
    {
      server: 'the snapshot, which has no server',
      planner: undefined,
      header: 'Race day has passed. Record the result with /training-plan in Claude Code.',
      about: 'revising the plan with /training-plan records it.',
    },
  ])('under $server, names where a result is recorded', async ({ planner, header, about }) => {
    const plan = planVersion({
      number: 1,
      checkpoints: [{ session_id: 'w2-easy', description: '3 km time trial', target_time_s: 690 }],
    })
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan }])])
    renderPlan('/plan', new Date(2027, 2, 14), planner)

    expect(await findHeader()).toHaveTextContent(header)
    openTab('Schedule')
    expect(await findSection('Key sessions')).toHaveTextContent(about)
  })

  it('a closed goal shows its result instead of asking for it', async () => {
    const closing: PlanVersion = {
      ...ACCEPTED_V1,
      result: { time_s: 1490, achieved: true, note: 'Even splits all the way.' },
      provenance: { ...ACCEPTED_V1.provenance, number: 2, revises: 1, data_through: '2027-03-13' },
    }
    mockPlans(
      [summary({ status: 'closed', accepted_version: 2, pending_version: null })],
      [
        detail(
          [
            { number: 1, status: 'superseded', plan: ACCEPTED_V1 },
            { number: 2, status: 'accepted', plan: closing },
          ],
          { status: 'closed' },
        ),
      ],
    )
    renderPlan('/plan', new Date(2027, 2, 14))

    const header = await findHeader()
    expect(header).toHaveTextContent('Result 24:50 · Achieved')
    expect(await findSection('Was I on track?')).toHaveTextContent('Even splits all the way.')
    expect(header).not.toHaveTextContent('Race day has passed')
    expect(header).not.toHaveTextContent('/training-plan')
  })

  const EXPECTED = [{ local_date: '2027-02-21', time_s: 1540 }]

  /** Summary's card and the trajectory both compare with the plan, and neither says there is time to gain. */
  async function expectNothingToGain() {
    const track = await findSection('Was I on track?')
    await waitFor(() => expect(track).toHaveTextContent(/Trend now25:45Against plan.*plan's trend/))
    expect(within(track).queryByText('Still to gain')).toBeNull()
    expect(track).not.toHaveTextContent('You can be ahead of plan')
    openTab('Progression')
    const faster = await findSection('Am I getting faster?')
    expect(within(faster).getByText('Against plan')).toBeInTheDocument()
    expect(within(faster).queryByText('Still to gain')).toBeNull()
  }

  it('a missed result recorded on race day says so, with nothing left to gain', async () => {
    const closing: PlanVersion = { ...ACCEPTED_V1, result: { time_s: 1560, achieved: false, note: '' } }
    mockPlans(
      [summary({ status: 'closed', pending_version: null })],
      [detail([{ number: 1, status: 'accepted', plan: closing, expected_prediction: EXPECTED }], { status: 'closed' })],
      [],
      { history: HISTORY },
    )
    renderPlan('/plan', new Date(2027, 2, 13))

    const header = await findHeader()
    expect(header).toHaveTextContent('Result 26:00 · Missed')
    await expectNothingToGain()
  })

  it('an archived goal says so in place of the countdown, and asks for no result', async () => {
    const archived = detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }], { status: 'archived' })
    mockPlans([summary({ status: 'archived', pending_version: null })], [archived])
    renderPlan('/plan', new Date(2027, 2, 14))

    const header = await findHeader()
    expect(header).toHaveTextContent('13 March · Archived')
    expect(header).not.toHaveTextContent('Race day has passed')
    expect(header).not.toHaveTextContent('to go')
  })

  it('an archived goal counts no days down and has nothing left to gain before its race either', async () => {
    const archived = detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1, expected_prediction: EXPECTED }], { status: 'archived' })
    mockPlans([summary({ status: 'archived', pending_version: null })], [archived], [], { history: HISTORY })
    renderPlan('/plan', new Date(2027, 1, 19))

    const header = await findHeader()
    expect(header).toHaveTextContent('13 March · Archived')
    expect(header).not.toHaveTextContent('to go')
    await expectNothingToGain()
  })

  it('the provenance line flags data older than a week', async () => {
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }])])
    renderPlan('/plan', new Date(2027, 1, 19))

    const plan = await findSection('The plan')
    // A warning, so it is in the open and behind no mark.
    expect(within(plan).queryByRole('button', { name: 'Which version this is' })).toBeNull()
    expect(plan).toHaveTextContent('Version 1, written 6 February from runs through 5 February, 14 days before today.')
    expect(within(plan).getByText(', 14 days before today').tagName).toBe('STRONG')
  })

  it('the version is behind the mark by the title, saying nothing of age, for data within a week', async () => {
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }])])
    renderPlan('/plan', new Date(2027, 1, 12))

    const plan = await findSection('The plan')
    expect(explanationOf('Which version this is', plan).textContent).toBe(
      'Version 1, written 6 February from runs through 5 February.',
    )
    expect(within(plan).getByRole('link', { name: 'How your plan is made' })).toBeVisible()
  })

  it('a pending proposal lists its changes with the goal change first', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan', new Date(2027, 1, 19))

    const panel = await findSection('Proposed: version 2')
    expect(panel).toHaveTextContent('3 changes')
    const items = within(panel).getAllByRole('listitem')
    expect(items.map((li) => within(li).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'Target moved to 25:15',
      'Week 2 cut from 32 to 26 km',
      'Threshold replaces tempo reps',
    ])
    expect(within(items[0] as HTMLElement).getByText('Goal change')).toBeInTheDocument()
    expect(items[1]).toHaveTextContent('The easy run on 18 February was missed.')
    // The same titles at a glance above, numbered alike, for the eye only:
    // a screen reader meets each once, as its change's heading.
    const glance = within(panel).getAllByRole('list', { hidden: true })[0] as HTMLElement
    expect(glance).toHaveAttribute('aria-hidden', 'true')
    expect(within(glance).getAllByRole('listitem', { hidden: true }).map((li) => li.textContent)).toEqual([
      '1Target moved to 25:15Goal change',
      '2Week 2 cut from 32 to 26 km',
      '3Threshold replaces tempo reps',
    ])
    expect(panel).toHaveTextContent(
      `Accept or reject in Claude Code, or run uv run activity-analysis plan accept ${GOAL_ID}`,
    )
    expect(panel).not.toHaveTextContent('archives')
  })

  it('with the planner, a proposal is decided by its buttons and the chat opens from the top', async () => {
    mockPlans([summary()], [REVISED])
    const decide = vi.fn(() => Promise.reject(new Error('nothing pending for 5k-2027-03-13')))
    const setOpen = vi.fn()
    const planner = plannerStub({ setOpen, decide })
    renderPlan('/plan', new Date(2027, 1, 19), planner)

    const panel = await findSection('Proposed: version 2')
    expect(panel).not.toHaveTextContent('uv run activity-analysis plan accept')
    expect(explanationOf('How accepting works', panel)).toHaveTextContent('Nothing else accepts a version')
    fireEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    expect(decide).toHaveBeenCalledWith(GOAL_ID, 'accept', 2)
    expect(await within(panel).findByRole('alert')).toHaveTextContent('nothing pending for 5k-2027-03-13')

    fireEvent.click(screen.getByRole('button', { name: 'Plan with Claude' }))
    expect(setOpen).toHaveBeenCalledWith(true)
  })

  it('keeps the way into the chat and the decision over the tabs, on every tab', async () => {
    mockPlans([summary()], [REVISED])
    const planner = plannerStub()
    const { router } = renderPlan(`/plan/${GOAL_ID}`, new Date(2027, 1, 19), planner)
    await findSection('Proposed: version 2')
    const tabs = screen.getByRole('navigation', { name: 'Plan pages' })
    for (const [label, tab] of [
      ['Progression', 'progression'],
      ['Schedule', 'schedule'],
      ['All plans', 'plans'],
      ['Summary', undefined],
    ] as const) {
      openTab(label)
      await waitFor(() => expect(router.state.location.search).toEqual(tab === undefined ? {} : { tab }))
      for (const name of ['Plan with Claude', 'Accept', 'Reject']) {
        // By role, so a button inside a tab that is not on screen would not be found.
        const button = screen.getByRole('button', { name })
        expect(button.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    }
  })

  it('keeps the chat open, with a half-written reply, from one tab to the next', async () => {
    mockPlans([summary()], [REVISED])
    const planner = plannerStub({ open: true })
    renderPlan(`/plan/${GOAL_ID}`, new Date(2027, 1, 19), planner)
    await findSection('Proposed: version 2')
    fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'My left calf' } })
    openTab('Schedule')
    expect(await findSection('Calendar')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveValue('My left calf')
  })

  it('without the planner mounted, the proposal still names the command', async () => {
    mockPlans([summary()], [REVISED])
    const planner = plannerStub({ offer: { mounted: false, status: null } })
    renderPlan('/plan', new Date(2027, 1, 19), planner)
    const panel = await findSection('Proposed: version 2')
    expect(panel).toHaveTextContent('uv run activity-analysis plan accept')
    expect(within(panel).queryByRole('button', { name: 'Accept' })).toBeNull()
  })

  it('a new goal\'s proposal says accepting archives the active goal', async () => {
    const newGoal = '10k-2028-04-08'
    const proposed = planVersion({ number: 1, goalId: newGoal, distanceM: 10000, targetS: 2700, raceDate: '2028-04-08' })
    mockPlans(
      [
        summary({ goal_id: newGoal, status: 'proposed', accepted_version: null, pending_version: 1, distance_m: 10000, target_time_s: 2700, race_date: '2028-04-08' }),
        summary({ pending_version: null }),
      ],
      [
        detail([{ number: 1, status: 'proposed', plan: proposed }], { goal_id: newGoal, status: 'proposed' }),
        detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }]),
      ],
    )
    renderPlan(`/plan/${newGoal}`, new Date(2027, 1, 19))

    expect(await screen.findByRole('heading', { level: 1, name: '10 km under 45:00' })).toBeInTheDocument()
    const panel = await findSection('Proposed: version 1')
    expect(panel).toHaveTextContent(`Accepting it archives ${GOAL_ID}.`)
    // The race is in another year, so its date carries the year.
    expect(await findHeader()).toHaveTextContent('8 April 2028')
    // The active goal is on the All plans tab, one link away.
    openTab('All plans')
    const active = await findGoalRow('5 km under 25:00')
    expect(await within(active).findByRole('link')).toHaveAttribute('href', `/plan/${GOAL_ID}?version=1`)
  })

  it("/plan opens the active goal while another goal's proposal waits, and points at the proposal", async () => {
    const newGoal = '10k-2028-04-08'
    const proposed = planVersion({ number: 1, goalId: newGoal, distanceM: 10000, targetS: 2700, raceDate: '2028-04-08' })
    mockPlans(
      [
        summary({ goal_id: newGoal, status: 'proposed', accepted_version: null, pending_version: 1, distance_m: 10000, target_time_s: 2700, race_date: '2028-04-08' }),
        summary({ pending_version: null }),
      ],
      [
        detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }]),
        detail([{ number: 1, status: 'proposed', plan: proposed }], { goal_id: newGoal, status: 'proposed' }),
      ],
    )
    renderPlan('/plan', new Date(2027, 1, 19))

    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 25:00' })).toBeInTheDocument()
    openTab('All plans')
    const proposal = await findGoalRow('10 km under 45:00')
    expect(proposal).toHaveTextContent('ProposedRace on 8 April 2028')
    expect(await within(proposal).findByRole('link', { name: /Version 1/ })).toHaveAttribute(
      'href',
      `/plan/${newGoal}?version=1`,
    )
  })

  it("another goal's row is titled as its page is, to the tenth of a kilometre, and says why its versions are missing", async () => {
    const archived = '1500m-2026-09-12'
    mockPlans(
      [
        summary({ pending_version: null }),
        summary({
          goal_id: archived,
          status: 'archived',
          distance_m: 1500,
          target_time_s: 270,
          race_date: '2026-09-12',
          pending_version: null,
        }),
      ],
      [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }])],
    )
    renderPlan('/plan?tab=plans', new Date(2027, 1, 19))

    const card = await findGoalRow('1.5 km under 4:30')
    expect(card).toHaveTextContent('ArchivedRace on 12 September 2026')
    // The mock has no versions for it: the row states the server's reason.
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'The versions of this plan could not be loaded: no plan named that.',
    )
  })

  it('with no plans the page says how to start one', async () => {
    mockPlans([], [])
    renderPlan('/plan', new Date(2027, 1, 19))

    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent('No training plan yet.')
    expect(note).toHaveTextContent(
      'Plans are written by Claude Code from a checkout of this repository: run /training-plan there.',
    )
  })

  it('?version=1 shows the accepted version instead of the pending one', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan(`/plan/${GOAL_ID}?version=1`, new Date(2027, 1, 19))

    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 25:00' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: /Proposed/ })).toBeNull()
    expect(await findSection('The plan')).toHaveTextContent('Version 1, written')
  })

  it('?version=N points at a pending proposal the page is not showing', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan(`/plan/${GOAL_ID}?version=1`, new Date(2027, 1, 19))

    const notice = await screen.findByRole('link', { name: 'Version 2 is proposed and waiting for your decision.' })
    expect(notice).toHaveAttribute('href', `/plan/${GOAL_ID}`)
  })

  it('the proposal itself carries no notice pointing at itself', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan(`/plan/${GOAL_ID}?version=2`, new Date(2027, 1, 19))

    await findHeader()
    expect(screen.queryByText(/is proposed and waiting for your decision/)).toBeNull()
  })

  it('the calendar asks for the runs across the plan and files them by local day', async () => {
    // 06:30 UTC at +01:00 is the morning of Tuesday 9 February.
    const ran = {
      activity_id: 'run-17',
      start_time_utc: '2027-02-09T06:30:00Z',
      utc_offset_s: 3600,
      distance_m: 7100,
    } as S['ActivitySummary']
    mockPlans([summary()], [REVISED], [ran])
    renderPlan('/plan?tab=schedule&week=2027-02-08', new Date(2027, 1, 19))

    const calendar = await findSection('Calendar')
    // Filed under Tuesday 9 February, whose session it does, so it is drawn
    // inside that session's block rather than as a chip under it.
    const session = await within(calendar).findByRole('button', { name: /^Tuesday 9 February.*Done.*Run 7\.1 km/ })
    expect(session).toBeInTheDocument()
    const requested = getMock.mock.calls
      .filter((c) => c[0] === '/api/activities')
      .map((c) => (c[1] as { params: { query: unknown } }).params.query)
    // The plan's own span, of every sport; the lead-in asks for the runs
    // before it apart.
    expect(requested).toContainEqual({
      sport: 'all',
      from: '2027-02-08',
      to: '2027-03-15',
      limit: 200,
      offset: 0,
    })
  })

  it('the calendar says the runs are loading while /api/activities has not answered', async () => {
    mockPlans([summary()], [REVISED])
    const answer = getMock.getMockImplementation()
    if (answer === undefined) throw new Error('mockPlans set no implementation')
    getMock.mockImplementation((path: string, init?: unknown) =>
      path === '/api/activities' ? new Promise(() => {}) : answer(path, init),
    )
    renderPlan('/plan?tab=schedule', new Date(2027, 1, 19))

    const calendar = await findSection('Calendar')
    expect(within(calendar).getByRole('status')).toHaveTextContent('Loading the runs')
    // The plan's own sessions are drawn meanwhile.
    expect(calendar).toHaveTextContent('13 km easy')
  })

  it('the weekly distance chart draws no run bars while the runs load, rather than zeros', async () => {
    mockPlans([summary()], [REVISED])
    const answer = getMock.getMockImplementation()
    if (answer === undefined) throw new Error('mockPlans set no implementation')
    getMock.mockImplementation((path: string, init?: unknown) =>
      path === '/api/activities' ? new Promise(() => {}) : answer(path, init),
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const volume = await findTraining('distance-week')
    expect(within(volume).getByRole('status')).toHaveTextContent('Loading the runs done on these days.')
    expect(volume.querySelectorAll('[data-bar="planned"]')).toHaveLength(5)
    expect(volume.querySelectorAll('[data-bar="run"]')).toHaveLength(0)
  })

  it('the weekly distance chart sets the runs done against the plan, week by week', async () => {
    // 7.1 km in week 1 and 5 km in week 2; on 19 February weeks 1 and 2 have
    // begun and weeks 3 to 5 have not.
    const runs = [
      { activity_id: 'a', start_time_utc: '2027-02-09T06:30:00Z', utc_offset_s: 3600, distance_m: 7100 },
      { activity_id: 'b', start_time_utc: '2027-02-16T06:30:00Z', utc_offset_s: 3600, distance_m: 5000 },
    ] as S['ActivitySummary'][]
    mockPlans([summary()], [REVISED], runs)
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const volume = await findTraining('distance-week')
    // Week 1 plans the intervals, 2.5 km, 6 × 800 m and five 90 s recoveries at
    // 2.295 m/s, 8.33 km, and the long run, 13 km and 80 s of pickups at 2.7 m/s,
    // 13.22 km; week 2 the long run alone, since its easy run states no distance.
    const chart = await within(volume).findByRole('img', { name: /W1: 21\.5 km planned, 7\.1 km run/ })
    expect(chart.getAttribute('aria-label')).toContain('W2: 13.2 km planned, 5.0 km run')
    expect(volume.querySelectorAll('[data-bar="run"]')).toHaveLength(2)
    expect(within(volume).queryByRole('status')).toBeNull()
  })

  it('the calendar draws a ride as a small card, and the ride counts toward no session and no distance', async () => {
    // A ride on the morning of Tuesday 9 February, the intervals' day, and
    // a run on Tuesday 16 February.
    const activities = [
      {
        activity_id: 'ride',
        start_time_utc: '2027-02-09T06:30:00Z',
        utc_offset_s: 3600,
        sport: 'cycling',
        recorded_sport: 'cycling',
        sub_sport: 'indoor_cycling',
        distance_m: 0,
        avg_hr_bpm: 128,
        timer_time_s: 2700,
        elapsed_time_s: 2800,
      },
      { activity_id: 'b', start_time_utc: '2027-02-16T06:30:00Z', utc_offset_s: 3600, distance_m: 5000 },
    ] as S['ActivitySummary'][]
    mockPlans([summary()], [REVISED], activities)
    renderPlan('/plan?tab=schedule&week=2027-02-08', new Date(2027, 1, 19))

    const calendar = await findSection('Calendar')
    expect(await within(calendar).findByRole('link', { name: 'Indoor cycling 45:00 · 128 bpm' })).toHaveAttribute(
      'href',
      '/activities/ride',
    )
    expect(within(calendar).getByRole('button', { name: /^Tuesday 9 February/ })).not.toHaveTextContent('Done')
    openTab('Progression')
    const volume = await findTraining('distance-week')
    const chart = await within(volume).findByRole('img', { name: /W1: 21\.5 km planned, 0\.0 km run/ })
    expect(chart.getAttribute('aria-label')).toContain('W2: 13.2 km planned, 5.0 km run')
  })

  it('the trajectory draws the shown version\'s expected line against the measured ones and the target', async () => {
    const expected = [
      { local_date: '2027-02-21', time_s: 1540 },
      { local_date: '2027-03-13', time_s: 1520 },
    ]
    const revised = detail([
      { number: 1, status: 'accepted', plan: ACCEPTED_V1 },
      { number: 2, status: 'proposed', plan: PENDING_V2, expected_prediction: expected },
    ])
    mockPlans([summary()], [revised], [], { history: HISTORY })
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const section = await findSection('Am I getting faster?')
    // The measured lines start six weeks before the first week, so the run
    // on 1 February, before the plan, is the line the plan starts from.
    const chart = await within(section).findByRole('img', { name: /; trend 26:20 on 1 Feb to 25:45 on 18 Feb/ })
    const name = chart.getAttribute('aria-label') ?? ''
    // The shown proposal's line starts at its data_through, 18 February,
    // on the newest run on or before that day: 25:45.
    expect(name).toContain("plan's trend 25:45 on 18 Feb to 25:20 on 13 Mar")
    expect(name).toContain("plan's race time 25:20 on 6 Feb to 24:50 on 13 Mar")
    expect(name).toContain('ordinary runs 27:45 on 1 Feb to 27:20 on 18 Feb')
    expect(within(section).getByText('Target 25:15')).toBeInTheDocument()
    // Behind `What this measures`: the run today's prediction rests on, and the trend's two rates.
    const run = within(section).getByText('3 km in 14:20 on 19 August 2026')
    expect(run).toHaveAttribute('href', '/activities/best-run')
    expect(explanationOf('What this measures', section)).toContainElement(run)
    expect(run.closest('[popover]')).toHaveTextContent(
      /The plan expects the trend to improve 8 s a week from here to the race\. The trend improved \d+ s a week/,
    )
    // The prediction history is asked for at the goal's own distance.
    expect(historyRequests()).toEqual([5000])
  })

  it('states neither rate of the trend once the race has passed', async () => {
    const expected = [
      { local_date: '2027-02-21', time_s: 1540 },
      { local_date: '2027-03-13', time_s: 1520 },
    ]
    mockPlans([summary({ pending_version: null })], [
      detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1, expected_prediction: expected }]),
    ], [], { history: HISTORY })
    renderPlan('/plan?tab=progression', new Date(2027, 2, 15))

    const section = await findSection('Am I getting faster?')
    const run = await within(section).findByText('3 km in 14:20 on 19 August 2026')
    expect(run.closest('[popover]')).not.toHaveTextContent(/a week/)
  })

  it('says the measured predictions are loading, and starts no expected line on a guess meanwhile', async () => {
    const expected = [{ local_date: '2027-02-21', time_s: 1540 }]
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1, expected_prediction: expected }])])
    const answer = getMock.getMockImplementation()
    if (answer === undefined) throw new Error('mockPlans set no implementation')
    getMock.mockImplementation((path: string, init?: unknown) =>
      path === '/api/predictions/history' ? new Promise(() => {}) : answer(path, init),
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const section = await findSection('Am I getting faster?')
    expect(within(section).getByRole('status')).toHaveTextContent('Loading the measured predictions.')
    // Not Claude's estimate at data_through: the series value is not known yet.
    expect(within(section).getByRole('img').getAttribute('aria-label')).toContain("plan's trend 25:40 on 21 Feb;")
  })

  it('says the measured predictions could not be loaded', async () => {
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }])])
    const answer = getMock.getMockImplementation()
    if (answer === undefined) throw new Error('mockPlans set no implementation')
    getMock.mockImplementation((path: string, init?: unknown) =>
      path === '/api/predictions/history'
        ? Promise.resolve({ data: undefined, error: { detail: 'store unreadable' }, response: new Response(null, { status: 503 }) })
        : answer(path, init),
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const section = await findSection('Am I getting faster?')
    expect(await within(section).findByText('The measured predictions could not be loaded: store unreadable.')).toHaveAttribute('role', 'status')
  })

  it('draws a 7.5 km goal', async () => {
    const plan = planVersion({ number: 1, distanceM: 7500, targetS: 2400 })
    mockPlans([summary({ pending_version: null, distance_m: 7500 })], [detail([{ number: 1, status: 'accepted', plan }])], [], {
      history: HISTORY,
    })
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const section = await findSection('Am I getting faster?')
    await within(section).findByRole('img', { name: /; trend / })
    expect(historyRequests()).toEqual([7500])
  })

  it('the calendar marks the sessions a shown proposal changes, and only then', async () => {
    mockPlans([summary()], [REVISED])
    const { unmount } = renderPlan('/plan?tab=schedule', new Date(2027, 1, 19))

    const calendar = await findSection('Calendar')
    const changedDay = within(calendar).getByText('Easy, shorter').closest('li')
    expect(changedDay).toHaveTextContent('Changed in this proposal')
    unmount()

    renderPlan(`/plan/${GOAL_ID}?version=1&tab=schedule`, new Date(2027, 1, 19))
    expect(await findSection('Calendar')).not.toHaveTextContent('Changed in this proposal')
  })

  it('an unknown version number falls back to the default version', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan(`/plan/${GOAL_ID}?version=9`, new Date(2027, 1, 19))

    expect(await screen.findByRole('heading', { level: 1, name: '5 km under 25:15' })).toBeInTheDocument()
  })

  it('leaves out a card with nothing to show', async () => {
    const paceless: PlanVersion = {
      ...ACCEPTED_V1,
      weeks: ACCEPTED_V1.weeks.map((w) => ({ ...w, sessions: w.sessions.map((s) => ({ ...s, steps: [] })) })),
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: paceless }])])
    const { container } = renderPlan('/plan?tab=progression', new Date(2027, 1, 19))
    await findSection('Am I doing the work?')
    await waitFor(() =>
      expect(tabTitles(container, 'progression', 'h2, h3')).toEqual([
        'Am I getting faster?',
        'Am I doing the work?',
      ]),
    )
  })

  it('keeps the fitness card when its load could not be loaded, and says so', async () => {
    mockPlans([summary()], [REVISED])
    const answer = getMock.getMockImplementation()
    getMock.mockImplementation((path: string, init?: MockInit) =>
      path === '/api/training-load'
        ? Promise.resolve({ data: undefined, error: { detail: 'boom' }, response: new Response(null, { status: 500 }) })
        : answer?.(path, init),
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))
    const card = await findSection('Am I fresh enough?')
    expect(await within(card).findByText(/The measured fitness and fatigue could not be loaded/)).toBeInTheDocument()
  })

  it('splits the page into four tabs, each reading top to bottom in its own order', async () => {
    const before = {
      activity_id: 'before',
      start_time_utc: '2026-12-20T07:00:00Z',
      utc_offset_s: 3600,
      distance_m: 5000,
      pr_distance_keys: [],
      effort_tags: ['easy'],
    } as unknown as S['ActivitySummary']
    const week: S['LoadWeek'] = {
      week_start: '2027-02-01',
      zone_minutes: null,
      decayed_days: 0,
      trimp_estimated: 0,
      days: 7,
      trimp: 280,
      trimp_running: 280,
      ctl_mean: 40,
      atl_mean: 45,
      form_mean: -5,
      distance_m: 0,
    }
    mockPlans([summary()], [REVISED], [before], {
      weeks: [week],
      trends: trendsResult([bareTrendPoint('2027-02-03', { hr_at_median_smoothed_bpm: 150 })]),
    })
    const { container } = renderPlan('/plan', new Date(2027, 1, 19))

    await findSection('Am I on track?')
    // The session details and the next week are on paper only.
    const shown = (titles: string[]) => titles.filter((t) => t !== 'Session details' && !t.startsWith('Week of '))
    // The proposal stands over the tabs, on every one.
    const proposal = await findSection('Proposed: version 2')
    const tabs = screen.getByRole('navigation', { name: 'Plan pages' })
    expect(proposal.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(tabs).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Summary',
      'Progression',
      'Schedule',
      'All plans',
    ])
    expect(shown(tabTitles(container, 'summary'))).toEqual([
      'Next session',
      'This week',
      'Am I on track?',
      'The plan',
    ])
    // Four questions, each the title of the card that answers it, and the weeks before the plan.
    expect(shown(tabTitles(container, 'progression', 'h2, h3'))).toEqual([
      'Am I getting faster?',
      'Is the base growing?',
      'Am I fresh enough?',
      'Am I doing the work?',
      'The 8 weeks before the plan',
    ])
    expect(shown(tabTitles(container, 'schedule'))).toEqual(['Calendar', 'Key sessions'])
    expect(tabTitles(container, 'plans')).toEqual(['All plans'])
    // The goal stands over the tabs, and over the proposal.
    const header = await findHeader()
    expect(header.compareDocumentPosition(proposal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(await findSection('The plan')).toContainElement(screen.getByRole('img', { name: /^Plan phases/ }))
  })

  it('opens on Summary, marks the tab on screen, and keeps each tab in the URL with the version', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan(`/plan/${GOAL_ID}?version=1`, new Date(2027, 1, 19))

    await findHeader()
    const tabs = screen.getByRole('navigation', { name: 'Plan pages' })
    expect(within(tabs).getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('heading', { level: 2, name: 'Calendar' })).toBeNull()

    openTab('Schedule')
    expect(await findSection('Calendar')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ version: 1, tab: 'schedule' })
    expect(within(tabs).getByRole('link', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page')
    expect(within(tabs).getByRole('link', { name: 'Summary' })).not.toHaveAttribute('aria-current')
    // The goal stands over every tab, and its title names the tab for a screen reader.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('5 km under 25:00: Schedule')
    expect(screen.queryByRole('heading', { level: 2, name: 'Am I on track?' })).toBeNull()

    // Back returns to Summary, as to the page before.
    router.history.back()
    expect(await screen.findByRole('heading', { level: 2, name: 'Am I on track?' })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ version: 1 })
  })

  it('opens Summary for a tab the URL names but the page does not have', async () => {
    mockPlans([summary()], [REVISED])
    // A route without the redirect the app's router has, so the view's own fallback is what is tested.
    renderPlan('/plan?tab=history', new Date(2027, 1, 19))

    await findHeader()
    expect(
      within(screen.getByRole('navigation', { name: 'Plan pages' })).getByRole('link', { name: 'Summary' }),
    ).toHaveAttribute('aria-current', 'page')
  })

  it('lists every goal on the All plans tab, the version in force first, a waiting proposal in sight and the others folded', async () => {
    const tenK = '10k-2026-10-10'
    const tenKV1 = planVersion({ number: 1, goalId: tenK, distanceM: 10000, targetS: 2700, raceDate: '2026-10-10' })
    mockPlans(
      [
        summary(),
        summary({ goal_id: tenK, status: 'closed', distance_m: 10000, target_time_s: 2700, race_date: '2026-10-10', pending_version: null }),
      ],
      [
        REVISED,
        detail(
          [
            { number: 1, status: 'superseded', plan: tenKV1 },
            { number: 2, status: 'accepted', plan: tenKV1 },
            { number: 3, status: 'withdrawn', plan: tenKV1 },
          ],
          { goal_id: tenK, status: 'closed' },
        ),
      ],
    )
    renderPlan('/plan?tab=plans', new Date(2027, 1, 19))

    const shown = await findGoalRow('5 km under 25:00')
    expect(shown).toHaveTextContent('5 km under 25:00ActiveRace on 13 March')
    const waiting = await within(shown).findByRole('link', { name: /Version 2/ })
    const [inForce, ...rest] = within(shown).getAllByRole('link')
    expect(inForce).toHaveAttribute('href', `/plan/${GOAL_ID}?version=1`)
    expect(inForce).toHaveTextContent(/^Version 1, .+: The first plan$/)
    expect(rest).toEqual([waiting])
    expect(waiting).toHaveTextContent('Version 2 (proposed), 18 February: Target moved to 25:15')
    // The version on screen, the pending one, is marked.
    expect(waiting).toHaveAttribute('aria-current', 'page')
    // Both are in the open, so nothing is left to fold.
    expect(within(shown).queryByText(/version/)).toBeNull()

    // A withdrawn version newer than the accepted one is not called older.
    const closed = await findGoalRow('10 km under 45:00')
    expect(closed).toHaveTextContent('10 km under 45:00ClosedRace on 10 October 2026')
    const fold = (await within(closed).findByText('2 other versions')).closest('details')
    expect(fold).not.toHaveAttribute('open')
    expect(within(closed).getAllByRole('link')[0]).toHaveTextContent(/^Version 2, /)
    const folded = within(fold as HTMLElement).getAllByRole('link', { hidden: true })
    expect(folded.map((a) => a.getAttribute('href'))).toEqual([`/plan/${tenK}?version=3`, `/plan/${tenK}?version=1`])
    expect(folded[0]).toHaveTextContent('Withdrawn')
  })

  it('opens the fold when the version on screen is an older one', async () => {
    const [first, second] = REVISED.versions
    if (first === undefined || second === undefined) throw new Error('the revised goal has two versions')
    const accepted = { ...REVISED, versions: [{ ...first, status: 'superseded' as const }, { ...second, status: 'accepted' as const }] }
    mockPlans([summary({ accepted_version: 2, pending_version: null })], [accepted])
    renderPlan(`/plan/${GOAL_ID}?version=1&tab=plans`, new Date(2027, 1, 19))

    const card = await findGoalRow('5 km under 25:00')
    await within(card).findByRole('link', { name: /Version 2/ })
    expect(within(card).getByText('1 older version').closest('details')).toHaveAttribute('open')
    expect(within(card).getByRole('link', { name: /Version 1/ })).toHaveAttribute('aria-current', 'page')
  })

  it('opens the tabs of a finished goal, its result on Summary and nothing left to run', async () => {
    const closedV1: PlanVersion = { ...ACCEPTED_V1, result: { time_s: 1490, achieved: true, note: 'Ran it.' } }
    mockPlans([summary({ status: 'closed', pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: closedV1 }], { status: 'closed' })])
    renderPlan('/plan', new Date(2027, 2, 20))

    expect(await findHeader()).toHaveTextContent('Achieved')
    expect(await findSection('Was I on track?')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'Next session' })).toBeNull()
    openTab('Schedule')
    expect(await findSection('Calendar')).toBeInTheDocument()
    openTab('Progression')
    expect(await findSection('Am I getting faster?')).toBeInTheDocument()
  })

  it('shows a goal only proposed with its proposal over the tabs, and every tab under it', async () => {
    const newGoal = '10k-2028-04-08'
    const proposed = planVersion({ number: 1, goalId: newGoal, distanceM: 10000, targetS: 2700, raceDate: '2028-04-08' })
    mockPlans(
      [summary({ goal_id: newGoal, status: 'proposed', accepted_version: null, pending_version: 1, distance_m: 10000, target_time_s: 2700, race_date: '2028-04-08' })],
      [detail([{ number: 1, status: 'proposed', plan: proposed }], { goal_id: newGoal, status: 'proposed' })],
    )
    renderPlan('/plan?tab=schedule', new Date(2027, 1, 19))

    const panel = await findSection('Proposed: version 1')
    expect(panel).toHaveTextContent('A first plan')
    expect(await findSection('Calendar')).toBeInTheDocument()
    openTab('All plans')
    const card = await findGoalRow('10 km under 45:00')
    expect(await within(card).findByRole('link', { name: /Version 1/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 2, name: 'Proposed: version 1' })).toBeInTheDocument()
  })

  it('draws no tabs with no plan at all', async () => {
    mockPlans([], [])
    renderPlan('/plan?tab=schedule', new Date(2027, 1, 19))

    expect(await screen.findByRole('note')).toHaveTextContent('No training plan yet.')
    expect(screen.queryByRole('navigation', { name: 'Plan pages' })).toBeNull()
  })

  it("draws the runs' load over the plan's span, and labels a heart rate target with the current zones", async () => {
    const load = runLoad('run-a', '2027-02-09', 120)
    mockPlans([summary()], [REVISED], [], { loads: [load] })
    renderPlan('/plan?tab=progression&session=w1-long', new Date(2027, 1, 19))

    const weekly = await findTraining('load-week')
    await waitFor(() => expect(weekly.querySelectorAll('[data-bar="run"]')).toHaveLength(2))
    expect(within(weekly).getByRole('status')).toHaveTextContent('This version predates heart-rate planning.')
    expect(within(weekly).getByRole('img').getAttribute('aria-label')).toContain('W1: 120 run.')
    const mix = await findTraining('zones-week')
    expect(mix.querySelectorAll('[data-bar="run"][data-week="1"]')).toHaveLength(1)
    // The span's last Sunday, since this endpoint's `to` is inclusive.
    const asked = getMock.mock.calls.filter((c) => c[0] === '/api/training-load').map((c) => c[1])
    // Six weeks before the plan's first Monday, for the fitness chart's lead-in.
    expect(asked).toContainEqual({ params: { query: { from: '2026-12-28', to: '2027-03-14', decay: false } } })
    // The versions carry no zones of their own, so the current estimate's label the strides.
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(targetText('150-170 bpm (Z4)'))).toBeInTheDocument()
  })

  it("labels a heart rate target with the version's own zones over the current estimate's", async () => {
    // Zones that end at 160, 165, 170 and 180 bpm put the strides' 170 bpm
    // top in zone 3; the current estimate's would put it in zone 4.
    const stamped: PlanVersion = {
      ...ACCEPTED_V1,
      provenance: { ...ACCEPTED_V1.provenance, zone_boundaries_bpm: [160, 165, 170, 180] },
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: stamped }])])
    renderPlan('/plan?session=w1-long', new Date(2027, 1, 19))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(targetText('150-170 bpm (Z3)'))).toBeInTheDocument()
  })

  it('keeps the stored run load when the threshold request fails', async () => {
    const load = runLoad('run-a', '2027-02-09', 120)
    mockPlans([summary()], [REVISED], [], { loads: [load] })
    const answer = getMock.getMockImplementation()
    getMock.mockImplementation((path: string, init?: MockInit) =>
      path === '/api/threshold'
        ? Promise.resolve({ data: undefined, error: { detail: 'boom' }, response: new Response(null, { status: 500 }) })
        : answer?.(path, init),
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const weekly = await findTraining('load-week')
    await waitFor(() => expect(weekly.querySelectorAll('[data-bar="run"]')).toHaveLength(2))
  })

  it('says why no load and no zones are drawn when no run of the plan so far has heart rate', async () => {
    const loads = [
      // Before the plan, so it says nothing of it.
      runLoad('before', '2027-02-01', 90),
      runLoad('run-a', '2027-02-09', null),
      // A match can be weighed though the runs cannot, and is drawn.
      { ...runLoad('match', '2027-02-10', 70), sport: 'tennis' },
    ]
    mockPlans([summary()], [REVISED], [], { loads })
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const load = 'No run so far has heart rate, so no running load is drawn.'
    const zones = 'No run so far has heart rate, so no zones are drawn.'
    for (const [view, why] of [['load-week', load], ['load-added', load], ['zones-week', zones]] as const) {
      const chart = await findTraining(view)
      await waitFor(() => expect(chart).toHaveTextContent(why))
      expect(chart).not.toHaveTextContent('Run so far')
      expect(chart.querySelector('[data-bar="run"], [data-series="run"]')).toBeNull()
      expect(chart.querySelectorAll('[data-bar="other"], [data-series="other"]')).toHaveLength(view === 'zones-week' ? 0 : 1)
    }
  })

  describe('after the race', () => {
    const run = (id: string, date: string, distanceM: number) =>
      ({
        activity_id: id,
        start_time_utc: `${date}T07:00:00Z`,
        utc_offset_s: 3600,
        distance_m: distanceM,
        pr_distance_keys: [],
        effort_tags: [],
      }) as unknown as S['ActivitySummary']

    async function expectInAll(figures: Record<string, string>) {
      for (const [view, figure] of Object.entries(figures)) {
        const chart = await findTraining(view)
        await waitFor(() => expect(inTheOpen(within(chart).getByText('In all').closest('dt')?.parentElement).join('')).toBe(`In all${figure}`))
      }
    }

    it('counts an unplanned run in the race week alike in every view', async () => {
      // The race is on Saturday 13 March; a run follows on the Sunday.
      mockPlans(
        [summary({ pending_version: null })],
        [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }])],
        [run('race', '2027-03-13', 5000), run('after', '2027-03-14', 3000)],
        { loads: [runLoad('race', '2027-03-13', 60), runLoad('after', '2027-03-14', 25)] },
      )
      renderPlan('/plan?tab=progression', new Date(2027, 2, 20))

      // `runLoad` gives each run 50 minutes.
      await expectInAll({
        'distance-week': '8.0 km',
        'distance-added': '8.0 km',
        'load-week': '85 TRIMP',
        'load-added': '85 TRIMP',
        'zones-week': '100 min',
      })
    })

    it('reads a plan followed through its easy run after the race as full', async () => {
      const [first] = ACCEPTED_V1.weeks
      const session = (id: string, date: string, kind: S['Session']['kind'], distanceM: number): S['Session'] => ({
        id,
        date,
        kind,
        title: id,
        description: '',
        rules: [],
        planned_duration_s: 3000,
        steps: [{ role: 'work', repeat: 1, distance_m: distanceM }],
      })
      const followed: PlanVersion = {
        ...ACCEPTED_V1,
        weeks: [
          {
            ...first,
            start_date: '2027-03-08',
            detailed: true,
            sessions: [session('race', '2027-03-13', 'race', 5000), session('jog', '2027-03-14', 'easy', 4000)],
            // 60 minutes at 1 TRIMP and 40 at 2: 140 TRIMP.
            planned_zone_minutes: [60, 40, 0, 0, 0],
          } as S['Week'],
        ],
        provenance: { ...ACCEPTED_V1.provenance, trimp_per_minute: [1, 2, 3, 4, 5] },
      }
      mockPlans(
        [summary({ pending_version: null })],
        [detail([{ number: 1, status: 'accepted', plan: followed }])],
        [run('race', '2027-03-13', 5000), run('jog', '2027-03-14', 4000)],
        { loads: [runLoad('race', '2027-03-13', 70), runLoad('jog', '2027-03-14', 70)] },
      )
      const { unmount } = renderPlan('/plan?tab=progression', new Date(2027, 2, 14))
      for (const [view, figure] of [
        ['distance-added', 'Run so far9.0 of 9.0 km planned by today'],
        ['load-added', 'Run so far140 of 140 TRIMP planned by today'],
        ['distance-week', 'This week9.0 of 9.0 km'],
        ['load-week', 'This week140 of 140 TRIMP'],
        ['zones-week', 'This week100 of 100 min'],
      ] as const) {
        const chart = await findTraining(view)
        await waitFor(() => expect(chart.querySelector('dl')).toHaveTextContent(figure))
      }
      unmount()

      renderPlan('/plan?tab=progression', new Date(2027, 2, 15))
      await expectInAll({
        'distance-week': '9.0 km',
        'distance-added': '9.0 km',
        'load-week': '140 TRIMP',
        'load-added': '140 TRIMP',
        'zones-week': '100 min',
      })
      for (const view of ['distance-week', 'distance-added']) {
        expect(await findTraining(view)).toHaveTextContent('9.0 km planned')
      }
      for (const view of ['load-week', 'load-added']) {
        expect(await findTraining(view)).toHaveTextContent('140 TRIMP planned')
      }
    })
  })

  it('draws the run TRIMP without a threshold estimate, and says the heart-rate mix has no zones', async () => {
    const loads = [runLoad('run-a', '2027-02-09', 120)]
    mockPlans([summary()], [REVISED], [], { loads, threshold: { current: null } })
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const weekly = await findTraining('load-week')
    await waitFor(() => expect(weekly.querySelectorAll('[data-bar="run"]')).toHaveLength(2))
    expect(within(weekly).getByRole('status')).toHaveTextContent('This version predates heart-rate planning.')
    const mix = await findTraining('zones-week')
    expect(
      await within(mix).findByText('This version predates heart-rate planning. No threshold estimate yet.'),
    ).toBeInTheDocument()
  })

  it('draws measured fitness and fatigue and what the version expects, with race-morning form', async () => {
    const stamped: PlanVersion = {
      ...ACCEPTED_V1,
      provenance: {
        ...ACCEPTED_V1.provenance,
        expected_load: {
          start: { local_date: '2027-02-07', ctl: 40, atl: 50, form: -10 },
          race_morning: { local_date: '2027-03-12', ctl: 43, atl: 35, form: 8 },
          weeks: [
            { week_start: '2027-02-08', days: 7, trimp: 300, ctl_mean: 41, atl_mean: 46, form_mean: -5 },
            { week_start: '2027-02-15', days: 7, trimp: 310, ctl_mean: 42, atl_mean: 44, form_mean: -2 },
          ],
          bridged_from: [],
        },
      },
    }
    const measured = (start: string, ctl: number): S['LoadWeek'] => ({
      week_start: start,
      zone_minutes: null,
      decayed_days: 0,
      trimp_estimated: 0,
      days: 7,
      trimp: 7 * ctl,
      trimp_running: 7 * ctl,
      ctl_mean: ctl,
      atl_mean: ctl + 5,
      form_mean: -5,
      distance_m: 0,
    })
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: stamped }])], [], {
      weeks: [measured('2027-01-25', 38), measured('2027-02-01', 39)],
      days: [loadDay('2027-02-18', 40), { ...loadDay('2027-02-19', 39), decayed: true }],
    })
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const card = await findSection('Am I fresh enough?')
    await waitFor(() => expect(card.querySelectorAll('[data-mark="measured"]')).toHaveLength(2))
    expect(card.querySelectorAll('[data-mark="expected"]')).toHaveLength(2)
    // The newest measured day, not one only decayed to, over what race morning is expected to bring.
    expect(within(card).getByText('Form, 18 Feb').closest('div')).toHaveTextContent('-5.0+8.0 expected on race morning')
  })

  it('asks for the measured weeks from where an earlier expected series starts', async () => {
    // A queued goal proposed long before its first week: its expected series,
    // bridged from another plan, starts well over six weeks before the plan.
    const queued: PlanVersion = {
      ...ACCEPTED_V1,
      provenance: {
        ...ACCEPTED_V1.provenance,
        expected_load: {
          start: { local_date: '2026-12-01', ctl: 40, atl: 50, form: -10 },
          race_morning: { local_date: '2027-03-12', ctl: 43, atl: 35, form: 8 },
          weeks: [{ week_start: '2026-11-30', days: 7, trimp: 300, ctl_mean: 41, atl_mean: 46, form_mean: -5 }],
          bridged_from: ['earlier'],
        },
      },
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: queued }])])
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    await findSection('Am I fresh enough?')
    const asked = getMock.mock.calls.filter((c) => c[0] === '/api/training-load').map((c) => c[1])
    expect(asked).toContainEqual({ params: { query: { from: '2026-11-30', to: '2027-03-14', decay: false } } })
  })

  it('plans the weekly load in TRIMP from the stamped TRIMP per minute', async () => {
    const stamped: PlanVersion = {
      ...ACCEPTED_V1,
      weeks: ACCEPTED_V1.weeks.map((w, i) => (i === 1 ? { ...w, planned_zone_minutes: [60, 30, 0, 10, 0] } : w)),
      provenance: { ...ACCEPTED_V1.provenance, trimp_per_minute: [1, 1.5, 2, 2.5, 3] },
    }
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: stamped }])])
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const weekly = await findTraining('load-week')
    // How planned TRIMP is priced is method, behind the card's mark.
    const method = screen.getByText(/Planned TRIMP is the plan's minutes in each zone times your recent TRIMP per minute/)
    expect(method).not.toBeVisible()
    expect(explanationOf('What this measures', method.closest('section') ?? undefined)).toContainElement(method)
    await waitFor(() => expect(weekly.querySelectorAll('[data-bar="planned"]')).toHaveLength(1))
    expect(within(weekly).getByRole('img').getAttribute('aria-label')).toContain('W2: 130 planned')
  })

  it('draws no planned TRIMP for a version with zone minutes but no TRIMP per minute, and says so', async () => {
    const unstamped: PlanVersion = {
      ...ACCEPTED_V1,
      weeks: ACCEPTED_V1.weeks.map((w, i) => (i === 1 ? { ...w, planned_zone_minutes: [60, 30, 0, 10, 0] } : w)),
    }
    mockPlans(
      [summary({ pending_version: null })],
      [detail([{ number: 1, status: 'accepted', plan: unstamped }])],
      [],
      { loads: [runLoad('run-a', '2027-02-09', 120)] },
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))

    const weekly = await findTraining('load-week')
    await waitFor(() => expect(weekly.querySelectorAll('[data-bar="run"]')).toHaveLength(2))
    expect(weekly.querySelectorAll('[data-bar="planned"]')).toHaveLength(0)
    expect(within(weekly).getByRole('status')).toHaveTextContent('This version predates planned TRIMP')
  })

  it('keeps what Training done measures in the URL, and draws one of its six views', async () => {
    mockPlans([summary()], [REVISED])
    const { container, router } = renderPlan('/plan?tab=progression&version=2', new Date(2027, 1, 19))
    await findSection('Am I doing the work?')
    const chosen = () => Array.from(container.querySelectorAll('[data-chosen="true"]')).map((v) => v.getAttribute('data-view'))
    const pick = (group: string, name: string) =>
      fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('radio', { name }))
    expect(container.querySelectorAll('[data-view]')).toHaveLength(6)
    expect(chosen()).toEqual(['distance-week'])

    pick('Show', 'Added up')
    await waitFor(() => expect(chosen()).toEqual(['distance-added']))
    pick('Measure', 'Load')
    await waitFor(() => expect(chosen()).toEqual(['load-added']))
    expect(router.state.location.search).toEqual({ version: 2, tab: 'progression', training: 'load', view: 'added' })
    // Zones do not add up, so there is nothing to choose between.
    pick('Measure', 'Zones')
    await waitFor(() => expect(chosen()).toEqual(['zones-week']))
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull()
    expect(router.state.location.search).toEqual({ version: 2, tab: 'progression', training: 'zones' })
    // A choice is not a page: back leaves Progression rather than stepping through them.
    expect(router.history.length).toBe(1)
  })

  it('says on the lead-in\'s line that its runs could not be loaded, with nothing to open', async () => {
    mockPlans([summary()], [REVISED])
    const answer = getMock.getMockImplementation()
    getMock.mockImplementation((path: string, init?: MockInit) =>
      path === '/api/activities'
        ? Promise.resolve({ data: undefined, error: { detail: 'boom' }, response: new Response(null, { status: 500 }) })
        : answer?.(path, init),
    )
    renderPlan('/plan?tab=progression', new Date(2027, 1, 19))
    const leadIn = await findSection('The 8 weeks before the plan')
    expect(await within(leadIn).findByText('The runs before the plan could not be loaded: boom.')).toBeInTheDocument()
    expect(leadIn.querySelector('details')).toBeNull()
  })

  it('the lead-in asks for the eight weeks before the plan and stacks their runs by their tags', async () => {
    const run = (id: string, date: string, distanceM: number, tags: string[], prKeys: string[] = []) =>
      ({
        activity_id: id,
        start_time_utc: `${date}T07:00:00Z`,
        utc_offset_s: 3600,
        distance_m: distanceM,
        pr_distance_keys: prKeys,
        effort_tags: tags,
      }) as S['ActivitySummary']
    const runs = [
      run('a', '2026-12-15', 8000, ['easy']),
      run('b', '2027-01-31', 16000, ['steady', 'long_run']),
      run('c', '2027-02-03', 5000, ['all_out'], ['5k']),
    ]
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }])], runs)
    renderPlan('/plan?tab=progression', new Date(2027, 1, 6))

    const leadIn = await findSection('Your last 8 weeks')
    const requested = getMock.mock.calls
      .filter((c) => c[0] === '/api/activities')
      .map((c) => (c[1] as { params: { query: unknown } }).params.query)
    expect(requested).toContainEqual({ sport: 'running', from: '2026-12-14', to: '2027-02-08', limit: 200, offset: 0 })
    // One line, which opens to the chart and what it shows.
    const line = await within(leadIn).findByText('3.6 km and 0.4 runs a week, longest 16.0 km, 1 quality session')
    expect(line.tagName).toBe('SUMMARY')
    expect(line.parentElement).not.toHaveAttribute('open')
    const shows = within(leadIn).getByText(/by the effort the app tagged each run with/)
    expect(shows).not.toBeVisible()
    expect(line.parentElement).toContainElement(shows)
    const segment = (week: string) =>
      Array.from(leadIn.querySelectorAll(`[data-week="${week}"][data-segment]`)).map((r) => r.getAttribute('data-segment'))
    expect(segment('1')).toEqual(['easy'])
    expect(segment('7')).toEqual(['long'])
    expect(segment('8')).toEqual(['all_out'])
    expect(within(leadIn).getByText('PR 5.0 km')).toBeInTheDocument()
    // The tags ride on the list: no run's detail is asked for.
    expect(getMock.mock.calls.filter((c) => c[0] === '/api/activities/{activity_id}')).toEqual([])
  })

  it('the next session gives its day, kind, description and steps in pace', async () => {
    mockPlans([summary()], [REVISED])
    // Friday 19 February: the next session is week 2's long run on Sunday 29.
    renderPlan('/plan', new Date(2027, 1, 19))

    const next = await findSection('Next session')
    expect(next).toHaveTextContent('Sunday 21 February')
    expect(next).toHaveTextContent('Long run')
    expect(within(next).getByRole('heading', { level: 3, name: '13 km easy' })).toBeInTheDocument()
    expect(next).toHaveTextContent('Keep it conversational, then strides.')
    expect(within(next).getByRole('list', { name: 'Steps' })).toBeInTheDocument()
    // 2.6667 to 2.8571 m/s is 6:15 to 5:50 per km.
    expect(next).toHaveTextContent('5:50-6:15/km')
    expect(next).toHaveTextContent('4 × 20 s')
    expect(next).toHaveTextContent('150-170 bpm')
    // The week's own list marks the same session.
    expect(within(await findSection('This week')).getByText('Next').closest('li')).toHaveTextContent('13 km easy')
  })

  it('an unknown goal id is stated, not an error', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan/nope', new Date(2027, 1, 19))

    expect(await screen.findByRole('heading', { level: 1, name: 'No such plan' })).toBeInTheDocument()
  })
})

describe('Plan session detail', () => {
  // Saturday 6 February, before the plan's first week.
  const TODAY = new Date(2027, 1, 6)

  it('?session=w1-intervals opens that session in a dialog', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan?session=w1-intervals', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    expect(dialog).toHaveAttribute('open')
    expect(dialog).toHaveTextContent('Thursday 11 February')
    expect(within(dialog).getByText('Intervals', { selector: 'span' })).toBeInTheDocument()
    expect(within(dialog).getByText('Phase', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Build')
    expect(dialog).toHaveTextContent('Warm up with 2 km easy and four strides. Feel: 7-8 out of 10.')
    expect(dialog).toHaveTextContent('4:15-4:20/km')
    expect(dialog).toHaveTextContent('13.8-14.1 km/h')
  })

  it('Escape closes it and clears the param', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan('/plan?session=w1-intervals', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.search).toEqual({})
  })

  it('the close button closes it and gives focus to the session in the calendar', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan('/plan?tab=schedule&session=w1-intervals', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.search).toEqual({ tab: 'schedule' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Thursday 11 February, Intervals/ }))
  })

  it('one opened over Summary by a link without a tab gives focus to the Summary tab on closing', async () => {
    // Its button in the calendar is on the Schedule tab, in a hidden panel,
    // where focus() does nothing: before the fallback focus fell to <body>.
    mockPlans([summary()], [REVISED])
    renderPlan('/plan?session=w1-intervals', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const tabs = screen.getByRole('navigation', { name: 'Plan pages' })
    expect(document.activeElement).toBe(within(tabs).getByRole('link', { name: 'Summary' }))
  })

  it('one opened from the Key sessions card gives focus back to its row there on closing', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan?version=1&tab=schedule', new Date(2027, 1, 19))

    const card = await findSection('Key sessions')
    const opener = await within(card).findByRole('button', { name: /6 × 800 m/ })
    // A click that leaves focus where it was, as WebKit's on a button does.
    fireEvent.click(opener)
    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(opener)
  })

  it('one opened from This week opens over Summary and gives focus back to its row there on closing', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan('/plan', TODAY)

    const card = await findSection('The first week')
    const opener = within(card).getByRole('button', { name: /^Thursday 11 February 6 × 800 m/ })
    fireEvent.click(opener)
    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    expect(router.state.location.search).toEqual({ session: 'w1-intervals' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.search).toEqual({})
    expect(document.activeElement).toBe(opener)
  })

  it('one opened from the calendar after one from the card gives focus back to the calendar', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan?version=1&tab=schedule', new Date(2027, 1, 19))

    const card = await findSection('Key sessions')
    fireEvent.click(await within(card).findByRole('button', { name: /6 × 800 m/ }))
    // The calendar behind the dialog stays as it is, week 1 folded.
    expect(screen.getByRole('button', { name: /^Week 1 /, hidden: true })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(within(await screen.findByRole('dialog', { name: '6 × 800 m' })).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: /^Week 1 / }))
    const inCalendar = screen.getByRole('button', { name: /^Thursday 11 February, Intervals/ })
    fireEvent.click(inCalendar)
    fireEvent.click(within(await screen.findByRole('dialog', { name: '6 × 800 m' })).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(inCalendar)
  })

  it('a session clicked in the calendar opens, is named in the URL, and closing goes back', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan('/plan?version=1&tab=schedule', TODAY)

    fireEvent.click(await screen.findByRole('button', { name: /^Thursday 11 February, Intervals/ }))
    const dialog = await screen.findByRole('dialog', { name: '6 × 800 m' })
    expect(router.state.location.search).toEqual({ version: 1, tab: 'schedule', session: 'w1-intervals' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Back to the entry it was opened from, so the browser's back button
    // does not reopen it.
    await waitFor(() => expect(router.state.location.search).toEqual({ version: 1, tab: 'schedule' }))
    expect(router.history.canGoBack()).toBe(false)
  })

  it('keeps the week opened last in the URL, through a session opened from it, until it is folded', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan('/plan?version=1&tab=schedule', new Date(2027, 1, 19))

    const row = await screen.findByRole('button', { name: /^Week 1 / })
    fireEvent.click(row)
    const search = { version: 1, tab: 'schedule', week: '2027-02-08' }
    await waitFor(() => expect(router.state.location.search).toEqual(search))
    // Opening a week is no page of its own to go back to.
    expect(router.history.canGoBack()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /^Thursday 11 February, Intervals/ }))
    await screen.findByRole('dialog', { name: '6 × 800 m' })
    expect(router.state.location.search).toEqual({ ...search, session: 'w1-intervals' })
    router.history.back()
    await waitFor(() => expect(router.state.location.search).toEqual(search))
    fireEvent.click(row)
    await waitFor(() => expect(router.state.location.search).toEqual({ version: 1, tab: 'schedule' }))
    expect(row).toHaveAttribute('aria-expanded', 'false')
  })

  it('the browser going back closes it', async () => {
    mockPlans([summary()], [REVISED])
    const { router } = renderPlan('/plan?tab=schedule', TODAY)

    fireEvent.click(await screen.findByRole('button', { name: /^Thursday 11 February, Intervals/ }))
    await screen.findByRole('dialog', { name: '6 × 800 m' })
    router.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('an unknown session id opens nothing', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan?tab=schedule&session=w9-nothing', TODAY)

    await findSection('Calendar')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the print appendix gives every detailed session in date order', async () => {
    mockPlans([summary()], [REVISED])
    renderPlan('/plan?tab=schedule', TODAY)

    const appendix = await findSection('Session details')
    expect(within(appendix).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Easy',
      '6 × 800 m',
      '13 km easy',
      'Easy, shorter',
      '13 km easy',
      'Easy',
      '13 km easy',
      'Race',
    ])
    expect(appendix).toHaveTextContent('Warm up with 2 km easy and four strides.')
    expect(appendix).toHaveTextContent('13.8-14.1 km/h')
  })
})

describe("Plan: Claude's structured prose", () => {
  it('a structured summary and reasoning are set out as labelled lists behind the verdict', async () => {
    const plan = planVersion({
      number: 1,
      summary: 'Where you stand:\n- Fitter than in May\n- Volume steady at 35 km a week',
      reasoning: 'From the store:\n- The 5 km best effort\n\nFrom you:\n- The race course measured 80 m long',
    })
    mockPlans([summary({ pending_version: null })], [detail([{ number: 1, status: 'accepted', plan }])])
    renderPlan('/plan', new Date(2027, 1, 6))

    const track = await findSection('Am I on track?')
    // No block is labelled Verdict, so the first one stands for it, its first point in sight.
    expect(within(track).getByText('Fitter than in May').closest('details')).toBeNull()
    const list = (name: string) => within(track).getByRole('list', { name, hidden: true })
    expect(list('Where you stand')).toHaveTextContent(/^Volume steady at 35 km a week$/)
    expect(list('From the store')).toHaveTextContent('The 5 km best effort')
    expect(list('From you')).toHaveTextContent('The race course measured 80 m long')
    expect(within(track).getByText('From you').tagName).toBe('STRONG')
  })

  it("a change's reason is set out as its structure", async () => {
    const plan = planVersion({
      number: 2,
      changes: [
        {
          title: 'Week 2 cut',
          reason: 'Why:\n- The easy run on 18 February was missed\n- The Achilles was sore',
          session_ids: [],
          goal_change: false,
        },
      ],
    })
    mockPlans([summary()], [detail([{ number: 1, status: 'accepted', plan: ACCEPTED_V1 }, { number: 2, status: 'proposed', plan }])])
    renderPlan('/plan', new Date(2027, 1, 6))

    const proposal = await findSection('Proposed: version 2')
    const why = within(proposal).getByRole('list', { name: 'Why' })
    expect(within(why).getAllByRole('listitem')).toHaveLength(2)
  })
})

describe('Plan efforts', () => {
  // Monday 22 February. The newest version, 2, read runs up to 18 February.
  const TODAY = new Date(2027, 1, 22)
  const ran = (id: string, utc: string, distanceM = 8000) =>
    ({ activity_id: id, start_time_utc: utc, utc_offset_s: 3600, distance_m: distanceM }) as S['ActivitySummary']
  const RUNS = [
    ran('before', '2027-02-16T07:00:00Z'),
    ran('fri', '2027-02-19T07:00:00Z', 6000),
    ran('sun', '2027-02-21T08:00:00Z', 13000),
  ]
  const logged = (id: string, rpe: number, recordedAt = '2027-02-21T12:00:00Z'): S['RunEffort'] => ({
    activity_id: id,
    rpe,
    note: null,
    recorded_at: recordedAt,
  })
  /** Logged at the check-in version 2 was written after, at noon UTC on 18 February. */
  const atCheckIn = (id: string, rpe: number) => logged(id, rpe, '2027-02-18T09:00:00Z')

  beforeEach(() => {
    putMock.mockReset()
  })

  /** Every track run answers that it has no lane, and could have one. */
  function mockNoLanes(): void {
    const plans = getMock.getMockImplementation()
    getMock.mockImplementation((path: string, init?: MockInit) =>
      path === '/api/activities/{activity_id}/track-lanes'
        ? Promise.resolve({
            data: { lanes: null, state: 'none', effect: null, official_distance_m: null, reason: null },
            error: undefined,
            response: new Response(),
          })
        : plans?.(path, init),
    )
  }

  it('lists each run since the last revision still without an effort with the session of its day, and counts them', async () => {
    mockPlans([summary()], [REVISED], RUNS, { efforts: [atCheckIn('before', 3), logged('sun', 4)] })
    renderPlan('/plan', TODAY)

    const card = await findSection('How the runs felt')
    expect(card).toHaveTextContent(
      'The runs without an effort since the last revision, which read up to Thursday 18 February, and earlier ones of the last 28 days.',
    )
    expect(within(card).getByText('1 to rate')).toBeInTheDocument()
    const rows = within(card).getAllByRole('listitem')
    expect(rows.map((r) => within(r).getAllByRole('link')[0]?.textContent)).toEqual(['Friday 19 February, 08:00 · 6.0 km'])
    expect(within(card).queryByRole('group', { name: 'How hard Sunday 21 February felt' })).toBeNull()
    expect(within(card).getByRole('button', { name: 'What the numbers mean' })).toBeInTheDocument()
  })

  it.each([
    ['a phone', false, ['Next session', 'How the runs felt', 'This week', 'Am I on track?', 'The plan']],
    ['a desktop', true, ['Next session', 'This week', 'Am I on track?', 'The plan', 'How the runs felt']],
  ])('stands second on a phone and last on a desktop, where it moves no other card: %s', async (_, wide, order) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: wide && query.startsWith('(min-width'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    mockPlans([summary()], [REVISED], RUNS, { efforts: [atCheckIn('before', 3), logged('sun', 4)] })
    const { container } = renderPlan('/plan', TODAY)
    await findSection('How the runs felt')
    expect(tabTitles(container, 'summary').slice(0, 5)).toEqual(order)
    vi.unstubAllGlobals()
  })

  it('also lists a run the last check-in left without an effort', async () => {
    mockPlans([summary()], [REVISED], RUNS, { efforts: [logged('sun', 4)] })
    renderPlan('/plan', TODAY)

    const card = await findSection('How the runs felt')
    expect(within(card).getByText('2 to rate')).toBeInTheDocument()
    const rows = within(card).getAllByRole('listitem')
    expect(rows.map((r) => within(r).getAllByRole('link')[0]?.textContent)).toEqual([
      'Tuesday 16 February, 08:00 · 8.0 km',
      'Friday 19 February, 08:00 · 6.0 km',
    ])
    expect(within(card).getByRole('group', { name: 'How hard Tuesday 16 February felt' })).toBeInTheDocument()
  })

  it('stores a tapped value for the run, through the effort route', async () => {
    mockPlans([summary()], [REVISED], RUNS, { efforts: [atCheckIn('before', 3)] })
    // The server holds the effort from then on, which the refetch after the write reads.
    putMock.mockImplementation(() => {
      mockPlans([summary()], [REVISED], RUNS, { efforts: [atCheckIn('before', 3), logged('fri', 6)] })
      return Promise.resolve({ data: logged('fri', 6), error: undefined, response: new Response() })
    })
    renderPlan('/plan', TODAY)

    const card = await findSection('How the runs felt')
    expect(within(card).getByText('2 to rate')).toBeInTheDocument()
    const friday = within(card).getByRole('group', { name: 'How hard Friday 19 February felt' })
    fireEvent.click(within(friday).getByRole('button', { name: '6' }))
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith('/api/activities/{activity_id}/effort', {
        params: { path: { activity_id: 'fri' } },
        body: { rpe: 6, note: null },
      }),
    )
    expect(await within(card).findByText('1 to rate')).toBeInTheDocument()
  })

  it('asks a track run without a lane for it, before its effort, and leaves both optional', async () => {
    const onTrack = { ...ran('fri', '2027-02-19T07:00:00Z', 6000), surface: 'track', recorded_distance_m: null } as S['ActivitySummary']
    mockPlans([summary()], [REVISED], [onTrack, ran('sun', '2027-02-21T08:00:00Z')], { efforts: [atCheckIn('before', 3)] })
    mockNoLanes()
    renderPlan('/plan', TODAY)

    const card = await findSection('How the runs felt')
    const lane = await within(card).findByRole('group', { name: 'Average lane Friday 19 February' })
    expect(within(lane).getByLabelText('Reps')).toHaveValue('')
    const effort = within(card).getByRole('group', { name: 'How hard Friday 19 February felt' })
    expect(lane.compareDocumentPosition(effort) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(effort).getByRole('button', { name: '6' })).toBeEnabled()
    // The road run is asked for nothing but its effort.
    expect(within(card).getAllByRole('group', { name: /^Average lane/ })).toHaveLength(1)
  })

  it('drops a run from the card when its effort is saved, and the card with the last one', async () => {
    mockPlans([summary()], [REVISED], RUNS, { efforts: [atCheckIn('before', 3), logged('fri', 3)] })
    putMock.mockImplementation(() => {
      mockPlans([summary()], [REVISED], RUNS, {
        efforts: [atCheckIn('before', 3), logged('fri', 3), logged('sun', 6)],
      })
      return Promise.resolve({ data: logged('sun', 6), error: undefined, response: new Response() })
    })
    renderPlan('/plan', TODAY)

    const card = await findSection('How the runs felt')
    expect(within(card).getByText('1 to rate')).toBeInTheDocument()
    const sunday = within(card).getByRole('group', { name: 'How hard Sunday 21 February felt' })
    fireEvent.click(within(sunday).getByRole('button', { name: '6' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'How the runs felt' })).toBeNull())
    expect(screen.queryByText('All rated')).toBeNull()
  })

  it('draws no card for a finished goal, though its runs have no effort', async () => {
    mockPlans([summary({ status: 'closed' })], [{ ...REVISED, status: 'closed' }], RUNS)
    const { queryClient } = renderPlan('/plan', TODAY)
    await findSection('Next session')
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.queryByRole('heading', { name: 'How the runs felt' })).toBeNull()
  })

  it('keeps a run listed, with the error, when saving its effort fails', async () => {
    mockPlans([summary()], [REVISED], RUNS, { efforts: [atCheckIn('before', 3), logged('fri', 3)] })
    putMock.mockResolvedValue({ data: undefined, error: { detail: 'The log is locked' }, response: new Response(null, { status: 500 }) })
    renderPlan('/plan', TODAY)

    const card = await findSection('How the runs felt')
    const sunday = within(card).getByRole('group', { name: 'How hard Sunday 21 February felt' })
    fireEvent.click(within(sunday).getByRole('button', { name: '6' }))
    expect(await within(card).findByRole('alert')).toBeInTheDocument()
    expect(within(card).getByText('1 to rate')).toBeInTheDocument()
    expect(within(card).getByRole('group', { name: 'How hard Sunday 21 February felt' })).toBeInTheDocument()
  })

  it("asks how a done session's run felt in its dialog", async () => {
    mockPlans([summary()], [REVISED], RUNS, { efforts: [logged('sun', 4)] })
    putMock.mockResolvedValue({ data: logged('sun', 5), error: undefined, response: new Response() })
    renderPlan('/plan?session=w2-long', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '13 km easy' })
    const felt = await within(dialog).findByRole('group', { name: 'How hard the run felt' })
    expect(within(dialog).getByRole('heading', { name: 'How it felt' })).toBeInTheDocument()
    expect(within(felt).getByRole('button', { pressed: true })).toHaveTextContent('4')
    fireEvent.click(within(felt).getByRole('button', { name: '5' }))
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(
        '/api/activities/{activity_id}/effort',
        expect.objectContaining({ params: { path: { activity_id: 'sun' } } }),
      ),
    )
  })

  it("asks for a track run's lane in its session's dialog, though the run has its effort", async () => {
    const onTrack = { ...ran('sun', '2027-02-21T08:00:00Z', 13000), surface: 'track', recorded_distance_m: null } as S['ActivitySummary']
    mockPlans([summary()], [REVISED], [onTrack], { efforts: [logged('sun', 4)] })
    mockNoLanes()
    renderPlan('/plan?session=w2-long', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '13 km easy' })
    const lane = await within(dialog).findByRole('group', { name: /^Average lane/ })
    expect(within(lane).getByLabelText('Reps')).toBeEnabled()
  })

  it('asks about each run of a done session that counts two, naming each', async () => {
    const twice = [...RUNS, ran('sun-pm', '2027-02-21T16:00:00Z', 3000)]
    mockPlans([summary()], [REVISED], twice)
    renderPlan('/plan?session=w2-long', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '13 km easy' })
    const groups = await within(dialog).findAllByRole('group', { name: /^How hard the run of / })
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'How hard the run of Sun 21 Feb 2027 09:00 · 13.0 km felt',
      'How hard the run of Sun 21 Feb 2027 17:00 · 3.0 km felt',
    ])
  })

  it('asks nothing in the dialog of a session still to come', async () => {
    mockPlans([summary()], [REVISED], RUNS)
    renderPlan('/plan?session=w3-long', TODAY)

    const dialog = await screen.findByRole('dialog', { name: '13 km easy' })
    expect(within(dialog).queryByRole('heading', { name: 'How it felt' })).toBeNull()
  })
})
