import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { errorResult, jsonResult } from '../../testFixtures'
import { NextSession } from './NextSession'
import { OnTrack } from './OnTrack'
import { PlanCalendar } from './PlanCalendar'
import { sessionEntry } from './planMath'
import type { PlanVersion } from './planMath'
import { rulesResponse } from './rules.testUtil'
import { explanationOf } from '../../testAbout'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../../api/client', () => ({ api: { GET: getMock } }))

const REASON = 'The long run was routine before the trip.'
const WHOLE_PLAN = 'No free weekend for a race.'

/** One detailed week with a long run, written by the rules or before them. */
function version(over: { byRules: boolean }): PlanVersion {
  const long = {
    id: 'long',
    date: '2027-03-07',
    kind: 'long',
    title: 'Long run',
    description: '',
    planned_distance_m: 14000,
    steps: [],
    ...(over.byRules ? { rules: ['single-run'] } : {}),
  }
  return {
    goal: { goal_id: 'g', distance_m: 5000, target_time_s: 1500, race_date: '2027-03-13' },
    assessment: {
      summary: 'Verdict:\n- Possible',
      estimate_reasoning: '',
      verdict: 'possible',
      citations: [],
      ...(over.byRules ? { rules: ['improvement'] } : {}),
    },
    weeks: [
      {
        start_date: '2027-03-01',
        phase: 'build',
        focus: '',
        detailed: true,
        sessions: [long],
        ...(over.byRules ? { rules: ['easy-share'] } : {}),
      },
    ],
    outcomes: [],
    checkpoints: [],
    provenance: { number: 1, created_at: '2027-02-27T12:00:00Z', data_through: '2027-02-27' },
    ...(over.byRules
      ? {
          rule_exceptions: [
            { rule: 'single-run', week_start: '2027-03-01', reason: REASON },
            { rule: 'checkpoint-5k', week_start: null, reason: WHOLE_PLAN },
          ],
        }
      : {}),
  } as unknown as PlanVersion
}

function renderPlanParts(plan: PlanVersion) {
  const session = sessionEntry(plan, 'long')
  const page = () => (
    <>
      <OnTrack
        version={plan}
        standing={null}
        standingNote={null}
        raceDay={{ kind: 'toGo', days: 13 }}
        today={new Date(2027, 1, 28)}
      />
      <PlanCalendar
        version={plan}
        runsByDay={new Map()}
        changed={new Set()}
        today={new Date(2027, 1, 28)}
        onOpenSession={() => undefined}
      />
      <NextSession entry={session} today={new Date(2027, 1, 28)} ceilingPaces="loading" />
    </>
  )
  const router = createRouter({
    routeTree: createRootRoute({ component: page }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

/** The disclosure a summary names, closed as the page draws it. */
async function fold(name: string): Promise<HTMLDetailsElement> {
  const details = (await screen.findByText(name)).closest('details')
  if (details === null) throw new Error(`${name} is not a disclosure`)
  expect(details.open).toBe(false)
  return details
}

describe('the rules behind a plan', () => {
  beforeEach(() => {
    getMock.mockReset()
    getMock.mockResolvedValue(jsonResult(rulesResponse()))
  })

  it('shows every exception in the open and hides the rules with their grades and sources', async () => {
    renderPlanParts(version({ byRules: true }))
    // The week's, on the week and on the session that follows the rule, and the plan's on the assessment.
    const shown = await screen.findAllByText(/Exception to “Small steps in the longest run”/)
    expect(shown).toHaveLength(2)
    for (const line of shown) {
      expect(line.closest('li')).toHaveTextContent(REASON)
      expect(line).toBeVisible()
    }
    expect(screen.getByText(WHOLE_PLAN, { exact: false }).closest('details')).toBeNull()

    const week = explanationOf('Why week 1 looks like this')
    expect(week).toHaveTextContent('Mostly easy running')
    // The broken rule is explained too, though the week does not name it.
    expect(week).toHaveTextContent('Good support · Frandsen et al. 2025')
    expect(week.querySelector('a[href="https://doi.org/10.1136/bjsports-2024-109380"]')).not.toBeNull()
    // The next session's are in a fold, where its description would be.
    expect(await fold('Why this session')).toHaveTextContent('Small steps in the longest run')

    expect(await fold('Why this verdict')).toHaveTextContent('Our own judgement · Hopkins and Hewson 2001')
  })

  it('counts the rules broken on purpose in the weeks behind one row while it is closed', async () => {
    // Before the plan begins weeks 1 and 2 are open, 3 and 4 are behind one row, and 5 is the final one.
    const plan = version({ byRules: true })
    plan.weeks = ['01', '08', '15', '22', '29'].map((day) => ({
      ...plan.weeks[0],
      start_date: `2027-03-${day}`,
      sessions: day === '01' ? plan.weeks[0]?.sessions : [],
    })) as PlanVersion['weeks']
    plan.rule_exceptions = ['2027-03-08', '2027-03-15'].map((week_start) => ({ rule: 'week-distance', week_start, reason: REASON }))
    renderPlanParts(plan)
    const group = await screen.findByRole('button', { name: /^Weeks 3 to 4 / })
    expect(screen.getByText('1 rule broken on purpose')).toBeVisible()
    fireEvent.click(group)
    expect(screen.queryByText('1 rule broken on purpose')).toBeNull()
  })

  it('leaves a plan written before the rules as it was, and asks for none', async () => {
    const { container } = renderPlanParts(version({ byRules: false }))
    await screen.findByRole('heading', { level: 2, name: 'Calendar' })
    expect(container.querySelector('details')).toBeNull()
    expect(screen.queryByText(/Exception/)).toBeNull()
    expect(getMock.mock.calls.map(([path]) => path as string)).not.toContain('/api/plans/rules')
  })

  it('keeps the exceptions and their reasons when the rules cannot be loaded', async () => {
    getMock.mockResolvedValue(errorResult('down', 503))
    renderPlanParts(version({ byRules: true }))
    expect((await screen.findAllByText('Exception to a training rule:'))[0]?.closest('li')).toHaveTextContent(WHOLE_PLAN)
    await waitFor(() =>
      expect(explanationOf('Why week 1 looks like this')).toHaveTextContent('Could not load the training rules: down'),
    )
  })
})
