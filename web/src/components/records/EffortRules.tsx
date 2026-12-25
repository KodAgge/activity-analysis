import { useQuery } from '@tanstack/react-query'
import { queries } from '../../api/queries'
import { SLOWEST_RECORD_MARGIN_S_PER_KM } from '../../charts/progressionMath'
import { ageGradeBasis } from '../ageGradeCopy'

export interface EffortRulesProps {
  /** A year's ladder is shown, so the season best is explained too. */
  season: boolean
  /** A row carries the track mark, so the mark is explained too. */
  track: boolean
}

/** The name of the mark that explains an effort chart. */
export const EFFORT_RULES_NAME = 'What counts, and why'

/**
 * What a record is, what the chart draws and what an age grade is, for the
 * mark by the chart's title.
 *
 * The rule belongs to the analysis layer and is documented in
 * docs/reference/derived-layer.md. "A jump in the recorded distance" is what
 * `contains_jump` is defined on; it names no cause, because the cause is
 * open. On a real store the five fastest 400 m efforts all hold one, the
 * quickest faster than the world record, so a reader who meets them
 * elsewhere needs to be told why the ladder does not lead with them.
 */
export function EffortRules({ season, track }: EffortRulesProps) {
  const athlete = useQuery(queries.athlete())
  return (
    <>
      <p>
        Best efforts are elapsed time and span their pauses, so a five-minute stop inside a 10 km window counts. A
        treadmill run does not count, and neither does an effort crossing a jump in the recorded distance, unless the
        watch&apos;s measured speed confirms that distance to within 1%. An effort that does not count is drawn hollow: it
        never sets a record and never becomes the time a later one has to beat.
      </p>
      {season && (
        <p>
          A season best is the fastest effort that counts at a distance within one calendar year, dated by the run&apos;s
          own local clock. It is compared with the year before&apos;s season best.
        </p>
      )}
      <p>
        A record dot was the best when it was run, and each dot opens its run. An effort more than{' '}
        {String(SLOWEST_RECORD_MARGIN_S_PER_KM)} s/km slower than the slowest record is not drawn.
      </p>
      <p>
        From 1 km up, two lines draw the time predicted at the distance on each day, one from your best efforts and one
        from your ordinary runs. The shaded range is where the best run of the following four weeks mostly fell.
      </p>
      {track && (
        <p>
          <strong>Track, watch distance</strong> marks a time from a track run at the watch&apos;s own distance, which
          usually reads long on a track, so the time may be too fast. The lane can be set on the run&apos;s page, and a
          saved lane counts after the next recompute.
        </p>
      )}
      {athlete.isSuccess && (
        <p>
          {ageGradeBasis(athlete.data)}
          {athlete.data.sex !== null &&
            athlete.data.has_birth_date &&
            ' A dashed line is the time that grades a percentage: every one your efforts cross, and the next above your best.'}
        </p>
      )}
    </>
  )
}
