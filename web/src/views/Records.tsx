import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import { validateRecordsSearch } from '../api/recordsSearch'
import type { components } from '../api/schema'
import { Absent } from '../components/Absent'
import { About } from '../components/About'
import { Badge } from '../components/Badge'
import { Row, RowList } from '../components/RowList'
import { ageGradeBasis } from '../components/ageGradeCopy'
import {
  ageGradeBand,
  ageGradePercent,
  distance,
  distanceKeyLabel,
  distanceKeyStatesTheDistance,
  duration,
  heartRate,
  pace,
  runCount,
  shortLocalDate,
} from '../format'
import styles from './Records.module.css'

type RouteSummary = components['schemas']['RouteSummary']
type AgeGrade = components['schemas']['AgeGrade']
type Record_ = components['schemas']['Record']
type SeasonBest = components['schemas']['SeasonBest']

/**
 * A record's age grade as its row's last meta fragment, `Age grade 55.0%`,
 * with the band's name once it has one: `Age grade 61.2%, local class`.
 * Null, an empty slot, where the record has none, so the columns stay
 * aligned down the ladder.
 */
function ageGradeMeta(grade: AgeGrade | null): string | null {
  if (grade === null) return null
  const band = ageGradeBand(grade.grade)
  const percent = ageGradePercent(grade.grade)
  return band === null ? `Age grade ${percent}` : `Age grade ${percent}, ${band.toLowerCase()}`
}

/**
 * The athlete's best time at each extracted distance, shortest first.
 *
 * **Why this is a view and not a filter on the browser.** Both exist, and
 * they answer different questions. `/activities?has_pr=true` answers "which
 * runs set records", which is a fact about runs. This answers "what am I
 * capable of at 5 k, and when did that happen", which is a fact about the
 * athlete - and it is the question the incumbents answer worst, which is why
 * the maintainer asked for it as its own page rather than only as a badge.
 *
 * Nothing here decides what a record is. The endpoint returns the fastest
 * eligible effort at each distance, and the eligibility rule belongs to the
 * analysis layer and is documented in docs/reference/derived-layer.md: a
 * treadmill effort cannot be a record, and an effort whose
 * `distance_trusted` is not true cannot be one either: it holds a jump in
 * the recorded distance that the measured speed does not confirm. That last
 * is not a formality - measured on the real store, the five fastest 400 m
 * efforts are all flagged `contains_jump`, the quickest implying a speed
 * above the 100 m world record's average, and none is confirmed, so a page that computed its own records would lead
 * with a number no human has run.
 *
 * `contains_jump` is defined on the recorded distance alone: an advance
 * whose implied speed exceeds the analysis layer's threshold. It names no
 * cause and neither does this comment. What causes them is genuinely open -
 * on the one effort anyone has examined the position and speed channels
 * were clean while the odometer alone blipped, while the fact that they
 * appear on outdoor runs and never on treadmill ones is evidence the other
 * way. This wording used to call them GPS reacquisition jumps, which
 * asserted the answer; asserting the opposite would be the same mistake.
 *
 * A distance with a single eligible effort is a record here, with "best of 1"
 * beside it, and the `pr` tag behind the list's badge agrees: the first
 * eligible effort at a distance is a record on both sides, the rule
 * `analysis.tags` adopted on 2026-09-05. See docs/reference/math/tags.md.
 *
 * **What a row is.** The reference screen this was rebuilt against
 * (`.claude/design-bar/strava/stats-totals-and-best-efforts.jpg`, which is
 * this very ladder) gives a row one label and one bold value hard right,
 * with a chevron where it leads somewhere. Ours has five things to say per
 * distance rather than one, so the row keeps that silhouette and hangs the
 * rest off it:
 *
 * - the **distance** is the label, in words;
 * - the **time** is the value - it is what the reader came for;
 * - the **pace** sits directly under the time, because it is that time
 *   interpreted rather than a separate quantity. A column of durations
 *   rising from 1:31 at 400 m to over two hours at the longest rung the
 *   store holds says nothing about how the efforts compare, and a column of
 *   paces beside it, starting at 3:48 per kilometre, says everything, which
 *   is why it is on the page at all. The far end moves as the athlete runs
 *   further, which is why it is not pinned here;
 * - the **exact metres**, the **day**, the **heart rate** and **how many
 *   efforts this one is the best of** are the quiet line under the label,
 *   in that order: what the distance actually is, then which run it was,
 *   then how hard, then how well attested - and the metres appear only on
 *   the rows where they are not the label again, see
 *   `labelAlreadyStatesTheDistance`;
 * - the whole row **links** to the run that set it, which is what the
 *   chevron means;
 * - the **age grade** closes the quiet line where the record has one: a
 *   distance the 2025 road tables cover, from 1 mile up, for an athlete
 *   whose sex and birth date are known. It is the analysis layer's stored
 *   grade, read and formatted, never computed here.
 *
 * Five equal columns is what this screen used to be, and at 412 px the
 * heart rate ran off the right edge of the phone.
 *
 * **Routes** follow the distance records as a second group of the same
 * rows - see `RoutesSection` - rather than as a view of their own, because
 * a route record answers the same "what is my best"
 * question over a loop instead of a distance.
 */
