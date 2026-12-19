import { useEffect, useMemo, useRef, useState } from 'react'
import type { components } from '../api/schema'
import { thumbKey, thumbQueue } from '../charts/mapThumbnails'
import type { ThumbJob } from '../charts/mapThumbnails'
import { readMapFlavour } from '../charts/mapStylePreference'
import { coveringArea } from '../charts/routeMath'
import { thumbFrame, thumbPath } from '../charts/trackThumbMath'
import type { Track } from '../charts/trackThumbMath'
import { useNearViewport } from '../views/useNearViewport'
import styles from './TrackThumb.module.css'

type Basemap = components['schemas']['Basemap']

/**
 * The thumbnail's side, in CSS px. One size at every width: the card's
 * head is the same height on a phone and on a desktop, and one size means
 * one cached image per activity.
 */
export const THUMB_SIZE_PX = 88

/** Device pixels per CSS px the map image is drawn at: sharp on a phone, never more than twice the work. */
function pixelRatio(): number {
  return Math.min(Math.max(window.devicePixelRatio || 1, 1), 2)
}

/** The map image for a covered track, by the job that draws it. */
function useMapImage(job: ThumbJob | null, near: boolean): string | null {
  const [shown, setShown] = useState<{ key: string; url: string | null } | null>(() => {
    if (job === null) return null
    const known = thumbQueue.peek(job.key)
    return known === undefined ? null : { key: job.key, url: known }
  })
  const current = shown !== null && job !== null && shown.key === job.key ? shown : null

  useEffect(() => {
    // Asked for only while the card is near the screen, and the request
    // withdrawn when it leaves: a card a fast scroll carried past is dropped
    // from the queue before the map ever draws it.
    if (job === null || !near || current !== null) return
    return thumbQueue.request(job, (url) => {
      setShown({ key: job.key, url })
    })
  }, [job, near, current])

  return current?.url ?? null
}

export interface TrackThumbProps {
  activityId: string
  /** The stored, simplified track, or `null` when the activity has none. */
  track: Track | null
  /** `queries.basemap()`'s data; `undefined` while pending or when it failed. */
  basemap: Basemap | undefined
  /** The host's placement of the square. */
  className?: string
}

/**
 * A card's picture of where the activity went: the route over a small
 * basemap image, so runs that share a distance and a weekday can be told
 * apart at a glance.
 *
 * Three layers, each optional. The panel colour; the basemap image, when a
 * fetched area covers the whole track and the shared renderer has drawn it
 * (`charts/mapThumbnails.ts`); and the trace, an SVG framed by the same
 * arithmetic as the image (`charts/trackThumbMath.ts`) so the two line up.
 * The trace alone is what shows abroad, on a store that never fetched a
 * basemap, while the image is still coming, and when it never can.
 *
 * Nothing is drawn until the card is near the screen. A card with no track
 * says so in words rather than showing an empty map.
 *
 * Hidden from assistive technology: the card is one link, named by its
 * date, and fifty "map" images read out in a row would bury that.
 */
export function TrackThumb({ activityId, track, basemap, className }: TrackThumbProps) {
  const own = className === undefined ? styles.thumb : `${styles.thumb} ${className}`
  const ref = useRef<HTMLDivElement | null>(null)
  // Drawn from the first time it is near, and left drawn: the trace is a
  // few hundred bytes of SVG, and undrawing it on the way past would only
  // make a reader scrolling back watch it come in again.
  const { near, seen } = useNearViewport(ref)

  const frame = useMemo(
    () => (track === null ? null : thumbFrame(track, THUMB_SIZE_PX, THUMB_SIZE_PX)),
    [track],
  )
  const path = useMemo(() => (track === null || frame === null ? null : thumbPath(track, frame)), [track, frame])
  const start = useMemo(() => {
    if (track === null || frame === null) return null
    const lat = track.lat_deg[0]
    const lon = track.lon_deg[0]
    return lat === undefined || lon === undefined ? null : frame.project(lat, lon)
  }, [track, frame])

  const job = useMemo<ThumbJob | null>(() => {
    if (track === null || frame === null || basemap === undefined) return null
    const area = coveringArea(track.lat_deg, track.lon_deg, basemap.areas)
    if (area === null) return null
    const base = {
      areaId: area.id,
      attribution: basemap.attribution,
      flavour: readMapFlavour(),
      centerLon: frame.centerLon,
      centerLat: frame.centerLat,
      zoom: frame.zoom,
      width: THUMB_SIZE_PX,
      height: THUMB_SIZE_PX,
      pixelRatio: pixelRatio(),
    }
    return { ...base, key: thumbKey({ ...base, activityId }) }
  }, [activityId, track, frame, basemap])

  const image = useMapImage(job, near)

  if (track === null || path === null) {
    return (
      <div ref={ref} className={`${own} ${styles.absent}`} data-testid="track-thumb" data-state="no-gps">
        <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden={true} focusable={false} className={styles.absentMark}>
          <path d="M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21Z" />
          <path d="m4 4 16 16" />
        </svg>
        <span>No GPS</span>
      </div>
    )
  }

  return (
    <div
      ref={ref}
      className={own}
      aria-hidden="true"
      data-testid="track-thumb"
      data-state={!seen ? 'waiting' : image !== null ? 'map' : 'trace'}
    >
      {seen && image !== null && <img className={styles.map} src={image} alt="" draggable={false} />}
      {seen && (
        <svg
          className={styles.trace}
          viewBox={`0 0 ${String(THUMB_SIZE_PX)} ${String(THUMB_SIZE_PX)}`}
          width={THUMB_SIZE_PX}
          height={THUMB_SIZE_PX}
          focusable={false}
        >
          <path className={styles.casing} d={path} />
          <path className={styles.line} d={path} />
          {start !== null && <circle className={styles.start} cx={start[0]} cy={start[1]} r={2.6} />}
        </svg>
      )}
    </div>
  )
}
