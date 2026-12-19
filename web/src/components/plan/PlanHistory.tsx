import { Link } from '@tanstack/react-router'
import { calendarDayOfLocalDate, dayMonthNear, planStatusLabel } from '../../format'
import { PlanRow } from './PlanRow'
import { ROW_LIST, rowClass } from './planRowClasses'
import type { PlanVersionEntry } from './planMath'
import styles from './PlanHistory.module.css'

export interface PlanHistoryProps {
  goalId: string
  versions: PlanVersionEntry[]
  /** The version the page shows when it is one of this goal's, marked current in the list; else null. */
  shownNumber: number | null
  today: Date
}

/**
 * Every version of one goal, newest first, each a link to the page as of
 * that version: the newest in the open, and the older ones folded under it
 * into a disclosure, asked for by the maintainer on 2026-12-18 so the list
 * of every goal stays short. The fold is open from the start when the
 * version on screen is one of the older ones, so the current row is never
 * hidden. Rejected and withdrawn versions stay listed: the history is of
 * what Claude proposed, not only of what the athlete took.
 *
 * Each row names its first change, which is the goal change when there is
 * one - the change summary puts it first - and the plan's first version,
 * which revises nothing, says so. The version and its date lead the row in
 * bold, one short line as Runna leads a row with its time, the change is
 * the quiet line under it, and the status is the pill at its end; the
 * version on screen has its number filled in ink.
 */
export function PlanHistory({ goalId, versions, shownNumber, today }: PlanHistoryProps) {
  const todayDay = calendarDayOfLocalDate(today)
  const [newest, ...older] = [...versions].sort((a, b) => b.number - a.number)
  if (newest === undefined) return null
  const row = (entry: PlanVersionEntry) => (
    <VersionRow key={entry.number} goalId={goalId} entry={entry} current={entry.number === shownNumber} todayDay={todayDay} />
  )
  return (
    <>
      <ol className={ROW_LIST}>{row(newest)}</ol>
      {older.length > 0 && (
        <details className={styles.older} open={older.some((entry) => entry.number === shownNumber)}>
          <summary className={styles.summary}>
            {older.length === 1 ? '1 older version' : `${String(older.length)} older versions`}
          </summary>
          <ol className={ROW_LIST}>{older.map(row)}</ol>
        </details>
      )}
    </>
  )
}

function VersionRow({
  goalId,
  entry,
  current,
  todayDay,
}: {
  goalId: string
  entry: PlanVersionEntry
  current: boolean
  todayDay: number
}) {
  const { changes, provenance } = entry.plan
  const first = changes.find((c) => c.goal_change) ?? changes[0]
  const summary = first?.title ?? (provenance.revises === null ? 'The first plan' : 'No changes listed')
  const created = dayMonthNear(calendarDayOfLocalDate(new Date(provenance.created_at)), todayDay)
  return (
    <li>
      <Link
        to="/plan/$goalId"
        params={{ goalId }}
        search={{ version: entry.number }}
        className={rowClass(current)}
        aria-current={current ? 'page' : undefined}
      >
        <PlanRow
          mark={String(entry.number)}
          title={`Version ${String(entry.number)} · ${created}`}
          detail={summary}
          status={entry.status}
          statusLabel={planStatusLabel(entry.status)}
          current={current}
        />
      </Link>
    </li>
  )
}