export function Records() {
  const { data, isPending, isError, error } = useQuery(queries.records())
  const seasonsQuery = useQuery(queries.seasonBests())
  const routesQuery = useQuery(queries.routes())
  const athleteQuery = useQuery(queries.athlete())
  const { year } = validateRecordsSearch(useSearch({ strict: false }))
  const navigate = useNavigate()

  if (isPending) {
    return <p>Loading the records…</p>
  }

  if (isError) {
    return <p role="alert">Could not load the records: {describeApiError(error)}</p>
  }

  // Most recent first, as the endpoint orders the years within a distance;
  // collected over every distance because a year can hold a short distance
  // and not a long one.
  const years = seasonsQuery.isSuccess
    ? [...new Set(seasonsQuery.data.items.map((best) => best.year))].sort((a, b) => b - a)
    : []
  const seasonYear = seasonsQuery.isError ? undefined : year

  return (
    <div className={styles.records}>
      <h1>Records</h1>

      {data.items.length === 0 ? (
        <Absent
          label="No records yet"
          reason={
            'No eligible best effort has been extracted. A distance appears here once an ' +
            'outdoor run has an effort at it whose recorded distance can be trusted: no jump in it, ' +
            'or one the measured speed confirms.'
          }
        />
      ) : (
        <>
          {years.length > 0 && (
            <PeriodPicker
              years={years}
              year={year}
              onChange={(next) => {
                void navigate({ to: '.', search: next === undefined ? {} : { year: next }, replace: true, resetScroll: false })
              }}
            />
          )}
          {seasonsQuery.isError && (
            <p role="alert">Could not load the season bests: {describeApiError(seasonsQuery.error)}</p>
          )}

          {seasonYear === undefined ? (
            <RowList title="Best efforts">
              {data.items.map((record) => (
                <EffortRow key={record.distance_key} effort={record} />
              ))}
            </RowList>
          ) : seasonsQuery.isSuccess ? (
            <SeasonLadder year={seasonYear} items={seasonsQuery.data.items} />
          ) : (
            <p>Loading the season bests…</p>
          )}

          <About summary="What counts, and why" className={styles.about}>
            <p>
              Best efforts are elapsed time and span their pauses, so a five-minute stop inside a
              10 km window counts. Treadmill runs are excluded, and so is any effort crossing a jump
              in the recorded distance, unless the watch's measured speed confirms that distance to
              within 1%. Both are excluded on both sides: an ineligible effort neither sets a record
              nor becomes the time a later one has to beat. <strong>Best of</strong> counts the eligible
              efforts at that distance - the number this one is the best of.
            </p>
            {seasonYear !== undefined && seasonsQuery.isSuccess && (
              <p>
                A season best is the fastest eligible effort at a distance within one calendar year, dated
                by the run's own local clock, under the same rule. Its <strong>best of</strong> counts
                that year's eligible efforts, and it is compared with the year before's season best.
              </p>
            )}
            {athleteQuery.isSuccess && <p>{ageGradeBasis(athleteQuery.data)}</p>}
          </About>
        </>
      )}

      {routesQuery.isError ? (
        <p role="alert">Could not load the routes: {describeApiError(routesQuery.error)}</p>
      ) : (
        routesQuery.isSuccess && routesQuery.data.length > 0 && <RoutesSection routes={routesQuery.data} />
      )}
    </div>
  )
}

