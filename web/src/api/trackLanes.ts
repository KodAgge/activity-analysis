import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from './client'
import { ApiError } from './errors'
import { dataOrThrow, queries } from './queries'
import type { components } from './schema'

/**
 * Setting and removing the lanes a track run was run in.
 *
 * `PUT` and `DELETE /api/activities/{id}/track-lanes` store the lanes in the
 * file `activity-analysis correct lanes` writes. Neither changes a number
 * on any page: the next `recompute` does (`docs/reference/api.md`, "Track
 * lanes"), so only this one query is read again after a write, and its
 * `state` says whether the recompute is still to come.
 */

export type TrackLanes = components['schemas']['TrackLanesOut']

/** 1 to 8 in halves, as `corrections.Lanes` takes them; a half is between two lanes. */
export const LANES: readonly number[] = Array.from({ length: 15 }, (_, i) => 1 + i / 2)

/** The rest lane until another is chosen, `corrections.DEFAULT_REST_LANE`. */
export const DEFAULT_REST_LANE = 7.5

export interface SetTrackLanes {
  repLane: number
  restLane: number
}

export function useSetTrackLanes(activityId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ repLane, restLane }: SetTrackLanes) =>
      dataOrThrow(
        await api.PUT('/api/activities/{activity_id}/track-lanes', {
          params: { path: { activity_id: activityId } },
          body: { rep_lane: repLane, rest_lane: restLane },
        }),
      ),
    onSuccess: (stored) => client.setQueryData(queries.trackLanes(activityId).queryKey, stored),
  })
}

export function useClearTrackLanes(activityId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const result = await api.DELETE('/api/activities/{activity_id}/track-lanes', {
        params: { path: { activity_id: activityId } },
      })
      if (!result.response.ok) throw new ApiError(result.error, result.response.status)
    },
    // Waited for, so the control is busy until it shows the server's answer.
    onSettled: () => client.invalidateQueries({ queryKey: queries.trackLanes(activityId).queryKey }),
  })
}
