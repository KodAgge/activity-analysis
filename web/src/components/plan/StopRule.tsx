import styles from './StopRule.module.css'

/**
 * When to cut a session short because of an injury or niggle, as Claude
 * wrote it in the plan's `stop_rule`: always in the open, never behind a
 * fold, since it is a warning about the run the reader is about to do. A
 * session without one draws nothing, and nothing guesses one from the
 * description.
 */
export function StopRule({ rule, className = '' }: { rule: string | null | undefined; className?: string }) {
  if (rule == null) return null
  return (
    <p className={`${styles.rule} ${className}`}>
      <strong>Stop rule.</strong> {rule}
    </p>
  )
}
