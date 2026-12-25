import { useQuery } from '@tanstack/react-query'
import { Link, getRouteApi } from '@tanstack/react-router'
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { Route as RouteChart } from '../charts/Route'
import { hasRoute } from '../charts/routeMath'
import { CHART_HEIGHT_PX } from '../charts/chartHeights'
import { StreamPanel } from '../charts/StreamPanel'
import type { StreamChannel } from '../charts/StreamPanel'
import {
  CHANNEL_LABEL,
  chartFurniturePx,
  hasChartableValue,
  paceLineNote,
  traceMean,
  undrawnStops,
} from '../charts/streamPanelMath'
import { ZoneBar } from '../charts/ZoneBar'
import { zoneNote } from '../charts/zoneBoundaries'
import { describeApiError, isNotFoundError } from '../api/errors'
import { queries } from '../api/queries'
import type { components } from '../api/schema'
import { AboutHeading } from '../components/About'
import { Absent } from '../components/Absent'
import { BackControl } from '../components/BackControl'
import { Decoupling } from '../components/Decoupling'
import { RunSpike, SPIKE_ABOUT } from '../components/RunSpike'
import { RouteHero } from '../components/RouteHero'
import { Splits } from '../components/Splits'
import { Stat, StatGroup } from '../components/Stat'
import { LANES_ABOUT, LANES_ABOUT_NAME, TrackLanes } from '../components/TrackLanes'
import { otherSportName } from '../components/plan/planMath'
import { Status } from '../components/Status'
import { ReclassificationNote } from '../components/ReclassificationNote'
import { DistanceCorrectionNote } from '../components/DistanceCorrectionNote'
import { HrMisreadingNote } from '../components/HrMisreadingNote'
import { RecordNote } from '../components/RecordNote'
import { RunEffort } from '../components/RunEffort'
import { Badge } from '../components/Badge'
import { ReasonBadge, Tag } from '../components/Tag'
import { MomentProvider } from '../moment/MomentProvider'
import {
  ascentMeasure,
  cadenceMeasure,
  distanceMeasure,
  duration,
  fastestRankLabel,
  heartRateMeasure,
  loadLabel,
  localDateLabel,
  localTimeLabel,
  orList,
  paceMeasure,
  runCount,
} from '../format'
import styles from './ActivityDetail.module.css'
import { meaningfulFigures, withGaps } from './otherSport'
import { useHeroCollapse } from './useHeroCollapse'

type Streams = components['schemas']['Streams']
type ActivityRoute = components['schemas']['ActivityRoute']

/**
 * `getRouteApi` rather than importing the route object from `router.tsx`,
 * for the same reason `Activities.tsx` does - that file imports this
 * component, so importing the route back would be a cycle.
 */
const routeApi = getRouteApi('/activities/$activityId')

/**
 * A treadmill's distance comes from an uncalibrated footpod rather than
 * GPS - see CLAUDE.md and docs/reference/derived-layer.md - so its route
 * panel is replaced with that fact rather than an empty map. Every other
 * no-GPS case (a lost signal outdoors, say) falls through to `Route`'s own
 * generic "no route recorded" message: `is_indoor` is the one case this
 * view has a more specific reason for.
 */
const TREADMILL_ROUTE_ABSENT_REASON =
  'This is a treadmill run: distance is measured by a footpod rather than GPS, so there is no route to draw.'

/**
 * What to show in place of the charts when the streams
 * request did not succeed, or `null` when it did (or is still pending).
 *
 * A 404 (M9) is this application's one authoritative "there is no grid to
 * serve" answer - `derived_absent_reason`'s own wording, or the running-
 * but-not-yet-recomputed case - and is framed through `Absent` like every
 * other stated absence. Anything else - a 503 from a broken store, or a
 * network error with the server unreachable mid-page - is a real failure,
 * not a fact about the activity, and renders as an alert instead: an
 * earlier version framed both the same way, so a stopped server mid-page
 * read as calmly as a genuine 404, while the page's own detail-query
 * failure one section up already rendered as an alert for the same class
 * of problem.
 */
