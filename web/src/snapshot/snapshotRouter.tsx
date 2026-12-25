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
import { PlanMethod } from '../views/PlanMethod'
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
 *
 * `/plan/method`, how a plan is made, is the app's own page, drawn from the
 * training rules the file embeds.
 *
 * The page's tabs are `?tab=` in the fragment too, so the phone's back
 * button steps back through them. The snapshot offers Summary, Progression
 * and Schedule: the last tab, every goal's versions, needs every goal,
 * so `Plan`, drawn with `allPlans={false}`, opens a `?tab=plans` on Summary.
 *
 * The page holds the requests of `snapshot.version` only,
 * so a `?version=N` for another is dropped from the fragment, and the page
 * shows what it does for a number no version has: the version it opens on.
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
    beforeLoad: ({ search, params }) => {
      if (search.version === undefined || search.version === snapshot.version) return
      const { version: _dropped, ...rest } = search
      throw redirect({ to: '/plan/$goalId', params: { goalId: params.goalId }, search: rest, replace: true })
    },
    component: () => <SnapshotPlan goalId={goalId} />,
  })

  const planMethodRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/plan/method',
    component: PlanMethod,
  })

  return createRouter({
    routeTree: rootRoute.addChildren([indexRoute, planRoute, planGoalRoute, planMethodRoute]),
    history,
  })
}
