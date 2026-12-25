import styles from './Checkbox.module.css'

export interface CheckboxProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** The input's form name, where several stand in one group. */
  name?: string
}

/** One yes or no, or one of several that may each be on: every check box of the application is this one. */
export function Checkbox({ label, checked, onChange, disabled, name }: CheckboxProps) {
  return (
    <label className={styles.checkbox}>
      <input
        className={styles.input}
        type="checkbox"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  )
}