function streamsProblem(absentReason: string | null, failureReason: string | null): ReactNode {
  if (failureReason !== null) return <p role="alert">Could not load the 1 Hz grid: {failureReason}</p>
  if (absentReason !== null) return <Absent reason={absentReason} />
  return null
}

type ActivitySummary = components['schemas']['ActivitySummary']
type ActivityMetrics = components['schemas']['ActivityMetrics']

/** Why a run carries the Track badge, and what its distance is, for the badge's popover. */
function trackReason({ recorded_distance_m }: ActivitySummary): string {
  const told = 'The GPS trace follows a 400 m track for at least 400 m.'
  // A corrected run does not carry the watch's own distance.
  if (recorded_distance_m !== null) return told
  return `${told} The distance is the watch's own, which usually reads a little long on a track.`
}

/** The distance's label: whose it is, when it is not the device's. */
function distanceLabel({ recorded_distance_m, rep_lane }: ActivitySummary): string {
  if (recorded_distance_m === null) return 'Distance'
  return rep_lane === null ? 'Official distance' : 'Corrected distance'
}

/** The stream channels the detail view draws, in order. */
const STREAM_CHANNELS: readonly StreamChannel[] = ['pace', 'hr', 'cadence', 'elevation']

/**
 * Where the activity happened, as a line of text, or `null` when the derived
 * layer has no place for it.
 *
 * The distance is what makes this honest. A nearest-place match is usually
 * within a couple of kilometres, and sometimes is not: the worst on the real
 * history is a start abroad nearly three times `NEAR_THRESHOLD_M` from the
 * nearest place in the table. Printing that place's name flat for a run that
 * far outside it claims a precision the lookup does not have, so past
 * `NEAR_THRESHOLD_M` the label says `near` and means it.
 *
 * Null for every treadmill run, which has no position at all, and for any
 * activity recomputed before the place columns existed.
 */
function placeLabel(metrics: ActivityMetrics | undefined): string | null {
  if (metrics === undefined) return null
  const { locality, country, locality_distance_m: away } = metrics
  if (locality === null || locality === undefined) return null
  const named = country === null || country === undefined ? locality : `${locality}, ${country}`
  if (away !== null && away !== undefined && away > NEAR_THRESHOLD_M) return `near ${named}`
  return named
}

/**
 * Past this, the named place is somewhere the run was *near* rather than in.
 *
 * 10 km: on the real history 205 of the 221 placed runs match inside it and
 * 16 do not. The far end of that tail is what the threshold is for - two
 * starts abroad, each well over twice the threshold from the nearest place in
 * the table. Four of the sixteen are runs in one large city, 1.3 to 1.5 times
 * the threshold out, which read as `near` that city because the distance is
 * measured to the city's own point rather than to its boundary. That is a
 * fair description of a run that did not start in the middle of it, so the
 * wording holds either way.
 */
const NEAR_THRESHOLD_M = 10_000

/** The way back's name when it is a link to the list, which is where it goes with no history behind it. */
const BACK_TO_ACTIVITIES = 'Back to activities'

/** The id a stream panel's heading carries, which its `<section>` names itself from. */
function streamHeadingId(channel: StreamChannel): string {
  return `section-stream-${channel}`
}

/**
 * The SI series each channel plots. Pace takes `speed_mps`, not a pace:
 * the panel's axis is linear in speed and only its tick labels are pace,
 * for the measured reason in `StreamPanel`'s own module doc. Heart rate is
 * what the watch recorded, wrong start included: the panel marks that part,
 * and `streamAverage` leaves it out.
 */
function streamValues(streams: Streams, channel: StreamChannel): (number | null)[] {
  switch (channel) {
    case 'pace':
      return streams.speed_mps
    case 'hr':
      return streams.hr_recorded_bpm
    case 'cadence':
      return streams.cadence_spm
    case 'elevation':
      return streams.altitude_m
  }
}

/** Whether a channel has anything to draw. */
function isCharted(streams: Streams, channel: StreamChannel): boolean {
  const values = streamValues(streams, channel)
  return hasChartableValue(values, undrawnStops(channel, values, streams.paused), streams.outage)
}

