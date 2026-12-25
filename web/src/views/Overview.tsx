import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { localIsoDate } from '../charts/volumeBarsMath'
import { describeApiError } from '../api/errors'
import {
  DEFAULT_ZONE_GROUPING,
  DEFAULT_ZONE_SCALE,
  validateOverviewSearch,
  type OverviewSearch,
} from '../api/overviewSearch'
import { queries } from '../api/queries'
import { Card, CardGrid, CardStack, CardStackHead, CardSurface } from '../components/Card'
import { DistanceCard } from '../components/overview/DistanceCard'
import { LatelyCard } from '../components/overview/LatelyCard'
import { ZonesCard } from '../components/overview/ZonesCard'
import { zonesTitle } from '../components/overview/zonesTitle'
import cards from '../components/overview/overview.module.css'
import { Status } from '../components/Status'
import styles from './Overview.module.css'

/** Two cards to a row across a desktop's column, one on a phone. */
const CARD_MIN = '26rem'

/**
 * The first screen the athlete sees: what training has looked like lately.
 *
 * Three cards, chosen by the maintainer on 2026-12-23: the figures, then the
 * distance per week and the time in zone, side by side on a desktop. The
 * zone chart's two choices are kept in the URL as `zones` and `zoneScale`.
 */
export function Overview() {
  const { data, isPending, isError, error } = useQuery(queries.overview())
  const rawSearch = useSearch({ strict: false })
  const navigate = useNavigate()
  // Re-validated here as well as in the route: the router merges the
  // validated search back over the raw one.
  const search = validateOverviewSearch(rawSearch as Record<string, unknown>)
  const grouping = search.zones ?? DEFAULT_ZONE_GROUPING
  const zoneScale = search.zoneScale ?? DEFAULT_ZONE_SCALE

  if (isPending) {
    return (
      <OverviewStack>
        <CardSurface className={cards.latelyRoom}>
          <Status>Loading the overview…</Status>
        </CardSurface>
        <CardGrid min={CARD_MIN}>
          <Card title="Distance per week" className={cards.chartRoom}>
            {null}
          </Card>
          <Card title={zonesTitle(grouping, zoneScale)} className={cards.chartRoom}>
            {null}
          </Card>
        </CardGrid>
      </OverviewStack>
    )
  }

  if (isError) {
    return (
      <OverviewStack>
        <CardSurface>
          <Status failed>Could not load the overview: {describeApiError(error)}</Status>
        </CardSurface>
      </OverviewStack>
    )
  }

  // The dense weekly series is empty exactly when the store has never held
  // a run at all (see `queries.volume_by_period`'s own docstring: an empty
  // store's `min(period_start)` is NULL, so `generate_series` over it
  // produces nothing). That is a different situation from a store with
  // data, and rendering the charts below on it would draw an empty bar
  // chart rather than say why there is nothing to draw.
  if (data.weeks.length === 0) {
    return (
      <div className={styles.empty}>
        <h1>No training data yet</h1>
        <p>
          This store has no activities in it. Ingest a Strava or Garmin Connect export to get
          started:
        </p>
        <pre>activity-analysis ingest &lt;export.zip&gt;</pre>
        <p>Then reload this page.</p>
      </div>
    )
  }

  const today = localIsoDate(new Date())

  function chooseZones(next: OverviewSearch): void {
    // `to: '.'` is this route wherever it is mounted, and `replace` keeps a
    // toggle from stacking history entries, as every view's controls do.
    // `resetScroll: false` because the router scrolls to the top on every
    // navigation by default, and these buttons sit a screen down the page.
    void navigate({
      to: '.',
      search: validateOverviewSearch({ zones: grouping, zoneScale, ...next }),
      replace: true,
      resetScroll: false,
    })
  }

  return (
    <OverviewStack>
      <LatelyCard {...data} />
      <CardGrid min={CARD_MIN}>
        <DistanceCard
          weeks={data.weeks}
          firstRunDate={data.first_run_local_date}
          lastActivityDate={data.last_activity_local_date}
          today={today}
        />
        <ZonesCard
          periods={data.zone_periods}
          boundariesBpm={data.zone_boundaries_bpm}
          grouping={grouping}
          scale={zoneScale}
          onChoose={chooseZones}
          today={today}
        />
      </CardGrid>
    </OverviewStack>
  )
}

/** The page's title over its cards, whatever state they are in. */
function OverviewStack({ children }: { children: ReactNode }) {
  return (
    <CardStack>
      <CardStackHead>
        <h1>Overview</h1>
      </CardStackHead>
      {children}
    </CardStack>
  )
}
