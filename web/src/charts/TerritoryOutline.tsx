import type { CSSProperties } from 'react'
import type { components } from '../api/schema'
import { niceRoundNumber, SCALE_BAR_TARGET_FRACTION } from './routeMath'
import { ScaleBar } from './ScaleBar'
import type { Box } from './territoryMath'
import styles from './TerritoryOutline.module.css'

type TerritoryFeatureCollection = components['schemas']['TerritoryFeatureCollection']

export interface TerritoryOutlineProps {
  territory: TerritoryFeatureCollection
  /** The region on paper, framed whole. */
  region: Box & { name: string }
}

const METRES_PER_DEGREE = 111_320

/** The margin round the region, as a share of its longer side. */
const PAD_SHARE = 0.04

/**
 * The claimed ground as it prints: its outline and fill alone, no basemap.
 * `TerritoryMap` cannot be captured on paper - a WebGL canvas prints blank,
 * and its style loads long after the print dialog has taken the page - so
 * this stands in for it there, as the bare `Route` trace does for a run.
 * Plain SVG in the theme's tokens, which are the light ones on paper;
 * hidden on screen.
 */
export function TerritoryOutline({ territory, region }: TerritoryOutlineProps) {
  // Longitude shrunk by the latitude's cosine, as `Route` does, so the
  // ground keeps its shape.
  const cosLat = Math.cos((((region.south + region.north) / 2) * Math.PI) / 180)
  const width = (region.east - region.west) * cosLat
  const height = region.north - region.south
  const pad = PAD_SHARE * Math.max(width, height)
  const boxWidth = width + 2 * pad
  const boxHeight = height + 2 * pad
  if (!(boxWidth > 0) || !(boxHeight > 0)) return null

  const point = ([lon = 0, lat = 0]: number[]) => `${String((lon - region.west) * cosLat)},${String(region.north - lat)}`
  const path = territory.features
    .flatMap(({ geometry }) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates))
    .flatMap((polygon) => polygon.map((ring) => `M${ring.map(point).join('L')}Z`))
    .join('')

  const metres = niceRoundNumber(boxWidth * METRES_PER_DEGREE * SCALE_BAR_TARGET_FRACTION)

  return (
    // The attribute is what keeps it when the frame's screen content is
    // left off the paper - see `views/Territory.module.css`.
    <div className={styles.outline} style={{ '--ratio': boxWidth / boxHeight } as CSSProperties} data-printed-ground="">
      <svg
        className={styles.ground}
        viewBox={`${String(-pad)} ${String(-pad)} ${String(boxWidth)} ${String(boxHeight)}`}
        role="img"
        aria-label={`Ground claimed in ${region.name}`}
      >
        <path d={path} fillRule="evenodd" vectorEffect="non-scaling-stroke" />
      </svg>
      <ScaleBar metres={metres} fraction={metres / METRES_PER_DEGREE / boxWidth} />
    </div>
  )
}