/**
 * The reference line each panel draws: the mean of its own trace, over the
 * seconds the panel draws. docs/reference/frontend.md, "A panel's dashed line
 * is the mean of the trace it is drawn over", has why it is not the summary's average, which the header shows instead.
 *
 * Elevation has none: an average altitude is not a quantity anybody
 * trains against, and a flat line through the middle of a terrain profile
 * would read as a target rather than as arithmetic. Ascent is the number
 * that matters there, and the panel's heading has it.
 */
function streamAverage(streams: Streams, channel: StreamChannel): number | null {
  if (channel === 'elevation') return null
  const values = channel === 'hr' ? streams.hr_bpm : streamValues(streams, channel)
  return traceMean(values, undrawnStops(channel, values, streams.paused), streams.outage)
}

/**
 * The run over its elapsed time: every channel that recorded anything, one
 * under the next over one time axis, which the last of them draws. A
 * channel with nothing recorded gets no chart, and one line under the
 * stack names it. A grid that could not be had is said once here, for the
 * charts and the per-kilometre splits alike.
 */
function RunCharts({
  streams,
  streamsAbsentReason,
  streamsFailureReason,
  summary,
  isIndoor,
  misreadUntilS,
}: {
  streams: Streams | null
  streamsAbsentReason: string | null
  streamsFailureReason: string | null
  summary: ActivitySummary
  isIndoor: boolean | null
  misreadUntilS: number | null
}) {
  const problem = streamsProblem(streamsAbsentReason, streamsFailureReason)
  const charted = streams === null ? [] : STREAM_CHANNELS.filter((channel) => isCharted(streams, channel))
  const missing = STREAM_CHANNELS.filter((channel) => !charted.includes(channel))
  // With too little heart rate left for the header's average, the panel has
  // no line either: one through the last minutes would stand for the run.
  const noHrAverage = misreadUntilS !== null && summary.avg_hr_bpm === null
  const average = (channel: StreamChannel) =>
    streams === null || (channel === 'hr' && noHrAverage) ? null : streamAverage(streams, channel)
  const paceNote = paceLineNote({
    traceSpeedMps: average('pace'),
    summarySpeedMps: summary.avg_speed_mps,
    distanceM: summary.distance_m,
    movingTimeS: summary.moving_time_s,
    isIndoor,
  })
  return (
    <section className={`${styles.section} ${styles.divided} ${styles.charts}`} aria-labelledby="section-charts">
      <h2 id="section-charts" className={styles.srOnly}>
        Over the run
      </h2>
      {problem ??
        (streams === null ? (
          <p className={styles.chartsLoading}>Loading the charts…</p>
        ) : (
          <>
            {charted.map((channel) => (
              <section key={channel} aria-labelledby={streamHeadingId(channel)}>
                <StreamPanel
                  channel={channel}
                  headingId={streamHeadingId(channel)}
                  // The header's Pace and the dashed line are two measurements of the run.
                  about={channel === 'pace' ? paceNote : null}
                  t={streams.t_s}
                  values={streamValues(streams, channel)}
                  paused={streams.paused}
                  outage={streams.outage}
                  average={average(channel)}
                  ascentM={channel === 'elevation' ? summary.ascent_m : null}
                  misreadUntilS={channel === 'hr' ? misreadUntilS : null}
                  timeAxis={channel === charted.at(-1)}
                />
              </section>
            ))}
            {missing.length > 0 && (
              <p className={styles.chartNote}>
                No {orList(missing.map((channel) => CHANNEL_LABEL[channel].toLowerCase()))} recorded.
              </p>
            )}
          </>
        ))}
    </section>
  )
}

/**
 * The route line under the title: which route this run belongs to, how many
 * runs that route has, and where this one ranks among its eligible runs,
 * all as one link to the route view.
 *
 * The rank is the analysis layer's `rank`. It is null on an ineligible run,
 * and the line then states no rank at all.
 * The separators are `aria-hidden` with a real space either side, because
 * an accessible name is its parts concatenated with no space inserted.
 */
