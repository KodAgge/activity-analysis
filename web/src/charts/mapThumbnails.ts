import type { MapFlavour } from './basemapStyle'

/**
 * The activity cards' basemap images, rendered one at a time by a single
 * shared map and cached for the page's life.
 *
 * A card's map is a picture, not a map: one MapLibre instance per card
 * would be a WebGL context per card, which a browser caps at about sixteen
 * and a phone runs out of memory well before. So one hidden,
 * non-interactive map (`mapThumbRenderer.ts`, a lazy chunk with MapLibre in
 * it) is moved to each card's frame in turn, and what it drew is kept as an
 * image. This module is the queue in front of it, and holds no MapLibre:
 * a page whose cards need no map never downloads the chunk.
 *
 * **Newest request first.** A reader flicking down a long list requests a
 * card's map as it nears the screen and cancels it as it leaves; the cards
 * left on screen are the ones requested last, so they are drawn first and
 * the ones scrolled past are dropped before they cost anything.
 */

export interface ThumbJob {
  /** What the image is of, and the cache's key: see `thumbKey`. */
  key: string
  areaId: string
  attribution: string
  flavour: MapFlavour
  centerLon: number
  centerLat: number
  zoom: number
  /** CSS px. */
  width: number
  height: number
  /** Device pixels per CSS px the image is drawn at. */
  pixelRatio: number
}

/** Draws one job and hands back an image URL; rejects when it cannot. */
export interface ThumbRenderer {
  render: (job: ThumbJob) => Promise<string>
}

/** The image's URL, or `null` once the map has failed for this job. */
type Listener = (url: string | null) => void

interface Pending {
  job: ThumbJob
  listeners: Set<Listener>
}

export function thumbKey(job: Omit<ThumbJob, 'key'> & { activityId: string }): string {
  return [
    job.activityId,
    job.areaId,
    job.flavour,
    job.centerLon.toFixed(6),
    job.centerLat.toFixed(6),
    job.zoom.toFixed(4),
    job.width,
    job.height,
    job.pixelRatio,
  ].join('|')
}

/**
 * Images kept before the least recently shown is let go. Four pages of
 * cards, so paging back and forth redraws nothing, at a few tens of
 * kilobytes each.
 */
export const THUMB_CACHE_SIZE = 200

export class ThumbQueue {
  private readonly loadRenderer: () => Promise<ThumbRenderer>
  private readonly capacity: number
  private renderer: Promise<ThumbRenderer> | null = null
  /** Set once the renderer cannot be had at all: no WebGL, or the chunk failed. */
  private unavailable = false
  private readonly cache = new Map<string, string>()
  private readonly failed = new Set<string>()
  /** In request order; the last is drawn next. */
  private readonly pending = new Map<string, Pending>()
  /** The job being drawn, which a request for its key joins. */
  private drawing: Pending | null = null

  constructor(loadRenderer: () => Promise<ThumbRenderer>, capacity = THUMB_CACHE_SIZE) {
    this.loadRenderer = loadRenderer
    this.capacity = capacity
  }

  /**
   * A drawn image's URL, or `null` once drawing it has failed, or
   * `undefined` when it has not been drawn: for a card to start from
   * without a flash of the trace alone on a page it has already seen.
   */
  peek(key: string): string | null | undefined {
    if (this.unavailable || this.failed.has(key)) return null
    const url = this.cache.get(key)
    if (url !== undefined) {
      // Least recently shown goes first, so a shown image moves to the end.
      this.cache.delete(key)
      this.cache.set(key, url)
    }
    return url
  }

  /**
   * Asks for `job`'s image. `listener` is called once, with the URL or with
   * `null` on failure, unless the returned cancel is called first.
   */
  request(job: ThumbJob, listener: Listener): () => void {
    const known = this.peek(job.key)
    if (known !== undefined) {
      listener(known)
      return () => {}
    }
    const entry = this.enter(job)
    entry.listeners.add(listener)
    this.pump()
    return () => {
      entry.listeners.delete(listener)
      if (entry.listeners.size === 0 && this.pending.get(job.key) === entry) this.pending.delete(job.key)
    }
  }

  /** The entry `job` waits on: the one being drawn, else a pending one moved to the front of the line. */
  private enter(job: ThumbJob): Pending {
    if (this.drawing?.job.key === job.key) return this.drawing
    const entry = this.pending.get(job.key) ?? { job, listeners: new Set<Listener>() }
    // Re-asked: it moves to the back, which is the front of the line.
    this.pending.delete(job.key)
    this.pending.set(job.key, entry)
    return entry
  }

  /** Jobs waiting, not counting the one being drawn. For tests. */
  get waiting(): number {
    return this.pending.size
  }

  private pump(): void {
    if (this.drawing !== null) return
    const next = [...this.pending.values()].pop()
    if (next === undefined) return
    this.pending.delete(next.job.key)
    this.drawing = next
    void this.draw(next).finally(() => {
      this.drawing = null
      this.pump()
    })
  }

  private async draw(entry: Pending): Promise<void> {
    let url: string | null = null
    try {
      this.renderer ??= this.loadRenderer()
      const renderer = await this.renderer
      url = await renderer.render(entry.job)
      this.remember(entry.job.key, url)
    } catch {
      if (this.renderer !== null && (await this.rendererFailed())) {
        this.giveUp()
      } else {
        this.failed.add(entry.job.key)
      }
    }
    for (const listener of entry.listeners) listener(url)
  }

  /** Whether the failure was the renderer itself rather than one job. */
  private async rendererFailed(): Promise<boolean> {
    try {
      await this.renderer
      return false
    } catch {
      return true
    }
  }

  /** No map can be drawn on this page: every waiting card keeps its trace. */
  private giveUp(): void {
    this.unavailable = true
    const waiting = [...this.pending.values()]
    this.pending.clear()
    for (const entry of waiting) for (const listener of entry.listeners) listener(null)
  }

  private remember(key: string, url: string): void {
    const replaced = this.cache.get(key)
    if (replaced !== undefined && replaced !== url) URL.revokeObjectURL(replaced)
    this.cache.delete(key)
    this.cache.set(key, url)
    while (this.cache.size > this.capacity) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      const stale = this.cache.get(oldest)
      this.cache.delete(oldest)
      if (stale !== undefined) URL.revokeObjectURL(stale)
    }
  }
}

/** The page's one queue, over the lazily loaded MapLibre renderer. */
export const thumbQueue = new ThumbQueue(async () => {
  const { createThumbRenderer } = await import('./mapThumbRenderer')
  return createThumbRenderer()
})
