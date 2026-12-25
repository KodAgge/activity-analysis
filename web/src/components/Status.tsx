import type { ReactNode } from 'react'
import styles from './Status.module.css'

/**
 * What a page or a card says while it loads, or why it could not: one quiet
 * line under a title that stays in place. `failed` announces it as an alert.
 */
export function Status({ failed = false, children }: { failed?: boolean; children: ReactNode }) {
  return (
    <p className={styles.status} role={failed ? 'alert' : undefined}>
      {children}
    </p>
  )
}