function RouteLine({ route }: { route: ActivityRoute }) {
  const parts = [route.name, runCount(route.run_count)]
  if (route.rank !== null) parts.push(fastestRankLabel(route.rank))
  return (
    <p className={styles.routeLine}>
      <Link to="/routes/$routeId" params={{ routeId: route.route_id }} className={styles.link}>
        Route:{' '}
        {parts.map((part, index) => (
          <span key={index}>
            {index > 0 && (
              <>
                {' '}
                <span aria-hidden="true">·</span>{' '}
              </>
            )}
            {part}
          </span>
        ))}
      </Link>
    </p>
  )
}

/**
 * The deepest screen in the application: one run's route as the hero, the
 * day it happened and its six headline numbers, how it felt, the four
 * stream channels over one time axis, the splits, then what the analysis
 * made of the run - time in zone, decoupling and the run against its last
 * 30 days. A desktop sets the first part and the analysis side by side;
 * docs/reference/frontend.md, "Desktop layout".
 *
 * **The route leads at hero scale, full bleed on a phone, and it keeps its
 * own shape.** `Route` sets its `aspect-ratio` from the trace's own bounding
 * box, clamped between square and 1.8:1, so the hero is as tall as the run
 * is - a fixed hero ratio would put back exactly the letterbox that clamp
 * exists to remove (measured at 1024px wide: a 1024x600 panel with the
 * trace occupying 440x517).
 *
 * **A run with no trace gets no hero at all.** The absence is stated where
 * a route section would be, rather than in a hero-sized box, and the way
 * back becomes an ordinary control at the top of the page.
 *
 * **A part of the analysis with nothing to show is not drawn.** `derived`
 * and the 1 Hz grid can each be absent independently of the other, and
 * those two are said, since they take most of the page with them. A run
 * with no heart rate has no zones and no decoupling, and the line under
 * the charts has said why.
 */
