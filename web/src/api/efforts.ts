import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { api } from './client'
import { ApiError } from './errors'
import { dataOrThrow, queries } from './queries'
import type { components } from './schema'

/**
 * Setting and removing how hard a run felt: with a track run's lanes
 * (`trackLanes.ts`), the app's only writes outside the planner
 * (`planner/plannerApi.ts`).
 *
 * `PUT` and `DELETE /api/activities/{id}/effort` store the effort in the
 * athlete log through the same function `activity-analysis log effort`
 * calls, so the training plan reads what is set here
 * (`docs/reference/api.md`, "Run efforts").
 *
 * Every query is cached for good (`staleTime: Infinity` in `main.tsx`), so
 * after a write the efforts query is set to the answer at once, for the
 * tapped value to show without waiting, and then invalidated, so the list
 * is read again from the file as the server now holds it.
 */

export type RunEffort = components['schemas']['RunEffort']

/** The values an effort takes: RPE, 1 (very easy) to 10 (maximal), as `log effort --rpe` takes it. */
export const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

/** The longest note the server stores once trimmed, `athlete_log.MAX_EFFORT_NOTE_LENGTH`. */
export const MAX_EFFORT_NOTE_LENGTH = 500

/** Each logged effort by its run's activity id. */
export function effortsByRun(items: readonly RunEffort[]): Map<string, RunEffort> {
  return new Map(items.map((e) => [e.activity_id, e]))
}

const EFFORTS_KEY = queries.efforts().queryKey

type EffortsList = components['schemas']['EffortsOut']

function storeAnswer(client: QueryClient, update: (items: RunEffort[]) => RunEffort[]): void {
  client.setQueryData<EffortsList>(EFFORTS_KEY, (old) => (old === undefined ? old : { items: update(old.items) }))
}

export interface SetEffort {
  activityId: string
  rpe: number
  note: string | null
}

/** Sets a run's effort, replacing any it had. */
export function useSetEffort() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ activityId, rpe, note }: SetEffort) =>
      dataOrThrow(
        await api.PUT('/api/activities/{activity_id}/effort', {
          params: { path: { activity_id: activityId } },
          body: { rpe, note },
        }),
      ),
    onSuccess: (stored) => {
      storeAnswer(client, (items) => [...items.filter((e) => e.activity_id !== stored.activity_id), stored])
    },
    onSettled: () => client.invalidateQueries({ queryKey: EFFORTS_KEY }),
  })
}

/** Removes a run's effort. */
export function useClearEffort() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (activityId: string) => {
      const result = await api.DELETE('/api/activities/{activity_id}/effort', {
        params: { path: { activity_id: activityId } },
      })
      if (!result.response.ok) throw new ApiError(result.error, result.response.status)
      return activityId
    },
    onSuccess: (activityId) => {
      storeAnswer(client, (items) => items.filter((e) => e.activity_id !== activityId))
    },
    onSettled: () => client.invalidateQueries({ queryKey: EFFORTS_KEY }),
  })
}
