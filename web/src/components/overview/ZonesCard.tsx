import type { ZoneGrouping, ZoneScale } from '../../api/overviewSearch'
import type { components } from '../../api/schema'
import { ZoneArea } from '../../charts/ZoneArea'
import { Card } from '../Card'
import { Segmented } from '../Segmented'
import styles from './overview.module.css'
import { zonesTitle } from './zonesTitle'

type Overview = components['schemas']['Overview']

const ZONE_GROUPINGS: readonly { value: ZoneGrouping; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
]

const ZONE_SCALES: readonly { value: ZoneScale; label: string }[] = [
  { value: 'share', label: '%' },
  { value: 'time', label: 'Time' },
]

/** Which of `Overview.zone_periods`' series a grouping reads. */
const ZONE_SERIES = { week: 'weeks', month: 'months', year: 'years' } as const

export interface ZonesCardProps {
  periods: Overview['zone_periods']
  boundariesBpm: Overview['zone_boundaries_bpm']
  grouping: ZoneGrouping
  scale: ZoneScale
  onChoose: (next: { zones?: ZoneGrouping; zoneScale?: ZoneScale }) => void
  /** Today's local date, ISO. */
  today: string
}

/**
 * Time in each heart rate zone over time, a stacked area grouped by week,
 * month or year and drawn as each zone's share or as time. No card where no
 * run has zone time, which the API answers with empty series.
 *
 * The buttons stand under the title rather than on its line: the card is
 * half a desktop wide, and the title grows with what they choose.
 */
export function ZonesCard({ periods, boundariesBpm, grouping, scale, onChoose, today }: ZonesCardProps) {
  const series = periods[ZONE_SERIES[grouping]]
  if (series.length === 0) return null
  return (
    <Card
      title={zonesTitle(grouping, scale)}
      about={
        <>
          <p>
            {scale === 'share' ? `Each zone's share of the time per ${grouping}` : `The time in each zone per ${grouping}`},
            with the lowest zone at the bottom. Time above the configured maximum is left out.
          </p>
          <p>
            Every period is read on the zone boundaries configured today, so a change here is a change in the running. A
            run&apos;s own page keeps the boundaries it was recorded with.
          </p>
        </>
      }
    >
      <div className={styles.zoneControls}>
        <Segmented
          legend="Show as"
          legendHidden
          options={ZONE_SCALES}
          value={scale}
          onChange={(zoneScale) => {
            onChoose({ zoneScale })
          }}
        />
        <Segmented
          legend="Group by"
          legendHidden
          options={ZONE_GROUPINGS}
          value={grouping}
          onChange={(zones) => {
            onChoose({ zones })
          }}
        />
      </div>
      <ZoneArea periods={series} grouping={grouping} scale={scale} boundariesBpm={boundariesBpm} today={today} />
    </Card>
  )
}
