import { queryOptions } from '@tanstack/react-query'
import type { ActivitySearch } from './activitySearch'
import { validateActivitySearch } from './activitySearch'
import { api } from './client'
import { ApiError } from './errors'
import type { components } from './schema'

/** The endpoint's largest page, `le=200` on `/api/activities`' `limit`. */
const EVERY_ACTIVITY_PAGE = 200

/**
 * One TanStack Query options factory per endpoint.
 *
 * Two rules, both load-bearing:
 *
 * - The query key is the path plus the parameters object, so a different
 *   set of activity filters or a different activity id is a different cache
 *   entry rather than something a component has to invalidate by hand.
 * - Every `queryFn` throws on a failed response, through `dataOrThrow`, so
 *   TanStack Query sees a rejection and renders its error state. Returning
 *   `{ data: undefined }` on a failed request would instead render an empty
 *   chart or table, indistinguishable from a real empty result.
 *
 * `staleTime` and `retry` are not set per query here: every endpoint reads
 * the store as of its last `recompute`, so the same reasoning applies to
 * all of them identically. See the `QueryClient` construction in
 * `main.tsx` for that argument stated once rather than repeated per query.
 */

export type { ActivitySearch as ActivitiesFilters } from './activitySearch'

/**
 * A successful response's body, or an `ApiError` carrying the status.
 *
 * Failure is read from `response.ok`, not from whether `error` is truthy:
 * `openapi-fetch` resolves an error response with no body to `error: ''`,
 * or to `error: undefined` when it says `Content-Length: 0`, and a
 * truthiness check let both through as a query resolved to `undefined`. A
 * Vite dev server whose API is down answers every request with such a 502.
 *
 * Every failure carries its status, so a view that states a 404 as an
 * absence can tell it apart from a 503 or a network error; see
 * `api/errors.ts`'s `isNotFoundError`.
 */
export function dataOrThrow<D>(result: { data?: D; error?: unknown; response: Response }): D {
  if (!result.response.ok) throw new ApiError(result.error, result.response.status)
  // Only an empty success body leaves `data` undefined, and no endpoint
  // this application reads answers with one.
  return result.data as D
}

