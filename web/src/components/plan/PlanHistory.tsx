import { Link } from '@tanstack/react-router'
import { calendarDayOfLocalDate, dayMonthNear, planStatusLabel } from '../../format'
import { PlanRow } from './PlanRow'
import { ROW_DATE, ROW_LIST, rowClass } from './planRowClasses'
import type { PlanVersionEntry } from './planMath'
import styles from './PlanHistory.module.css'

export interface PlanHistoryProps {
  goalId: string
  versions: PlanVersionEntry[]
  /** The version the page shows when it is one of this goal's, marked current; else null. */
  shownNumber: number | null
  today: Date
}

function newestFirst(versions: PlanVersionEntry[]): PlanVersionEntry[] {
  return [...versions].sort((a, b) => b.number - a.number)
}

/**
 * What a version changed in a line: its first change, which is the goal
 * change when there is one. The plan's first version, which revises
 * nothing, says so.
 */
function firstChange({ plan }: PlanVersionEntry): string {
  const first = plan.changes.find((c) => c.goal_change) ?? plan.changes[0]
  return first?.title ?? (plan.provenance.revises === null ? 'The first plan' : 'No changes listed')
}

function writtenOn({ plan }: PlanVersionEntry, today: Date): string {
  return dayMonthNear(calendarDayOfLocalDate(new Date(plan.provenance.created_at)), calendarDayOfLocalDate(today))
}

/**
 * A goal's versions as its row shows them. `headline` is the version in
 * force, the accepted one, else the proposed one, else the newest;
 * `waiting` is a proposal beside an accepted version; `folded` is the rest,
 * newest first.
 */
function splitVersions(versions: PlanVersionEntry[]) {
  const sorted = newestFirst(versions)
  const proposed = sorted.find((v) => v.status === 'proposed')
  const headline = sorted.find((v) => v.status === 'accepted') ?? proposed ?? sorted[0]
  const waiting = proposed === headline ? undefined : proposed
  return { headline, waiting, folded: sorted.filter((v) => v !== headline && v !== waiting) }
}

/**
 * A goal's version in force in a line, `Version 3, 19 December: Longer long
 * runs`, a link to the page as of it, and under it a proposal waiting for
 * an answer. A status is named when it is not the accepted one, since the
 * pill beside the goal is the goal's own.
 */
export function VersionLines({ goalId, versions, shownNumber, today }: PlanHistoryProps) {
  const { headline, waiting } = splitVersions(versions)
  return (
    <div className={styles.lines}>
      {[headline, waiting].map(
        (entry) =>
          entry !== undefined && (
            <Link
              key={entry.number}
              to="/plan/$goalId"
              params={{ goalId }}
              search={{ version: entry.number }}
              className={styles.line}
              aria-current={entry.number === shownNumber ? 'page' : undefined}
            >
              Version {entry.number}
              {entry.status === 'accepted' ? '' : ` (${entry.status})`}, {writtenOn(entry, today)}: {firstChange(entry)}
            </Link>
          ),
      )}
    </div>
  )
}

/**
 * A goal's other versions, newest first, folded so the list of goals stays
 * short, each a link to the page as of that version; `older` only when all
 * of them are, since a withdrawn or rejected one can be newer than the one
 * in force. The fold is open from the start when the version on screen is
 * in it, so the current row is never hidden. Rejected and withdrawn
 * versions stay listed: the history is of what Claude proposed, not only of
 * what the athlete took.
 */
export function FoldedVersions({ goalId, versions, shownNumber, today }: PlanHistoryProps) {
  const { headline, folded } = splitVersions(versions)
  if (headline === undefined || folded.length === 0) return null
  const kind = folded.some((entry) => entry.number > headline.number) ? 'other' : 'older'
  return (
    <details className={styles.folded} open={folded.some((entry) => entry.number === shownNumber)}>
      <summary className={styles.summary}>
        {String(folded.length)} {kind} {folded.length === 1 ? 'version' : 'versions'}
      </summary>
      <ol className={ROW_LIST}>
        {folded.map((entry) => {
          const current = entry.number === shownNumber
          return (
            <li key={entry.number}>
              <Link
                to="/plan/$goalId"
                params={{ goalId }}
                search={{ version: entry.number }}
                className={rowClass(current)}
                aria-current={current ? 'page' : undefined}
              >
                <PlanRow
                  mark={String(entry.number)}
                  title={
                    <>
                      Version {entry.number} · <span className={ROW_DATE}>{writtenOn(entry, today)}</span>
                    </>
                  }
                  detail={firstChange(entry)}
                  status={entry.status}
                  statusLabel={planStatusLabel(entry.status)}
                  current={current}
                />
              </Link>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