/**
 * All time or one year: the period the best-efforts ladder is taken over.
 *
 * All-time records thin out as the athlete improves, while a season best
 * keeps moving, and a year slower than the one before is invisible on an
 * all-time ladder. So each year the store holds an eligible effort in is
 * one pill, most recent first, after `All time`.
 *
 * Drawn as Progression's distance chips, composed from its stylesheet, and
 * for its reason: the choice is one of a set the reader should see, and the
 * row scrolls sideways once the years outgrow a phone rather than wrapping
 * or truncating.
 */
function PeriodPicker({
  years,
  year,
  onChange,
}: {
  years: number[]
  year: number | undefined
  onChange: (year: number | undefined) => void
}) {
  const options: { value: number | undefined; label: string }[] = [
    { value: undefined, label: 'All time' },
    ...years.map((value) => ({ value, label: String(value) })),
  ]
  return (
    <fieldset className={styles.picker}>
      <legend className={styles.pickerLabel}>Period</legend>
      <div className={styles.pills}>
        {options.map((option) => (
          <label key={option.label} className={styles.pill}>
            <input
              className={styles.pillInput}
              type="radio"
              name="records-period"
              value={option.label}
              checked={option.value === year}
              onChange={() => onChange(option.value)}
            />
            <span className={styles.pillBody}>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * One year's ladder: the year's best at each distance it holds an eligible
 * effort at, in the endpoint's order, which is shortest first.
 *
 * Each row adds to an all-time row a fragment saying how it compares with
 * the year before's season best at the same distance, which is what shows
 * a year slower than the last, and the list's `PR` badge beside the label
 * where it is also the all-time record, the endpoint's `is_record`. The comparison is the difference of
 * the two times as they are printed, so it agrees with what the reader
 * subtracts in their head; a distance the year before holds no eligible
 * effort at says nothing, rather than reaching further back.
 */
function SeasonLadder({ year, items }: { year: number; items: SeasonBest[] }) {
  const rows = items.filter((best) => best.year === year)
  if (rows.length === 0) {
    return (
      <Absent
        label={`No season bests in ${String(year)}`}
        reason="No run that year has an eligible effort at any distance."
      />
    )
  }
  const previous = new Map(
    items.filter((best) => best.year === year - 1).map((best) => [best.distance_key, best]),
  )
  return (
    <RowList title={`Season bests ${String(year)}`}>
      {rows.map((best) => (
        <EffortRow
          key={best.distance_key}
          effort={best}
          comparison={comparedWith(best, previous.get(best.distance_key))}
          isRecord={best.is_record}
        />
      ))}
    </RowList>
  )
}

/**
 * `0:57 faster than 2024`, `1:37 slower than 2022` or `as fast as 2024`,
 * from the two times rounded to the second as `format.duration` prints
 * them. Null without a year before to compare with.
 */
function comparedWith(best: SeasonBest, before: SeasonBest | undefined): string | null {
  if (before === undefined) return null
  const gap = Math.round(before.elapsed_time_s) - Math.round(best.elapsed_time_s)
  const label = String(before.year)
  if (gap === 0) return `as fast as ${label}`
  return `${duration(Math.abs(gap))} ${gap > 0 ? 'faster' : 'slower'} than ${label}`
}

/**
 * The desktop meta columns of a season ladder: metres, date, heart rate,
 * count, comparison and age grade. Equal columns cut the comparison to
 * `0:15 slower t…`, so each track is sized to its longest usual fragment,
 * `21.10 km`, `30 Sep 2025`, `193 bpm`, `best of 107` and
 * `14:27 faster than 2024`, and the age grade takes what is left. A GPX
 * run's `UTC` date suffix is the one fragment this cuts short.
 */
const SEASON_META_TRACKS = '3.5rem 5rem 3.5rem 4.25rem 8rem minmax(0, 1fr)'

/**
 * One best effort as a ladder row, all-time or one year's: the shape
 * described on `Records` above. A season best passes `comparison`, slotted
 * before the age grade so it stays the last fragment on both ladders, and
 * `isRecord`, the `PR` badge the activity list marks a record with.
 */
function EffortRow({
  effort,
  comparison,
  isRecord = false,
}: {
  effort: Record_ | SeasonBest
  comparison?: string | null
  isRecord?: boolean
}) {
  const isSeason = comparison !== undefined
  const label = distanceKeyLabel(effort.distance_key)
  return (
    <Row
      label={
        isRecord ? (
          <>
            {label}{' '}
            <Badge tone="accent" title="All-time record">
              PR
            </Badge>
          </>
        ) : (
          label
        )
      }
      value={duration(effort.elapsed_time_s)}
      /*
       * Pace from the effort's own distance and time, which is
       * presentation arithmetic rather than a metric: the
       * analysis layer stores speed and never pace (CLAUDE.md),
       * and `format.pace` is the one place that reciprocal is
       * taken.
       */
      detail={pace(effort.distance_m / effort.elapsed_time_s)}
      meta={[
        // The metres behind the key, so `1 mile` and `Half
        // marathon` are not names the reader has to already know
        // the length of - and so a key the analysis layer added
        // after this build, which `distanceKeyLabel` passes
        // through as itself, still says how far it is.
        //
        // `null` rather than a dropped entry on the rows whose
        // label is already the distance: `Row`'s `meta` is
        // positional, and an empty slot keeps the date under the
        // dates and the count under the counts when the desktop
        // layout turns the run into columns.
        distanceKeyStatesTheDistance(effort.distance_key) ? null : distance(effort.distance_m),
        shortLocalDate(effort.start_time_utc, effort.utc_offset_s),
        heartRate(effort.avg_hr_bpm),
        `best of ${String(effort.effort_count)}`,
        ...(isSeason ? [comparison] : []),
        ageGradeMeta(effort.age_grade),
      ]}
      metaTracks={isSeason ? SEASON_META_TRACKS : undefined}
      link={{
        to: '/activities/$activityId',
        params: { activityId: effort.activity_id },
      }}
    />
  )
}

/**
 * Every route the store holds, in the endpoint's order - most runs first,
 * then by name - each row linking to its route view.
 *
 * The value is the record pace, the one number the route view leads with,
 * and it is `format.pace` over the stored `record_speed_mps`: no pace is
 * stored anywhere. A route whose every run is ineligible has no record, so
 * its value is the no-value glyph and its date slot is empty.
 *
 * The date is the record's, in the record run's own wall clock from
 * `record_utc_offset_s`.
 *
 * `meta` is date then run count on every row, with `null` in the date slot
 * rather than a dropped entry, so the desktop columns stay aligned.
 *
 * Nothing is drawn while the list is loading or when it is empty: the
 * group is a second list under the ladder, and the ladder already speaks
 * for the page.
 */
function RoutesSection({ routes }: { routes: RouteSummary[] }) {
  return (
    <RowList title="Routes">
      {routes.map((route) => (
        <Row
          key={route.route_id}
          label={route.name}
          value={pace(route.record_speed_mps)}
          meta={[
            route.record_start_time_utc === null
              ? null
              : shortLocalDate(route.record_start_time_utc, route.record_utc_offset_s),
            runCount(route.run_count),
          ]}
          link={{ to: '/routes/$routeId', params: { routeId: route.route_id } }}
        />
      ))}
    </RowList>
  )
}
