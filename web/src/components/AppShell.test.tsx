import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { components } from '../api/schema'
import { AppShell } from './AppShell'
import { healthFixture, jsonResult } from '../testFixtures'

vi.mock('../api/client', () => ({
  api: { GET: vi.fn() },
}))

type Health = components['schemas']['Health']

function mockHealth(health: Health) {
  vi.mocked(api.GET).mockResolvedValue(jsonResult(health))
}

/**
 * AppShell is rendered as the root route's component, so its `Link`s need a
 * real (if tiny) router underneath them rather than a bare render: `Link`
 * resolves against the router context, and a router built with no routes at
 * all would make every assertion here vacuous.
 */
function renderShell(initialPath = '/') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  const rootRoute = createRootRoute({
    component: () => (
      <AppShell>
        <Outlet />
      </AppShell>
    ),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <p>overview stub</p>,
  })
  const activitiesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/activities',
    component: () => <p>activities stub</p>,
  })
  const trendsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/trends',
    component: () => <p>trends stub</p>,
  })
  const recordsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/records',
    component: () => <p>records stub</p>,
  })
  const routeViewRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/routes/$routeId',
    component: () => <p>route stub</p>,
  })
  const territoryRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/territory',
    component: () => <p>territory stub</p>,
  })
  const planRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan',
    component: () => <p>plan stub</p>,
  })
  const planGoalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan/$goalId',
    component: () => <p>plan goal stub</p>,
  })
  const routeTree = rootRoute.addChildren([
    planRoute,
    planGoalRoute,
    territoryRoute,
    indexRoute,
    activitiesRoute,
    recordsRoute,
    routeViewRoute,
    trendsRoute,
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe('AppShell', () => {
  beforeEach(() => {
    vi.mocked(api.GET).mockReset()
  })

  it('shows every view as a navigable link', async () => {
    mockHealth(healthFixture())

    renderShell()

    expect(await screen.findByRole('link', { name: 'Overview' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Activities' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Records' })).toHaveAttribute('href', '/records')
    expect(screen.getByRole('link', { name: 'Trends' })).toHaveAttribute('href', '/trends')
  })

  it('puts every destination in one named navigation landmark, in reading order', async () => {
    // The tab bar is the application's only navigation control now, and its
    // labels are the only text on it - each icon is `aria-hidden`, so a tab
    // that lost its label would still look like a tab and be unreachable by
    // name. Asserting the accessible names through the landmark is what
    // pins that, and the order is the order the views are meant to be read
    // in rather than an accident of markup.
    mockHealth(healthFixture())

    renderShell()

    const tabs = await screen.findByRole('navigation', { name: 'Views' })
    const names = within(tabs)
      .getAllByRole('link')
      .map((link) => link.textContent)
    expect(names).toEqual([
      'Overview',
      'Activities',
      'Records',
      'Trends',
      'Distributions',
      'Territory',
      'Plan',
    ])
  })

  it('holds the last three behind a More tab that opens and closes their sheet', async () => {
    // On a phone the bar shows four tabs and More; the stylesheet hides
    // the sheet while closed, which jsdom does not apply, so this pins the
    // state the stylesheet keys on - the button's `aria-expanded` and the
    // sheet's class - and that the three links are the sheet's own.
    mockHealth(healthFixture())

    renderShell('/trends')

    const more = await screen.findByRole('button', { name: 'More' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    const sheet = document.getElementById(more.getAttribute('aria-controls') ?? '')
    expect(
      within(sheet ?? document.createElement('div'))
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Distributions', 'Territory', 'Plan'])
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveFocus()
    fireEvent.click(more)
    fireEvent.pointerDown(document.body)
    expect(more).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes the sheet when one of its links is followed', async () => {
    mockHealth(healthFixture())

    renderShell('/trends')

    const more = await screen.findByRole('button', { name: 'More' })
    fireEvent.click(more)
    fireEvent.click(screen.getByRole('link', { name: 'Territory' }))
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(await screen.findByText('territory stub')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Territory' })).toHaveAttribute('aria-current', 'page')
  })

  it('marks the current view in the nav', async () => {
    mockHealth(healthFixture())

    renderShell('/trends')

    const trends = await screen.findByRole('link', { name: 'Trends' })
    expect(trends).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current')
  })

  it("marks Plan current on a goal's own page, and More with it", async () => {
    mockHealth(healthFixture())

    renderShell('/plan/5k-2027-03-13')

    expect(await screen.findByRole('link', { name: 'Plan' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Plan' })).toHaveAttribute('href', '/plan')
    expect(screen.getByRole('button', { name: 'More' }).className).toMatch(/tabActive/)
  })

  it('marks Records current on a route view, which is reached from its Routes section', async () => {
    mockHealth(healthFixture())

    renderShell('/routes/0a1b2c3d4e5f6a7b')

    const records = await screen.findByRole('link', { name: 'Records' })
    expect(records).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Activities' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current')
  })

  it('leaves Records unmarked on a view that is neither Records nor a route', async () => {
    mockHealth(healthFixture())

    renderShell('/trends')

    expect(await screen.findByRole('link', { name: 'Records' })).not.toHaveAttribute('aria-current')
  })

  it('warns and names recompute when a stored analysis version does not match the expected one', async () => {
    mockHealth(
      healthFixture({
        stored_analysis_versions: [3],
        expected_analysis_version: 4,
        stale: true,
      }),
    )

    renderShell()

    const warning = await screen.findByRole('alert')
    // One line on screen, the rest a disclosure away. The message used to be
    // five lines of prose in a card floating over the Overview's bar chart,
    // which cost that chart its zero line; folding it is what let it move
    // back into the scroll without taking a plot with it.
    const summary = within(warning).getByText('The store is stale')
    expect(summary.tagName).toBe('SUMMARY')
    // Both halves of the fix survive the fold, not just the first: the
    // page holds every response it fetched until it is reloaded, so a
    // message that stopped at the command would leave the reader looking at
    // the same unchanged number.
    expect(warning).toHaveTextContent(/activity-analysis recompute/)
    expect(warning).toHaveTextContent(/reload this page/)
  })

  it('names ingest --force, not recompute, when a stored ingest version does not match', async () => {
    // `recompute` reads the canonical rows as they are, so it cannot clear an
    // ingest-version mismatch; naming it sent the reader round in a circle.
    mockHealth(
      healthFixture({
        stored_ingest_versions: [1, 2],
        expected_ingest_version: 2,
        stored_analysis_versions: [3],
        expected_analysis_version: 4,
        stale: true,
      }),
    )

    renderShell()

    const warning = await screen.findByRole('alert')
    expect(warning).toHaveTextContent(/activity-analysis ingest --force/)
    // A run loaded on its own is re-read from the copy the store keeps, not from an export.
    expect(warning).toHaveTextContent(/data\/raw\/single_runs/)
    // So is what pull downloaded from Garmin.
    expect(warning).toHaveTextContent(/data\/raw\/garmin_api/)
    expect(warning).toHaveTextContent(/reload this page/)
    expect(warning).not.toHaveTextContent(/activity-analysis recompute/)
    const announced = within(warning).getByText(/ingest --force.*reload this page/)
    expect(announced.closest('details')).toBeNull()
  })

  it.each([
    ['analysis', { stored_analysis_versions: [5], expected_analysis_version: 4 }],
    ['ingest', { stored_ingest_versions: [2, 3], expected_ingest_version: 2 }],
  ])(
    'names restarting serve, not a rebuild, when a stored %s version is newer than the server',
    async (_, versions) => {
      // A recompute or ingest by newer code than the running server writes
      // versions the server does not expect; rebuilding again writes the same
      // versions, so only a restart onto that code clears the warning.
      mockHealth(healthFixture({ ...versions, stale: true }))

      renderShell()

      const warning = await screen.findByRole('alert')
      expect(warning).toHaveTextContent(/Restart activity-analysis serve/)
      expect(warning).not.toHaveTextContent(/activity-analysis recompute/)
      expect(warning).not.toHaveTextContent(/ingest --force/)
      const announced = within(warning).getByText(/Restart activity-analysis serve.*reload this page/)
      expect(announced.closest('details')).toBeNull()
    },
  )

  it('announces the fix as well as the problem, not only once the disclosure is opened', async () => {
    mockHealth(healthFixture({ stale: true }))

    renderShell()

    const warning = await screen.findByRole('alert')
    // A closed `<details>` keeps its body out of the accessibility tree, so
    // a remedy that lives only inside it is never part of what the alert
    // announces. Some copy of both steps has to sit outside it.
    const announced = within(warning).getByText(/recompute.*reload this page/)
    expect(announced.closest('details')).toBeNull()
  })

  it('renders no warning when the stored and expected versions match', async () => {
    mockHealth(healthFixture())

    renderShell()

    // Wait for the health query to resolve before asserting on its absence,
    // or a pending query would make this pass for the wrong reason.
    await screen.findByText('overview stub')
    await act(async () => {
      await vi.mocked(api.GET).mock.results[0]?.value
    })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // Nor anything else of the store's: the count that ended every page is gone.
    expect(screen.queryByText(/1,944/)).not.toBeInTheDocument()
  })

  it('shows the real failure message when the backend is unreachable, not a generic fallback', async () => {
    // openapi-fetch does not resolve a rejected fetch() as { error: ... };
    // it rethrows it, so an unreachable backend surfaces as a real Error
    // rejection, not a {"detail": ...} body. This is the shape a mutation to
    // `describeApiError(null)` (or similar) would still pass 50/50 against,
    // since it never touches this path at all - it has to be tested through
    // the banner itself, against the real rejection shape, or it can regress
    // silently.
    vi.mocked(api.GET).mockRejectedValue(new TypeError('fetch failed'))

    renderShell()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('fetch failed')
    expect(alert).not.toHaveTextContent('an unknown error')
  })
})
