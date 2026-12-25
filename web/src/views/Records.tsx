import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import {
  DEFAULT_DISTANCE_KEY,
  NO_DISTANCE,
  OPEN_DISTANCE_ID,
  validateRecordsSearch,
  type RecordsSearch,
} from '../api/recordsSearch'
import { About } from '../components/About'
import { Absent } from '../components/Absent'
import { Card, CardStack, CardStackHead, CardSurface } from '../components/Card'
import { Pills } from '../components/Pills'
import { BestEfforts } from '../components/records/BestEfforts'
import { BestRoutes } from '../components/records/BestRoutes'
import { DistanceChart, EffortCounts } from '../components/records/DistanceChart'
import { EFFORT_RULES_NAME, EffortRules } from '../components/records/EffortRules'
import { exactDistance, type Effort } from '../components/records/effortCopy'
import styles from '../components/records/records.module.css'
import { Status } from '../components/Status'
import { distanceKeyLabel, duration, pace, shortLocalDate } from '../format'
import { DESKTOP_OR_PRINT_QUERY, useMediaQuery } from './useMediaQuery'

/**
 * The period picker's first pill; each year the store holds an eligible
 * effort in follows it, most recent first. All-time records thin out as the
 * athlete improves while a season best keeps moving, and a year slower than
 * the one before is invisible on an all-time ladder.
 */
const ALL_TIME = 'all'

/** The distance open when the URL names none: the default where the ladder has it, else its shortest. */
function defaultDistance(efforts: readonly Effort[] | undefined): string | null {
  if (efforts === undefined || efforts.some((effort) => effort.distance_key === DEFAULT_DISTANCE_KEY)) {
    return DEFAULT_DISTANCE_KEY
  }
  return efforts[0]?.distance_key ?? null
}

/**
 * "What am I capable of at 5 km, when did that happen, and how did I get
 * there": the athlete's best time at each distance, and every effort behind
 * the one that is open.
 *
 * Joined from two pages, Records and Progression, at the maintainer's choice
 * of 2026-12-23. The open distance is in the URL, so a view of the 10 km is
 * a shareable link, and `/progression` leads here with its distance open.
 *
 * An open distance is a row of the ladder on a phone and the card beside it
 * on a desktop. One the ladder does not hold, a distance never run or one
 * whose every effort is ineligible, has no row to open, so it gets the card
 * at both widths and says there what is missing.
 *
 * **Routes** are here rather than on a page of their own, because a route's
 * best answers the same question over a loop instead of a distance.
 */
