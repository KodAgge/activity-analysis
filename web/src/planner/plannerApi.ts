import { api } from '../api/client'
import { ApiError } from '../api/errors'
import { dataOrThrow } from '../api/queries'
import type { components } from '../api/schema'

export type PlannerStatus = components['schemas']['PlannerStatus']
export type PlannerSession = components['schemas']['PlannerSession']
export type PlanDecision = components['schemas']['PlanDecision']
/** One event of a session, as the server numbers it. */
export type PlannerEvent = PlannerSession['events'][number]
/** What a stream line holds: an event, or a keepalive sent while a slow tool runs. */
export type StreamLine = PlannerEvent | { type: 'keepalive' }

/**
 * What the Plan view can offer: the chat and the buttons when this server
 * runs the planner, else nothing beyond the commands.
 *
 * `mounted` is false when the server is a plain `serve`, which answers
 * `/api/planner` with a 404; `status.available` is false when it runs the
 * planner but has no key.
 */
export interface PlannerOffer {
  mounted: boolean
  status: PlannerStatus | null
}

/** The planner's status, or `mounted: false` from a server that does not run it. */
export async function fetchOffer(): Promise<PlannerOffer> {
  const result = await api.GET('/api/planner')
  if (result.response.status === 404) return { mounted: false, status: null }
  return { mounted: true, status: dataOrThrow(result) }
}

export async function createSession(): Promise<PlannerSession> {
  return dataOrThrow(await api.POST('/api/planner/sessions', { body: {} }))
}

/** A session by id, or null when the server no longer holds it, as after a restart. */
export async function fetchSession(sessionId: string): Promise<PlannerSession | null> {
  const result = await api.GET('/api/planner/sessions/{session_id}', {
    params: { path: { session_id: sessionId } },
  })
  if (result.response.status === 404) return null
  return dataOrThrow(result)
}

/**
 * Accepts or rejects `version` of the goal: the only writes outside the
 * chat. The server refuses with 409 when `version` is no longer the
 * pending one, so a proposal written after the page was drawn is never
 * decided unseen.
 */
export async function decide(goalId: string, verb: 'accept' | 'reject', version: number): Promise<PlanDecision> {
  const path = verb === 'accept' ? '/api/plans/{goal_id}/accept' : '/api/plans/{goal_id}/reject'
  return dataOrThrow(await api.POST(path, { params: { path: { goal_id: goalId } }, body: { version } }))
}

/**
 * Sends the athlete's message and hands each event of the turn to
 * `onEvent` as it arrives, resolving when the turn ends or the stream is
 * cut. The turn runs on at the server either way; `follow` picks it up.
 */
export async function sendMessage(
  sessionId: string,
  text: string,
  onEvent: (event: PlannerEvent) => void,
): Promise<void> {
  const response = await fetch(`/api/planner/sessions/${encodeURIComponent(sessionId)}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  await readLines(response, onEvent)
}

/** The session's events from `after` on, following a running turn to its end. */
export async function follow(
  sessionId: string,
  after: number,
  onEvent: (event: PlannerEvent) => void,
): Promise<void> {
  const response = await fetch(
    `/api/planner/sessions/${encodeURIComponent(sessionId)}/events?after=${String(after)}`,
  )
  await readLines(response, onEvent)
}

async function readLines(response: Response, onEvent: (event: PlannerEvent) => void): Promise<void> {
  if (!response.ok) {
    let body: unknown = response.statusText
    try {
      body = await response.json()
    } catch {
      // A body that is not JSON: the status text says enough.
    }
    throw new ApiError(body, response.status)
  }
  if (response.body === null) return
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  await splitLines(reader, (line) => {
    const parsed = JSON.parse(line) as StreamLine
    if (parsed.type !== 'keepalive') onEvent(parsed)
  })
}

/**
 * Calls `onLine` with each complete line the reader yields, the last one
 * too when the stream ends without a newline. A chunk may end mid-line, so
 * the unfinished tail waits for the next one.
 */
export async function splitLines(
  reader: ReadableStreamDefaultReader<string>,
  onLine: (line: string) => void,
): Promise<void> {
  let pending = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    pending += value
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) if (line.trim() !== '') onLine(line)
  }
  if (pending.trim() !== '') onLine(pending)
}
