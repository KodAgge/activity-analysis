import type { ReactNode } from 'react'
import type { IconName } from '../components/Icon'
import { Stat, StatGroup } from '../components/Stat'
import styles from './PlanChartStats.module.css'

/** One figure of a chart card's stat row. */
export interface PlanChartStat {
  label: string
  value: string
  /** Beside the label, where the figure has one on the app's other pages. */
  icon?: IconName
  /** Set dim beside the value, `km` or `/km`; omitted for a bare count. */
  unit?: string
  /** A dim line under the value saying what it is measured over or against, one per string; omitted for most. */
  detail?: string | readonly string[]
  /** The longest label, value and detail to come, whose room it keeps; `room` in `Stat`. */
  room?: { label?: string; value?: string; detail?: string }
  /** What the figure needs explained, behind a mark by its label; `about` in `Stat`. */
  about?: ReactNode
}

/**
 * The figures a plan chart card leads with, Runna's stat row over its
 * weekly bars, as `Stat`s on the card's stat row (`PlanChartCard.module.css`).
 * With no figures it draws nothing. `line` is the one sentence of figures
 * a chart may have under them, in the quiet ink of a card's note.
 */
export function PlanChartStats({ stats, line = null }: { stats: PlanChartStat[]; line?: string | null }) {
  return (
    <>
      {stats.length > 0 && (
        <StatGroup size="lg" layout="fit" data-part="stats">
          {stats.map((s) => (
            <Stat
              key={s.label}
              label={s.label}
              value={{ value: s.value, unit: s.unit ?? null }}
              icon={s.icon}
              detail={s.detail}
              room={s.room}
              about={s.about}
            />
          ))}
        </StatGroup>
      )}
      {line !== null && (
        <p className={styles.line} data-part="line">
          {line}
        </p>
      )}
    </>
  )
}
