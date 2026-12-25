/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Theme } from '../../theme/theme'
import { rawToken, THEMES, tokenReader } from '../../theme/tokenFile'
import { KIND_MARK, kindSlotClass, otherSlotClass } from './sessionMarks'

/*
 * The kind treatments are colours the stylesheet derives from the
 * validated palette with `color-mix()`, which jsdom does not compute, so
 * the percentages are read out of `sessionMarks.module.css` and the
 * colours out of the tokens, and mixed here as the browser mixes them in
 * sRGB. A percentage changed so that text on a tint falls under 4.5:1
 * fails here; the threshold is not moved to fit a colour.
 */
const HERE = join(fileURLToPath(import.meta.url), '..')
const CSS = readFileSync(join(HERE, 'sessionMarks.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

type Rgb = readonly [number, number, number]

type Token = (name: string) => Rgb

function tokenRgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb
}

/** The `--kind` of each slot class, as the token it names. */
function slotToken(slot: string): string {
  const name = new RegExp(`\\.${slot}\\s*\\{\\s*--kind:\\s*var\\(--([a-z0-9-]+)\\)`).exec(CSS)?.[1]
  if (name === undefined) throw new Error(`no --kind on .${slot}`)
  return name
}

/** A theme's colour tokens, through the token one stands for: `--done-text: var(--ink)` is `--ink`. */
function tokensOf(theme: Theme): Token {
  const read = tokenReader(theme)
  const token: Token = (name) => {
    const alias = /^var\(--([a-z0-9-]+)\)$/.exec(rawToken(theme, name))?.[1]
    return alias === undefined ? tokenRgb(read(name)) : token(alias)
  }
  return token
}

/** A derived property's mix: `color-mix(in srgb, var(--a) N%, var(--b))`, whose share may be a token of the theme's. */
function mixOf(theme: Theme, property: string): { a: string; percent: number; b: string } {
  const [value, ...others] = [...CSS.matchAll(new RegExp(`${property}:\\s*([^;]+);`, 'g'))].map((m) => m[1] ?? '')
  if (value === undefined || others.length > 0) throw new Error(`${property} is not declared exactly once`)
  const match =
    /^color-mix\(\s*in srgb,\s*var\(--([a-z0-9-]+)\)\s+(?:var\(--([a-z0-9-]+)\)|(\d+(?:\.\d+)?%)),\s*var\(--([a-z0-9-]+)\)\s*\)$/.exec(
      value.trim(),
    )
  const [, a, shareToken, written, b] = match ?? []
  const share = shareToken === undefined ? written : rawToken(theme, shareToken)
  if (a === undefined || b === undefined || share === undefined || !/^\d+(?:\.\d+)?%$/.test(share)) {
    throw new Error(`no color-mix for ${property}`)
  }
  return { a, percent: Number.parseFloat(share), b }
}

function mix(a: Rgb, b: Rgb, percent: number): Rgb {
  const p = percent / 100
  return a.map((v, i) => v * p + (b[i] ?? 0) * (1 - p)) as unknown as Rgb
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(x: Rgb, y: Rgb): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((m, n) => n - m) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Resolve a derived property for one slot: `--kind` is the slot's colour, anything else a token. */
function derived(theme: Theme, property: string, kind: Rgb): Rgb {
  const { a, percent, b } = mixOf(theme, property)
  const token = tokensOf(theme)
  const colour = (name: string) => (name === 'kind' ? kind : token(name))
  return mix(colour(a), colour(b), percent)
}

const SLOTS = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'neutral', 'otherCardio', 'otherStrength'] as const

describe.each(THEMES)('the kind treatments, %s', (theme) => {
  const token = tokensOf(theme)

  for (const slot of SLOTS) {
    const kind = token(slotToken(slot))
    const tint = derived(theme, '--kind-tint', kind)

    it(`keeps text on the ${slot} tint at 4.5:1 or more`, () => {
      expect(contrast(token('ink'), tint)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(derived(theme, '--kind-tint-dim', kind), tint)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(derived(theme, '--kind-ink', kind), tint)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(derived(theme, '--kind-ink', kind), token('raised'))).toBeGreaterThanOrEqual(4.5)
    })
  }

  it('fills a done session deep, its text, target line and tick readable and the fill apart from a planned one', () => {
    for (const slot of ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'neutral']) {
      const kind = token(slotToken(slot))
      const fill = derived(theme, '--kind-done', kind)
      const text = token('done-text')
      expect(luminance(fill), `${slot} is the darker of the two`).toBeLessThan(luminance(text))
      expect(contrast(text, fill), `text and tick on ${slot}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(mix(text, fill, 86), fill), `target on ${slot}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(fill, derived(theme, '--kind-tint', kind)), `${slot} done and planned`).toBeGreaterThanOrEqual(1.4)
    }
  })
})

describe('the kind marks', () => {
  it('names a class for each treatment and a slot for each kind', () => {
    expect(KIND_MARK.bar).not.toBe('')
    expect(KIND_MARK.swatch).not.toBe('')
    expect(KIND_MARK.tint).not.toBe('')
    expect(kindSlotClass('intervals')).not.toBe(kindSlotClass('long'))
    expect(otherSlotClass('cardio')).not.toBe(otherSlotClass('strength'))
  })
})
