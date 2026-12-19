import { MapLibreMap } from 'maplibre-gl'
import { buildThumbnailStyle } from './basemapStyle'
import { ensureMapGlobals } from './maplibreGlobals'
import type { ThumbJob, ThumbRenderer } from './mapThumbnails'

/**
 * How long one image may take before it is given up on, in ms. A tile that
 * never answers would otherwise hold the queue, and every card behind it,
 * forever.
 */
const RENDER_TIMEOUT_MS = 10_000

/** Whether a map `error` event is one tile failing, which leaves a hole rather than failing the image. */
function isTileError(event: object): boolean {
  return 'tile' in event && event.tile !== undefined && event.tile !== null
}

/**
 * The one map every card's basemap image is drawn by: hidden, off screen,
 * fixed, and never handed to the reader.
 *
 * `preserveDrawingBuffer`, so the canvas can still be read once the frame
 * is drawn; `fadeDuration` 0, so a tile is drawn at full strength the
 * moment it arrives rather than mid-fade when `idle` fires. The constructor
 * throws in a browser with no WebGL, which rejects this promise and with it
 * every card's map: the cards keep their traces.
 */
export function createThumbRenderer(): ThumbRenderer {
  ensureMapGlobals()
  const container = document.createElement('div')
  container.setAttribute('aria-hidden', 'true')
  Object.assign(container.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: '88px',
    height: '88px',
    pointerEvents: 'none',
  })
  document.body.append(container)
  let map: MapLibreMap
  try {
    map = new MapLibreMap({
      container,
      style: { version: 8, sources: {}, layers: [] },
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      renderWorldCopies: false,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    })
  } catch (error) {
    container.remove()
    throw error
  }

  let styleKey: string | null = null
  let size = { width: 88, height: 88, pixelRatio: 0 }

  /** Resolves on the map's next `name` event, rejects on a non-tile error first. */
  function next(name: 'idle' | 'style.load'): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error(`no ${name} within ${String(RENDER_TIMEOUT_MS)} ms`))
      }, RENDER_TIMEOUT_MS)
      const onDone = () => {
        cleanup()
        resolve()
      }
      const onError = (event: object & { error?: unknown }) => {
        if (isTileError(event)) return
        cleanup()
        reject(event.error instanceof Error ? event.error : new Error('map error'))
      }
      function cleanup() {
        clearTimeout(timer)
        map.off(name, onDone)
        map.off('error', onError)
      }
      map.on(name, onDone)
      map.on('error', onError)
    })
  }

  async function render(job: ThumbJob): Promise<string> {
    if (job.width !== size.width || job.height !== size.height || job.pixelRatio !== size.pixelRatio) {
      container.style.width = `${String(job.width)}px`
      container.style.height = `${String(job.height)}px`
      map.setPixelRatio(job.pixelRatio)
      map.resize()
      size = { width: job.width, height: job.height, pixelRatio: job.pixelRatio }
    }
    const key = `${job.areaId}|${job.flavour}`
    if (key !== styleKey) {
      styleKey = null
      const loaded = next('style.load')
      map.setStyle(buildThumbnailStyle(job.areaId, job.flavour, window.location.origin, job.attribution), {
        diff: false,
      })
      await loaded
      styleKey = key
    }
    const drawn = next('idle')
    map.jumpTo({ center: [job.centerLon, job.centerLat], zoom: job.zoom })
    map.triggerRepaint()
    await drawn
    const blob = await new Promise<Blob | null>((resolve) => {
      map.getCanvas().toBlob(resolve, 'image/webp', 0.85)
    })
    if (blob === null) throw new Error('the map canvas could not be read')
    return URL.createObjectURL(blob)
  }

  return { render }
}