export function ActivityDetail() {
  const { activityId } = routeApi.useParams()

  const detailQuery = useQuery(queries.activity(activityId))
  const streamsQuery = useQuery(queries.streams(activityId))
  const basemapQuery = useQuery(queries.basemap())
  // Before the early returns below, as every hook has to be.
  const heroRef = useHeroCollapse()

  if (detailQuery.isPending) {
    return <ActivityState><Status>Loading the activity…</Status></ActivityState>
  }

  if (detailQuery.isError) {
    return (
      <ActivityState>
        <Status failed>Could not load this activity: {describeApiError(detailQuery.error)}</Status>
      </ActivityState>
    )
  }

  const detail = detailQuery.data
  const { summary, laps, derived, derived_absent_reason: derivedAbsentReason } = detail
  const isRun = summary.sport === 'running'

  // See `streamsProblem` above: a 404 is a stated absence, anything else
  // (a 503, a network error) is a real failure and framed as an alert
  // instead. Only one of the two is ever non-null.
  const streamsAbsentReason =
    streamsQuery.isError && isNotFoundError(streamsQuery.error) ? describeApiError(streamsQuery.error) : null
  const streamsFailureReason =
    streamsQuery.isError && !isNotFoundError(streamsQuery.error) ? describeApiError(streamsQuery.error) : null
  const streams: Streams | null = streamsQuery.isSuccess ? streamsQuery.data : null

  const splitsStreams =
    streams === null
      ? null
      : {
          t: streams.t_s,
          distanceM: streams.distance_m,
          hrBpm: streams.hr_bpm,
          hrRecordedBpm: streams.hr_recorded_bpm,
          cadenceSpm: streams.cadence_spm,
          altitudeM: streams.altitude_m,
          paused: streams.paused,
        }

  const misreading = derived?.hr_misreading ?? null
  const misreadUntilS = misreading?.end_t_s ?? null

  const effortTag = (derived?.tags ?? []).find((tag) => tag.kind === 'effort')
  // The intervals-tag rule: which splits tab leads turns on the
  // presence of an `intervals` tag, never a count of manual laps and,
  // deliberately, not "does `rep_count` happen to be non-null" either -
  // that is equivalent today only because `rep_count` happens to be
  // populated on no other effort tag, and a predicate that actually names
  // `tag === 'intervals'` stays correct if that ever changes.
  const isIntervalsSession = effortTag?.tag === 'intervals'

  // Whether this run could have a trace at all, from the derived layer's
  // own two facts rather than from anything computed here. `has_gps` is
  // false for a treadmill and for any outdoor recording that never got a
  // fix, and it is what lets the hero hold its space while the grid is
  // still in flight instead of appearing under the reader a second later.
  const metrics = derived?.metrics
  const canHaveRoute = metrics !== undefined && metrics.has_gps === true && metrics.is_indoor !== true
  const heroStreams =
    streams !== null && canHaveRoute && hasRoute(streams.lat_deg, streams.lon_deg) ? streams : null
  const heroPending =
    heroStreams === null &&
    canHaveRoute &&
    streams === null &&
    streamsAbsentReason === null &&
    streamsFailureReason === null
  const hasHero = heroStreams !== null || heroPending

  const place = placeLabel(metrics)
  const longestPriorM = derived?.metrics.longest_prior_30d_m ?? null
  const spikeRatio = derived?.metrics.longest_prior_30d_ratio ?? null
  const hasZones = derived !== null && derived.zones.some((bucket) => bucket.seconds_s > 0)
  const decoupling = derived?.decoupling ?? null
  // A longest prior run of 0 is a fact, the first run in 30 days; null is not known.
  const hasSpike = longestPriorM === 0 || (longestPriorM !== null && spikeRatio !== null)

  return (
    // Keyed on the activity id, deliberately: this component reads its id
    // from `useParams` and the route carries no key, so it does not remount
    // between two activities (neither `router.tsx`'s route definition nor
    // this component's own hooks force one) - a bare `<MomentProvider>`
    // would carry the previous activity's moment, and a replay's head, into
    // the next one.
    <MomentProvider key={activityId}>
      <div className={hasHero ? `${styles.detail} ${styles.withHero}` : `${styles.detail} ${styles.withoutHero}`}>
        {hasHero && (
          <RouteHero
            ref={heroRef}
            className={styles.hero}
            trace={heroStreams === null ? null : { lat: heroStreams.lat_deg, lon: heroStreams.lon_deg }}
            activity={
              heroStreams === null
                ? undefined
                : {
                    t: heroStreams.t_s,
                    distance: heroStreams.distance_m,
                    speed: heroStreams.speed_mps,
                    paused: heroStreams.paused,
                    outage: heroStreams.outage,
                  }
            }
            basemap={basemapQuery.data}
          >
            <BackControl floating={true} fallbackTo="/activities" fallbackLabel={BACK_TO_ACTIVITIES} />
          </RouteHero>
        )}

        <div className={styles.main}>
          <header className={styles.header}>
            {!hasHero && <BackControl floating={false} fallbackTo="/activities" fallbackLabel={BACK_TO_ACTIVITIES} />}

            <h1>{localDateLabel(summary.start_time_utc, summary.utc_offset_s)}</h1>

            {/* When and where on one quiet line, separated by a middle dot,
                and the run's badges after them: effort, record, long run,
                then Treadmill or Track. The time is its own part because an
                activity with no recorded offset renders `18:19 UTC` and the
                marker has to stay attached to the number it qualifies. A
                badge's reasoning is one hover, focus or tap away and stays in
                the DOM for a screen reader - see `Tag.tsx`. */}
            <div className={styles.byline}>
              <p className={styles.meta}>
                {!isRun && (
                  <>
                    <span>{otherSportName(summary)}</span>
                    <span aria-hidden="true" className={styles.metaDot}>
                      ·
                    </span>
                  </>
                )}
                <span>{localTimeLabel(summary.start_time_utc, summary.utc_offset_s)}</span>
                {place !== null && (
                  <>
                    <span aria-hidden="true" className={styles.metaDot}>
                      ·
                    </span>
                    <span>{place}</span>
                  </>
                )}
              </p>
              <Tag tags={derived?.tags ?? []} prDistanceKeys={summary.pr_distance_keys}>
                {summary.sub_sport === 'treadmill' && <Badge>Treadmill</Badge>}
                {summary.surface === 'track' && (
                  <ReasonBadge reason={trackReason(summary)}>
                    <Badge>Track</Badge>
                  </ReasonBadge>
                )}
              </Tag>
            </div>

            {detail.route !== null && <RouteLine route={detail.route} />}

            {/* Why this activity is missing from every running analysis, if it is. */}
            <ReclassificationNote reclassification={detail.reclassification} />

            {/* Why the distance is not the watch's, if the athlete corrected it to the course or from the lanes. */}
            <DistanceCorrectionNote summary={summary} />

            {/* Why the first minutes of heart rate are left out, if the watch read them wrong. */}
            <HrMisreadingNote misreading={misreading} hasAverage={summary.avg_hr_bpm !== null} />

            {/* Why a fast effort here is missing from the records ladder, if one is. */}
            <RecordNote efforts={derived?.best_efforts ?? []} />

            {/* Two rows of three; `share="third"` fills each row exactly, so both start and end on the page gutter. */}
            {!isRun ? (
              <OtherSportStats summary={summary} trimp={detail.trimp} />
            ) : (
            <StatGroup>
              <Stat
                label={distanceLabel(summary)}
                icon="distance"
                share="third"
                value={distanceMeasure(summary.distance_m)}
              />
              <Stat label="Pace" icon="pace" share="third" value={paceMeasure(summary.avg_speed_mps)} />
              <Stat label="Moving time" icon="time" share="third" value={duration(summary.moving_time_s)} />
              <Stat label="Heart rate" icon="heartRate" share="third" value={heartRateMeasure(summary.avg_hr_bpm)} />
              <Stat label="Cadence" icon="cadence" share="third" value={cadenceMeasure(summary.avg_cadence_spm)} />
              <Stat label="Ascent" icon="ascent" share="third" value={ascentMeasure(summary.ascent_m)} />
            </StatGroup>
            )}
          </header>

          {/* First under the header: asked for by the training plan at each
              revision. Runs only, the sport the plan reads. */}
          {isRun && <RunEffort activityId={activityId} className={`${styles.section} ${styles.divided}`} />}

          {/* The lanes a track run's distance is measured along, the page's other input. */}
          {summary.surface === 'track' && (
            <section className={`${styles.section} ${styles.divided}`} aria-labelledby="section-lanes">
              <AboutHeading id="section-lanes" name={LANES_ABOUT_NAME} text={LANES_ABOUT}>
                Average lane
              </AboutHeading>
              <TrackLanes activityId={activityId} />
            </section>
          )}

          {!isRun && <RecordedHeartRate activityId={activityId} />}

          {derived === null ? (
            <Absent
              label="No analysis for this activity"
              reason={derivedAbsentReason ?? 'This activity has no derived data.'}
            />
          ) : (
            <>
              {!hasHero && (derived.metrics.is_indoor === true || streams !== null) && (
                <section className={`${styles.section} ${styles.divided}`} aria-labelledby="section-route">
                  <h2 id="section-route">Route</h2>
                  {derived.metrics.is_indoor === true || streams === null ? (
                    <Absent reason={TREADMILL_ROUTE_ABSENT_REASON} />
                  ) : (
                    <RouteChart lat={streams.lat_deg} lon={streams.lon_deg} />
                  )}
                </section>
              )}

              <RunCharts
                streams={streams}
                streamsAbsentReason={streamsAbsentReason}
                streamsFailureReason={streamsFailureReason}
                summary={summary}
                isIndoor={derived.metrics.is_indoor}
                misreadUntilS={misreadUntilS}
              />

              <Splits
                className={`${styles.section} ${styles.divided}`}
                activityId={activityId}
                laps={laps}
                isIntervalsSession={isIntervalsSession}
                repCount={effortTag?.rep_count ?? null}
                repPattern={effortTag?.rep_pattern ?? null}
                streams={splitsStreams}
                streamsAbsentReason={streamsAbsentReason}
                streamsFailureReason={streamsFailureReason}
              />
            </>
          )}
        </div>

        {(hasZones || decoupling !== null || hasSpike) && (
          <div className={styles.rest}>
            {hasZones && (
              <section className={`${styles.section} ${styles.divided}`} aria-labelledby="section-zones">
                <AboutHeading id="section-zones" name="About the zones" text={zoneNote(derived.zones)}>
                  Time in zone
                </AboutHeading>
                <ZoneBar buckets={derived.zones} />
                {misreadUntilS !== null && (
                  <p className={styles.chartNote}>
                    Without the first {duration(misreadUntilS)}, when the watch read heart rate too low.
                  </p>
                )}
              </section>
            )}

            {decoupling !== null && (
              <Decoupling className={`${styles.section} ${styles.divided}`} decoupling={decoupling} />
            )}

            {hasSpike && (
              <section className={`${styles.section} ${styles.divided}`} aria-labelledby="section-spike">
                <AboutHeading
                  id="section-spike"
                  name="About the dashed line"
                  // The first run in 30 days has no scale to explain.
                  text={longestPriorM === 0 ? null : SPIKE_ABOUT}
                >
                  Against the last 30 days
                </AboutHeading>
                <RunSpike ratio={spikeRatio} longestPriorM={longestPriorM} />
              </section>
            )}
          </div>
        )}
      </div>
    </MomentProvider>
  )
}

