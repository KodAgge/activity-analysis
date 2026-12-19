import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

/**
 * How far past the viewport's edges an element counts as near: one screen's
 * worth above and below, so a card reading at a normal pace has its picture
 * before it scrolls in, while a card a flick carries past is never drawn.
 */
export const NEAR_MARGIN = '100% 0px'

type Callback = (near: boolean) => void

let observer: IntersectionObserver | null = null
const callbacks = new Map<Element, Callback>()

/**
 * One observer for every element on the page rather than one each: a page
 * of 50 cards is 50 targets on one observer, which is what the API is built
 * for.
 */
function shared(): IntersectionObserver {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting)
    },
    { rootMargin: NEAR_MARGIN },
  )
  return observer
}

export interface Nearness {
  /** Within `NEAR_MARGIN` of the screen now. */
  near: boolean
  /** Has been, at least once since it mounted. */
  seen: boolean
}

/**
 * Whether the element is within `NEAR_MARGIN` of the screen, and whether it
 * ever has been.
 *
 * Both start false, and turn true only once the browser says so. Where there
 * is no `IntersectionObserver` at all, both are always true: everything is
 * drawn, which is what this page did before the hook existed.
 */
export function useNearViewport(ref: RefObject<Element | null>): Nearness {
  const supported = typeof IntersectionObserver === 'function'
  const [state, setState] = useState<Nearness>({ near: !supported, seen: !supported })
  useEffect(() => {
    const element = ref.current
    if (!supported || element === null) return
    const watcher = shared()
    callbacks.set(element, (near) => {
      setState((previous) =>
        previous.near === near && (previous.seen || !near) ? previous : { near, seen: previous.seen || near },
      )
    })
    watcher.observe(element)
    return () => {
      watcher.unobserve(element)
      callbacks.delete(element)
    }
  }, [ref, supported])
  return state
}
