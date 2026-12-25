import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FocusEvent, MouseEvent, PointerEvent, RefObject } from 'react'
import { pageGutterPx, placePopup } from './popupMath'
import type { PopupSide } from './popupMath'

/** How long a pointer rests on a trigger before it opens, so one passing over opens nothing. */
export const HOVER_OPEN_DELAY_MS = 80

/**
 * How long a pop-up outlives the pointer, which is what lets a pointer
 * moving at a reader's pace cross from the trigger onto the pop-up.
 */
export const HOVER_CLOSE_GRACE_MS = 200

/**
 * Whether the engine knows `:focus-visible` at all. jsdom does not, and
 * answers `false` to `.matches(':focus-visible')` in every state, which
 * cannot be told from a mouse click; there the hook remembers the press.
 */
const supportsFocusVisible = (() => {
  try {
    return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('selector(:focus-visible)')
  } catch {
    return false
  }
})()

/** Closes the pop-up on screen, if one is: opening another closes it. */
let dismissShown: (() => void) | null = null

export interface Popup<T extends HTMLElement> {
  visible: boolean
  triggerProps: {
    ref: RefObject<HTMLButtonElement | null>
    onPointerEnter: (event: PointerEvent) => void
    onPointerLeave: (event: PointerEvent) => void
    onPointerDown: () => void
    onPointerUp: (event: PointerEvent) => void
    onClick: (event: MouseEvent) => void
    onFocus: (event: FocusEvent<HTMLElement>) => void
    onBlur: (event: FocusEvent) => void
  }
  popupProps: {
    ref: RefObject<T | null>
    id: string
    popover: 'manual'
    hidden: boolean
    onPointerEnter: (event: PointerEvent) => void
    onPointerLeave: (event: PointerEvent) => void
    onBlur: (event: FocusEvent) => void
  }
}

/**
 * A pop-up and the button that opens it: the app's one build of it, behind
 * the information mark (`About`) and the reasons under a run's badges
 * (`Tag`). The caller spreads the props on the two elements.
 *
 * **What opens it.** A mouse or pen resting on the button, keyboard focus,
 * a tap, or Enter, Space and a screen reader's press. A mouse click does
 * nothing: the hover has opened it already. Hover and tap are told apart by
 * `pointerType`, since a touch browser follows a tap with mouse events whose
 * emulated mouse stays on the button. Focus counts when the browser says it
 * came from the keyboard, `:focus-visible`.
 *
 * **What closes it.** The pointer leaving both the button and the pop-up,
 * the focus leaving both, Escape, a press anywhere else, or another pop-up
 * opening. Escape is taken before the page sees it, so it closes the pop-up
 * and not the dialog or the chat the pop-up is in, and it leaves the focus
 * where it is. What Escape closed stays closed until the pointer or the
 * focus comes back (WCAG 1.4.13, Dismissible).
 *
 * **Where it is.** In the browser's top layer, `popover="manual"`, so no
 * card's or dialog's overflow, stacking or `contain` can clip or cover it.
 * It is placed on the page rather than in the window, so it scrolls with
 * the page by itself, and placed again when its button moves on the page, as
 * one in a dialog's scrolling content does. The button is given as the pop-up's
 * source, which puts what is in the pop-up next after the button in the tab
 * order wherever the element stands in the page.
 *
 * It is `hidden` at rest, so it takes no room, and there it still names or
 * describes the button for a screen reader.
 */