/**
 * Another sport's headline figures: how long it took, the heart rate, and
 * the distance, pace and cadence only where they mean something for the
 * sport (`otherSport.ts`). The time is the elapsed one, since moving time is
 * worked out for runs alone. The load is there for the other cardio it
 * counts, and null for the gym, golf and the rest.
 */
function OtherSportStats({ summary, trimp }: { summary: ActivitySummary; trimp: number | null }) {
  const shown = meaningfulFigures(summary)
  return (
    <StatGroup>
      <Stat label="Duration" icon="time" share="third" value={duration(summary.elapsed_time_s)} />
      {shown.distance && (
        <Stat label="Distance" icon="distance" share="third" value={distanceMeasure(summary.distance_m)} />
      )}
      {shown.pace && <Stat label="Pace" icon="pace" share="third" value={paceMeasure(summary.avg_speed_mps)} />}
      {summary.avg_hr_bpm !== null && (
        <Stat label="Heart rate" icon="heartRate" share="third" value={heartRateMeasure(summary.avg_hr_bpm)} />
      )}
      {summary.max_hr_bpm !== null && (
        <Stat label="Max HR" icon="heartRate" share="third" value={heartRateMeasure(summary.max_hr_bpm)} />
      )}
      {trimp !== null && (
        <Stat label="Training load" share="third" value={loadLabel(trimp)} detail="TRIMP" />
      )}
      {shown.cadence && summary.avg_cadence_spm !== null && (
        <Stat label="Cadence" icon="cadence" share="third" value={cadenceMeasure(summary.avg_cadence_spm)} />
      )}
      {shown.distance && summary.ascent_m !== null && (
        <Stat label="Ascent" icon="ascent" share="third" value={ascentMeasure(summary.ascent_m)} />
      )}
    </StatGroup>
  )
}

