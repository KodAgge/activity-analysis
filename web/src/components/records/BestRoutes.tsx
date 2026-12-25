import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'
import type { components } from '../../api/schema'
import { pace, runCount, shortLocalDate } from '../../format'
import { Card } from '../Card'
import { Chevron } from '../RowList'
import styles from './records.module.css'

type RouteSummary = components['schemas']['RouteSummary']

/** How many routes are in sight before the rest are asked for. */
const FIRST_ROUTES = 5

/**
 * The best pace on each route the store holds, in the endpoint's order, most
 * runs first and then by name, each row linking to its route.
 *
 * A route whose every run is ineligible has no record, so its pace is the
 * no-value glyph and it has no date.
 */
export function BestRoutes({ routes }: { routes: readonly RouteSummary[] }) {
  const [open, setOpen] = useState(false)
  const restId = useId()
  const rest = routes.slice(FIRST_ROUTES)
  const row = (route: RouteSummary) => (
    <li key={route.route_id} className={styles.row}>
      <Link to="/routes/$routeId" params={{ routeId: route.route_id }} className={styles.rowTarget}>
        <span className={styles.name}>{route.name}</span>
        <span className={styles.value}>{pace(route.record_speed_mps)}</span>
        <span className={styles.meta}>
          {route.record_start_time_utc !== null && (
            <span>{shortLocalDate(route.record_start_time_utc, route.record_utc_offset_s)}</span>
          )}
          <span>{runCount(route.run_count)}</span>
        </span>
        <Chevron />
      </Link>
    </li>
  )
  return (
    <Card title="Routes, best pace">
      <ol className={styles.rows}>{routes.slice(0, FIRST_ROUTES).map(row)}</ol>
      {rest.length > 0 && (
        <>
          <button type="button" className={styles.more} aria-expanded={open} aria-controls={restId} onClick={() => setOpen(!open)}>
            {`${String(rest.length)} more ${rest.length === 1 ? 'route' : 'routes'}`}
            <Chevron />
          </button>
          <ol id={restId} className={styles.rows} hidden={!open}>
            {rest.map(row)}
          </ol>
        </>
      )}
    </Card>
  )
}
