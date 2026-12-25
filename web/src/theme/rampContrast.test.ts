import { describe, expect, it } from 'vitest'
import { rampSteps, PACE_STEP_COUNT } from '../charts/paceColour'
import { hexTokens, THEMES, tokenReader } from './tokenFile'

/**
 * The pace ramp is a measured artefact, not a choice, exactly like the zone
 * ramp and the categorical palette beside it. This test is the measurement:
 * it reads the tokens file, which is the artefact under test rather than a
 * proxy for behaviour, and checks the properties the ramps exist to have,
 * in both themes and at one threshold for both.
 *
 * The thresholds are the point of this file. A candidate colour that fails
 * one of them is changed; the threshold is not.
 */

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
}

function relativeLuminance(hex: string): number {
  const channel = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = rgb(hex)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  if (hi === undefined || lo === undefined) throw new Error('unreachable: two luminances')
  return (hi + 0.05) / (lo + 0.05)
}

/** Brettel-style deutan and protan simulation, enough to compare two swatches. */
function simulate(hex: string, kind: 'deutan' | 'protan'): [number, number, number] {
  const [r, g, b] = rgb(hex)
  if (kind === 'deutan') return [0.625 * r + 0.375 * g, 0.7 * r + 0.3 * g, 0.3 * g + 0.7 * b]
  return [0.567 * r + 0.433 * g, 0.558 * r + 0.442 * g, 0.242 * g + 0.758 * b]
}

function separation(a: string, b: string, kind: 'deutan' | 'protan'): number {
  const [ar, ag, ab] = simulate(a, kind)
  const [br, bg, bb] = simulate(b, kind)
  return Math.hypot(ar - br, ag - bg, ab - bb)
}

/**
 * Every surface this ramp can be stroked on.
 *
 * `--page` is where a `TrendChart` actually sits: nothing between `body`
 * and `.chart` paints a background, so the panel token the bar was first
 * measured against was never under a line at all. `--panel` is kept beside
 * it because this is a general ordinal ramp rather than a chart-only one,
 * and the application has `--panel` surfaces a future chart could land on.
 *
 * Requiring both is what makes the bar independent of where the ramp is
 * next used, which is the property that failed. In light the darker
 * surface is the binding one, so `--page` decides the ramp; in dark it is
 * the lighter, `--panel`.
 */
const SURFACES = ['page', 'panel'] as const