export function Records() {
  const records = useQuery(queries.records())
  const seasons = useQuery(queries.seasonBests())
  const routes = useQuery(queries.routes())
  // Re-validated here as well as in the route: the router merges the
  // validated search back over the raw one.
  const search = validateRecordsSearch(useSearch({ strict: false }))
  const navigate = useNavigate()
  const wide = useMediaQuery(DESKTOP_OR_PRINT_QUERY)
  const rowPanelId = useId()

  // The all-time ladder still answers when the season bests failed.
  const year = seasons.isError ? undefined : search.year
  const ofYear = (value: number) => seasons.data?.items.filter((best) => best.year === value)
  const efforts: readonly Effort[] | undefined = year === undefined ? records.data?.items : ofYear(year)
  const failed = year === undefined && records.isError

  const openKey = search.distance === NO_DISTANCE ? null : (search.distance ?? defaultDistance(efforts))
  const openEffort = efforts?.find((effort) => effort.distance_key === openKey)
  const unlisted = efforts !== undefined && openEffort === undefined

  // Most recent first; over every distance, because a year can hold a short
  // distance and not a long one.
  const years = [...new Set(seasons.data?.items.map((best) => best.year))].sort((a, b) => b - a)

  // A link into the open distance, from `/progression`, lands on it once what
  // stands above it is drawn, and never again: see `FitnessTab`.
  const scrolledToHash = useRef(false)
  const settled = efforts !== undefined && !seasons.isPending
  useEffect(() => {
    if (!settled || scrolledToHash.current) return
    scrolledToHash.current = true
    if (window.location.hash === `#${OPEN_DISTANCE_ID}`) {
      document.getElementById(OPEN_DISTANCE_ID)?.scrollIntoView({ block: 'nearest' })
    }
  }, [settled])

  // On a desktop the chart is beside the top of the ladder, so a row pressed
  // far down it brings the chart into sight.
  const pressed = useRef(false)
  useLayoutEffect(() => {
    if (pressed.current && wide) document.getElementById(OPEN_DISTANCE_ID)?.scrollIntoView({ block: 'nearest' })
    pressed.current = false
  }, [openKey, wide])

  function show(next: RecordsSearch) {
    // `to: '.'` is this route wherever it is mounted. `resetScroll: false`
    // because the router scrolls to the top on every navigation by default.
    void navigate({ to: '.', search: validateRecordsSearch({ ...next }), replace: true, resetScroll: false })
  }

  function toggle(key: string) {
    pressed.current = true
    show({ ...search, distance: key === openKey ? NO_DISTANCE : key })
  }

  const rules = (
    <EffortRules
      season={year !== undefined && efforts !== undefined}
      track={efforts?.some((effort) => effort.is_uncorrected_track) === true}
    />
  )
  const chartInRow = openEffort !== undefined && !wide
  const chartCard = openKey !== null && !failed && !chartInRow && (wide || unlisted) && (
    <Card
      id={OPEN_DISTANCE_ID}
      className={styles.anchor}
      title={`${distanceKeyLabel(openKey)} over time`}
      about={
        <>
          <EffortCounts distanceKey={openKey} />
          {rules}
        </>
      }
      aboutName={EFFORT_RULES_NAME}
      // A line's room until the ladder says which run it names.
      {...(openEffort !== undefined
        ? { note: <RunLine effort={openEffort} withTime /> }
        : efforts === undefined && { note: '\u00a0' })}
    >
      <DistanceChart distanceKey={openKey} />
    </Card>
  )
  const routesCard = routes.isError ? (
    <CardSurface>
      <Status failed>Could not load the routes: {describeApiError(routes.error)}</Status>
    </CardSurface>
  ) : (
    routes.isSuccess && routes.data.length > 0 && <BestRoutes routes={routes.data} />
  )

  const title = year === undefined ? 'Best efforts' : `Season bests ${String(year)}`
  const ladder = (() => {
    if (failed) {
      return (
        <CardSurface>
          <Status failed>Could not load the records: {describeApiError(records.error)}</Status>
        </CardSurface>
      )
    }
    if (efforts === undefined) {
      return (
        <Card title={title} className={styles.ladderRoom}>
          <Status>{year === undefined ? 'Loading the records…' : 'Loading the season bests…'}</Status>
        </Card>
      )
    }
    if (efforts.length === 0) {
      return year === undefined ? (
        <Absent
          label="No records yet"
          reason={
            'No eligible best effort has been extracted. A distance appears here once an ' +
            'outdoor run has an effort at it whose recorded distance can be trusted: no jump in it, ' +
            'or one the measured speed confirms.'
          }
        />
      ) : (
        <Absent
          label={`No season bests in ${String(year)}`}
          reason="No run that year has an eligible effort at any distance."
        />
      )
    }
    return (
      <BestEfforts
        title={title}
        efforts={efforts}
        {...(year === undefined ? {} : { before: new Map(ofYear(year - 1)?.map((best) => [best.distance_key, best])) })}
        openKey={openKey}
        onToggle={toggle}
        wide={wide}
        panelId={wide ? OPEN_DISTANCE_ID : rowPanelId}
        panel={
          chartInRow && (
            <>
              {/* The row is the chart's title here, and a button, so the mark stands at the end of the line under it. */}
              <div className={styles.runLine}>
                <RunLine effort={openEffort} />
                <About name={EFFORT_RULES_NAME}>
                  <EffortCounts distanceKey={openEffort.distance_key} />
                  {rules}
                </About>
              </div>
              <DistanceChart distanceKey={openEffort.distance_key} />
            </>
          )
        }
        rules={openKey === null && rules}
      />
    )
  })()

  const beside = chartCard !== false || routesCard !== false
  return (
    <CardStack>
      <CardStackHead>
        <h1>Records</h1>
        {years.length > 0 ? (
          <Pills
            legend="Period"
            legendHidden
            options={[
              { value: ALL_TIME, label: 'All time' },
              ...years.map((value) => ({ value: String(value), label: String(value) })),
            ]}
            value={year === undefined ? ALL_TIME : String(year)}
            onChange={(next) => {
              const distance = openEffort?.distance_key ?? search.distance
              const kept = distance === undefined ? {} : { distance }
              show(next === ALL_TIME ? kept : { ...kept, year: Number(next) })
            }}
          />
        ) : (
          seasons.isPending && <div className={styles.periodRoom} />
        )}
        {seasons.isError && (
          <Status failed>Could not load the season bests: {describeApiError(seasons.error)}</Status>
        )}
      </CardStackHead>
      <div className={beside ? `${styles.column ?? ''} ${styles.beside ?? ''}` : styles.column}>
        {ladder}
        {beside && (
          <div className={styles.column}>
            {chartCard}
            {routesCard}
          </div>
        )}
      </div>
    </CardStack>
  )
}

/**
 * The run that holds the open distance's best. The ladder's row already
 * gives its time beside it on a phone, so there the line is the link alone.
 */
function RunLine({ effort, withTime = false }: { effort: Effort; withTime?: boolean }) {
  const day = shortLocalDate(effort.start_time_utc, effort.utc_offset_s)
  const exact = exactDistance(effort.distance_key, effort.distance_m)
  return (
    <>
      {withTime && `${duration(effort.elapsed_time_s)} on `}
      <Link to="/activities/$activityId" params={{ activityId: effort.activity_id }} className={styles.link}>
        {withTime ? day : `See the run on ${day}`}
      </Link>
      {withTime && `, ${pace(effort.distance_m / effort.elapsed_time_s)}`}
      {exact !== null && `${withTime ? '.' : ' ·'} ${exact}`}
    </>
  )
}
