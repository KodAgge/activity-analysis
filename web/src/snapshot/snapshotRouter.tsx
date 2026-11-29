import {
  Outlet,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router'
import type { RouterHistory } from '@tanstack/react-router'
import { validatePlanSearch } from '../api/planSearch'
import { NotInSnapshot, SnapshotPlan, SnapshotShell } from './SnapshotApp'
import type { SnapshotData } from './snapshotData'

/**
 * The plan snapshot's routes: the one goal it holds, at `/plan/$goalId`,
 * drawn by the app's own `Plan` view, which `/` and `/plan` open.
 *
 * Hash history by default, since a page opened from a file cannot change
 * its path, only its fragment; a session's detail is `?session=` in the
 * fragment, so the phone's back button still closes it. Any other route,
 * an activity a run chip links to or another goal, is the
 * not-in-snapshot page.
 */
export function createSnapshotRouter(snapshot: SnapshotData, history: RouterHistory = createHashHistory()) {
  const goalId = snapshot.goal_id

  const rootRoute = createRootRoute({
    component: () => (
      <SnapshotShell snapshot={snapshot}>
        <Outlet />
      </SnapshotShell>
    ),
    notFoundComponent: () => <NotInSnapshot goalId={goalId} />,
  })

  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    beforeLoad: () => {
      throw redirect({ to: '/plan/$goalId', params: { goalId }, replace: true })
    },
  })

  // `/plan` opens the embedded goal, the one `snapshot.py`'s `displayed_goal` picks, so the
  // page asks only for what the snapshot holds.
  const planRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan',
    validateSearch: validatePlanSearch,
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/plan/$goalId', params: { goalId }, search, replace: true })
    },
  })

  const planGoalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan/$goalId',
    validateSearch: validatePlanSearch,
    component: () => <SnapshotPlan goalId={goalId} />,
  })

  return createRouter({
    routeTree: rootRoute.addChildren([indexRoute, planRoute, planGoalRoute]),
    history,
  })
}
