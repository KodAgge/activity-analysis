import { Link, useParams } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { calendarDate } from '../format'
import { WritesContext } from '../api/writes'
import { Plan } from '../views/Plan'
import type { SnapshotData } from './snapshotData'
import { writtenLabel } from './snapshotData'
import { ThemeMenu } from './ThemeMenu'
import styles from './SnapshotApp.module.css'

/** The embedded goal drawn by the app's own Plan view; any other goal is not in the snapshot. */
export function SnapshotPlan({ goalId }: { goalId: string }) {
  const params = useParams({ strict: false })
  if (params.goalId !== goalId) return <NotInSnapshot goalId={goalId} />
  // A file has no server to write to, and carries no athlete log: the
  // effort controls are left out, and the efforts never asked for. It
  // holds one goal, so the tab of every goal's versions is left out too.
  // It is read on a phone and has no tab bar of its own, so the plan's
  // tabs are pinned to the bottom of the screen, under the thumb.
  return (
    <WritesContext value={false}>
      <Plan allPlans={false} tabsAt="bottom" />
    </WritesContext>
  )
}

/**
 * The app shell's content column without the tab bar, under one line
 * saying when the snapshot was written and where its runs end, since
 * nothing on the page updates itself. The theme's button shares that line,
 * so it is at the top of every page and takes no height from the plan.
 */
export function SnapshotShell({ snapshot, children }: { snapshot: SnapshotData; children: ReactNode }) {
  const through = snapshot.data_through === null ? null : calendarDate(snapshot.data_through)
  return (
    <main className={styles.main}>
      <div className={styles.strip}>
        <ThemeMenu />
        <p className={styles.written}>
          {writtenLabel(snapshot.generated_at)}
          {through !== null && <> · runs through {through}</>}
        </p>
      </div>
      <div className={styles.content}>{children}</div>
    </main>
  )
}

/** A route the snapshot does not hold: the page names what it holds and links back to it. */
export function NotInSnapshot({ goalId }: { goalId: string }) {
  return (
    <div className={styles.absent}>
      <h1>Not in this snapshot</h1>
      <p className={styles.dim}>
        This page holds the training plan only. The runs, the other views and the other goals are in the
        app on the computer.
      </p>
      <p>
        <Link to="/plan/$goalId" params={{ goalId }} className={styles.link}>
          Back to the plan
        </Link>
      </p>
    </div>
  )
}

/** In place of the page when the file holds no snapshot it can read. */
export function SnapshotProblem({ message }: { message: string }) {
  return (
    <main className={styles.main}>
      <div className={styles.absent} role="alert">
        <h1>No plan in this page</h1>
        <p className={styles.dim}>{message}</p>
      </div>
    </main>
  )
}
