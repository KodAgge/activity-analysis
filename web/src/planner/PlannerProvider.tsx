import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { describeApiError, isNotFoundError } from '../api/errors'
import { EMPTY_LOG, applyEvent, restore } from './chatLog'
import type { ChatLog } from './chatLog'
import { createSession, decide, fetchOffer, fetchSession, follow, sendMessage } from './plannerApi'
import type { PlannerEvent } from './plannerApi'
import { OFFER_QUERY_KEY, PlannerContext, SESSION_STORAGE_KEY, refreshStore } from './plannerContext'
import type { Planner } from './plannerContext'

const SESSION_GONE = 'The server no longer holds this conversation, so a new one starts with your next message.'
const STREAM_LOST = 'The connection to this conversation keeps breaking off. Reload the page to pick it up again.'

type Action = { type: 'event'; event: PlannerEvent } | { type: 'reset'; log: ChatLog }

function reducer(log: ChatLog, action: Action): ChatLog {
  return action.type === 'reset' ? action.log : applyEvent(log, action.event)
}

/**
 * Holds the conversation for the whole app, so it survives the panel
 * closing and a move to another view, and asks the server whether it runs
 * the planner.
 *
 * The app's cache keeps every response for good (`staleTime: Infinity` in
 * `main.tsx`), so whatever the chat writes - a proposal, a log entry, a
 * pull of new runs - and every decision refetch what the page shows.
 */
export function PlannerProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const offerQuery = useQuery({ queryKey: OFFER_QUERY_KEY, queryFn: fetchOffer, retry: false })
  const [open, setOpenState] = useState(false)
  const [log, dispatch] = useReducer(reducer, EMPTY_LOG)
  const [sendError, setSendError] = useState<string | null>(null)
  const sessionId = useRef<string | null>(readStoredSession())
  // Where the stream stands, set as each event arrives rather than at the
  // next render, for the async loops below, which outlive the render that
  // started them.
  const cursor = useRef({ nextSeq: 0, busy: false })
  // Bumped by `forget`, so a loop of the old conversation stops.
  const generation = useRef(0)

  const listener = useCallback(
    (mine: number) => (event: PlannerEvent) => {
      if (event.type === 'tool' && event.wrote) refreshStore(queryClient)
      if (generation.current !== mine) return
      if (event.seq >= cursor.current.nextSeq) {
        cursor.current = {
          nextSeq: event.seq + 1,
          busy: event.type === 'turn_end' ? false : event.type === 'user' ? true : cursor.current.busy,
        }
      }
      dispatch({ type: 'event', event })
    },
    [queryClient],
  )

  const forget = useCallback((notice: string | null) => {
    generation.current += 1
    sessionId.current = null
    storeSession(null)
    cursor.current = { nextSeq: 0, busy: false }
    dispatch({ type: 'reset', log: EMPTY_LOG })
    setSendError(notice)
  }, [])

  // Follows a turn still running at the server until it ends, picking the
  // stream up again where it broke.
  const followRunning = useCallback(
    async (id: string, mine: number) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (generation.current !== mine || !cursor.current.busy) return
        try {
          await follow(id, cursor.current.nextSeq, listener(mine))
        } catch (error) {
          if (generation.current !== mine) return
          if (isNotFoundError(error)) forget(SESSION_GONE)
          else setSendError(describeApiError(error))
          return
        }
      }
      if (generation.current === mine && cursor.current.busy) setSendError(STREAM_LOST)
    },
    [listener, forget],
  )

  // Restores the conversation a reload left, if the server still holds it.
  useEffect(() => {
    const id = sessionId.current
    if (id === null) return
    const mine = generation.current
    let cancelled = false
    fetchSession(id).then(
      (session) => {
        if (cancelled || generation.current !== mine) return
        if (session === null) {
          storeSession(null)
          sessionId.current = null
          return
        }
        dispatch({ type: 'reset', log: restore(session) })
        cursor.current = { nextSeq: session.next_seq, busy: session.busy }
        if (session.busy) void followRunning(id, mine)
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [followRunning])

  const send = useCallback(
    (text: string) => {
      const mine = generation.current
      setSendError(null)
      void (async () => {
        try {
          let id = sessionId.current
          if (id === null) {
            const session = await createSession()
            if (generation.current !== mine) return
            id = session.session_id
            sessionId.current = id
            storeSession(id)
          }
          await sendMessage(id, text, listener(mine))
          await followRunning(id, mine)
        } catch (error) {
          if (generation.current !== mine) return
          if (isNotFoundError(error)) {
            forget(SESSION_GONE)
            return
          }
          setSendError(describeApiError(error))
          if (sessionId.current !== null) void followRunning(sessionId.current, mine)
        }
      })()
    },
    [listener, forget, followRunning],
  )

  const startOver = useCallback(() => forget(null), [forget])

  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next)
      // A key added since the page loaded shows the next time the panel opens.
      if (next && offerQuery.data?.status?.available !== true) void offerQuery.refetch()
    },
    [offerQuery],
  )

  const decideAndRefresh = useCallback(
    async (goalId: string, verb: 'accept' | 'reject', version: number) => {
      try {
        return await decide(goalId, verb, version)
      } finally {
        // A refusal can mean the page is stale, as when a newer version is
        // pending, so the page is refetched either way.
        refreshStore(queryClient)
      }
    },
    [queryClient],
  )

  const value = useMemo<Planner>(
    () => ({
      offer: offerQuery.isError ? null : offerQuery.data,
      offerError: offerQuery.isError ? describeApiError(offerQuery.error) : null,
      open,
      setOpen,
      log,
      sendError,
      send,
      startOver,
      decide: decideAndRefresh,
    }),
    [offerQuery.isError, offerQuery.data, offerQuery.error, open, setOpen, log, sendError, send, startOver, decideAndRefresh],
  )
  return <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>
}

function readStoredSession(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_STORAGE_KEY)
  } catch {
    return null
  }
}

function storeSession(id: string | null): void {
  try {
    if (id === null) window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
    else window.sessionStorage.setItem(SESSION_STORAGE_KEY, id)
  } catch {
    // Storage refused, as in a private window: the conversation lasts the page.
  }
}
