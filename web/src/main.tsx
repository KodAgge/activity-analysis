import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PlannerProvider } from './planner/PlannerProvider'
import { router } from './router'
import './theme/tokens.css'
import './theme/global.css'
import { startTheme } from './theme/theme'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Every response changes only when an `ingest` or a `recompute`
      // publishes a new derived generation, which the server serves from
      // its next request (docs/reference/api.md, "Connection model"). That
      // happens a few times a week, by a command the reader ran themselves,
      // so the page shows it on the next full load, which discards this
      // whole cache, and the empty-store and stale-store messages say to
      // reload. Any shorter staleTime would buy refetches of data that is
      // almost always identical - most visibly `refetchOnWindowFocus`
      // re-running `/api/health`'s 136 ms query (it counts 1.46 million
      // rows) every time the tab regains focus.
      staleTime: Infinity,
      // The default of 3 retries at 1s/2s/4s leaves the shell blank for
      // about 7s with the backend down, for an app whose only backend is a
      // process on the same machine (see docs/reference/api.md, "The
      // contract" - there is no authentication and no network in between).
      // One retry still tolerates a single dropped request without making a
      // stopped server look this slow to notice.
      retry: 1,
    },
  },
})

startTheme()

const rootElement = document.getElementById('root')
if (rootElement === null) {
  throw new Error("index.html is missing the '#root' element the app mounts into.")
}

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* The planning chat, for the app only: the plan snapshot renders the
          Plan view without it, as a file no server stands behind. */}
      <PlannerProvider>
        <RouterProvider router={router} />
      </PlannerProvider>
    </QueryClientProvider>
  </StrictMode>,
)