export function usePopup<T extends HTMLElement>(side: PopupSide = 'under'): Popup<T> {
  const id = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<T>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [open, setOpen] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const visible = open || (!dismissed && (hovered || focused))

  const isInside = useCallback(
    (target: EventTarget | null) =>
      target instanceof Node &&
      (triggerRef.current?.contains(target) === true || popupRef.current?.contains(target) === true),
    [],
  )

  const dismiss = useCallback(() => {
    setOpen(false)
    setDismissed(true)
  }, [])

  // Held until the hover and the focus it closed over have both ended.
  if (dismissed && !hovered && !focused) setDismissed(false)

  const setHoverIn = (value: boolean, delayMs: number) => {
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setHovered(value), delayMs)
  }
  useEffect(
    () => () => {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
      if (pressTimer.current !== null) clearTimeout(pressTimer.current)
    },
    [],
  )

  const toggle = () => {
    if (visible) dismiss()
    else setOpen(true)
  }

  useEffect(() => {
    if (!visible) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      // A link in the pop-up cannot keep the focus once it is hidden.
      if (popupRef.current?.contains(document.activeElement) === true) triggerRef.current?.focus()
      dismiss()
    }
    const onPointerDown = (event: Event) => {
      if (!isInside(event.target)) dismiss()
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [visible, dismiss, isInside])

  useLayoutEffect(() => {
    const popup = popupRef.current
    const trigger = triggerRef.current
    if (!visible || popup === null || trigger === null) return undefined
    if (dismissShown !== dismiss) dismissShown?.()
    dismissShown = dismiss
    // TypeScript does not know the option yet.
    ;(popup.showPopover as (options: { source: HTMLElement }) => void).call(popup, { source: trigger })
    // The page's own scroll carries both along, and a phone resizes its
    // window as it scrolls, so it is placed again only once they have parted.
    let placedFor = whereOnPage(trigger)
    const follow = () => {
      const now = whereOnPage(trigger)
      if (now === placedFor) return
      placedFor = now
      placeOnPage(trigger, popup, side)
    }
    window.addEventListener('scroll', follow, { capture: true, passive: true })
    window.addEventListener('resize', follow)
    return () => {
      if (dismissShown === dismiss) dismissShown = null
      window.removeEventListener('scroll', follow, { capture: true })
      window.removeEventListener('resize', follow)
      if (popup.isConnected) popup.hidePopover()
    }
  }, [visible, dismiss, side])

  // On every render while it is open, since what it says can arrive late.
  useLayoutEffect(() => {
    if (visible && triggerRef.current !== null && popupRef.current !== null) {
      placeOnPage(triggerRef.current, popupRef.current, side)
    }
  })

  const onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') setHoverIn(false, HOVER_CLOSE_GRACE_MS)
  }

  const onBlur = (event: FocusEvent) => {
    if (isInside(event.relatedTarget)) return
    setFocused(false)
    // Null is a press on something without focus, such as the pop-up's own text.
    if (event.relatedTarget !== null) setOpen(false)
  }

  return {
    visible,
    triggerProps: {
      ref: triggerRef,
      onPointerEnter: (event) => {
        if (event.pointerType !== 'touch') setHoverIn(true, hovered ? 0 : HOVER_OPEN_DELAY_MS)
      },
      onPointerLeave,
      onPointerDown: () => {
        // The press's own focus event comes before this timer fires.
        if (pressTimer.current !== null) clearTimeout(pressTimer.current)
        pressTimer.current = setTimeout(() => {
          pressTimer.current = null
        }, 0)
      },
      onPointerUp: (event) => {
        if (event.pointerType === 'touch') toggle()
      },
      // Enter, Space and a screen reader's press; a pointer's click counts from 1.
      onClick: (event) => {
        if (event.detail === 0) toggle()
      },
      onFocus: (event) => {
        const byKeyboard = supportsFocusVisible
          ? event.currentTarget.matches(':focus-visible')
          : pressTimer.current === null
        if (byKeyboard) setFocused(true)
      },
      onBlur,
    },
    popupProps: {
      ref: popupRef,
      id,
      popover: 'manual',
      hidden: !visible,
      onPointerEnter: (event) => {
        if (event.pointerType !== 'touch') setHoverIn(true, 0)
      },
      onPointerLeave,
      onBlur,
    },
  }
}

/** The button's place on the page and the page's width: what a pop-up's place depends on. */
function whereOnPage(trigger: HTMLElement): string {
  const { left, top } = trigger.getBoundingClientRect()
  const { clientWidth } = document.documentElement
  return [left + window.scrollX, top + window.scrollY, clientWidth].map((px) => Math.round(px)).join()
}

/** Puts a shown pop-up at its button, `placePopup`'s place moved from the window onto the page. */
function placeOnPage(trigger: HTMLElement, popup: HTMLElement, side: PopupSide): void {
  const { clientWidth, clientHeight } = document.documentElement
  const box = trigger.getBoundingClientRect()
  const columnLeft = document.querySelector('main')?.getBoundingClientRect().left ?? 0
  const place = placePopup(
    box,
    // Not the drawn height, which `max-height` may already hold back.
    { width: popup.offsetWidth, height: popup.scrollHeight + popup.offsetHeight - popup.clientHeight },
    {
      left: box.left < columnLeft ? 0 : columnLeft,
      width: clientWidth,
      height: clientHeight,
      gutter: pageGutterPx(),
    },
    side,
  )
  popup.style.left = `${String(place.left + window.scrollX)}px`
  popup.style.top = `${String(place.top + window.scrollY)}px`
  popup.style.maxHeight = `${String(place.maxHeight)}px`
}
