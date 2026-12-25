import type { QueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import type { ChatLog } from './chatLog'
import type { PlanDecision, PlannerOffer } from './plannerApi'

/** Where the open conversation's id is kept, so a reload picks it up again. */
export const SESSION_STORAGE_KEY = 'activity-analysis.planner-session'

export const OFFER_QUERY_KEY = ['/api/planner'] as const

export interface Planner {
  /** The planner's status: undefined while it loads, null if it could not be asked. */
  offer: PlannerOffer | null | undefined
  /** Why the status could not be asked, when it could not. */
  offerError: string | null
  open: boolean
  setOpen: (open: boolean) => void
  log: ChatLog
  /** Why the last message could not be sent or followed, until the next one. */
  sendError: string | null
  send: (text: string) => void
  /** Starts a new conversation; the old one's logged entries and proposals stay in the store. */
  startOver: () => void
  /** Accepts or rejects `version` of the goal, then refetches what the page shows. */
  decide: (goalId: string, verb: 'accept' | 'reject', version: number) => Promise<PlanDecision>
}

export const PlannerContext = createContext<Planner | null>(null)

/**
 * The planning chat and the Accept and Reject buttons, or null where the
 * page is drawn without them: the plan snapshot, which is a file with no
 * server behind it, and a test that renders a view on its own.
 */
export function usePlanner(): Planner | null {
  return useContext(PlannerContext)
}

/**
 * Whether the server runs the planner, so a line that asks for a revision
 * can name the chat rather than `/training-plan`. False under a plain
 * `serve`, in the plan snapshot, and until the status has loaded.
 */
export function usePlannerMounted(): boolean {
  return usePlanner()?.offer?.mounted === true
}

/** Marks every response but the planner's own stale, refetching those the page shows. */
export function refreshStore(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== OFFER_QUERY_KEY[0] })
}

