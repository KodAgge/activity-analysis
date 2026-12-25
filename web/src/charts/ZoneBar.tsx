import { duration } from '../format'
import { zoneEdgesLabel, zoneToken } from './zoneBoundaries'
import styles from './ZoneBar.module.css'

export interface ZoneBucket {
  zone_index: number
  seconds_s: number
  low_bpm?: number | null
  high_bpm?: number | null
}

export interface ZoneBarProps {
  /**
   * One activity's own `derived.zones` (`ZoneBucket`), where one profile was
   * in force and its boundaries are the ones these seconds were measured
   * against. The Overview's totals across many activities used to be drawn
   * here too, captioned as today's boundaries; they are `ZoneArea` now.
   */
  buckets: ZoneBucket[]
}

/** A zone's fill, from the token table every zone chart shares. */
function zoneFill(zoneIndex: number): string {
  return `var(${zoneToken(zoneIndex)})`
}

interface ZoneRow {
  zoneIndex: number
  bucket: ZoneBucket
  /** Percentage of the *largest* zone, which is what the bar is scaled to. */
  barWidthPercent: number
  /** Percentage of the total, which is what the number says. */
  sharePercent: number
}

/**
 * Time in each heart rate zone, one row per zone the run spent time in:
 * index, boundary range, bar, duration, share of the total. The section's
 * title says behind its mark which zones it spent none in (`zoneNote`).
 *
 * Bars are scaled to the largest zone, not to the total. A run that spends
 * 70% of its time in one zone would otherwise render every other zone as a
 * sliver against a mostly-empty track.
 *
 * The caller draws it only for a run with time in some zone: one with none
 * has no distribution, not a list of zeroes.
 */
export function ZoneBar({ buckets }: ZoneBarProps) {
  const totalSeconds = buckets.reduce((sum, bucket) => sum + bucket.seconds_s, 0)
  const withTime = buckets.filter((bucket) => bucket.seconds_s > 0)
  const largestSeconds = Math.max(...withTime.map((bucket) => bucket.seconds_s))
  const byZone = (a: ZoneBucket, b: ZoneBucket) => a.zone_index - b.zone_index

  const rows: ZoneRow[] = [...withTime]
    // Hardest zone at the top, so the list reads down the way effort reads
    // down and the eye lands on the intense end first.
    .sort((a, b) => byZone(b, a))
    .map((bucket) => ({
      zoneIndex: bucket.zone_index,
      bucket,
      barWidthPercent: (bucket.seconds_s / largestSeconds) * 100,
      sharePercent: (bucket.seconds_s / totalSeconds) * 100,
    }))

  return (
    <figure className={styles.figure}>
      <table className={styles.table}>
        <caption className={styles.srOnly}>Time in each heart rate zone</caption>
        {/*
         * `table-layout: fixed` takes its column widths from the first row,
         * and the header row carries no width classes - so without this the
         * five columns each took an equal fifth and the bar, the one column
         * that needs whatever is left over, was squeezed to about 80px.
         * A `colgroup` states the widths for the column rather than for a
         * cell that happens to be in it.
         */}
        <colgroup>
          <col className={styles.colZone} />
          <col className={styles.colEdges} />
          <col />
          <col className={styles.colTime} />
          <col className={styles.colShare} />
        </colgroup>
        {/* The rows say what they are, so the heads are for a screen reader. */}
        <thead>
          <tr>
            {['Zone', 'bpm', 'Relative time', 'Time', 'Share'].map((head) => (
              <th key={head} scope="col">
                <span className={styles.srOnly}>{head}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ zoneIndex, bucket, barWidthPercent, sharePercent }) => (
            <tr key={zoneIndex} data-zone={zoneIndex}>
              <th scope="row" className={styles.zone}>
                Z{zoneIndex}
              </th>
              <td className={`${styles.edges} figures`}>{zoneEdgesLabel(bucket)}</td>
              <td className={styles.trackCell}>
                <span className={styles.track}>
                  <span
                    className={styles.fill}
                    style={{ width: `${String(barWidthPercent)}%`, background: zoneFill(zoneIndex) }}
                  />
                </span>
              </td>
              <td className={`${styles.time} figures`}>{duration(bucket.seconds_s)}</td>
              <td className={`${styles.share} figures`}>{Math.round(sharePercent)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
