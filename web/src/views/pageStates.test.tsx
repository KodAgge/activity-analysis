import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { router as appRouter } from '../router'

vi.mock('../api/client', () => ({
  api: { GET: vi.fn() },
}))

/** The app's own route tree at an address, so a page missing from it fails here. */
function renderAt(path: string) {
  const router = createRouter({
    routeTree: appRouter.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

type ApiGetResult = Awaited<ReturnType<typeof api.GET>>

describe('a page that has nothing to show yet', () => {
  beforeEach(() => {
    vi.mocked(api.GET).mockImplementation(() => new Promise<ApiGetResult>(() => undefined))
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['/', 'Overview'],
    ['/activities', 'Activities'],
    ['/activities/0a1b2c3d4e5f6a7b', 'Activity'],
    ['/records', 'Records'],
    ['/routes/0a1b2c3d4e5f6a7b', 'Route'],
    ['/trends', 'Trends'],
    ['/distributions', 'Distributions'],
    ['/territory', 'Territory'],
    ['/plan', 'Plan'],
  ])('%s keeps its title over the loading line', async (path, title) => {
    renderAt(path)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.getAllByText(/^Loading/).length).toBeGreaterThan(0)
  })

  it('says a wrong address is one, and links to the Overview', async () => {
    renderAt('/no-such-page')
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Overview' })).toHaveAttribute('href', '/')
  })
})
