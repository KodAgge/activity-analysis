import type { ReactNode } from 'react'
import styles from './About.module.css'

export interface AboutProps {
  /**
   * The disclosure's name, which is also its accessible name: `What this
   * measures` by default, or what the folded text answers, such as `What
   * counts, and why`.
   */
  summary?: string
  /** The explanation, as paragraphs or a definition list. */
  children: ReactNode
  /** Placement from the caller, added to the disclosure's own class. */
  className?: string
}

/**
 * The explanation behind a chart, card or list, folded away: a native
 * `<details>`, closed by default, under a dim `i` and its name.
 *
 * Every view folds its explanations into this one control, asked for by
 * the maintainer on 2026-12-06 because explanations a reader does not need
 * at first glance were bloating every page, read mostly on a phone. A
 * native disclosure opens by a tap, by Enter or Space on the focused
 * summary, and with no script at all, so the plan snapshot opened offline
 * folds and opens the same way; the summary's text is its accessible name,
 * the `i` being decoration.
 *
 * **What may not go in here** is anything that makes the number beside it
 * honest - a caveat about how to read it now, a population it is defined
 * over, an empty state or an error - and titles, headline numbers, keys and
 * a caption saying what the block covers. Those stay in the open, and
 * `docs/reference/frontend.md` lists them. What folds is the teaching:
 * how a number is computed, the method behind it, what a reader should
 * take from it.
 *
 * On paper it prints as the screen has it, except in the Plan view's long
 * PDF, `With every session`, which prints every explanation open, as it
 * prints the assessment's reasoning.
 */
export function About({ summary = 'What this measures', children, className }: AboutProps) {
  return (
    <details className={className === undefined ? styles.about : `${styles.about} ${className}`}>
      <summary className={styles.summary}>
        <span className={styles.icon} aria-hidden="true">
          i
        </span>
        {summary}
      </summary>
      <div className={styles.body}>{children}</div>
    </details>
  )
}
