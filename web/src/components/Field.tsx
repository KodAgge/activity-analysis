import type { ComponentPropsWithoutRef, ComponentPropsWithRef } from 'react'
import styles from './Field.module.css'

interface FieldProps {
  /** The control's name, shown above it. */
  label: string
}

/** A labelled select: every select of the application is this one. */
export function SelectField({ label, children, ...select }: FieldProps & Omit<ComponentPropsWithoutRef<'select'>, 'className'>) {
  return (
    <label className={styles.field}>
      {label}
      <select {...select} className={styles.control}>
        {children}
      </select>
    </label>
  )
}

/** A labelled search or text input, drawn as `SelectField` is. A date is a `DateField`. */
export function InputField({ label, ...input }: FieldProps & Omit<ComponentPropsWithRef<'input'>, 'className'>) {
  return (
    <label className={styles.field}>
      {label}
      <input {...input} className={styles.control} />
    </label>
  )
}
