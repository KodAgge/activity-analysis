import type { ReactNode } from 'react'
import styles from './About.module.css'
import { useAbout } from './useAbout'

export interface AboutProps {
  /**
   * What the mark is called to a screen reader, and the explanation's
   * heading in the long PDF: `What this measures` by default, or what the
   * text answers, such as `What counts, and why`.
   */
  name?: string
  /** The label it explains. The mark follows its last word and never wraps away from it. */
  beside?: ReactNode
  /** The explanation, as paragraphs or a definition list. */
  children: ReactNode
  /** Placement from the caller, for a mark that stands on its own. */
  className?: string
}

/**
 * The information mark, a small `i` in a ring, and the pop-up behind it:
 * the app's one place for an explanation. It stands by the title or the
 * figure it explains, opens as `usePopup` says, and moves nothing.
 *
 * **What goes in it** is what a reader does not need at every look: what a
 * number is and how it is computed, what it covers, how far it can be
 * trusted, what to take from it and when it was made. The maintainer asked
 * for this on 2026-12-25 to clear the pages of standing text.
 *
 * **What may not go in it** is anything about this reader's data being
 * missing, wrong, old or failed to load, an instruction to stop, a verdict,
 * a chart's key, a control, or a list to work through. The first five stay
 * in the open; the last two fold in place instead, as `Why this verdict`
 * does. `docs/reference/frontend.md` lists them, and the two the maintainer
 * put behind the mark all the same.
 *
 * **One mark to a place.** A title or figure with two things to explain has
 * them in one pop-up, the one about today's figure first.
 *
 * On paper there is no mark. The Plan view's long PDF prints every
 * explanation; every other print leaves them out.
 */
export function About({ name, beside, children, className }: AboutProps) {
  const { mark, text } = useAbout({ name, text: children, className })
  return (
    <>
      {beside === undefined ? mark : <Marked mark={mark}>{beside}</Marked>}
      {text}
    </>
  )
}

/**
 * A heading with its mark after it. The mark is beside the heading element
 * rather than in it, so the heading's own name is the title alone.
 */
export function MarkedHeading({
  level: Heading = 'h2',
  id,
  className,
  mark,
  children,
}: HeadingProps & { mark: ReactNode }) {
  if (mark === null) {
    return (
      <Heading id={id} className={className}>
        {children}
      </Heading>
    )
  }
  const line = styles[Heading]
  return (
    <div className={className === undefined ? line : `${line} ${className}`}>
      <Marked mark={mark}>
        <Heading id={id}>{children}</Heading>
      </Marked>
    </div>
  )
}

interface HeadingProps {
  level?: 'h2' | 'h3' | 'h4'
  id?: string
  className?: string
  children: ReactNode
}

/** A heading with what explains its block behind a mark, or the bare heading where `text` is null. */
export function AboutHeading({ name, text, ...heading }: HeadingProps & { name?: string; text: ReactNode }) {
  const about = useAbout({ name, text })
  return (
    <>
      <MarkedHeading {...heading} mark={about.mark} />
      {about.text}
    </>
  )
}

/** A title or label with its mark after its last word; the title alone where there is no mark. */
export function Marked({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  if (mark === null) return children
  // Not a `<span>`, which may not hold a heading.
  return (
    <div className={styles.marked}>
      {children}
      {mark}
    </div>
  )
}