export const queries = {
  health: () =>
    queryOptions({
      queryKey: ['/api/health'],
      queryFn: async () => {
        const result = await api.GET('/api/health')
        return dataOrThrow(result)
      },
    }),

  sports: () =>
    queryOptions({
      queryKey: ['/api/sports'],
      queryFn: async () => {
        const result = await api.GET('/api/sports')
        return dataOrThrow(result)
      },
    }),

  overview: () =>
    queryOptions({
      queryKey: ['/api/overview'],
      queryFn: async () => {
        const result = await api.GET('/api/overview')
        return dataOrThrow(result)
      },
    }),

  records: () =>
    queryOptions({
      queryKey: ['/api/records'],
      queryFn: async () => {
        const result = await api.GET('/api/records')
        return dataOrThrow(result)
      },
    }),

  seasonBests: () =>
    queryOptions({
      queryKey: ['/api/records/seasons'],
      queryFn: async () => {
        const result = await api.GET('/api/records/seasons')
        return dataOrThrow(result)
      },
    }),

  athlete: () =>
    queryOptions({
      queryKey: ['/api/athlete'],
      queryFn: async () => {
        const result = await api.GET('/api/athlete')
        return dataOrThrow(result)
      },
    }),

  basemap: () =>
    queryOptions({
      queryKey: ['/api/basemap'],
      queryFn: async () => {
        const result = await api.GET('/api/basemap')
        return dataOrThrow(result)
      },
    }),

  plans: () =>
    queryOptions({
      queryKey: ['/api/plans'],
      queryFn: async () => {
        const result = await api.GET('/api/plans')
        return dataOrThrow(result)
      },
    }),

  /** The training rules plans are checked against and their sources, which a plan names by id. */
  planRules: () =>
    queryOptions({
      queryKey: ['/api/plans/rules'],
      queryFn: async () => {
        const result = await api.GET('/api/plans/rules')
        return dataOrThrow(result)
      },
    }),

  plan: (goalId: string) =>
    queryOptions({
      queryKey: ['/api/plans/{goal_id}', goalId],
      queryFn: async () => {
        const result = await api.GET('/api/plans/{goal_id}', {
          params: { path: { goal_id: goalId } },
        })
        // A goal id from a stale link is a 404 the Plan view states, not a
        // failure.
        return dataOrThrow(result)
      },
    }),

  /** The chance of reaching a goal's target, per day up to the last one `version` was the plan. */
  planOdds: (goalId: string, version: number) =>
    queryOptions({
      queryKey: ['/api/plans/{goal_id}/odds', goalId, version],
      queryFn: async () => {
        const result = await api.GET('/api/plans/{goal_id}/odds', {
          params: { path: { goal_id: goalId }, query: { version } },
        })
        return dataOrThrow(result)
      },
    }),

  /**
   * Every activity matching `filters`, not one page of them: the pages are
   * requested in turn at the endpoint's largest `limit` until `total` is
   * reached. For a view that needs the whole of a date range, such as the
   * plan's calendar, where a page cut short would silently drop the runs
   * past it. `limit` and `offset` are the paging's own, so any the caller
   * passes are dropped.
   */
  everyActivity: (filters: ActivitySearch) => {
    const { limit: _limit, offset: _offset, ...safe } = validateActivitySearch(filters)
    return queryOptions({
      queryKey: ['/api/activities', 'every', safe],
      queryFn: async () => {
        const items: components['schemas']['ActivitySummary'][] = []
        for (;;) {
          const data = dataOrThrow(
            await api.GET('/api/activities', {
              params: { query: { ...safe, limit: EVERY_ACTIVITY_PAGE, offset: items.length } },
            }),
          )
          items.push(...data.items)
          if (data.items.length === 0 || items.length >= data.total) return items
        }
      },
    })
  },

  activities: (filters: ActivitySearch) => {
    // `filters` is typed as the already-validated shape, but it is commonly
    // a route's `useSearch()` value, and that value can still carry raw,
    // unvalidated URL keys at runtime: TanStack Router overlays a route's
    // validated search onto the *raw* parent search rather than replacing
    // it, so a key `validateActivitySearch` already dropped once can
    // resurface here unchanged regardless of what the type claims (see the
    // comment on that function). This is the actual network boundary, so it
    // narrows again right before the request is built rather than trusting
    // its own parameter type.
    const safe = validateActivitySearch(filters)
    return queryOptions({
      queryKey: ['/api/activities', safe],
      queryFn: async () => {
        const result = await api.GET('/api/activities', {
          params: { query: { ...safe, tracks: true } },
        })
        return dataOrThrow(result)
      },
    })
  },

  activity: (activityId: string) =>
    queryOptions({
      queryKey: ['/api/activities/{activity_id}', activityId],
      queryFn: async () => {
        const result = await api.GET('/api/activities/{activity_id}', {
          params: { path: { activity_id: activityId } },
        })
        return dataOrThrow(result)
      },
    }),

  laps: (activityId: string) =>
    queryOptions({
      queryKey: ['/api/activities/{activity_id}/laps', activityId],
      queryFn: async () => {
        const result = await api.GET('/api/activities/{activity_id}/laps', {
          params: { path: { activity_id: activityId } },
        })
        return dataOrThrow(result)
      },
    }),

  /** A track run's lanes. A 404 for any other run, so ask only where `surface` is `track`. */
  trackLanes: (activityId: string) =>
    queryOptions({
      queryKey: ['/api/activities/{activity_id}/track-lanes', activityId],
      queryFn: async () => {
        const result = await api.GET('/api/activities/{activity_id}/track-lanes', {
          params: { path: { activity_id: activityId } },
        })
        return dataOrThrow(result)
      },
    }),

  /** The records that saving `lanes`, or removing the run's with `null`, would touch. */
  trackLaneRecords: (activityId: string, lanes: { rep: number; rest: number } | null) =>
    queryOptions({
      queryKey: ['/api/activities/{activity_id}/track-lanes/records', activityId, lanes?.rep ?? null, lanes?.rest ?? null],
      queryFn: async () => {
        const result = await api.GET('/api/activities/{activity_id}/track-lanes/records', {
          params: {
            path: { activity_id: activityId },
            query: lanes === null ? {} : { rep_lane: lanes.rep, rest_lane: lanes.rest },
          },
        })
        return dataOrThrow(result)
      },
      // What a save would do depends on what is stored, which a save changes.
      staleTime: 0,
      gcTime: 0,
    }),

  /** The heart rate recorded, for a sport with no 1 Hz grid. */
  heartRate: (activityId: string) =>
    queryOptions({
      queryKey: ['/api/activities/{activity_id}/heart-rate', activityId],
      queryFn: async () => {
        const result = await api.GET('/api/activities/{activity_id}/heart-rate', {
          params: { path: { activity_id: activityId } },
        })
        return dataOrThrow(result)
      },
    }),

  streams: (activityId: string) =>
    queryOptions({
      queryKey: ['/api/activities/{activity_id}/streams', activityId],
      queryFn: async () => {
        const result = await api.GET('/api/activities/{activity_id}/streams', {
          params: { path: { activity_id: activityId } },
        })
        // `ActivityDetail` tells a genuine 404 - a stated absence - apart
        // from a real failure (a 503, or a network error) that would
        // otherwise render identically, from the status `dataOrThrow`
        // carries. See `api/errors.ts`'s `ApiError` and `isNotFoundError`.
        return dataOrThrow(result)
      },
    }),

  trends: () =>
    queryOptions({
      queryKey: ['/api/trends'],
      queryFn: async () => {
        const result = await api.GET('/api/trends')
        return dataOrThrow(result)
      },
    }),

  fitness: () =>
    queryOptions({
      queryKey: ['/api/fitness'],
      queryFn: async () => {
        const result = await api.GET('/api/fitness')
        return dataOrThrow(result)
      },
    }),

  fitnessPopulations: () =>
    queryOptions({
      queryKey: ['/api/fitness/populations'],
      queryFn: async () => {
        const result = await api.GET('/api/fitness/populations')
        return dataOrThrow(result)
      },
    }),

  predictions: () =>
    queryOptions({
      queryKey: ['/api/predictions'],
      queryFn: async () => {
        const result = await api.GET('/api/predictions')
        return dataOrThrow(result)
      },
    }),

  predictionRaces: () =>
    queryOptions({
      queryKey: ['/api/predictions/races'],
      queryFn: async () => {
        const result = await api.GET('/api/predictions/races')
        return dataOrThrow(result)
      },
    }),

  predictionHistory: (distanceM: number) =>
    queryOptions({
      queryKey: ['/api/predictions/history', { distanceM }],
      queryFn: async () => {
        const result = await api.GET('/api/predictions/history', {
          params: { query: { distance_m: distanceM } },
        })
        return dataOrThrow(result)
      },
    }),

  progression: (distanceKey: string) =>
    queryOptions({
      queryKey: ['/api/progression/{distance_key}', { distanceKey }],
      queryFn: async () => {
        const result = await api.GET('/api/progression/{distance_key}', {
          params: { path: { distance_key: distanceKey } },
        })
        // As for `streams` above, the status matters here: the endpoint 404s for a distance with no efforts (`marathon` on
        // the real store) and for a key the extractor does not know, and
        // `DistanceChart` renders both as a stated absence rather than as the
        // failure a 503 or a network error is. See `api/errors.ts`.
        return dataOrThrow(result)
      },
    }),

  threshold: () =>
    queryOptions({
      queryKey: ['/api/threshold'],
      queryFn: async () => {
        const result = await api.GET('/api/threshold')
        return dataOrThrow(result)
      },
    }),

  ceilingPaces: () =>
    queryOptions({
      queryKey: ['/api/ceiling-paces'],
      queryFn: async () => {
        const result = await api.GET('/api/ceiling-paces')
        return dataOrThrow(result)
      },
    }),

  // `runs: false` leaves the per-run rows out, for a reader of the daily and
  // weekly series alone: their heart rate histograms are most of the body.
  trainingLoad: (range: { from?: string; to?: string; runs?: boolean; decay?: boolean } = {}) =>
    queryOptions({
      queryKey: ['/api/training-load', range.from ?? null, range.to ?? null, range.runs ?? true, range.decay ?? true],
      queryFn: async () => {
        const result = await api.GET('/api/training-load', { params: { query: range } })
        return dataOrThrow(result)
      },
    }),

  /** The athlete's body entries within inclusive local dates, both optional; read from the file on every request. */
  athleteLog: (range: { from?: string; to?: string } = {}) =>
    queryOptions({
      queryKey: ['/api/athlete-log', range.from ?? null, range.to ?? null],
      queryFn: async () => {
        const result = await api.GET('/api/athlete-log', { params: { query: range } })
        return dataOrThrow(result)
      },
    }),

  /**
   * Every run effort the athlete logged, read from the athlete log on every
   * request. The one query a write changes: `api/efforts.ts` updates and
   * invalidates it after each, since nothing here goes stale on its own.
   */
  efforts: () =>
    queryOptions({
      queryKey: ['/api/efforts'],
      queryFn: async () => {
        const result = await api.GET('/api/efforts')
        return dataOrThrow(result)
      },
    }),

  distributions: () =>
    queryOptions({
      queryKey: ['/api/distributions'],
      queryFn: async () => {
        const result = await api.GET('/api/distributions')
        return dataOrThrow(result)
      },
    }),

  routes: () =>
    queryOptions({
      queryKey: ['/api/routes'],
      queryFn: async () => {
        const result = await api.GET('/api/routes')
        return dataOrThrow(result)
      },
    }),

  territory: () =>
    queryOptions({
      queryKey: ['/api/territory'],
      queryFn: async () => {
        const result = await api.GET('/api/territory')
        return dataOrThrow(result)
      },
    }),

  route: (routeId: string) =>
    queryOptions({
      queryKey: ['/api/routes/{route_id}', routeId],
      queryFn: async () => {
        const result = await api.GET('/api/routes/{route_id}', {
          params: { path: { route_id: routeId } },
        })
        // As for `streams` and `progression` above, the status matters: an
        // unknown route id is a 404, which the route view states as an
        // absence, while a 503 or a network error is a failure. A route's id
        // is its earliest run's activity id, so a recompute that regroups
        // the runs can retire an id a bookmark still holds - the 404 is
        // ordinary, not a fault.
        return dataOrThrow(result)
      },
    }),
}
