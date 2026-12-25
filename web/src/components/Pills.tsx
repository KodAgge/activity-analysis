import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import styles from './Pills.module.css'

export interface PillsProps<T extends string> {
  /** Names the group, above the row. */
  legend: string
  /** Keep the legend for a screen reader only, where what surrounds the group already names it. */
  legendHidden?: boolean
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  /** Raised over a map, which keeps the pointer everywhere but on the pills. */
  floating?: boolean
  className?: string
}

/**
 * One of a long list, as a row of radio pills that scrolls sideways: the
 * distances, the years, the places. Up to four options are `Segmented`, and
 * what changes the view is a tab.
 *
 * The chosen pill is brought into view when the choice changes, and again
 * when the list grows, since a list that arrives after the first paint puts
 * the choice several screens to the right.
 */
export function Pills<T extends string>({
  legend,
  legendHidden = false,
  options,
  value,
  onChange,
  floating = false,
  className,
}: PillsProps<T>) {
  const name = useId()
  const chosenRef = useRef<HTMLLabelElement | null>(null)
  const rowRef = useRef<HTMLDivElement | null>(null)

  // The row alone is scrolled: `scrollIntoView` scrolls the page as well,
  // and would open a page at a row far down it.
  useEffect(() => {
    const pill = chosenRef.current?.getBoundingClientRect()
    const row = rowRef.current
    if (pill === undefined || row === null) return
    const box = row.getBoundingClientRect()
    row.scrollLeft += pill.x + pill.width / 2 - (box.x + box.width / 2)
  }, [value, options.length])

  return (
    <fieldset className={[styles.group, floating && styles.floating, className].filter(Boolean).join(' ')}>
      <legend className={legendHidden ? styles.legendHidden : styles.legend}>{legend}</legend>
      <div className={styles.row} ref={rowRef}>
        {options.map((option) => (
          <label key={option.value} className={styles.pill} ref={option.value === value ? chosenRef : null}>
            <input
              className={styles.input}
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span className={styles.body}>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** A row of `PillButton`s, for a list where pressing the chosen one again also means something, as it turns a sort. */
export function PillButtons({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row} role="group" aria-label={label}>
      {children}
    </div>
  )
}

export function PillButton({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.body} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  )
}
