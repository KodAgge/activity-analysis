import { describe, expect, it } from 'vitest'
import { EMPTY_LOG, applyEvent, costLabel, restore } from './chatLog'
import type { ChatLog } from './chatLog'
import type { PlannerEvent } from './plannerApi'

function play(events: PlannerEvent[], from: ChatLog = EMPTY_LOG): ChatLog {
  return events.reduce(applyEvent, from)
}

/** One turn as the server streams it: a question, a tool step, a proposal and the answer. */
const TURN: PlannerEvent[] = [
  { seq: 0, type: 'user', text: 'Revise my plan' },
  { seq: 1, type: 'thinking' },
  { seq: 2, type: 'text_delta', text: 'Reading ' },
  { seq: 3, type: 'text_delta', text: 'your training.' },
  { seq: 4, type: 'cost', cost_usd: 0.4, rounds: 1 },
  { seq: 5, type: 'assistant', text: 'Reading your training.' },
  { seq: 6, type: 'tool_start', id: 't1', name: 'propose_draft' },
  {
    seq: 7,
    type: 'tool',
    id: 't1',
    name: 'propose_draft',
    summary: 'proposed v5 of 5k-2027-03-13',
    output: 'Proposed v5',
    is_error: false,
    wrote: true,
  },
  { seq: 8, type: 'proposal', goal_id: '5k-2027-03-13', number: 5 },
  { seq: 9, type: 'thinking' },
  { seq: 10, type: 'assistant', text: 'Proposal v5 is ready.' },
  { seq: 11, type: 'cost', cost_usd: 0.9, rounds: 2 },
  { seq: 12, type: 'turn_end', cost_usd: 0.9, rounds: 2, closed: false },
]

describe('applyEvent', () => {
  it('draws a turn as messages, a tool chip and a proposal', () => {
    const log = play(TURN)
    expect(log.items.map((i) => i.kind)).toEqual(['user', 'assistant', 'tool', 'proposal', 'assistant'])
    expect(log.items[1]).toMatchObject({ text: 'Reading your training.', streaming: false })
    expect(log.items[2]).toMatchObject({ summary: 'proposed v5 of 5k-2027-03-13', output: 'Proposed v5' })
    expect(log).toMatchObject({ costUsd: 0.9, rounds: 2, busy: false, waiting: false, nextSeq: 13 })
  })

  it('streams text into one reply, then waits while Claude works', () => {
    const streaming = play(TURN.slice(0, 4))
    expect(streaming.items.at(-1)).toEqual({ kind: 'assistant', seq: 2, text: 'Reading your training.', streaming: true })
    expect(streaming.busy).toBe(true)
    expect(play(TURN.slice(0, 2)).waiting).toBe(true)
    expect(streaming.waiting).toBe(false)
  })

  it('shows a running tool until its result names what it did', () => {
    const running = play(TURN.slice(0, 7))
    expect(running.items.at(-1)).toMatchObject({ kind: 'tool', name: 'propose_draft', summary: null })
    expect(play(TURN.slice(0, 8)).items.filter((i) => i.kind === 'tool')).toHaveLength(1)
  })

  it('draws an event once when a stream and a restore overlap', () => {
    const once = play(TURN)
    expect(play(TURN, once)).toBe(once)
  })

  it('keeps what streamed when an error cuts the reply off', () => {
    const log = play([
      ...TURN.slice(0, 3),
      { seq: 3, type: 'error', message: 'the Claude API answered 500' },
      { seq: 4, type: 'turn_end', cost_usd: 0, rounds: 1, closed: false },
    ])
    expect(log.items.map((i) => i.kind)).toEqual(['user', 'assistant', 'error'])
    expect(log.items[1]).toMatchObject({ text: 'Reading ', streaming: false })
    expect(log.busy).toBe(false)
  })

  it('closes the session when the turn end says so', () => {
    const log = play([...TURN.slice(0, 2), { seq: 2, type: 'turn_end', cost_usd: 1, rounds: 80, closed: true }])
    expect(log.closed).toBe(true)
  })
})

describe('restore', () => {
  it('replays the events, then takes the session\'s own figures', () => {
    const withoutDeltas = TURN.filter((e) => e.type !== 'text_delta' && e.seq < 7)
    const log = restore({
      session_id: 's',
      events: withoutDeltas,
      next_seq: 7,
      cost_usd: 0.4,
      rounds: 1,
      round_cap: 80,
      busy: true,
      closed: false,
    })
    expect(log.items.map((i) => i.kind)).toEqual(['user', 'assistant', 'tool'])
    expect(log).toMatchObject({ nextSeq: 7, busy: true, waiting: true, roundCap: 80 })
  })
})

describe('costLabel', () => {
  it.each([
    [0, 'This session: nothing yet'],
    [0.004, 'This session: under $0.01'],
    [1.204, 'This session: about $1.20'],
  ])('%s', (cost, label) => {
    expect(costLabel(cost)).toBe(label)
  })
})
