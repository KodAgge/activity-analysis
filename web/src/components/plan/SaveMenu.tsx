import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '../Icon'
import type { IconName } from '../Icon'
import type { CeilingPaceSource } from './ceilingPace'
import type { PlanVersion, SessionState, WeekEntry } from './planMath'
import { weekLoad } from './planLoadMath'
import { printPlan } from './printPlan'
import styles from './SaveMenu.module.css'
import { weekStartLabel, weekText } from './weekText'

export interface SaveMenuProps {
  version: PlanVersion
  /** The goal as the page is titled, which names the files. */
  goal: string
  /** `planMath.nextWeek`: the week saved on its own, or null to offer none. */
  week: WeekEntry | null
  /** From `sessionStates`: the copied week estimates no pace for a session already done. */
  states: Map<string, SessionState>
  today: Date
  zoneBoundaries: readonly number[] | null
  /** The copied week's estimated paces. */
  ceilingPaces: CeilingPaceSource
}

/** How long the copy says what became of it before it reads `Copy as text` again. */
const COPY_STATE_MS = 3000

type CopyState = 'idle' | 'copied' | 'failed'

const COPY_LABEL: Readonly<Record<CopyState, string>> = {
  idle: 'Copy as text',
  copied: 'Copied',
  failed: 'Copy failed',
}

/**
 * The plan taken along: a PDF the browser's print dialog saves, in two
 * lengths, and the coming week as a PDF of its own or as text. `printPlan`
 * says what each PDF holds and `Plan.module.css`'s print rules lay them out.
 * The week is labelled with its Monday, so the athlete sees which one it
 * takes: the next one, for after the Sunday revision.
 *
 * A disclosure rather than an ARIA menu: a button that opens a short list
 * of buttons, closed by Escape, which gives the focus back, by a tap
 * elsewhere and by saving a PDF. It stays open over a copy, which says in
 * the list whether the clipboard took it: it can refuse, outside a secure
 * origin or without permission.
 */
export function SaveMenu({ version, goal, week, states, today, zoneBoundaries, ceilingPaces }: SaveMenuProps) {
  const [open, setOpen] = useState(false)
  const [copy, setCopy] = useState<CopyState>('idle')
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  useEffect(() => {
    if (copy === 'idle') return
    const timer = window.setTimeout(() => setCopy('idle'), COPY_STATE_MS)
    return () => window.clearTimeout(timer)
  }, [copy])

  const save = (mode: 'shown' | 'full' | 'week', start?: string) => {
    setOpen(false)
    printPlan(mode, goal, start)
  }
  const copyWeek = (entry: WeekEntry) => {
    // `navigator.clipboard` is undefined outside a secure origin, so the
    // call itself can throw before it returns a promise.
    Promise.resolve()
      .then(() =>
        navigator.clipboard.writeText(
          weekText(goal, entry, today, zoneBoundaries, weekLoad(version, entry.week), ceilingPaces, states),
        ),
      )
      .then(
        () => setCopy('copied'),
        () => setCopy('failed'),
      )
  }
  const start = week === null ? '' : weekStartLabel(week)

  return (
    <div
      ref={rootRef}
      className={styles.menu}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        setOpen(false)
        buttonRef.current?.focus()
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={styles.button}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen(!open)}
      >
        Save or print
      </button>
      {open && (
        <div id={listId} className={styles.list}>
          {/* The drawn names repeat the groups' accessible ones, so they are
              hidden from a screen reader. */}
          <div role="group" aria-label="Print or save as PDF" className={styles.group}>
            <span className={styles.groupLabel} aria-hidden="true">
              PDF
            </span>
            <Item icon="page" onClick={() => save('shown')}>
              As shown
            </Item>
            <Item icon="pages" onClick={() => save('full')}>
              With every session
            </Item>
          </div>
          {week !== null && (
            <div role="group" aria-label={`Week of ${start}`} className={styles.group}>
              <span className={styles.groupLabel} aria-hidden="true">
                Week of {start}
              </span>
              <Item icon="week" onClick={() => save('week', start)}>
                PDF
              </Item>
              <Item icon="copy" onClick={() => copyWeek(week)}>
                <span aria-live="polite">{COPY_LABEL[copy]}</span>
              </Item>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Item({ icon, onClick, children }: { icon: IconName; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.item} onClick={onClick}>
      <Icon name={icon} className={styles.icon} />
      {children}
    </button>
  )
}
