import { Link } from '@tanstack/react-router'
import { shiftDate } from '../../api/period'
import type { components } from '../../api/schema'
import { distance, distanceMeasure, shortLocalDate, signedAmount, weeksMeasure } from '../../format'
import { Marked } from '../About'
import { useAbout } from '../useAbout'
import { CardSurface } from '../Card'
import { SpikeTrack } from '../RunSpike'
import { SPIKE_REFERENCE_RATIO, SPIKE_REFERENCE_SOURCE, spikePercent, spikeScaleLabel } from '../runSpikeMath'
import { Stat, StatGroup } from '../Stat'
import type { StatProps } from '../Stat'
import styles from './overview.module.css'

type Overview = components['schemas']['Overview']
type LongestRun = components['schemas']['LongestRun']

export type LatelyCardProps = Pick<
  Overview,
  'weeks' | 'last_four_weeks' | 'streak' | 'consistency' | 'this_week_longest_run'
>

/**
 * "What has my training looked like lately", before any chart has to say it:
 * this week's distance, the last four weeks' and the streak, then the week's
 * longest run against the 30 days before it. How many weeks held a run is
 * behind the streak's mark.
 *
 * The card has no heading of its own: the page's title says what screen this
 * is, and each figure says what it is.
 *
 * The weeks with a run are a count out of a count, never a percentage: 48 of
 * 52 is a fact, and 92% is a rounding of it that invites comparison against
 * a target nobody set. See `docs/reference/math/consistency.md`.
 */
export function LatelyCard({
  weeks,
  last_four_weeks: lastFourWeeks,
  streak,
  consistency,
  this_week_longest_run: longest,
}: LatelyCardProps) {
  // A run with no distance has nothing to be the longest by.
  const longestM = longest?.distance_m ?? null
  return (
    <CardSurface>
      <div className={longestM === null ? styles.lately : `${styles.lately ?? ''} ${styles.withLongest ?? ''}`}>
        <div className={styles.figures}>
          <StatGroup layout="columns">
            {/* The series is dense, so the last week is the current one, a real 0 before its first run. */}
            <Stat label="This week" icon="distance" value={distanceMeasure(weeks.at(-1)?.distance_m ?? null, 1)} />
            <Stat
              label="Last 4 weeks"
              icon="distance"
              value={distanceMeasure(lastFourWeeks.distance_m, 1)}
              {...comparison(lastFourWeeks.change)}
              about={
                lastFourWeeks.change === null
                  ? null
                  : 'Compared up to the day of your latest activity in both periods, so each holds the same number of days.'
              }
              aboutName="How the 4 weeks are compared"
            />
            <Stat
              label="Streak"
              icon="streak"
              value={weeksMeasure(streak.current_weeks)}
              detailIcon="longest"
              detail={longestStreak(streak, weeks)}
              // From the second week on: "1 of the last 1 week" says nothing.
              about={
                consistency.weeks_considered > 1
                  ? `You ran in ${String(consistency.weeks_with_a_run)} of the last ${String(consistency.weeks_considered)} weeks.`
                  : null
              }
            />
          </StatGroup>
        </div>
        {longest !== null && longestM !== null && <WeekLongestRun run={longest} distanceM={longestM} />}
      </div>
    </CardSurface>
  )
}

/**
 * The line under Last 4 weeks. A percentage where the API gives a ratio and
 * kilometres where the earlier weeks hold too little for one; in words when
 * they hold nothing; and no line when the history does not reach back.
 */
function comparison(change: Overview['last_four_weeks']['change']): Pick<StatProps, 'change' | 'detail'> {
  if (change === null) return {}
  if (change.earlier_distance_m === 0) return { detail: 'no distance in the previous 4 weeks' }
  const amount =
    change.change_ratio === null
      ? signedAmount(change.change_m / 1000, 1, ' km')
      : signedAmount(change.change_ratio * 100, 0, '%')
  return { change: { ...amount, against: 'vs previous 4 weeks' } }
}

/**
 * `longest 14, to 1 Mar 2026`, the Sunday its last week ended on. The
 * running streak is its own longest when the longest reaches this week, or
 * the week before while this one has no run yet: it has not ended, so it
 * names no day. Nothing without a streak at all.
 */
function longestStreak(streak: Overview['streak'], weeks: Overview['weeks']): string | undefined {
  const endedWeek = streak.longest_ended_week
  if (endedWeek === null) return undefined
  const running = [weeks.at(-1)?.period_start, weeks.at(-2)?.period_start].includes(endedWeek)
  if (running && streak.current_weeks === streak.longest_weeks) return 'your longest yet'
  const sunday = shortLocalDate(`${shiftDate(endedWeek, 0, 6)}T00:00:00Z`, 0)
  return `longest ${String(streak.longest_weeks)}, to ${sunday}`
}

/**
 * The week's longest run against the longest of the 30 days before it, on
 * the activity page's own scale: the solid tick is that longest run and the
 * dashed one the published reference, which the mark after the sentence
 * says is one study's and not a limit.
 */
function WeekLongestRun({ run, distanceM }: { run: LongestRun; distanceM: number }) {
  const { longest_prior_30d_m: priorM, longest_prior_30d_ratio: ratio } = run
  const scaled = ratio !== null && priorM !== null
  const about = useAbout({
    name: 'About the dashed line',
    side: 'over',
    text: scaled
      ? `Dashed: ${String(spikePercent(SPIKE_REFERENCE_RATIO))}% longer, from one observational study (${SPIKE_REFERENCE_SOURCE}), not a rule.`
      : null,
  })
  return (
    <div className={styles.longest}>
      <div className={styles.sentence}>
        <strong>
          Longest run this week:{' '}
          <Link to="/activities/$activityId" params={{ activityId: run.activity_id }} className={styles.link}>
            {distance(distanceM, 1)}
          </Link>
          .
        </strong>{' '}
        <Marked mark={about.mark}>{againstPrior(ratio, priorM)}</Marked>
      </div>
      {about.text}
      {scaled && (
        <div className={styles.scale} role="img" aria-label={spikeScaleLabel(ratio, priorM)}>
          <SpikeTrack ratio={ratio} />
        </div>
      )}
    </div>
  )
}

/** `20% shorter than your longest in 30 days, 10.0 km.` */
function againstPrior(ratio: number | null, priorM: number | null): string {
  if (priorM === 0) return 'The first run in 30 days.'
  if (ratio === null || priorM === null) return 'The longest run of the 30 days before it is not known.'
  const percent = spikePercent(ratio)
  // The figure keeps its unit on its line.
  const against = `your longest in 30 days, ${distance(priorM, 1).replace(' ', '\u00a0')}.`
  if (percent === 0) return `As long as ${against}`
  return `${String(Math.abs(percent))}% ${percent > 0 ? 'longer' : 'shorter'} than ${against}`
}
