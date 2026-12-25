import { Children } from 'react'
import type { ReactNode } from 'react'
import type { components } from '../api/schema'
import { effortTagLabel } from '../format'
import { Badge } from './Badge'
import styles from './Tag.module.css'
import { usePopup } from './usePopup'

type ActivityTag = components['schemas']['ActivityTag']

export interface TagProps {
  /** `derived.tags`, verbatim - the analysis layer's own list, never recomputed here. */
  tags: ActivityTag[]
  /** `summary.pr_distance_keys`: the distances this run set a record at, shortest first. */
  prDistanceKeys?: string[]
  /** Badges about the data, such as Track or Treadmill, which close the row. */
  children?: ReactNode
}

const FLAG_LABEL: Record<string, string> = {
  long_run: 'Long run',
}

function flagLabel(tag: string): string {
  return FLAG_LABEL[tag] ?? tag
}

interface ReasonBadgeProps {
  reason: ReactNode
  children: ReactNode
}

/**
 * One badge, wrapped in a button whose pop-up (`usePopup`) holds its reason.
 * The reason also describes the button, `aria-describedby`, whether or not
 * it is on screen.
 */
export function ReasonBadge({ reason, children }: ReasonBadgeProps) {
  const { triggerProps, popupProps } = usePopup<HTMLSpanElement>()
  return (
    <span className={styles.item}>
      <button type="button" className={styles.trigger} aria-describedby={popupProps.id} {...triggerProps}>
        {children}
      </button>
      <span role="tooltip" className={styles.reason} {...popupProps}>
        {reason}
      </span>
    </span>
  )
}

/**
 * The activity header's one row of badges: the `kind: "effort"` tag if there
 * is one, one record badge naming every distance in `prDistanceKeys`, the
 * other `kind: "flag"` tags (a long run), then `children`.
 *
 * `derived.tags` carries no `effort` row on 86 of the 307 real runs (see
 * docs/reference/api.md) - 84 with no heart rate at all and two more with
 * heart rate but no maximum HR in the athlete profile interval covering
 * them - and this renders no effort badge at all for those rather than
 * guessing a tag: a classifier whose reasoning is hidden, or whose absence
 * is papered over, stops being trusted the first time it is wrong. Some of
 * those 86 still carry `flag` rows (a run with no effort tag can still be a
 * personal record). `reason` is prose meant for display and is explicitly
 * not a parsing surface (see `ActivityTag`'s own docstring), so it is shown
 * verbatim and never inspected.
 *
 * The analysis layer writes one `pr` row per distance. They draw as a single
 * badge, the activity list's own, with each row's reason on a line of its
 * popover.
 */
export function Tag({ tags, prDistanceKeys = [], children }: TagProps) {
  const effort = tags.find((tag) => tag.kind === 'effort')
  const flags = tags.filter((tag) => tag.kind === 'flag' && tag.tag !== 'pr')
  const records = tags.filter((tag) => tag.tag === 'pr')
  const hasFlags = prDistanceKeys.length > 0 || flags.length > 0

  if (effort === undefined && !hasFlags && Children.toArray(children).length === 0) return null

  return (
    <div className={styles.tags}>
      {effort !== undefined && (
        // A stable, real accessibility label rather than a test-only data
        // attribute: it names the region for a screen reader and gives
        // tests the same handle for free.
        <div className={styles.effort} aria-label="Automatic effort tag">
          <ReasonBadge reason={effort.reason}>
            <Badge tone="accent">{effortTagLabel(effort.tag)}</Badge>
          </ReasonBadge>
        </div>
      )}
      {hasFlags && (
        <ul className={styles.flagList} aria-label="Automatic flags">
          {prDistanceKeys.length > 0 && (
            <li className={styles.flag}>
              <ReasonBadge
                reason={records.map((record) => (
                  <span key={record.distance_key} className={styles.reasonLine}>
                    {record.reason}
                  </span>
                ))}
              >
                <Badge tone="accent">PR {prDistanceKeys.join(' ')}</Badge>
              </ReasonBadge>
            </li>
          )}
          {flags.map((flag, index) => (
            // `distance_key` is null on a flag that is not about one
            // distance, so the index breaks that tie.
            <li key={`${flag.tag}-${flag.distance_key ?? String(index)}`} className={styles.flag}>
              <ReasonBadge reason={flag.reason}>
                <Badge>{flagLabel(flag.tag)}</Badge>
              </ReasonBadge>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  )
}
