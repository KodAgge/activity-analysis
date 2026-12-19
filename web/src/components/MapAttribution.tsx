import { useMemo } from 'react'
import { attributionCredits } from './attributionCredits'

/**
 * The basemap's credit, for a page whose maps are too small to carry
 * MapLibre's own attribution control: the activity feed's thumbnails.
 */
export function MapAttribution({ html, className }: { html: string; className?: string }) {
  const credits = useMemo(() => attributionCredits(html), [html])
  if (credits.length === 0) return null
  return (
    <p className={className}>
      Maps:{' '}
      {credits.map((credit, index) => (
        <span key={credit.href}>
          {index > 0 && ' '}
          <a href={credit.href} target="_blank" rel="noreferrer">
            {credit.text}
          </a>
        </span>
      ))}
    </p>
  )
}
