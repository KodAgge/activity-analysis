import {
  customBoundChange,
  inclusiveLastDay,
  periodLabel,
  type CustomBounds,
  type Period,
} from '../api/period'
import { DateField } from './DateField'
import { SelectField } from './Field'
import styles from './PeriodPicker.module.css'

export interface PeriodPickerProps {
  /** Names the group and its select: `Period`, `Against`. */
  label: string
  period: Period
  bounds: CustomBounds
  /** Every year holding a run, ascending. */
  years: readonly number[]
  onPeriod: (period: Period) => void
  onBounds: (bounds: CustomBounds) => void
  /** The caller's own layout for the group, added to its class, never replacing it. */
  className?: string
}

/**
 * A period select - the presets, one option per year holding a run, newest
 * first, and a custom range - with the custom range's two dates beside it.
 * `/distributions` renders it for `period` and `vs`, `/trends` for its own
 * `period`; `api/period.ts` owns what each option means.
 *
 * The URL's `to` is exclusive and the "To" input is not: it shows and
 * takes the last day the range includes, and `customBoundChange` stores the
 * day after it.
 *
 * A date past the other one moves that one along: at once when picked from
 * the calendar, and when its field is left if typed, because 12 typed into
 * a month reads as 1 first.
 */
export function PeriodPicker({ label, period, bounds, years, onPeriod, onBounds, className }: PeriodPickerProps) {
  const presets: Period[] = ['all', 'last_12_months', 'previous_12_months']
  const yearPeriods = [...years].reverse().map((year): Period => `year_${year}`)
  // A URL naming a year no run is in still gets its option, or the select
  // and the address bar would disagree about what is shown.
  const options = [...presets, ...yearPeriods]
  if (period !== 'custom' && !options.includes(period)) options.push(period)
  options.push('custom')

  return (
    <div
      className={className === undefined ? styles.picker : `${styles.picker} ${className}`}
      data-custom={period === 'custom' ? '' : undefined}
      role="group"
      aria-label={label}
    >
      <SelectField label={label} value={period} onChange={(event) => onPeriod(event.target.value as Period)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option === 'custom' ? 'Custom range' : periodLabel(option, undefined, undefined)}
          </option>
        ))}
      </SelectField>
      {period === 'custom' && (
        <>
          <DateField
            label="From"
            value={bounds.from ?? ''}
            onCommit={(day) => onBounds(customBoundChange(bounds, 'from', day))}
            waits={(day) => customBoundChange(bounds, 'from', day).to !== bounds.to}
          />
          <DateField
            label="To"
            value={bounds.to === undefined ? '' : inclusiveLastDay(bounds.to)}
            onCommit={(day) => onBounds(customBoundChange(bounds, 'lastDay', day))}
            waits={(day) => customBoundChange(bounds, 'lastDay', day).from !== bounds.from}
          />
        </>
      )}
    </div>
  )
}
