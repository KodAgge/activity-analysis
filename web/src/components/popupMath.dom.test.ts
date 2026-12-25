import { afterEach, describe, expect, it } from 'vitest'
import { pageGutterPx, placePopup, POPUP_EDGE_PX, POPUP_GAP_PX } from './popupMath'

const PHONE = { left: 0, width: 390, height: 800, gutter: 16 }
const mark = (left: number, top: number) => ({ left, top, width: 16, height: 16 })

describe('placePopup', () => {
  it('stands under its button and centred on it, where both fit', () => {
    expect(placePopup(mark(192, 100), { width: 200, height: 120 }, PHONE)).toMatchObject({
      left: 100,
      top: 116 + POPUP_GAP_PX,
    })
  })

  it('stays inside the gutters at either edge, and in the middle when it is wider than they allow', () => {
    const left = (at: number, width: number) => placePopup(mark(at, 100), { width, height: 50 }, PHONE).left
    expect(left(20, 300)).toBe(16)
    expect(left(360, 300)).toBe(390 - 16 - 300)
    expect(left(20, 370)).toBe(10)
    expect(left(200, 400)).toBe(0)
  })

  it('keeps off the navigation at the left of a desktop', () => {
    const desktop = { left: 224, width: 1440, height: 900, gutter: 32 }
    expect(placePopup(mark(300, 100), { width: 384, height: 50 }, desktop).left).toBe(224 + 32)
  })

  it('goes above its button when only that side holds it', () => {
    const place = placePopup(mark(192, 700), { width: 200, height: 300 }, PHONE)
    expect(place.top + 300).toBe(700 - POPUP_GAP_PX)
  })

  it('takes the roomier side when neither holds it, and scrolls inside that room', () => {
    const under = placePopup(mark(192, 200), { width: 200, height: 2000 }, PHONE)
    expect(under.top + under.maxHeight).toBe(800 - POPUP_EDGE_PX)

    const over = placePopup(mark(192, 600), { width: 200, height: 2000 }, PHONE)
    expect(over.top).toBe(POPUP_EDGE_PX)
    expect(over.top + over.maxHeight).toBe(600 - POPUP_GAP_PX)
  })
})

describe('pageGutterPx', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('reads the gutter through <main>\'s own computed padding, not the --gutter custom property\'s raw value', () => {
    // `--gutter` is declared in rem (`theme/tokens.css`) and
    // `getComputedStyle(root).getPropertyValue('--gutter')` hands back the
    // literal string `"1.5rem"` rather than a resolved length - this is
    // the actual bug this function replaces the reading of. `paddingLeft`
    // is an ordinary length property, so jsdom (like every browser)
    // resolves it to a used pixel value against the default 16px root
    // font size: 1.5rem -> 24px.
    const main = document.createElement('main')
    main.style.paddingLeft = '1.5rem'
    document.body.appendChild(main)

    expect(pageGutterPx(document)).toBe(24)
  })

  it('reads the wider desktop gutter the same way', () => {
    const main = document.createElement('main')
    main.style.paddingLeft = '2rem'
    document.body.appendChild(main)

    expect(pageGutterPx(document)).toBe(32)
  })

  it('falls back to 0 when there is no <main> to read from', () => {
    expect(pageGutterPx(document)).toBe(0)
  })
})
