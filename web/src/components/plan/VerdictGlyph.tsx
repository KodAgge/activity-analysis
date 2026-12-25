import type { Outcome } from './planMath'
import { VERDICT_GLYPH } from './sessionMarks'
import styles from './VerdictGlyph.module.css'

/**
 * A verdict's glyph in an ink disc, as the calendar, This week and the Key
 * sessions card draw it. Hidden from a screen reader, so its caller says the word.
 */
export function VerdictGlyph({ verdict, className = '' }: { verdict: Outcome['verdict']; className?: string }) {
  return (
    <span aria-hidden="true" className={`${styles.glyph} ${className}`}>
      {VERDICT_GLYPH[verdict]}
    </span>
  )
}
