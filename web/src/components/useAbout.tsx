import type { ReactNode } from 'react'
import styles from './About.module.css'
import type { PopupSide } from './popupMath'
import { usePopup } from './usePopup'

/**
 * `About`'s two halves, for a caller that prints the text somewhere else
 * than by the mark, as `Card` does at its foot and `Stat` under its number.
 * Both are null without a text.
 */
export function useAbout({
  name = 'What this measures',
  text,
  as: Text = 'div',
  className,
  heading = true,
  side,
}: {
  name?: string
  text: ReactNode
  as?: 'div' | 'dd'
  className?: string
  /** Whether the long PDF prints the name over the text; a figure's own line needs none. */
  heading?: boolean
  /** `over` for a mark by a figure, so the pop-up leaves its number in sight. */
  side?: PopupSide
}): { mark: ReactNode; text: ReactNode } {
  const { visible, triggerProps, popupProps } = usePopup<HTMLDivElement>(side)
  if (text === null || text === undefined || text === false) return { mark: null, text: null }
  return {
    mark: (
      <button
        type="button"
        className={className === undefined ? styles.mark : `${styles.mark} ${className}`}
        aria-label={name}
        aria-expanded={visible}
        aria-controls={popupProps.id}
        {...triggerProps}
      >
        {/* Drawn rather than set in a font: a letter's place in its box
            differs by typeface, and a border's four sides round apart at a
            fractional scale. */}
        <svg aria-hidden="true" viewBox="0 0 16 16" className={styles.ring}>
          <circle cx="8" cy="8" r="7" />
          <path d="M8 7.25v4M8 4.75v.01" />
        </svg>
      </button>
    ),
    text: (
      <Text className={styles.text} data-name={heading ? name : undefined} {...popupProps}>
        {typeof text === 'string' ? <p>{text}</p> : text}
      </Text>
    ),
  }
}
