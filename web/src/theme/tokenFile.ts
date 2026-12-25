/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Theme } from './theme'

/**
 * The tokens as `tokens.css` writes them, for the tests that measure a
 * palette: jsdom resolves no stylesheet.
 *
 * Two ways of reaching the file do not work here and both fail quietly
 * enough to be worth naming. A `?raw` import resolves to the empty string,
 * because Vitest stubs every CSS import rather than processing one. And
 * `new URL('./tokens.css', import.meta.url)` is not a `file:` URL by the
 * time it runs: Vite rewrites that exact expression into an asset
 * reference, which is why the path is composed from `fileURLToPath`
 * instead.
 */
const FILE = readFileSync(join(fileURLToPath(import.meta.url), '..', 'tokens.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)
const [LIGHT = '', DARK = ''] = FILE.split(":root[data-theme='dark']")

export const THEMES: readonly Theme[] = ['light', 'dark']

/** A colour token of one theme by name, without its dashes. A theme that sets none throws rather than falling back on the other. */
export function tokenReader(theme: Theme): (name: string) => string {
  const sheet = theme === 'dark' ? DARK : LIGHT
  return (name) => {
    const hex = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(sheet)?.[1]
    if (hex === undefined) throw new Error(`no --${name} in tokens.css, ${theme} theme`)
    return hex
  }
}

/** What a theme writes for a token, whatever it is: a share, or another token's name. */
export function rawToken(theme: Theme, name: string): string {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(theme === 'dark' ? DARK : LIGHT)?.[1]
  if (value === undefined) throw new Error(`no --${name} in tokens.css, ${theme} theme`)
  return value.trim()
}

/** Every colour token of one theme written as a hex, by name. */
export function hexTokens(theme: Theme): string[] {
  return [...(theme === 'dark' ? DARK : LIGHT).matchAll(/--([a-z0-9-]+):\s*#/g)].map((m) => m[1] ?? '')
}
