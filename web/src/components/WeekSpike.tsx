import { Link } from '@tanstack/react-router'
import type { components } from '../api/schema'
import { distance, shortLocalDate } from '../format'
import { RunSpike } from './RunSpike'
import styles from './WeekSpike.module.css'

type WeekSpikeOut = components['schemas']['WeekSpike']

/**
 * The Overview's this-week line: the current week's run that stepped
 * furthest past the longest run of the 30 days before it, as the API picks
 * it, with the same scale and reference line as the activity page.
 * Nothing at all when the week holds no run yet: the stat rail above
 * already says so with its 0.
 */
export function WeekSpike({ spike }: { spike: WeekSpikeOut | null }) {
  if (spike === null) return null
  return (
    <section className={styles.weekSpike} aria-labelledby="week-spike-label">
      <p id="week-spike-label" className={styles.label}>
        Biggest step this week
      </p>
      <p className={styles.run}>
        <Link to="/activities/$activityId" params={{ activityId: spike.activity_id }} className={styles.link}>
          {shortLocalDate(spike.start_time_utc, spike.utc_offset_s)}, {distance(spike.distance_m, 1)}
        </Link>
      </p>
      <RunSpike
        compact
        ratio={spike.longest_prior_30d_ratio}
        longestPriorM={spike.longest_prior_30d_m}
        absentReason="The longest run of the 30 days before it is not known."
      />
    </section>
  )
}
