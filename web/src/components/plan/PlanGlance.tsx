import { dayCount, duration } from '../../format'
import { DESKTOP_OR_PRINT_QUERY, useMediaQuery } from '../../views/useMediaQuery'
import { PlanSurface } from './PlanCard'
import type { PlanProgress } from './PlanHeader'
import { gapWords, kilometres, sessionDetailWords } from './planProgressMath'
import type { PlanGap, RaceDayState } from './planProgressMath'
import styles from './PlanGlance.module.css'

export interface PlanGlanceProps {
  /**
   * `planProgressMath.planGap`, the estimate card's: null when the version
   * predates the expected line or the newest point has no best-efforts
   * value, and the gap is left out.
   */
  gap: PlanGap | null
  /** The plan card's sessions and kilometres: null while the runs load or failed, or before the plan begins. */
  progress: PlanProgress | null
  /** `planProgressMath.raceDayState`, the header's countdown or what stands in its place. */
  raceDay: RaceDayState
}

interface GlanceItem {
  key: string
  label: string
  value: string
  /** A unit after the value, dim and smaller, as the header sets `km`. */
  unit?: string
  detail?: string | null
}

/**
 * The plan's progress in one compact card at the top of the page on a
 * phone, asked for by the maintainer on 2026-12-05 for the snapshot read
 * on the phone, where the gap, the counts and the countdown otherwise sit
 * in separate cards down the page: the gap to the plan's expected line,
 * the sessions done, the kilometres run against those planned by today,
 * and the countdown.
 *
 * Every figure is the header's own, from the same `planProgressMath`
 * functions and the same inputs, so the two cannot disagree; the card
 * computes nothing. It is drawn only below `DESKTOP_OR_PRINT_QUERY`, as
 * the calendar's phone list is: a desktop's header already holds these in
 * view, and on paper the header prints them.
 *
 * A figure that is not known is left out rather than shown as a dash, as
 * the header leaves it out, and with nothing to state the card is not
 * drawn.
 */
export function PlanGlance(props: PlanGlanceProps) {
  const desktopOrPrint = useMediaQuery(DESKTOP_OR_PRINT_QUERY)
  if (desktopOrPrint) return null
  const items = glanceItems(props)
  if (items.length === 0) return null
  return (
    <section aria-label="Progress at a glance" className={styles.glance} data-testid="plan-glance">
      <PlanSurface>
        <dl className={styles.items}>
          {items.map((item) => (
            <div key={item.key} className={styles.item} data-glance={item.key}>
              <dt className={styles.label}>{item.label}</dt>
              <dd className={styles.value}>
                {item.value}
                {item.unit !== undefined && <span className={styles.unit}> {item.unit}</span>}
              </dd>
              {item.detail !== undefined && item.detail !== null && <dd className={styles.detail}>{item.detail}</dd>}
            </div>
          ))}
        </dl>
      </PlanSurface>
    </section>
  )
}

/**
 * The card's figures in reading order, the gap and the countdown over the
 * sessions and the kilometres, each left out when it is not known: the
 * gap without an expected line or a measured point on it, the counts
 * while the runs load, the sessions when none is due yet, and the
 * countdown on a passed race of a goal that asks for nothing.
 */
function glanceItems({ gap, progress, raceDay }: PlanGlanceProps): GlanceItem[] {
  const items: GlanceItem[] = []
  if (gap !== null) items.push({ key: 'gap', label: 'Against plan', value: gapWords(gap.gapS) })
  const race = raceDayItem(raceDay)
  if (race !== null) items.push(race)
  if (progress !== null) {
    const { counts, runM, plannedByTodayM } = progress
    if (counts.due > 0) {
      items.push({
        key: 'sessions',
        label: 'Sessions done',
        value: `${String(counts.done)} of ${String(counts.due)}`,
        detail: sessionDetailWords(counts),
      })
    }
    items.push({
      key: 'distance',
      label: 'Run so far',
      value: kilometres(runM),
      unit: 'km',
      detail: `of ${kilometres(plannedByTodayM)} km planned by today`,
    })
  }
  return items
}

/**
 * The countdown as the header states it, `22 days to go` or `Today`;
 * `Archived` for a goal given up; the result once Claude records it; and,
 * once the race has passed without one, that it is still to record, as
 * the header asks for it.
 */
function raceDayItem(raceDay: RaceDayState): GlanceItem | null {
  switch (raceDay.kind) {
    case 'archived':
      return { key: 'race', label: 'Goal', value: 'Archived' }
    case 'toGo':
      return { key: 'race', label: 'Race day', value: `${dayCount(raceDay.days)} to go` }
    case 'today':
      return { key: 'race', label: 'Race day', value: 'Today' }
    case 'result': {
      const time = raceDay.result.time_s ?? null
      const verdict = raceDay.result.achieved ? 'Achieved' : 'Missed'
      return time === null
        ? { key: 'race', label: 'Result', value: verdict }
        : { key: 'race', label: 'Result', value: duration(time), detail: verdict }
    }
    case 'askResult':
      return { key: 'race', label: 'Race day', value: 'Passed', detail: 'Record the result with /training-plan' }
    case 'none':
      return null
  }
}
