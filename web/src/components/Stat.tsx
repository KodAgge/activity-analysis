import { Children } from 'react'
import type { ReactNode } from 'react'
import { unitText } from '../format'
import type { Measure } from '../format'
import { Marked } from './About'
import { useAbout } from './useAbout'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import styles from './Stat.module.css'

/**
 * The label-over-value stat, and the row or grid it sits in: the app's one
 * build of "a number, named". A view does not draw its own.
 *
 * **How the reference draws it, measured rather than assumed.** On
 * `.claude/design-bar/strava/you-tab-weekly-stats-streak-calendar.png`
 * (393 pt wide, 1.628 px/pt) a stat is a 11.4 pt label in dim grey over a
 * 17.5 pt value at weight 700, with 17 px - 10.4 pt - between the label's
 * baseline and the value's cap, and nothing else: no fill, no border, no
 * radius, no rule. The separation between one stat and the next is
 * whitespace.
 *
 * **There is no card.** The version this replaced drew every stat on a
 * `--panel` fill inside a `--border` hairline, which was a box spending
 * contrast on nothing while making the five stats look like five buttons.
 * Do not put one back.
 *
 * **Two sizes and one unit style.** The number is `--text-stat`, or
 * `--text-stat-lg` where the group is `size="lg"`; the unit is dim, medium
 * and `--text-small` beside either. The reference sets a unit at its
 * value's size and weight, which holds for `km` and not for `spm per m/s`.
 *
 * **A row's numbers share one line** whichever label wraps;
 * `Stat.module.css` says how.
 */

/**
 * How a figure moved from an earlier one, drawn as an arrow, the signed
 * amount and what it is against: `+15% vs previous 4 weeks`.
 */
export interface StatChange {
  direction: 'up' | 'down' | 'level'
  /** The size with its sign, formatted by `src/format`: `+15%`, or `No change`. */
  amount: string
  /** What it is compared with, in words: `vs previous 4 weeks`. */
  against: string
}

export interface StatProps {
  /** The name of the quantity. Sentence case; the CSS does not shout it. */
  label: string
  /**
   * The value, already formatted by `src/format` - this component never
   * converts anything and never composes a unit onto a number.
   *
   * A `Measure` keeps the unit apart so the two can be set as two
   * elements; a bare string is for a value that has no unit to separate
   * ("48 of 52", a duration, a date).
   */
  value: Measure | string
  /** The quantity's icon, before the label. Decoration: the label still names it. */
  icon?: IconName
  /**
   * The figure against an earlier one, on the line under the value.
   *
   * **Neutral ink whichever way it points.** More distance is not better by
   * itself, so no change is green or red; the sign and the arrow say which
   * way, and where one way is better the card says so in words.
   */
  change?: StatChange
  /**
   * A quiet second line under the value, for the qualifier a value cannot
   * carry itself: which window a count is out of, when a streak ended. A
   * list is one line each.
   */
  detail?: string | readonly string[]
  /** An icon before the detail, where it is a figure of another kind than the value's. Decoration, as `icon` is. */
  detailIcon?: IconName
  /**
   * How much of the group's width this stat takes: a third (the default),
   * a half, or all of it.
   *
   * `StatGroup` is a six-track grid precisely so a row can be thirds or
   * halves and still start and end on the page gutter. **Give each row
   * shares that fill it**, or the trailing cell reads as an empty quadrant.
   *
   * **Reach for `half` only in a group whose every row is halves.** Thirds
   * and halves do not share their interior column edges, so a row of halves
   * under a row of thirds reads as two grids stacked rather than one.
   */
  share?: 'third' | 'half' | 'full'
  /**
   * The longest label, the widest value and the longest detail the stat may
   * turn into, all its lines together, whose room is kept from the start: so a row of
   * figures wraps the same before they are known.
   */
  room?: { label?: string; value?: string; detail?: string }
  /**
   * What the figure needs explained, in the pop-up of an information mark
   * by the label; `About.tsx` says what goes in one. The long plan PDF
   * prints it under the number.
   */
  about?: ReactNode
  /** The mark's name, for one that is not `About` and the label. */
  aboutName?: string
  /** The value is a sentence standing in for a number: set at body size. */
  sentence?: boolean
  /** Written as `data-stat`, for a stylesheet or a test that has to find this one stat. */
  name?: string
}

