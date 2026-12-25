import type { ReactNode } from 'react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { OPEN_DISTANCE_ID } from '../../api/recordsSearch'
import { distanceKeyLabel, duration, heartRate, pace, shortLocalDate } from '../../format'
import { Badge } from '../Badge'
import { Card } from '../Card'
import { Chevron } from '../RowList'
import { ageGradeText, comparedWith, moreDistances, type Effort, type SeasonBest } from './effortCopy'
import { EFFORT_RULES_NAME } from './EffortRules'
import styles from './records.module.css'

/** The distances a phone shows before the rest are asked for: the ones people race. */
const FIRST_ON_A_PHONE: readonly string[] = ['400m', '1k', '1mi', '3k', '5k', '10k', 'half', 'marathon']

export interface BestEffortsProps {
  title: string
  /** The ladder in the endpoint's order, shortest distance first. */
  efforts: readonly Effort[]
  /** The year before's season bests by distance, on a year's ladder; undefined on the all-time one. */
  before?: ReadonlyMap<string, SeasonBest>
  /** The open distance, or null when none is. */
  openKey: string | null
  onToggle: (key: string) => void
  /** A desktop: every row in sight, and the open one's chart in a card of its own beside the list. */
  wide: boolean
  /** The id of what an open row shows. */
  panelId: string
  /** What an open row shows, under the row; false where it has a card of its own. */
  panel: ReactNode
  /** The page's `What counts, and why`, for a mark by the title, or false while a distance is open, whose chart carries it. */
  rules: ReactNode
}

/**
 * The athlete's best time at each distance, shortest first, one year's or of
 * all time. A row opens every effort at its distance: under the row on a
 * phone, in the card beside the list on a desktop.
 *
 * Nothing here decides what a record is: the endpoint returns the fastest
 * eligible effort at each distance, under the analysis layer's rule.
 *
 * A phone shows the distances people race, and folds the rest under a button
 * that says how many and how far they reach. It opens by itself when the
 * open distance is one of them.
 */
export function BestEfforts({
  title,
  efforts,
  before,
  openKey,
  onToggle,
  wide,
  panelId,
  panel,
  rules,
}: BestEffortsProps) {
  const raced = wide ? efforts : efforts.filter((effort) => FIRST_ON_A_PHONE.includes(effort.distance_key))
  // With none of them run there is nothing to put the rest under.
  const shown = raced.length === 0 ? efforts : raced
  const rest = efforts.filter((effort) => !shown.includes(effort))
  const [unfolded, setUnfolded] = useState<boolean | null>(null)
  const restOpen = unfolded ?? rest.some((effort) => effort.distance_key === openKey)
  const restId = useId()

  // Opening a row on a phone closes the chart of the one open above it, which
  // would pull the tapped row off the screen. It keeps its place instead.
  const tapped = useRef<{ row: HTMLElement; top: number } | null>(null)
  useLayoutEffect(() => {
    const kept = tapped.current
    tapped.current = null
    if (kept !== null) window.scrollBy(0, kept.row.getBoundingClientRect().top - kept.top)
  }, [openKey])

  const row = (effort: Effort) => {
    const key = effort.distance_key
    const open = key === openKey
    return (
      <li
        key={key}
        id={open && !wide ? OPEN_DISTANCE_ID : undefined}
        className={open ? `${styles.row ?? ''} ${styles.open ?? ''} ${styles.anchor ?? ''}` : styles.row}
      >
        <button
          type="button"
          className={styles.rowTarget}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={(event) => {
            // The group the open row was found in stays as the reader sees it.
            setUnfolded(restOpen)
            if (!wide) tapped.current = { row: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top }
            onToggle(key)
          }}
        >
          <EffortText effort={effort} before={before} />
          <Chevron />
        </button>
        {open && panel !== false && (
          <div id={panelId} className={styles.panel}>
            {panel}
          </div>
        )}
      </li>
    )
  }

  return (
    <Card
      title={title}
      about={rules}
      aboutName={EFFORT_RULES_NAME}
      {...(wide ? {} : { note: 'Tap a distance to see every effort at it.' })}
    >
      <ol className={styles.rows}>{shown.map(row)}</ol>
      {rest.length > 0 && (
        <>
          <button
            type="button"
            className={styles.more}
            aria-expanded={restOpen}
            aria-controls={restId}
            onClick={() => setUnfolded(!restOpen)}
          >
            {moreDistances(rest.map((effort) => effort.distance_key))}
            <Chevron />
          </button>
          <ol id={restId} className={styles.rows} hidden={!restOpen}>
            {rest.map(row)}
          </ol>
        </>
      )}
    </Card>
  )
}

/**
 * One best effort: the distance and the time, the pace under the time since
 * it is that time interpreted, and which run it was under the distance. A
 * heart rate or an age grade the effort does not have is left out.
 */
function EffortText({ effort, before }: { effort: Effort; before: BestEffortsProps['before'] }) {
  const isSeason = 'is_record' in effort
  const comparison = isSeason && before !== undefined ? comparedWith(effort, before.get(effort.distance_key)) : null
  const grade = ageGradeText(effort.age_grade)
  return (
    <>
      <span className={styles.name}>
        {distanceKeyLabel(effort.distance_key)}
        {isSeason && effort.is_record && (
          <>
            {' '}
            <Badge tone="accent" title="All-time record">
              PR
            </Badge>
          </>
        )}
      </span>
      <span className={styles.value}>{duration(effort.elapsed_time_s)}</span>
      <span className={styles.meta}>
        <span>{shortLocalDate(effort.start_time_utc, effort.utc_offset_s)}</span>
        {effort.avg_hr_bpm !== null && <span>{heartRate(effort.avg_hr_bpm)}</span>}
        {comparison !== null && <span>{comparison}</span>}
        {grade !== null && <span>{grade}</span>}
        {effort.is_uncorrected_track && (
          <span className={styles.mark} title="Run on a track, at the distance the watch recorded">
            Track, watch distance
          </span>
        )}
      </span>
      {/* The analysis layer stores speed and never pace; `format.pace` is the one place the reciprocal is taken. */}
      <span className={styles.detail}>{pace(effort.distance_m / effort.elapsed_time_s)}</span>
    </>
  )
}
