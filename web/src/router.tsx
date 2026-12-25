import { Outlet, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router'
import { activitySearchRedirectTarget, validateActivitySearch } from './api/activitySearch'
import { distributionSearchRedirectTarget, validateDistributionSearch } from './api/distributionSearch'
import { overviewSearchRedirectTarget, validateOverviewSearch } from './api/overviewSearch'
import { planSearchRedirectTarget, validatePlanSearch } from './api/planSearch'
import { OPEN_DISTANCE_ID, recordsSearchRedirectTarget, validateRecordsSearch } from './api/recordsSearch'
import { territorySearchRedirectTarget, validateTerritorySearch } from './api/territorySearch'
import { trendsSearchRedirectTarget, validateTrendsSearch, type TrendsRouteSearch } from './api/trendsSearch'
import { AppShell } from './components/AppShell'
import { ActivityDetail } from './views/ActivityDetail'
import { Activities } from './views/Activities'
import { Distributions } from './views/Distributions'
import { NotFound } from './views/NotFound'
import { Overview } from './views/Overview'
import { Plan } from './views/Plan'
import { PlanMethod } from './views/PlanMethod'
import { Records } from './views/Records'
import { RouteDetail } from './views/RouteDetail'
import { Territory } from './views/Territory'
import { Trends } from './views/Trends'

const rootRoute = createRootRoute({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  notFoundComponent: NotFound,
})

/**
 * Inline stubs, deliberately not real view components: tasks 5, 6 and 7 each
 * add one of `views/Overview.tsx`, `views/Activities.tsx` and
 * `views/ActivityDetail.tsx` and swap the stub below for a real import. A
 * stub file already sitting at that path would turn each of those additions
 * into a modification and bury the real component in a diff of deletions.
 *
 * Tasks 5, 6 and 7 have landed, so the index, `/activities` and
 * `/activities/$activityId` routes below are all real imports now.
 */
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  // The time in zone chart's grouping, `zones`; absent is by month, so the
  // redirect only strips an unknown key, an unknown grouping or the default
  // written out.
  validateSearch: validateOverviewSearch,
  beforeLoad: ({ location }) => {
    const target = overviewSearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/', search: target, replace: true })
    }
  },
  component: Overview,
})

const activitiesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activities',
  validateSearch: validateActivitySearch,
  /**
   * `validateSearch`'s return value narrows the type of `useSearch()`, but
   * TanStack Router merges it back over the raw parent search rather than
   * replacing it (see the comment on `validateActivitySearch`). In practice
   * that merge already self-corrects a key this route's validator sets to a
   * *different* valid value - a clamped `limit=9999` already reads as `200`
   * on the merged `search` a component would see, because the validated
   * value wins the merge for a key both sides share. It does not correct a
   * key the validator drops entirely - an unknown param, a non-numeric
   * `limit`, an invalid enum or date - because then there is no validated
   * value to win with, and the raw one survives untouched. Either way, the
   * *URL itself* never changes on its own: a limit of `9999` in the address
   * bar stays `9999` even though the app is really using `200`, which is
   * wrong to bookmark or share, and a genuinely dropped key stays visible
   * and sticky through `navigate({ search: prev => ... })`.
   *
   * `beforeLoad` runs after `validateSearch` but before anything renders, so
   * redirecting here - only when `activitySearchRedirectTarget` says the
   * URL's own raw search actually differs from its validated form - is what
   * makes the address bar and every downstream `useSearch()` agree with
   * each other and with what `queries.activities` actually requests, not
   * just the one request it itself builds.
   */
  beforeLoad: ({ location }) => {
    const target = activitySearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/activities', search: target, replace: true })
    }
  },
  component: Activities,
})

/**
 * Reads no search params, so it has no `validateSearch` and no cleaning
 * `beforeLoad`. A search param added here needs both, copied from
 * `activitiesRoute` above: see "The validator that drops a key silently
 * loses it" in docs/reference/frontend.md.
 */
const activityDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activities/$activityId',
  component: ActivityDetail,
})

