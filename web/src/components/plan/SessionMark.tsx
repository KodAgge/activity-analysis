import { outcomeLabel } from '../../format'
import type { Outcome } from './planMath'
import { VerdictGlyph } from './VerdictGlyph'
import styles from './SessionMark.module.css'

export interface SessionMarkProps {
  /** `planMath.stateVerdict`: null while the session is still to come. */
  verdict: Outcome['verdict'] | null
  /** The session to run next. */
  next: boolean
  /** Added to the verdict's disc, for a ground that needs other colours. */
  glyphClass?: string
}

/**
 * Where a session stands, as the calendar and This week mark it: a
 * verdict's disc after its word, `done`'s word for a screen reader alone
 * since the tick says it, or an outlined `Next`. Nothing for a session
 * that is neither.
 */
export function SessionMark({ verdict, next, glyphClass }: SessionMarkProps) {
  if (verdict !== null) {
    return (
      <span className={styles.verdict}>
        <span className={verdict === 'done' ? styles.hidden : undefined}>{outcomeLabel(verdict)}</span>
        <VerdictGlyph verdict={verdict} className={glyphClass} />
      </span>
    )
  }
  return next ? <span className={styles.next}>Next</span> : null
}
