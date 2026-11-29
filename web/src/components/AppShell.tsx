import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import { NO_VALUE } from '../format'
import { TabBar } from './TabBar'
import styles from './AppShell.module.css'

interface AppShellProps {
  children: ReactNode
}

/**
 * A warning triangle, on the same 24-unit grid as `TabBar`'s icon set.
 *
 * 16px, not the bar's 24: the notice is a system strip set in caption type,
 * and a 24px glyph beside 11px text turns the strip into the loudest thing
 * on a screen whose own title is 26px.
 */
function AlertIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={16}
      height={16}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable={false}
    >
      <path d="M12 4.2 21 19.4a1 1 0 0 1-.9 1.5H3.9a1 1 0 0 1-.9-1.5Z" />
      <path d="M12 10v4.4M12 17.6h.01" />
    </svg>
  )
}

/**
 * The frame every route renders inside: the tab bar, the content column and
 * the two things the store itself has to be able to say.
 *
 * The screen's own title is the first thing in the scroll and belongs to the
 * view, not to this component - there is no chrome above it. That leaves the
 * store diagnostics without their old home at the top of the page, and they
 * get two different ones, because they are two different kinds of statement.
 *
 * The activity count is ambient: it answers "is this the store I think it
 * is", which is a question asked once on arrival and never again. It sits at
 * the end of the scroll, in caption type, the way a footer does.
 *
 * The staleness warning is not ambient. It says the store was written by an
 * older version of the analysis than the server runs, so a metric whose
 * definition just changed is still served as it was. The symptom is a number
 * that does not move, which reads exactly like a bug in whatever metric was
 * just changed rather than what it is: a store that wants a `recompute`.
 * Naming the fix turns that into a five-second read instead of a debugging
 * session.
 *
 * It opens the scroll rather than floating over it. An earlier version was a
 * card pinned above the tab bar, so that it would be on screen wherever the
 * suspect number was; what it did instead was cover the Overview's bar chart
 * from the zero line down, which took the baseline away from the one plot on
 * the screen. A warning that destroys the thing it is warning about is not a
 * trade worth making, so it is in the flow, one line tall, with the fix one
 * disclosure away. The shell cannot place it between a view's own `<h1>` and
 * the view's body without reaching into `views/`, so it takes the position
 * immediately above the title: a system strip, at one line, over the screen
 * it applies to.
 *
 * Which fix it names depends on which side is behind. A store written by
 * newer code than the server runs, such as a `recompute` after a version bump
 * with `serve` left running, is cleared only by restarting `serve`; naming a
 * rebuild there would rewrite the same newer versions and never clear it. A
 * derived layer built by older code is rebuilt by `recompute`. Canonical rows
 * written by an older `ingest` are not: `recompute` reads them as they are,
 * so only re-reading the exports, the single runs `ingest` keeps under
 * `data/raw/single_runs` and what `pull` downloaded into `data/raw/garmin_api`,
 * with `ingest --force` rewrites them, and `ingest`
 * recomputes afterwards, so that one fix covers both.
 */
export function AppShell({ children }: AppShellProps) {
  const health = useQuery(queries.health())
  const data = health.data
  const remedy: 'restart' | 'ingest' | 'recompute' =
    data === undefined
      ? 'recompute'
      : data.stored_ingest_versions.some((v) => v > data.expected_ingest_version) ||
          data.stored_analysis_versions.some((v) => v > data.expected_analysis_version)
        ? 'restart'
        : data.stored_ingest_versions.some((v) => v < data.expected_ingest_version)
          ? 'ingest'
          : 'recompute'

  return (
    <div className={styles.shell}>
      <main className={styles.main}>
        {health.isError && (
          <div className={styles.notice} role="alert">
            <span className={styles.noticeIcon}>
              <AlertIcon />
            </span>
            <p className={styles.noticeBody}>
              Could not reach the store: {describeApiError(health.error)}
            </p>
          </div>
        )}
        {health.data?.stale && (
          <div className={styles.notice} role="alert">
            <span className={styles.noticeIcon}>
              <AlertIcon />
            </span>
            {/*
             * Every word of the message survives, split across the summary
             * and the disclosure rather than shortened: the first sentence
             * says there is a problem, the rest names the exact fix. The
             * running server serves a `recompute` from its next request, but
             * this page holds every response it has fetched until it is
             * reloaded (`staleTime: Infinity` in `main.tsx`), so the reload
             * is not a detail that can be dropped - only one that can be
             * folded.
             *
             * Folded for the eye only. A closed `<details>` keeps its body
             * out of the accessibility tree, so the alert would announce the
             * problem without the fix; the visually hidden line after it
             * puts both commands in what the live region says.
             */}
            <details className={styles.noticeBody}>
              <summary className={styles.summary}>
                The store is stale
                <span className={styles.more}>Details</span>
              </summary>
              {remedy === 'restart' ? (
                <p className={styles.noticeText}>
                  The store was written by a newer version of activity-analysis than the
                  running server. Restart{' '}
                  <code className="mono">activity-analysis serve</code>, then reload this page
                  to pick it up.
                </p>
              ) : remedy === 'ingest' ? (
                <p className={styles.noticeText}>
                  Some activities were read by an older version of ingest, which recompute
                  cannot change. Run{' '}
                  <code className="mono">activity-analysis ingest --force</code> on each export,
                  on the single runs the store keeps in{' '}
                  <code className="mono">data/raw/single_runs</code> and on what pull downloaded
                  into <code className="mono">data/raw/garmin_api</code>, then reload this page
                  to pick it up.
                </p>
              ) : (
                <p className={styles.noticeText}>
                  The store was written by an older version of the analysis, so a number
                  that looks wrong may just be out of date. Run{' '}
                  <code className="mono">activity-analysis recompute</code>, then reload this
                  page to pick it up.
                </p>
              )}
            </details>
            <p className={styles.srOnly}>
              {remedy === 'restart'
                ? 'Restart activity-analysis serve, then reload this page.'
                : remedy === 'ingest'
                  ? 'Run activity-analysis ingest --force on each export, on data/raw/single_runs and on data/raw/garmin_api, then reload this page.'
                  : 'Run activity-analysis recompute, then reload this page.'}
            </p>
          </div>
        )}
        <div className={styles.content}>{children}</div>
        {health.data && (
          <footer className={styles.store}>
            {/*
             * `counts` is a plain `dict[str, int]` from the backend, so
             * `noUncheckedIndexedAccess` types this key as possibly
             * `undefined` even though the server always populates it. A
             * missing number is never a zero (see CLAUDE.md and
             * `format/index.ts`'s own `NO_VALUE`) - an earlier version fell
             * back to `?? 0`, which would have shown a genuinely empty
             * store the same way as a type artefact of a key that is, in
             * practice, always there.
             */}
            <span className="mono" role="status">
              {health.data.counts.activities ?? NO_VALUE} activities
            </span>{' '}
            in this store
          </footer>
        )}
      </main>
      <TabBar />
    </div>
  )
}
