import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { statValue } from '../../testFixtures'
import { LatelyCard, type LatelyCardProps } from './LatelyCard'
import { explanationOf, inTheOpen } from '../../testAbout'

type LongestRun = components['schemas']['LongestRun']

function week(period_start: string, distance_m: number) {
  return { period_start, runs: 1, distance_m, moving_time_s: distance_m * 0.3 }
}

/** Two weeks, the second this one, with a run in it and a streak that ended long ago. */
const LATELY: LatelyCardProps = {
  weeks: [week('2026-01-26', 6000), week('2026-02-02', 8000)],
  last_four_weeks: { distance_m: 23000, change: null },
  streak: { current_weeks: 2, longest_weeks: 30, longest_ended_week: '2025-11-10' },
  consistency: { weeks_considered: 52, weeks_with_a_run: 47 },
  this_week_longest_run: null,
}

function longest(overrides: Partial<LongestRun> = {}): LongestRun {
  return { activity_id: 'abc123', distance_m: 8000, longest_prior_30d_m: 10000, longest_prior_30d_ratio: 0.8, ...overrides }
}

/** The longest run links to its page, so the card mounts inside a router; the card is waited for by its first figure. */
async function renderLately(overrides: Partial<LatelyCardProps> = {}) {
  const rootRoute = createRootRoute()
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <LatelyCard {...LATELY} {...overrides} />,
  })
  const activityRoute = createRoute({ getParentRoute: () => rootRoute, path: '/activities/$activityId', component: () => null })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, activityRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const view = render(<RouterProvider router={router} />)
  await screen.findByText('This week')
  return view
}

/** Everything under one of the three figures, as one string per line. */
function linesUnder(container: HTMLElement, index: number): (string | null)[] {
  const stat = container.querySelectorAll('dl > div')[index]
  return inTheOpen(stat).slice(2)
}

describe('LatelyCard', () => {
  it('leads with this week, the last four and the streak, with the weeks that held a run behind it', async () => {
    await renderLately()
    expect(statValue('This week')).toBe('8.0 km')
    expect(statValue('Last 4 weeks')).toBe('23.0 km')
    expect(statValue('Streak')).toBe('2 weeks')
    // A count out of a count, never a percentage.
    expect(explanationOf('About Streak').textContent).toBe('You ran in 47 of the last 52 weeks.')
  })

  it('leaves out the weeks that held a run in the first week of a store', async () => {
    await renderLately({ consistency: { weeks_considered: 1, weeks_with_a_run: 1 } })
    expect(screen.queryByText(/You ran in/)).toBeNull()
  })

  it.each([
    // The Sunday its last week ended on, across a month end.
    ['an ended streak', { current_weeks: 1, longest_weeks: 14, longest_ended_week: '2025-10-27' }, ['longest 14, to 2 Nov 2025']],
    ['the running streak', { current_weeks: 30, longest_weeks: 30, longest_ended_week: '2026-02-02' }, ['your longest yet']],
    // This week has no run yet, which does not end it.
    ['a streak up to last week', { current_weeks: 30, longest_weeks: 30, longest_ended_week: '2026-01-26' }, ['your longest yet']],
    // As long as the longest, but a streak of its own.
    ['an equal, older streak', { current_weeks: 3, longest_weeks: 3, longest_ended_week: '2025-10-27' }, ['longest 3, to 2 Nov 2025']],
    ['no streak at all', { current_weeks: 0, longest_weeks: 0, longest_ended_week: null }, []],
  ])('says how long the longest streak was, for %s', async (_, streak, expected) => {
    const { container } = await renderLately({ streak })
    expect(linesUnder(container, 2)).toEqual(expected)
  })

  describe('the comparison under Last 4 weeks', () => {
    const AGAINST = 'vs previous 4 weeks'

    it.each([
      ['more', { earlier_distance_m: 20000, change_m: 3000, change_ratio: 0.15 }, `+15% ${AGAINST}`],
      ['less', { earlier_distance_m: 46000, change_m: -23000, change_ratio: -0.5 }, `-50% ${AGAINST}`],
      ['the same', { earlier_distance_m: 23000, change_m: 0, change_ratio: 0 }, `No change ${AGAINST}`],
      ['a change that rounds away', { earlier_distance_m: 23050, change_m: -50, change_ratio: -0.0022 }, `No change ${AGAINST}`],
      ['too little before for a percentage', { earlier_distance_m: 2000, change_m: 21000, change_ratio: null }, `+21.0 km ${AGAINST}`],
      ['nothing before', { earlier_distance_m: 0, change_m: 23000, change_ratio: null }, 'no distance in the previous 4 weeks'],
    ])('says %s in words, and how the two are compared behind the mark', async (_, change, expected) => {
      const { container } = await renderLately({ last_four_weeks: { distance_m: 23000, change } })
      expect(linesUnder(container, 1)).toEqual([expected])
      expect(explanationOf('How the 4 weeks are compared')).toHaveTextContent('up to the day of your latest activity in both periods')
    })

    it('draws no line, and explains none, when the history does not reach back', async () => {
      const { container } = await renderLately()
      expect(linesUnder(container, 1)).toEqual([])
      expect(screen.queryByText(/latest activity/)).toBeNull()
    })
  })

  describe("the week's longest run", () => {
    it.each([
      ['shorter', longest(), '20% shorter than your longest in 30 days, 10.0\u00a0km.'],
      ['longer', longest({ distance_m: 11400, longest_prior_30d_ratio: 1.14 }), '14% longer than your longest in 30 days, 10.0\u00a0km.'],
      ['as long', longest({ distance_m: 10000, longest_prior_30d_ratio: 1.002 }), 'As long as your longest in 30 days, 10.0\u00a0km.'],
    ])('says it is %s against the 30 days before, over the scale, its source behind the mark', async (_, run, sentence) => {
      await renderLately({ this_week_longest_run: run })
      expect(screen.getByText(/Longest run this week/).closest('div')?.textContent).toContain(sentence)
      expect(screen.getByRole('link')).toHaveAttribute('href', '/activities/abc123')
      expect(screen.getByRole('img', { name: /of the longest run of the previous 30 days, 10\.0 km; the dashed line marks 110%/ })).toBeInTheDocument()
      expect(explanationOf('About the dashed line').textContent).toBe(
        'Dashed: 10% longer, from one observational study (Frandsen et al. 2025), not a rule.',
      )
    })

    it.each([
      ['had no run', 0, 'The first run in 30 days.'],
      ['are not known', null, 'The longest run of the 30 days before it is not known.'],
    ])('draws no scale when the 30 days before %s', async (_, longest_prior_30d_m, sentence) => {
      await renderLately({ this_week_longest_run: longest({ longest_prior_30d_m, longest_prior_30d_ratio: null }) })
      expect(screen.getByText(/Longest run this week/).closest('div')).toHaveTextContent(sentence)
      expect(screen.queryByRole('img')).toBeNull()
      expect(screen.queryByText(/^Dashed/)).toBeNull()
    })

    it('is left out before the first run of the week, and for a run with no distance', async () => {
      const { unmount } = await renderLately()
      expect(screen.queryByText(/Longest run/)).toBeNull()
      unmount()
      await renderLately({ this_week_longest_run: longest({ distance_m: null }) })
      expect(screen.queryByText(/Longest run/)).toBeNull()
    })
  })
})
