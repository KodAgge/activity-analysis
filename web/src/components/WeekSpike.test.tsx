import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import type { components } from '../api/schema'
import { WeekSpike } from './WeekSpike'

type WeekSpikeOut = components['schemas']['WeekSpike']

/** The line links to the run, so it mounts inside a real router; see Decoupling.test.tsx. */
function renderInRouter(children: ReactNode) {
  const rootRoute = createRootRoute()
  const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => <>{children}</> })
  const activityRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/activities/$activityId',
    component: () => <div>activity</div>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, activityRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(<RouterProvider router={router} />)
}

function spike(overrides: Partial<WeekSpikeOut> = {}): WeekSpikeOut {
  return {
    activity_id: 'abc123',
    start_time_utc: '2026-11-12T06:00:00Z',
    utc_offset_s: 3600,
    distance_m: 11400,
    longest_prior_30d_m: 10000,
    longest_prior_30d_ratio: 1.14,
    ...overrides,
  }
}

describe('WeekSpike', () => {
  it("names the week's biggest step, links to its run and draws the reference line", async () => {
    renderInRouter(<WeekSpike spike={spike()} />)
    expect(await screen.findByText('Biggest step this week')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '12 Nov 2026, 11.4 km' })).toHaveAttribute(
      'href',
      '/activities/abc123',
    )
    expect(screen.getByText('14% longer than any run in the previous 30 days')).toBeInTheDocument()
    expect(screen.getByText('10% longer')).toBeInTheDocument()
  })

  it('says the run was the first in 30 days when nothing came before it', async () => {
    renderInRouter(<WeekSpike spike={spike({ longest_prior_30d_m: 0, longest_prior_30d_ratio: null })} />)
    expect(await screen.findByText('The first run in 30 days')).toBeInTheDocument()
  })

  it('renders nothing when the week holds no run yet', () => {
    const { container } = render(<WeekSpike spike={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
