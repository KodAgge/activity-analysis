import { act, render, screen } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../api/schema'
import { TrackThumb } from './TrackThumb'

type Basemap = components['schemas']['Basemap']

const queue = vi.hoisted(() => ({
  peek: vi.fn<(key: string) => string | null | undefined>(),
  request: vi.fn<(job: { key: string; areaId: string }, listener: (url: string | null) => void) => () => void>(),
}))

vi.mock('../charts/mapThumbnails', async (importOriginal) => {
  const original = await importOriginal<typeof import('../charts/mapThumbnails')>()
  return { ...original, thumbQueue: queue }
})

/**
 * jsdom has no `IntersectionObserver`. This one reports nothing until the
 * test says an element came near or left, through `setNear`, which is how
 * a scroll reaches the hook in a browser.
 */
const observed = new Map<Element, IntersectionObserverCallback>()
class FakeObserver {
  private readonly callback: IntersectionObserverCallback
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
  }
  observe(element: Element) {
    observed.set(element, this.callback)
  }
  unobserve(element: Element) {
    observed.delete(element)
  }
  disconnect() {}
  takeRecords() {
    return []
  }
}

function setNear(element: Element, near: boolean) {
  const callback = observed.get(element)
  if (callback === undefined) throw new Error('not observed')
  act(() => {
    callback([{ target: element, isIntersecting: near } as IntersectionObserverEntry], {} as IntersectionObserver)
  })
}

beforeAll(() => {
  vi.stubGlobal('IntersectionObserver', FakeObserver)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

beforeEach(() => {
  queue.peek.mockReset().mockReturnValue(undefined)
  queue.request.mockReset().mockReturnValue(() => {})
})

/** About 1.5 km around a point inside the `home` area below. */
const TRACK = {
  lat_deg: [57.78, 57.785, 57.79, 57.785, 57.78],
  lon_deg: [14.15, 14.17, 14.16, 14.15, 14.15],
}

const BASEMAP: Basemap = {
  areas: [{ id: 'home', west: 14.0, south: 57.7, east: 14.3, north: 57.9 }],
  attribution: '<a href="https://www.openstreetmap.org/copyright">&copy; OpenStreetMap</a>', sprites: ['light', 'grayscale', 'dark', 'black'],
}

function thumb() {
  return screen.getByTestId('track-thumb')
}

describe('TrackThumb', () => {
  it('says there is no GPS for an activity with no track, rather than showing an empty map', () => {
    render(<TrackThumb activityId="treadmill" track={null} basemap={BASEMAP} />)
    expect(thumb()).toHaveAttribute('data-state', 'no-gps')
    expect(thumb()).toHaveTextContent('No GPS')
    expect(queue.request).not.toHaveBeenCalled()
  })

  it('draws nothing and asks for nothing until the card is near the screen', () => {
    render(<TrackThumb activityId="run" track={TRACK} basemap={BASEMAP} />)
    expect(thumb()).toHaveAttribute('data-state', 'waiting')
    expect(thumb().querySelector('svg')).toBeNull()
    expect(queue.request).not.toHaveBeenCalled()
  })

  it('draws the trace and asks for the map once near, and shows the map when it comes', () => {
    render(<TrackThumb activityId="run" track={TRACK} basemap={BASEMAP} />)
    setNear(thumb(), true)
    expect(thumb().querySelector('path')).not.toBeNull()
    expect(queue.request).toHaveBeenCalledTimes(1)
    const [job, listener] = queue.request.mock.calls[0] ?? []
    expect(job?.areaId).toBe('home')
    act(() => {
      listener?.('blob:map')
    })
    expect(thumb()).toHaveAttribute('data-state', 'map')
    expect(thumb().querySelector('img')).toHaveAttribute('src', 'blob:map')
  })

  it('withdraws the request when a fast scroll carries the card away first', () => {
    const cancel = vi.fn()
    queue.request.mockReturnValue(cancel)
    render(<TrackThumb activityId="run" track={TRACK} basemap={BASEMAP} />)
    setNear(thumb(), true)
    setNear(thumb(), false)
    expect(cancel).toHaveBeenCalledTimes(1)
    // The trace stays drawn on the way past.
    expect(thumb()).toHaveAttribute('data-state', 'trace')
  })

  it('starts from a map already drawn on an earlier visit, without asking again', () => {
    queue.peek.mockReturnValue('blob:cached')
    render(<TrackThumb activityId="run" track={TRACK} basemap={BASEMAP} />)
    setNear(thumb(), true)
    expect(thumb().querySelector('img')).toHaveAttribute('src', 'blob:cached')
    expect(queue.request).not.toHaveBeenCalled()
  })

  it('keeps the trace alone for a run abroad, outside every fetched area', () => {
    const abroad = { lat_deg: [40.41, 40.42], lon_deg: [-3.7, -3.69] }
    render(<TrackThumb activityId="abroad" track={abroad} basemap={BASEMAP} />)
    setNear(thumb(), true)
    expect(thumb()).toHaveAttribute('data-state', 'trace')
    expect(queue.request).not.toHaveBeenCalled()
  })

  it('keeps the trace alone when no basemap was ever fetched, or the list of areas failed', () => {
    const { unmount } = render(
      <TrackThumb activityId="run" track={TRACK} basemap={{ areas: [], attribution: '', sprites: ['light', 'grayscale', 'dark', 'black'] }} />,
    )
    setNear(thumb(), true)
    expect(thumb()).toHaveAttribute('data-state', 'trace')
    unmount()
    render(<TrackThumb activityId="run" track={TRACK} basemap={undefined} />)
    setNear(thumb(), true)
    expect(thumb()).toHaveAttribute('data-state', 'trace')
    expect(queue.request).not.toHaveBeenCalled()
  })

  it('keeps the trace alone when the map fails', () => {
    render(<TrackThumb activityId="run" track={TRACK} basemap={BASEMAP} />)
    setNear(thumb(), true)
    const [, listener] = queue.request.mock.calls[0] ?? []
    act(() => {
      listener?.(null)
    })
    expect(thumb()).toHaveAttribute('data-state', 'trace')
    expect(thumb().querySelector('img')).toBeNull()
    // And it is not asked for again on the next pass.
    setNear(thumb(), false)
    setNear(thumb(), true)
    expect(queue.request).toHaveBeenCalledTimes(1)
  })
})
