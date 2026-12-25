import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from '../api/client'
import '../theme/tokens.css'
import '../theme/global.css'
import { startTheme } from '../theme/theme'
import { SnapshotProblem } from './SnapshotApp'
import { createSnapshotRouter } from './snapshotRouter'
import { SnapshotUnreadable, readSnapshot, snapshotMiddleware } from './snapshotData'

/**
 * The plan snapshot's entry, built by `vite.snapshot.config.ts` into
 * `dist/plan-snapshot.html`: the app's own Plan view, answered from the
 * responses embedded in the page instead of from a server.
 *
 * The middleware goes on the app's one client before anything renders, so
 * every query the Plan view makes is answered in the page and none reaches
 * the network.
 */
const rootElement = document.getElementById('root')
if (rootElement === null) {
  throw new Error("plan-snapshot.html is missing the '#root' element the page mounts into.")
}
const root = createRoot(rootElement)
startTheme()

try {
  const snapshot = readSnapshot(document)
  api.use(
    snapshotMiddleware(snapshot.responses, (key) => {
      console.warn(`plan snapshot: no response for ${key}`)
    }),
  )
  // Nothing in a snapshot changes, and a request it does not hold fails
  // the same way every time, so nothing is refetched or retried.
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createSnapshotRouter(snapshot)} />
      </QueryClientProvider>
    </StrictMode>,
  )
} catch (error) {
  if (!(error instanceof SnapshotUnreadable)) throw error
  root.render(<SnapshotProblem message={error.message} />)
}
