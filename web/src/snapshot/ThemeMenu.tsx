import { useEffect, useId, useRef, useState } from 'react'
import { ThemeControl } from '../components/ThemeControl'
import styles from './ThemeMenu.module.css'

/**
 * The app's theme control behind a button on the snapshot's top line: the
 * three choices beside that line would take a phone's width from it, or a
 * row of their own from the plan. They open over the page and stay open
 * over a choice, so a reader can compare; Escape, which gives the focus
 * back, and a tap elsewhere close them, as `SaveMenu`.
 */
export function ThemeMenu() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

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
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        Theme
      </button>
      {open && (
        <div id={panelId} className={styles.panel}>
          <ThemeControl legendHidden />
        </div>
      )}
    </div>
  )
}