/** Another sport's heart rate over time, as the watch recorded it; nothing when it recorded none. */
function RecordedHeartRate({ activityId }: { activityId: string }) {
  const query = useQuery(queries.heartRate(activityId))
  const trace = useMemo(() => {
    if (query.data === undefined) return null
    const { t, hr } = withGaps(query.data.t_s, query.data.hr_bpm)
    const never = t.map(() => false)
    return { t, hr, never }
  }, [query.data])
  if (query.isError) {
    return <p role="alert">Could not load the heart rate: {describeApiError(query.error)}</p>
  }
  if (trace === null || !hasChartableValue(trace.hr, trace.never, trace.never)) return null
  const headingId = streamHeadingId('hr')
  return (
    <section className={`${styles.section} ${styles.divided}`} aria-labelledby={headingId}>
      <StreamPanel
        channel="hr"
        headingLevel={2}
        headingId={headingId}
        t={trace.t}
        values={trace.hr}
        paused={trace.never}
        outage={trace.never}
        average={null}
        plotPx={CHART_HEIGHT_PX.normal - chartFurniturePx(true)}
      />
    </section>
  )
}

/** The page while it has no activity to name: the way back, a title and one line. */
function ActivityState({ children }: { children: ReactNode }) {
  return (
    <div className={styles.detail}>
      <header className={styles.header}>
        <BackControl floating={false} fallbackTo="/activities" fallbackLabel={BACK_TO_ACTIVITIES} />
        <h1>Activity</h1>
        {children}
      </header>
    </div>
  )
}
