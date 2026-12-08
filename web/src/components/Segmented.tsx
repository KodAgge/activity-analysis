import { useId } from 'react'
import styles from './Segmented.module.css'

export interface SegmentedProps<T extends string> {
  legend: string
  /** Keep the legend for a screen reader only, where what surrounds the group already names it. */
  legendHidden?: boolean
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}

/**
 * One of a few, as joined radio segments. Native radios in a `fieldset`,
 * so the group has a name, the arrow keys move within it, and `disabled`
 * on the fieldset disables every segment at once while keeping the checked
 * one visible.
 */
export function Segmented<T extends string>({
  legend,
  legendHidden = false,
  options,
  value,
  onChange,
  disabled = false,
  className,
}: SegmentedProps<T>) {
  const name = useId()
  return (
    <fieldset
      className={className === undefined ? styles.segmented : `${styles.segmented} ${className}`}
      disabled={disabled}
    >
      <legend className={legendHidden ? styles.legendHidden : styles.legend}>{legend}</legend>
      <div className={styles.segments}>
        {options.map((option) => (
          <label key={option.value} className={styles.segment}>
            <input
              className={styles.segmentInput}
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span className={styles.segmentBody}>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
