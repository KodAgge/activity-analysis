/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chooseTheme, currentSetting, currentTheme, startTheme, subscribeToTheme, THEME_KEY } from './theme'
import { tokenReader } from './tokenFile'

const WEB = join(fileURLToPath(import.meta.url), '..', '..', '..')

let deviceDark = false
let deviceListeners = new Set<() => void>()
let stop: (() => void) | null = null

function setDevice(dark: boolean): void {
  deviceDark = dark
  for (const listener of deviceListeners) listener()
}

function start(): void {
  stop = startTheme()
}

/** Runs a page's own head: its metas, then its inline script. */
function runHead(file: string): void {
  const head = /<head>([\s\S]*)<\/head>/.exec(readFileSync(join(WEB, file), 'utf8'))?.[1] ?? ''
  document.head.innerHTML = head
  const script = /<script>([\s\S]*?)<\/script>/.exec(head)?.[1]
  if (script === undefined) throw new Error(`no inline script in ${file}`)
  new Function(script)()
}

beforeEach(() => {
  deviceDark = false
  deviceListeners = new Set()
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return deviceDark
    },
    addEventListener: (_: string, listener: () => void) => deviceListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => deviceListeners.delete(listener),
  }))
})

afterEach(() => {
  stop?.()
  stop = null
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.head.innerHTML = ''
})

describe('the theme', () => {
  it('follows the device until the reader fixes one, and again once they choose System', () => {
    setDevice(true)
    start()
    expect(currentTheme()).toBe('dark')
    setDevice(false)
    expect(currentTheme()).toBe('light')

    chooseTheme('dark')
    expect(currentTheme()).toBe('dark')
    chooseTheme('light')
    setDevice(true)
    expect(currentTheme()).toBe('light')
    chooseTheme('system')
    expect(currentTheme()).toBe('dark')
  })

  it('tells every reader of a colour, until it unsubscribes', () => {
    start()
    const seen: string[] = []
    const unsubscribe = subscribeToTheme(() => seen.push(currentTheme()))
    chooseTheme('dark')
    unsubscribe()
    chooseTheme('light')
    expect(seen).toEqual(['dark'])
  })

  it('remembers the choice, and reads a value it did not write as System', () => {
    start()
    chooseTheme('dark')
    stop?.()
    start()
    expect([currentSetting(), currentTheme()]).toEqual(['dark', 'dark'])
    stop?.()
    localStorage.setItem(THEME_KEY, 'sepia')
    start()
    expect([currentSetting(), currentTheme()]).toEqual(['system', 'light'])
  })

  it('holds a choice for the page when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    runHead('plan-snapshot.html')
    start()
    expect(currentSetting()).toBe('system')
    chooseTheme('dark')
    expect([currentSetting(), currentTheme()]).toEqual(['dark', 'dark'])
    setDevice(false)
    window.dispatchEvent(new Event('beforeprint'))
    window.dispatchEvent(new Event('afterprint'))
    expect(currentTheme()).toBe('dark')
  })

  it('is light while the page prints, whatever the setting, and goes back after', () => {
    start()
    chooseTheme('dark')
    window.dispatchEvent(new Event('beforeprint'))
    expect([currentSetting(), currentTheme()]).toEqual(['dark', 'light'])
    window.dispatchEvent(new Event('afterprint'))
    expect(currentTheme()).toBe('dark')
  })
})

describe('the script in the head', () => {
  const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content

  it.each(['index.html', 'plan-snapshot.html'])('puts %s in the theme the module would, with its ground around the page', (file) => {
    for (const stored of [null, 'system', 'light', 'dark', 'sepia']) {
      for (const dark of [false, true]) {
        document.documentElement.removeAttribute('data-theme')
        localStorage.clear()
        if (stored !== null) localStorage.setItem(THEME_KEY, stored)
        setDevice(dark)
        runHead(file)
        const first = [currentTheme(), meta('color-scheme')]
        expect(meta('theme-color')).toBe(tokenReader(currentTheme())('page'))
        start()
        expect([currentTheme(), meta('color-scheme')], `${String(stored)}, device dark ${String(dark)}`).toEqual(first)
        stop?.()
      }
    }
  })
})
