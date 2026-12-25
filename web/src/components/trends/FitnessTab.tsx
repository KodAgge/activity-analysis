import type { UseQueryResult } from '@tanstack/react-query'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import type { components } from '../../api/schema'
import { Absent } from '../Absent'
import { CardGrid } from '../Card'
import { Status } from '../Status'
import { DecouplingCard } from './DecouplingCard'
import { PopulationsCard } from './PopulationsCard'
import { SamePaceCard } from './SamePaceCard'
import { Vo2maxCard } from './Vo2maxCard'
import type { DayWindow } from './trendsWindow'

type Trends = components['schemas']['Trends']
type Fitness = components['schemas']['Fitness']

const TRENDS_ABSENT_REASON =
  'No efficiency fit has been computed yet. A run appears here once it has heart rate, a ' +
  'known maximum heart rate for its date and enough steady running to fit a slope; run ' +
  'recompute after ingesting.'

/** Two cards to a row across a desktop's column, one on a phone. */
const CARD_MIN = '26rem'

export interface FitnessTabProps {
  trends: UseQueryResult<Trends>
  fitness: UseQueryResult<Fitness>
  offsets: ReadonlyMap<string, number | null>
  window: DayWindow
  hidden: ReadonlySet<string>
  onToggle: (key: string) => void
}

/** Whether the athlete is getting fitter: the page's first tab, in the maintainer's order of 2026-12-23. */
export function FitnessTab({ trends, fitness, offsets, window: range, hidden, onToggle }: FitnessTabProps) {
  const athlete = useQuery(queries.athlete())
  const populations = useQuery(queries.fitnessPopulations())

  // A link into one card, `/trends#decoupling` from the activity page, lands
  // on it only once every card above it has its data. The router tries the
  // hash on navigation, while the queries are still pending. So the tab
  // scrolls once, after they all settle, and never again: a later refetch
  // must not yank the reader back.
  const scrolledToHash = useRef(false)
  const settled = !trends.isPending && !fitness.isPending && !athlete.isPending && !populations.isPending
  useEffect(() => {
    if (!settled || scrolledToHash.current) return
    scrolledToHash.current = true
    const id = window.location.hash.slice(1)
    if (id === '') return
    document.getElementById(id)?.scrollIntoView()
  }, [settled])

  // With no per-run trends there is one notice at the top in place of the
  // two cards that draw them.
  const noFit =
    trends.data?.items.every(
      (point) => point.hr_at_median_smoothed_bpm === null && point.cadence_at_median_smoothed_spm === null,
    ) === true
  const noTrends = trends.isError || noFit
  return (
    <>
      {trends.isError && <Status failed>Could not load the trends: {describeApiError(trends.error)}</Status>}
      {noFit && <Absent label="No trends yet" reason={TRENDS_ABSENT_REASON} />}
      {!noTrends && (
        <SamePaceCard trends={trends.data} window={range} hidden={hidden} onToggle={onToggle} />
      )}
      <CardGrid min={CARD_MIN}>
        <Vo2maxCard fitness={fitness} offsets={offsets} window={range} />
        {!fitness.isError && (
          <PopulationsCard fitness={fitness.data} athlete={athlete} populations={populations} />
        )}
      </CardGrid>
      {!noTrends && <DecouplingCard items={trends.data?.items} window={range} />}
    </>
  )
}
