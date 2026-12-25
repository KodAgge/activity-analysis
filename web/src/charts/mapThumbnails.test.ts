import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThumbQueue, thumbKey } from './mapThumbnails'
import type { ThumbJob, ThumbRenderer } from './mapThumbnails'

function job(key: string, areaId = 'home'): ThumbJob {
  return {
    key,
    areaId,
    attribution: '',
    flavour: 'light',
    centerLon: 14.16,
    centerLat: 57.78,
    zoom: 13,
    width: 60,
    height: 60,
    pixelRatio: 2,
  }
}

/** A renderer whose every `render` waits until the test settles it. */
function manualRenderer() {
  const calls: { job: ThumbJob; resolve: (url: string) => void; reject: (error: Error) => void }[] = []
  const renderer: ThumbRenderer = {
    render: (j) =>
      new Promise((resolve, reject) => {
        calls.push({ job: j, resolve, reject })
      }),
  }
  return { renderer, calls }
}

/** Lets the queue's own promise chain run. */
async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ThumbQueue', () => {
  it('draws one image at a time, the most recently requested first', async () => {
    const { renderer, calls } = manualRenderer()
    const queue = new ThumbQueue(() => Promise.resolve(renderer))
    const got: Record<string, string | null> = {}
    for (const key of ['a', 'b', 'c']) queue.request(job(key), (url) => (got[key] = url))
    await flush()
    // 'a' was taken the moment it arrived; 'c' came last of the others.
    expect(calls.map((c) => c.job.key)).toEqual(['a'])
    calls[0]?.resolve('blob:a')
    await flush()
    expect(got.a).toBe('blob:a')
    expect(calls.map((c) => c.job.key)).toEqual(['a', 'c'])
    calls[1]?.resolve('blob:c')
    await flush()
    expect(calls.map((c) => c.job.key)).toEqual(['a', 'c', 'b'])
  })

  it('drops a card scrolled past before its turn, and never draws it', async () => {
    const { renderer, calls } = manualRenderer()
    const queue = new ThumbQueue(() => Promise.resolve(renderer))
    const listener = vi.fn()
    queue.request(job('on-screen'), () => {})
    // A fast scroll: twenty cards come near and leave again while the first draws.
    for (let i = 0; i < 20; i++) queue.request(job(`passed-${String(i)}`), listener)()
    expect(queue.waiting).toBe(0)
    await flush()
    calls[0]?.resolve('blob:on-screen')
    await flush()
    expect(calls.map((c) => c.job.key)).toEqual(['on-screen'])
    expect(listener).not.toHaveBeenCalled()
  })

  it('joins a card that leaves and comes back while its image is drawn to that draw', async () => {
    const { renderer, calls } = manualRenderer()
    const queue = new ThumbQueue(() => Promise.resolve(renderer))
    const first = vi.fn()
    const cancel = queue.request(job('a'), first)
    await flush()
    expect(calls.map((c) => c.job.key)).toEqual(['a'])
    // Scrolled past the margin and back before the draw finishes.
    cancel()
    const second = vi.fn()
    const cancelSecond = queue.request(job('a'), second)
    expect(queue.waiting).toBe(0)
    calls[0]?.resolve('blob:a')
    await flush()
    // The card's effect re-runs on the image it was handed, cancelling and asking again.
    cancelSecond()
    const third = vi.fn()
    queue.request(job('a'), third)
    await flush()
    expect(calls).toHaveLength(1)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledExactlyOnceWith('blob:a')
    expect(third).toHaveBeenCalledExactlyOnceWith('blob:a')
    expect(queue.peek('a')).toBe('blob:a')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('answers a drawn image from the cache without drawing it again', async () => {
    const { renderer, calls } = manualRenderer()
    const queue = new ThumbQueue(() => Promise.resolve(renderer))
    queue.request(job('a'), () => {})
    await flush()
    calls[0]?.resolve('blob:a')
    await flush()
    expect(queue.peek('a')).toBe('blob:a')
    const listener = vi.fn()
    queue.request(job('a'), listener)
    expect(listener).toHaveBeenCalledWith('blob:a')
    expect(calls).toHaveLength(1)
  })

  it('gives every card its trace alone, and loads nothing more, when the renderer cannot be had', async () => {
    const load = vi.fn(() => Promise.reject(new Error('no WebGL')))
    const queue = new ThumbQueue(load)
    const first = vi.fn()
    const second = vi.fn()
    queue.request(job('a'), first)
    queue.request(job('b'), second)
    await flush()
    await flush()
    expect(first).toHaveBeenCalledWith(null)
    expect(second).toHaveBeenCalledWith(null)
    const later = vi.fn()
    queue.request(job('c'), later)
    expect(later).toHaveBeenCalledWith(null)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('fails one image without failing the next', async () => {
    const { renderer, calls } = manualRenderer()
    const queue = new ThumbQueue(() => Promise.resolve(renderer))
    const got: Record<string, string | null> = {}
    queue.request(job('broken', 'abroad'), (url) => (got.broken = url))
    queue.request(job('fine'), (url) => (got.fine = url))
    await flush()
    calls[0]?.reject(new Error('style failed'))
    await flush()
    expect(got.broken).toBeNull()
    expect(queue.peek('broken')).toBeNull()
    calls[1]?.resolve('blob:fine')
    await flush()
    expect(got.fine).toBe('blob:fine')
  })

  it('lets the least recently shown image go past its capacity, and frees it', async () => {
    const { renderer, calls } = manualRenderer()
    const queue = new ThumbQueue(() => Promise.resolve(renderer), 2)
    for (const key of ['a', 'b']) {
      queue.request(job(key), () => {})
      await flush()
      calls.at(-1)?.resolve(`blob:${key}`)
      await flush()
    }
    // 'a' shown again, so 'b' is now the oldest.
    queue.peek('a')
    queue.request(job('c'), () => {})
    await flush()
    calls.at(-1)?.resolve('blob:c')
    await flush()
    expect(queue.peek('b')).toBeUndefined()
    expect(queue.peek('a')).toBe('blob:a')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:b')
  })
})

describe('thumbKey', () => {
  it('tells apart every input that changes the picture', () => {
    const base = { ...job('x'), activityId: 'run' }
    const keys = new Set([
      thumbKey(base),
      thumbKey({ ...base, activityId: 'other' }),
      thumbKey({ ...base, areaId: 'abroad' }),
      thumbKey({ ...base, flavour: 'grayscale' }),
      thumbKey({ ...base, pixelRatio: 1 }),
      thumbKey({ ...base, width: 120 }),
      thumbKey({ ...base, centerLon: base.centerLon + 0.0001 }),
      thumbKey({ ...base, centerLat: base.centerLat + 0.0001 }),
      thumbKey({ ...base, zoom: base.zoom + 0.01 }),
    ])
    expect(keys.size).toBe(9)
  })
})
