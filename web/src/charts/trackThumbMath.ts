/**
 * The activity row's thumbnail geometry: where a simplified track sits in a
 * small square, in the projection the basemap image under it is drawn in.
 *
 * The thumbnail is two layers, a static basemap image and an SVG trace over
 * it (see `components/TrackThumb.tsx`), and they only line up if both are
 * framed by one piece of arithmetic. So the frame is computed here, in Web
 * Mercator with MapLibre's 512 px tile, and handed to the renderer as a
 * centre and a zoom and to the SVG as a projection. Here rather than in the
 * component so it is testable without a DOM.
 */

/** Web Mercator's equatorial circumference, in metres. */
const EARTH_CIRCUMFERENCE_M = 40_075_016.686

/** MapLibre's tile size: the world is `512 * 2^zoom` CSS px wide. */
const TILE_SIZE_PX = 512

/**
 * The margin around the track, as a fraction of the thumbnail on each side.
 * Enough that the line and its casing clear the rounded corners.
 */
export const THUMB_PAD_FRACTION = 0.12

/**
 * The least ground a thumbnail frames, in metres across its tighter axis.
 *
 * A track a few tens of metres long would otherwise be fitted to the
 * square and zoomed past anything the basemap draws, which says nothing
 * about where it was. At 300 m a 60 px thumbnail sits between zoom 13 and
 * 14, which still shows the streets around it.
 */
export const MIN_FRAME_M = 300

/** A simplified track as the API serves it. */
export interface Track {
  lat_deg: number[]
  lon_deg: number[]
}

export interface ThumbFrame {
  /** The map's centre, in degrees. */
  centerLon: number
  centerLat: number
  /** MapLibre's fractional zoom that fits the padded track. */
  zoom: number
  /** A track position to thumbnail pixels, from the top left. */
  project: (lat: number, lon: number) => [number, number]
}

/** Longitude to Web Mercator x, in world units [0, 1]. */
function mercatorX(lon: number): number {
  return (lon + 180) / 360
}

/** Latitude to Web Mercator y, in world units [0, 1], north at 0. */
function mercatorY(lat: number): number {
  const phi = (lat * Math.PI) / 180
  return (1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2
}

function latitudeOf(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI
}

/**
 * The frame that fits `track` in a `width` by `height` px thumbnail, or
 * `null` when the track holds no position.
 *
 * The track's Mercator box, widened on either axis to at least
 * `MIN_FRAME_M` of ground, scaled to fit the thumbnail inside
 * `THUMB_PAD_FRACTION` of padding, and centred. The other axis is left
 * with whatever room the shape gives it, as the route hero's map does.
 */
export function thumbFrame(track: Track, width: number, height: number): ThumbFrame | null {
  const n = Math.min(track.lat_deg.length, track.lon_deg.length)
  if (n === 0 || !(width > 0) || !(height > 0)) return null
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < n; i++) {
    const x = mercatorX(track.lon_deg[i] ?? 0)
    const y = mercatorY(track.lat_deg[i] ?? 0)
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const centerLat = latitudeOf(cy)
  // A world unit is the circumference at the equator and shrinks by the
  // cosine of the latitude, so the minimum ground extent is more world
  // units the further north the run is.
  const minSpan = MIN_FRAME_M / (EARTH_CIRCUMFERENCE_M * Math.cos((centerLat * Math.PI) / 180))
  const spanX = Math.max(maxX - minX, minSpan)
  const spanY = Math.max(maxY - minY, minSpan)
  const usable = 1 - 2 * THUMB_PAD_FRACTION
  const scale = Math.min((width * usable) / spanX, (height * usable) / spanY)
  return {
    centerLon: cx * 360 - 180,
    centerLat,
    zoom: Math.log2(scale / TILE_SIZE_PX),
    project: (lat, lon) => [(mercatorX(lon) - cx) * scale + width / 2, (mercatorY(lat) - cy) * scale + height / 2],
  }
}

/** The track as an SVG path in thumbnail pixels, to a tenth of a pixel. */
export function thumbPath(track: Track, frame: ThumbFrame): string {
  const n = Math.min(track.lat_deg.length, track.lon_deg.length)
  const parts: string[] = []
  for (let i = 0; i < n; i++) {
    const [x, y] = frame.project(track.lat_deg[i] ?? 0, track.lon_deg[i] ?? 0)
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`)
  }
  return parts.join('')
}