/**
 * Declared after `/activities/$activityId` and matched on a literal path, so
 * there is no ambiguity between them: `/records` is not a child of
 * `/activities` and cannot be read as an activity id. `year` and `distance`
 * are optional, absent being the all-time ladder with its default distance
 * open, so the redirect only strips an unknown key, a malformed year or an
 * empty distance. It carries the hash across, which `/progression` below
 * leads here with.
 */
const recordsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/records',
  validateSearch: validateRecordsSearch,
  beforeLoad: ({ location }) => {
    const target = recordsSearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/records', search: target, hash: location.hash, replace: true })
    }
  },
  component: Records,
})

/**
 * One route, reached from the Records view's Routes section and from the
 * route line on each of its runs. Declared after `/records`, on a literal
 * `/routes` prefix that nothing else uses, so it cannot be read as an
 * activity id or collide with another view.
 */
const routeDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/routes/$routeId',
  component: RouteDetail,
})

/**
 * The trend charts, in three tabs over a period the reader picks. A literal
 * path, as `/records` is. Absent is the Fitness tab over the last 12 months,
 * so the redirect only strips an unknown key or a malformed range, and it
 * carries the hash across because the activity page links to
 * `/trends#decoupling`.
 */
const trendsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trends',
  validateSearch: (search: Record<string, unknown>): TrendsRouteSearch => validateTrendsSearch(search),
  beforeLoad: ({ location }) => {
    const target = trendsSearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/trends', search: target, hash: location.hash, replace: true })
    }
  },
  component: Trends,
})

/**
 * The page that drew every effort at one distance, joined into Records on
 * 2026-12-23. An old link leads to Records with its distance open, and the
 * hash scrolls to it.
 */
const progressionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/progression',
  beforeLoad: ({ location }) => {
    const { distance } = validateRecordsSearch(location.search)
    throw redirect({
      to: '/records',
      search: distance === undefined ? {} : { distance },
      hash: OPEN_DISTANCE_ID,
      replace: true,
    })
  },
})

/**
 * On its own literal path, with typed search state: `validateSearch` plus a
 * `beforeLoad` redirect exactly as `/activities` has.
 */
const distributionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/distributions',
  validateSearch: validateDistributionSearch,
  beforeLoad: ({ location }) => {
    const target = distributionSearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/distributions', search: target, replace: true })
    }
  },
  component: Distributions,
})

/**
 * The claimed ground. Its one search key, `region`, is optional - the
 * default is the largest region, which only the payload knows - so the
 * redirect only strips an unknown key or an empty region.
 */
const territoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/territory',
  validateSearch: validateTerritorySearch,
  beforeLoad: ({ location }) => {
    const target = territorySearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/territory', search: target, replace: true })
    }
  },
  component: Territory,
})

/**
 * The training plan: `/plan` opens on the plan being trained to, the active
 * goal, and `/plan/$goalId` on one goal, both on the same view. `version` is
 * optional, as Territory's region is, so the redirect only strips an
 * unknown key or a malformed number.
 */
const planRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plan',
  validateSearch: validatePlanSearch,
  beforeLoad: ({ location }) => {
    const target = planSearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/plan', search: target, replace: true })
    }
  },
  component: Plan,
})

const planGoalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plan/$goalId',
  validateSearch: validatePlanSearch,
  beforeLoad: ({ location, params }) => {
    const target = planSearchRedirectTarget(location.search)
    if (target !== null) {
      throw redirect({ to: '/plan/$goalId', params, search: target, replace: true })
    }
  },
  component: Plan,
})

/**
 * How a plan is made. A literal path wins over `/plan/$goalId`, so `propose`
 * refuses a goal with the id `method`. It reads no search params.
 */
const planMethodRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plan/method',
  component: PlanMethod,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  activitiesRoute,
  activityDetailRoute,
  recordsRoute,
  routeDetailRoute,
  trendsRoute,
  progressionRoute,
  distributionsRoute,
  territoryRoute,
  planRoute,
  planGoalRoute,
  planMethodRoute,
])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
