import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendMessage, splitLines } from './plannerApi'
import type { PlannerEvent } from './plannerApi'

function readerOf(chunks: string[]): ReadableStreamDefaultReader<string> {
  return new ReadableStream<string>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  }).getReader()
}

describe('splitLines', () => {
  it('joins a line split across chunks and keeps a last line without a newline', async () => {
    const lines: string[] = []
    await splitLines(readerOf(['{"a":', '1}\n{"b":2}\n\n{"c"', ':3}']), (line) => lines.push(line))
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}'])
  })
})

describe('sendMessage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts the text and hands over each event, dropping keepalives', async () => {
    const body = [
      { seq: 0, type: 'user', text: 'Hi' },
      { type: 'keepalive' },
      { seq: 1, type: 'turn_end', cost_usd: 0, rounds: 0, closed: false },
    ]
      .map((line) => JSON.stringify(line) + '\n')
      .join('')
    const fetchMock = vi.fn(() => Promise.resolve(new Response(body, { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)
    const events: PlannerEvent[] = []
    await sendMessage('abc', 'Hi', (event) => events.push(event))
    expect(fetchMock).toHaveBeenCalledWith('/api/planner/sessions/abc/messages', expect.objectContaining({ method: 'POST', body: '{"text":"Hi"}' }))
    expect(events.map((e) => e.type)).toEqual(['user', 'turn_end'])
  })

  it('throws the server\'s detail with its status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ detail: 'Claude is still answering' }), { status: 409 }))),
    )
    await expect(sendMessage('abc', 'Hi', () => undefined)).rejects.toMatchObject({
      status: 409,
      message: 'Claude is still answering',
    })
  })
})
