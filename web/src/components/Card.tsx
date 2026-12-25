import type { CSSProperties, ReactNode } from 'react'
import { MarkedHeading } from './About'
import { useAbout } from './useAbout'
import styles from './Card.module.css'

export interface CardProps {
  /** The card's own name, rendered as the `<h2>` the page's outline needs. */
  title: string
  /** A quiet line under the title: what the block covers. */
  note?: ReactNode
  /**
   * The explanation behind the block, in the pop-up of an information mark
   * by the title; `About.tsx` says what goes in one. A string is one
   * paragraph. The long plan PDF prints it at the card's foot.
   */
  about?: ReactNode
  /** The mark's name, for one that is not `What this measures`. */
  aboutName?: string
  /**
   * Something on the title's line at its far end, such as a key or a
   * badge; it wraps under the title when the line is too narrow for both.
   */
  aside?: ReactNode
  /** An anchor another page links to, as the activity page links to `/trends#decoupling`. */
  id?: string
  /** A block's own layout for its card, added to the card's class, never replacing it. */
  className?: string
  children: ReactNode
}

/**
 * A titled block on its card: the raised surface every block of the
 * Plan, Overview, Records, Trends and Distributions sits on, with an
 * `<h2>`, an optional note, an optional aside on the title's line and an
 * optional explanation behind a mark by the title. The views laid out around a map keep
 * `Section`, which owns no surface.
 *
 * `Card.module.css` records the Runna measurements behind the padding,
 * radius, shadow and type.
 */
export function Card({ title, note, about, aboutName, aside, id, className, children }: CardProps) {
  const { mark, text } = useAbout({ name: aboutName, text: about })
  const heading = (
    <MarkedHeading className={styles.title} mark={mark}>
      {title}
    </MarkedHeading>
  )
  return (
    <section id={id} className={className === undefined ? styles.card : `${styles.card} ${className}`}>
      {aside === undefined ? (
        heading
      ) : (
        <div className={styles.head}>
          {heading}
          {aside}
        </div>
      )}
      {note !== undefined && <p className={styles.note}>{note}</p>}
      {children}
      {text}
    </section>
  )
}

export interface CardSurfaceProps {
  className?: string
  children: ReactNode
}

/**
 * The card's surface without its title, a `<div>`, for a block whose
 * heading is not an `<h2>` (the header, around the page's `<h1>`) or that
 * has none.
 */
export function CardSurface({ className, children }: CardSurfaceProps) {
  return <div className={className === undefined ? styles.card : `${styles.card} ${className}`}>{children}</div>
}

export interface CardStackProps {
  className?: string
  children: ReactNode
}

/** A page of cards: one under the next at the page's one gap, 16px from a phone's edges. */
export function CardStack({ className, children }: CardStackProps) {
  return <div className={className === undefined ? styles.stack : `${styles.stack} ${className}`}>{children}</div>
}

/** A `CardStack`'s `<h1>` and what stands beside it on the page's ground, on the cards' text edge. */
export function CardStackHead({ children }: { children: ReactNode }) {
  return <header className={styles.stackHead}>{children}</header>
}

export interface CardGridProps {
  /**
   * The narrowest a column may be, as a CSS length; 20rem by default,
   * which fits three cards across a desktop's content column and one on a
   * phone.
   */
  min?: string
  className?: string
  children: ReactNode
}

/**
 * Cards side by side: as many columns as fit at `min` wide, sharing the
 * rest, with the page's own gap between them. Every card is full width
 * unless a block puts it in one of these; on paper they stack.
 */
export function CardGrid({ min, className, children }: CardGridProps) {
  const style = min === undefined ? undefined : ({ '--card-min': min } as CSSProperties)
  return (
    <div className={className === undefined ? styles.grid : `${styles.grid} ${className}`} style={style}>
      {children}
    </div>
  )
}
