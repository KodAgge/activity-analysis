import type { PlannerEvent, PlannerSession } from './plannerApi'

/** One line of the conversation as the panel draws it. */
export type ChatItem =
  | { kind: 'user'; seq: number; text: string }
  | { kind: 'assistant'; seq: number; text: string; streaming: boolean }
  | {
      kind: 'tool'
      seq: number
      id: string
      name: string
      summary: string | null
      output: string | null
      isError: boolean
    }
  | { kind: 'proposal'; seq: number; goalId: string; number: number }
  | { kind: 'error'; seq: number; message: string }

export interface ChatLog {
  items: ChatItem[]
  /** The next event's number: a replayed or repeated event below it is dropped. */
  nextSeq: number
  costUsd: number
  rounds: number
  roundCap: number | null
  /** Whether a turn is running at the server. */
  busy: boolean
  /** Whether the session reached its round cap and takes no more messages. */
  closed: boolean
  /** Whether Claude is working on a reply and has written nothing of it yet. */
  waiting: boolean
}

export const EMPTY_LOG: ChatLog = {
  items: [],
  nextSeq: 0,
  costUsd: 0,
  rounds: 0,
  roundCap: null,
  busy: false,
  closed: false,
  waiting: false,
}

/**
 * The conversation after `event`. Events arrive in order, numbered from 0,
 * from a live stream or a restored session; one already applied is
 * dropped, so a stream and a restore that overlap draw each line once.
 */
export function applyEvent(log: ChatLog, event: PlannerEvent): ChatLog {
  if (event.seq < log.nextSeq) return log
  const next: ChatLog = { ...log, nextSeq: event.seq + 1 }
  const items = log.items
  const last = items.at(-1)
  switch (event.type) {
    case 'user':
      return { ...next, busy: true, items: [...items, { kind: 'user', seq: event.seq, text: event.text }] }
    case 'thinking':
      return { ...next, busy: true, waiting: true }
    case 'text_delta':
      if (last?.kind === 'assistant' && last.streaming) {
        return { ...next, waiting: false, items: [...items.slice(0, -1), { ...last, text: last.text + event.text }] }
      }
      return {
        ...next,
        waiting: false,
        items: [...items, { kind: 'assistant', seq: event.seq, text: event.text, streaming: true }],
      }
    case 'assistant': {
      const done = { kind: 'assistant' as const, seq: event.seq, text: event.text, streaming: false }
      if (last?.kind === 'assistant' && last.streaming) {
        return { ...next, waiting: false, items: [...items.slice(0, -1), { ...done, seq: last.seq }] }
      }
      return { ...next, waiting: false, items: [...items, done] }
    }
    case 'tool_start':
      return {
        ...next,
        waiting: false,
        items: [
          ...settle(items),
          { kind: 'tool', seq: event.seq, id: event.id, name: event.name, summary: null, output: null, isError: false },
        ],
      }
    case 'tool': {
      const finished = {
        kind: 'tool' as const,
        id: event.id,
        name: event.name,
        summary: event.summary,
        output: event.output,
        isError: event.is_error,
      }
      const at = items.findIndex((item) => item.kind === 'tool' && item.id === event.id)
      if (at === -1) return { ...next, items: [...items, { ...finished, seq: event.seq }] }
      return { ...next, items: items.map((item, i) => (i === at ? { ...finished, seq: item.seq } : item)) }
    }
    case 'proposal':
      return {
        ...next,
        items: [...items, { kind: 'proposal', seq: event.seq, goalId: event.goal_id, number: event.number }],
      }
    case 'cost':
      return { ...next, costUsd: event.cost_usd, rounds: event.rounds }
    case 'error':
      return {
        ...next,
        waiting: false,
        items: [...settle(items), { kind: 'error', seq: event.seq, message: event.message }],
      }
    case 'turn_end':
      return {
        ...next,
        busy: false,
        waiting: false,
        closed: event.closed,
        costUsd: event.cost_usd,
        rounds: event.rounds,
        items: settle(items),
      }
  }
}

/** A restored session: its events replayed over an empty log, then its own figures. */
export function restore(session: PlannerSession): ChatLog {
  const replayed = session.events.reduce(applyEvent, EMPTY_LOG)
  return {
    ...replayed,
    nextSeq: session.next_seq,
    costUsd: session.cost_usd,
    rounds: session.rounds,
    roundCap: session.round_cap,
    busy: session.busy,
    closed: session.closed,
    // A restored running turn has not said what it is doing; the dots say it runs.
    waiting: session.busy,
  }
}

/** Ends a reply cut off without its full text, as by an error: what streamed stands. */
function settle(items: ChatItem[]): ChatItem[] {
  const last = items.at(-1)
  if (last?.kind === 'assistant' && last.streaming) return [...items.slice(0, -1), { ...last, streaming: false }]
  return items
}

/** The running cost as the panel states it: about, in dollars, to the cent. */
export function costLabel(costUsd: number): string {
  if (costUsd === 0) return 'This session: nothing yet'
  if (costUsd < 0.01) return 'This session: under $0.01'
  return `This session: about $${costUsd.toFixed(2)}`
}