describe.each(THEMES)('the %s theme', (theme) => {
  const token = tokenReader(theme)

  describe('the reference-pace ramp', () => {
    const ramp = ['pace-1', 'pace-2', 'pace-3'].map(token)
    const surfaces = SURFACES.map((name) => [name, token(name)] as const)

    it('runs away from the ground, so slow reads as faint and fast as strong', () => {
      const steps = ramp.map((step) => contrast(step, token('page')))
      expect(steps).toEqual([...steps].sort((a, b) => a - b))
    })

    it('keeps every step visible on either surface it can be drawn on', () => {
      // 3:1 is the WCAG bar for a graphical object, which a chart line is.
      for (const step of ramp) {
        for (const [name, surface] of surfaces) {
          expect(contrast(step, surface), `${step} on --${name} (${surface})`).toBeGreaterThanOrEqual(3)
        }
      }
    })

    it('keeps adjacent steps apart under deutan and protan simulation', () => {
      for (const kind of ['deutan', 'protan'] as const) {
        for (const [a, b] of [
          [ramp[0], ramp[1]],
          [ramp[1], ramp[2]],
        ]) {
          if (a === undefined || b === undefined) throw new Error('short ramp')
          expect(separation(a, b, kind), `${kind} separation`).toBeGreaterThan(40)
        }
      }
    })
  })

  describe('the route pace ramp', () => {
    const anchors = ['pace-map-1', 'pace-map-2', 'pace-map-3', 'pace-map-4', 'pace-map-5'].map(token)
    const casing = token('raised')

    it('keeps every anchor visible against the casing under the line', () => {
      for (const step of anchors) {
        expect(contrast(step, casing), `${step} on --raised`).toBeGreaterThanOrEqual(3)
      }
    })

    it('keeps every interpolated step visible against the casing too', () => {
      // The map draws the 24 interpolated steps, not the five anchors, so an
      // OKLab midpoint nearer the casing than both neighbours would fail
      // here while every anchor passed.
      for (const step of rampSteps(anchors, PACE_STEP_COUNT)) {
        expect(contrast(step, casing), `${step} on --raised`).toBeGreaterThanOrEqual(3)
      }
    })

    it('keeps adjacent anchors apart under deutan and protan simulation', () => {
      for (const kind of ['deutan', 'protan'] as const) {
        for (let i = 0; i < anchors.length - 1; i++) {
          const a = anchors[i]
          const b = anchors[i + 1]
          if (a === undefined || b === undefined) throw new Error('short ramp')
          expect(separation(a, b, kind), `${a} and ${b}, ${kind}`).toBeGreaterThan(40)
        }
      }
    })

    it('draws a stopped second in a colour visible on the casing', () => {
      expect(contrast(token('pace-map-stopped'), casing)).toBeGreaterThanOrEqual(3)
    })
  })

  describe('the heart rate zones', () => {
    const zones = ['zone-below', 'zone-1', 'zone-2', 'zone-3', 'zone-4', 'zone-5'].map(token)

    it('runs away from the ground from zone 0 up, so the order is read without the labels', () => {
      const steps = zones.map((zone) => contrast(zone, token('page')))
      expect(steps).toEqual([...steps].sort((a, b) => a - b))
    })

    it('shows every bar on its track and on the page', () => {
      // The faint steps of a ramp cannot reach 3:1, and each bar has its time in
      // text beside it. The bar here is the faintest zone's before zone 0 had
      // a colour of its own: 1.4:1, zone 1 on `--grid`.
      for (const zone of zones) {
        expect(contrast(zone, token('raised')), `${zone} on its track`).toBeGreaterThanOrEqual(1.7)
        expect(contrast(zone, token('page')), `${zone} on --page`).toBeGreaterThanOrEqual(1.4)
      }
    })

    it('keeps zone 0 and zone 1 apart, which touch on the Overview, under deutan and protan simulation', () => {
      const [below, first] = zones
      if (below === undefined || first === undefined) throw new Error('short ramp')
      for (const kind of ['deutan', 'protan'] as const) {
        expect(separation(below, first, kind), kind).toBeGreaterThan(25)
      }
    })
  })

  describe('the words and the series', () => {
    it('keeps text and the accent readable on every surface', () => {
      for (const ink of ['ink', 'ink-dim', 'accent']) {
        for (const surface of ['page', 'panel', 'raised']) {
          expect(contrast(token(ink), token(surface)), `--${ink} on --${surface}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })

    it('keeps dim text readable on the tinted grounds it is set on', () => {
      // A list band is `--grid`; a split's rep row and the chosen place on
      // Territory are 10% `--accent` over the page.
      const page = rgb(token('page'))
      const tint = `#${rgb(token('accent'))
        .map((v, i) => Math.round(v * 0.1 + (page[i] ?? 0) * 0.9).toString(16).padStart(2, '0'))
        .join('')}`
      for (const [name, surface] of [['--grid', token('grid')], ['the 10% accent tint', tint]] as const) {
        expect(contrast(token('ink-dim'), surface), `--ink-dim on ${name}`).toBeGreaterThanOrEqual(4.5)
      }
    })

    it('keeps every series visible on the card it is drawn on', () => {
      for (const name of ['series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'other-cardio', 'other-strength']) {
        expect(contrast(token(name), token('raised')), `--${name}`).toBeGreaterThanOrEqual(3)
      }
    })
  })
})

it('sets every colour in both themes, so none is left in the other one', () => {
  expect(hexTokens('dark').sort()).toEqual(hexTokens('light').sort())
})
