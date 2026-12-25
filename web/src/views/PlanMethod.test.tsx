import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuleRegistry } from '../components/plan/planRules'
import { rulesResponse } from '../components/plan/rules.testUtil'
import { errorResult, jsonResult } from '../testFixtures'
import type { PlanSummary } from '../components/plan/planMath'
import { PlanMethod } from './PlanMethod'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../api/client', () => ({ api: { GET: getMock } }))

function plan(status: PlanSummary['status'], distanceM: number): PlanSummary {
  return {
    goal_id: `${status}-${String(distanceM)}`,
    status,
    distance_m: distanceM,
    target_time_s: 3120,
    race_date: '2027-05-15',
    accepted_version: 1,
    pending_version: null,
  }
}

/** The page, over the plans the store holds, or a promise of their answer. */
function renderPage(registry: RuleRegistry | null, plans: PlanSummary[] | Promise<unknown> = []) {
  getMock.mockImplementation((path: string) => {
    if (path === '/api/plans') return Array.isArray(plans) ? Promise.resolve(jsonResult({ items: plans })) : plans
    return Promise.resolve(registry === null ? errorResult('down', 503) : jsonResult(registry))
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: PlanMethod }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

/** Waits out the timer TanStack Query draws an answer on, so a check of what must not change can fail. */
async function answersDrawn() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
}

/** The card, or the folded part, that a heading or a summary names. */
async function block(name: string): Promise<HTMLElement> {
  const label = await screen.findByText(name)
  const element = label.closest<HTMLElement>('section, details')
  if (element === null) throw new Error(`no block ${name}`)
  return element
}

describe('PlanMethod', () => {
  beforeEach(() => getMock.mockReset())
  afterEach(() => vi.unstubAllGlobals())

  it('takes its numbers and grades from the registry', async () => {
    const registry = rulesResponse()
    const change = (id: string, over: Partial<RuleRegistry['rules'][number]>) =>
      Object.assign(registry.rules.find((r) => r.id === id) ?? {}, over)
    change('easy-share', { grade: 'conflicting', values: { plan_min_pct: 71 } })
    change('week-distance', { values: { max_rise_pct: 20, weeks_back: 4 } })
    change('threshold-zones', { values: { zone_1_max_pct: 70, zone_2_max_pct: 75, zone_3_max_pct: 95, zone_4_max_pct: 100 } })
    change('length-10k', { values: { weeks_min: 21, weeks_max: 23 } })
    let answer: (plans: unknown) => void = () => {}
    renderPage(registry, new Promise((resolve) => (answer = resolve)))

    const shared = await block('What every plan does')
    expect(within(shared).getByText(/At least 71%/)).toHaveTextContent('Studies disagree')
    // On a phone one distance shows at a time, 5 km while the plans load.
    const distances = await block('By race distance')
    expect(distances).not.toHaveTextContent('21 to 23 weeks.')
    fireEvent.click(within(distances).getByRole('radio', { name: '10 km' }))
    expect(distances).toHaveTextContent('21 to 23 weeks.')
    // A plan that arrives after the tap does not undo it.
    answer(jsonResult({ items: [plan('active', 42195)] }))
    await answersDrawn()
    expect(within(distances).getByRole('radio', { name: '10 km' })).toBeChecked()
    // The examples are worked out from the limits: 30 km and a fifth, and three quarters of 160.
    expect(await block('Distances')).toHaveTextContent('at most 36 and 11 km')
    const zones = await block('Heart rate zones')
    expect(zones).toHaveTextContent('easy runs under 120.')
    expect(within(zones).getByRole('row', { name: /^2 70 to 75% 112 to 120/, hidden: true })).toBeInTheDocument()
  })

  it.each([
    ['the active plan’s distance', [plan('archived', 10000), plan('active', 21097.5)], 'Half'],
    ['5 km when that is none of the four', [plan('active', 15000)], '5 km'],
    ['5 km with no active plan', [plan('closed', 10000)], '5 km'],
  ])('opens on %s', async (_, plans, open) => {
    renderPage(rulesResponse(), plans)
    const distances = await block('By race distance')
    await answersDrawn()
    expect(within(distances).getByRole('radio', { name: open })).toBeChecked()
  })

  it('puts the four distances side by side where there is room', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const registry = rulesResponse()
    Object.assign(registry.rules.find((r) => r.id === 'length-10k') ?? {}, { values: { weeks_min: 21, weeks_max: 23 } })
    renderPage(registry)
    const table = within(await block('By race distance')).getByRole('table')
    const heads = within(table).getAllByRole('columnheader').map((head) => head.textContent)
    expect(heads).toEqual(['5 km', '10 km', 'Half marathon', 'Marathon'])
    // The corner cell and the row's own head are no column heads.
    const row = within(table).getAllByRole('row').find((each) => each.textContent?.includes('21 to 23 weeks.'))
    if (row === undefined) throw new Error('no row with the 10 km length')
    expect(within(row).getAllByRole('cell')[heads.indexOf('10 km')]).toHaveTextContent('21 to 23 weeks.')
  })

  it('folds each topic’s own rules and sources under it', async () => {
    const registry = rulesResponse()
    renderPage(registry)
    const card = await block('How your sessions are chosen')
    const folds = Array.from(card.querySelectorAll('details'))
    expect(folds).toHaveLength(5)
    for (const fold of folds) expect(fold.open).toBe(false)
    expect(card).not.toHaveTextContent('no longer used')
    expect(await block('Intervals and tempo')).toHaveTextContent('Main hard session, half marathon.')
    const strides = registry.sources.find((s) => s.id === 'daniels-strides')
    const links = Array.from((await block('Strides')).querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(links).toContain(strides?.url)
  })

  it('folds every rule and source by subject, studies before coaching', async () => {
    const registry = rulesResponse()
    renderPage(registry)
    const sources = await block('Sources')
    for (const rule of registry.rules) expect(sources).toHaveTextContent(rule.text)
    const links = Array.from(sources.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(new Set(links)).toEqual(new Set(registry.sources.map((s) => s.url)))

    const kinds = links.map((url) => registry.sources.find((s) => s.url === url)?.kind)
    expect(kinds.lastIndexOf('study')).toBeLessThan(kinds.indexOf('coaching'))

    const subjects = Array.from(sources.querySelectorAll('details'))
    expect(subjects.map((d) => d.querySelector('summary')?.lastChild?.textContent)).toEqual([
      'Studies for every plan',
      'Studies for 5 km plans',
      'Studies for 10 km plans',
      'Studies for half marathon plans',
      'Studies for marathon plans',
      'Studies for the verdict',
      'Coaching practice',
      'No source found',
    ])
    for (const subject of subjects) expect(subject.open).toBe(false)
    const text = (id: string) => registry.rules.find((r) => r.id === id)?.text ?? id
    expect(await block('Studies for every plan')).toHaveTextContent(text('single-run'))
    expect(await block('Studies for half marathon plans')).toHaveTextContent(text('taper-half'))
    expect(await block('Studies for the verdict')).toHaveTextContent(text('improvement'))
    expect(await block('No source found')).toHaveTextContent(text('recovery-week'))
  })

  it('says so when the rules cannot be loaded, with the way back still there', async () => {
    renderPage(null)
    expect(await screen.findByText(/Could not load the training rules/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the plan' })).toBeInTheDocument()
  })
})