/**
 * One stat. Must be rendered inside a `StatGroup`.
 *
 * **Two `<dd>` elements for one `<dt>`, never a `<dd>` plus a `<p>`.**
 * Inside a `<dl>` a wrapping `<div>` may only contain `<dt>` and `<dd>`
 * children, so a `<p>` sibling here is invalid markup a parser is free to
 * reparent or drop. The `<dl>` model already has a shape for "more than
 * one description of this term", which is exactly what `value` and
 * `detail` are.
 */
export function Stat({ label, value, icon, change, detail, detailIcon, share = 'third', room, about, aboutName, sentence = false, name }: StatProps) {
  const measure = typeof value === 'string' ? { value, unit: null } : value
  const details = typeof detail === 'string' ? [detail] : (detail ?? [])
  const { mark, text } = useAbout({
    name: aboutName ?? `About ${label}`,
    text: about,
    as: 'dd',
    heading: false,
    side: 'over',
  })
  return (
    <div className={`${styles.stat ?? ''} ${styles[share] ?? ''}`} data-stat={name}>
      <dt className={styles.label} data-room={room?.label}>
        {icon !== undefined && <Icon name={icon} className={styles.icon} />}
        {room?.label === undefined && mark === null ? (
          label
        ) : (
          <span>
            <Marked mark={mark}>{label}</Marked>
          </span>
        )}
      </dt>
      <dd className={sentence ? `${styles.value ?? ''} ${styles.sentence ?? ''}` : styles.value} data-room={room?.value}>
        <span>{measure.value}</span>
        {/* The space stands outside the unit, so it is the number's own word
            space rather than the unit's narrower one. */}
        {measure.unit !== null && unitText(measure.unit) !== measure.unit && ' '}
        {measure.unit !== null && <span className={styles.unit}>{measure.unit}</span>}
      </dd>
      {change !== undefined && (
        <dd className={styles.change}>
          <span className={styles.amount}>
            <Icon name={change.direction} className={styles.arrow} />
            {change.amount}
          </span>{' '}
          {change.against}
        </dd>
      )}
      {/* Left out rather than rendered empty: an empty `<dd>` is announced
          as a blank description. One whose room is kept is hidden until
          it says something, and holds every line, so the room is theirs
          together. */}
      {room?.detail !== undefined ? (
        <dd className={styles.detail} data-room={room.detail} aria-hidden={details.length === 0 ? true : undefined}>
          <span>
            {details.map((line) => (
              <span key={line} className={styles.line}>
                {line}
              </span>
            ))}
          </span>
        </dd>
      ) : (
        details.map((line, index) => (
          <dd key={line} className={styles.detail}>
            {index === 0 && detailIcon !== undefined && <Icon name={detailIcon} className={styles.arrow} />}
            {line}
          </dd>
        ))
      )}
      {text}
    </div>
  )
}

export interface StatGroupProps {
  children: ReactNode
  /** The numbers' size: 18 px, or 24 px where they head their section or card. */
  size?: 'md' | 'lg'
  /**
   * How the stats are placed.
   *
   * - `shares`, the default: a six-track grid each stat takes its `share` of.
   * - `fit`: as many on a line as their numbers leave room for. For a row
   *   whose figures come and go with the data.
   * - `columns`: the grid the caller names in `--stat-columns` on an
   *   element around the group, for a row that stands over a table's own
   *   columns. `--stat-column-gap` sets the gap between them.
   */
  layout?: 'shares' | 'fit' | 'columns'
  /** The chart card's row this group is seated on; see `charts/PlanChartCard.module.css`. */
  'data-part'?: string
  'aria-label'?: string
}

/**
 * The row or grid a set of stats sits in: a `<dl>`, because that is what a
 * list of named values is. `data-count` is how the browser tests find one.
 */
export function StatGroup({ children, size = 'md', layout = 'shares', ...rest }: StatGroupProps) {
  const classes = [styles.group, styles[layout], size === 'lg' ? styles.lg : undefined]
  return (
    <dl {...rest} className={classes.filter(Boolean).join(' ')} data-count={Children.count(children)}>
      {children}
    </dl>
  )
}
