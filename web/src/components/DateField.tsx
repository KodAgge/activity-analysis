import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { isValidDateString } from '../api/period'
import { InputField } from './Field'

export interface DateFieldProps {
  label: string
  /** The date the filter holds, `YYYY-MM-DD`, or `''` for none. */
  value: string
  /** Called with a whole date, or `''` once the field is emptied. */
  onCommit: (value: string) => void
  /** True for a date that, when typed, is held back until the field is left. */
  waits?: (value: string) => boolean
}

/** A date to filter by. The years 0002, 0020 and 0202 are what a date input reports while 2026 is typed. */
function isWholeDate(value: string): boolean {
  return isValidDateString(value) && value >= '1000'
}

/** The keys that open the browser's calendar from the field. */
function opensCalendar({ key, altKey }: KeyboardEvent): boolean {
  return key === 'F4' || key === ' ' || key === 'Enter' || (altKey && key === 'ArrowDown')
}

/**
 * A date filter that can be typed into: every date input of the application
 * is this one.
 *
 * The browser drops the digits typed so far whenever a date input's value is
 * written, even to the date it already shows. An address changes a moment
 * after the keystroke, so an input bound straight to it was written back to
 * the old date and then the new one between two digits, and 12 ended as 2.
 * The field therefore shows its own draft, and takes `value` again only when
 * something other than the reader's own edit changed it.
 *
 * Leaving the field with half a date in it puts back the date the filter
 * holds. A field emptied by Backspace clears its filter when it is left,
 * because the browser reports nothing when the last part goes; the
 * calendar's own Clear applies at once.
 *
 * Only a typed date is held back by `waits`; one picked from the calendar is
 * whole and applies at once. The browser reports both as the same change,
 * but the calendar's come with no key press in the field, by its own arrow
 * keys too. A press on the field, or a key that opens the calendar, ends
 * the typing before it.
 */
export function DateField({ label, value, onCommit, waits }: DateFieldProps) {
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(value)
  const seen = useRef(value)
  /** Dates committed that `value` has not come back as yet, oldest first. */
  const pending = useRef<string[]>([])
  const typing = useRef(false)

  function show(next: string) {
    setDraft(next)
    // Half a date reads as '', so React sees nothing to write when `next` is '' too.
    if (input.current !== null) input.current.value = next
  }

  useEffect(() => {
    if (value === seen.current) return
    seen.current = value
    const own = pending.current.indexOf(value)
    pending.current = own === -1 ? [] : pending.current.slice(own + 1)
    if (own !== -1) return
    show(value)
  }, [value])

  const held = () => pending.current.at(-1) ?? seen.current

  function commit(next: string) {
    if (next === held()) return
    pending.current.push(next)
    onCommit(next)
  }

  /** An emptied field, unlike a half-typed one, has no bad input. */
  const isComplete = (field: HTMLInputElement) =>
    field.value === '' ? !field.validity.badInput : isWholeDate(field.value)

  return (
    <InputField
      ref={input}
      label={label}
      type="date"
      value={draft}
      onPointerDown={() => {
        typing.current = false
      }}
      onKeyDown={(event) => {
        typing.current = !opensCalendar(event)
      }}
      onChange={({ currentTarget: field }) => {
        setDraft(field.value)
        if (!isComplete(field)) return
        if (typing.current && waits?.(field.value) === true) return
        commit(field.value)
      }}
      onBlur={({ currentTarget: field }) => {
        if (isComplete(field)) commit(field.value)
        else show(held())
        typing.current = false
      }}
    />
  )
}
