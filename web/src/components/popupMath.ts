/** A box in the window's own pixels, as `getBoundingClientRect` gives it. */
export interface TriggerBox {
  left: number
  top: number
  width: number
  height: number
}

export interface PopupSize {
  width: number
  /** The whole content's height, however little of it is on screen. */
  height: number
}

export interface PopupWindow {
  /** Where the page's own column starts, right of the desktop's navigation; 0 for a button outside it. */
  left: number
  width: number
  height: number
  /** The page's horizontal inset, which the pop-up stays inside. */
  gutter: number
}

export interface PopupPlace {
  left: number
  top: number
  /** The room on the side it is on, past which the pop-up scrolls inside itself. */
  maxHeight: number
}

/**
 * The side of its button a pop-up opens on where it fits there: under a
 * title's or a chart's mark, over a figure's, whose number is under it.
 */
export type PopupSide = 'under' | 'over'

/** Between a pop-up and the window's top or bottom edge. */
export const POPUP_EDGE_PX = 8

/** Between a pop-up and its trigger; the close's grace period carries a pointer over it. */
export const POPUP_GAP_PX = 4

/**
 * Where a pop-up goes, in the window's pixels: centred on its trigger and
 * kept inside both gutters, or in the middle when it is wider than they
 * allow, on the side asked for when it fits there, on the other when it only
 * fits there, and on the roomier when it fits on neither.
 */
export function placePopup(
  trigger: TriggerBox,
  popup: PopupSize,
  view: PopupWindow,
  side: PopupSide = 'under',
): PopupPlace {
  const centred = trigger.left + trigger.width / 2 - popup.width / 2
  const spare = Math.max(view.width - view.left - popup.width, 0)
  const inset = Math.min(view.gutter, spare / 2)
  const left = Math.min(Math.max(centred, view.left + inset), view.left + spare - inset)

  const bottom = trigger.top + trigger.height + POPUP_GAP_PX
  const top = trigger.top - POPUP_GAP_PX
  const below = Math.max(view.height - POPUP_EDGE_PX - bottom, 0)
  const above = Math.max(top - POPUP_EDGE_PX, 0)
  const [asked, other] = side === 'under' ? [below, above] : [above, below]
  const onAsked = popup.height <= asked || (popup.height > other && asked >= other)
  if (onAsked === (side === 'under')) return { left, top: bottom, maxHeight: below }
  return { left, top: top - Math.min(popup.height, above), maxHeight: above }
}

/**
 * The page gutter in px, read from `<main>`'s own padding
 * (`AppShell.module.css`) rather than from `--gutter`: a custom property's
 * computed value is what was declared, `1.5rem`, never a length in pixels.
 */
export function pageGutterPx(root: ParentNode = document): number {
  const main = root.querySelector('main')
  if (main === null) return 0
  return Number.parseFloat(getComputedStyle(main).paddingLeft) || 0
}
