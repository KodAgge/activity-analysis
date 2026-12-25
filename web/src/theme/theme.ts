/**
 * Which theme the page is in: the reader's setting, the device's own, and
 * the paper a print always gets.
 *
 * The answer is one attribute, `data-theme` on `<html>`, which picks the
 * token set in `tokens.css`. A script in each page's `<head>` sets it
 * before the first paint (`index.html`, `plan-snapshot.html`), and this
 * module takes over from there: it follows the device, the setting and the
 * print dialog, and tells whatever read a colour by script to read it again
 * (`useTheme.ts`).
 */
export type Theme = 'light' | 'dark'
export type ThemeSetting = 'system' | Theme

/** Also read by the script in each page's head; `theme.dom.test.ts` holds them together. */
export const THEME_KEY = 'activity-analysis:theme'

const DEVICE_DARK = '(prefers-color-scheme: dark)'

/** The setting shown and applied. */
let setting: ThemeSetting = 'system'
let printing = false
const listeners = new Set<() => void>()

/**
 * The remembered setting. Storage can be absent or throw in a private
 * window or a page opened as a file, so every access is guarded and System is the answer when there
 * is none.
 */
function readSetting(): ThemeSetting {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system'
  }
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export function currentSetting(): ThemeSetting {
  return setting
}

export function subscribeToTheme(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Puts the page in the theme that now holds, and tells every reader. */
function apply(): void {
  const dark = !printing && (setting === 'dark' || (setting === 'system' && window.matchMedia(DEVICE_DARK).matches))
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  // The browser's own surfaces: what it paints behind the page, and the
  // bar around it on a phone, which is the page's ground.
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', dark ? 'dark' : 'light')
  const ground = getComputedStyle(root).getPropertyValue('--page').trim()
  if (ground !== '') document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground)
  for (const listener of [...listeners]) listener()
}

export function chooseTheme(next: ThemeSetting): void {
  setting = next
  try {
    localStorage.setItem(THEME_KEY, next)
  } catch {
    // A setting that cannot be stored lasts until the page is closed.
  }
  apply()
}

/**
 * Reads the setting this browser holds, then follows the device and the
 * print dialog. The plan snapshot starts it too: a phone may refuse storage
 * to a page opened as a file, or forget it, and the choice then holds until
 * the page is closed.
 *
 * A print is light whatever the screen is: the stylesheet's dark tokens
 * hold on a screen only, and `beforeprint` puts the canvases, which hold
 * the pixels they were last painted with, in the light theme first.
 */
export function startTheme(): () => void {
  const setPrinting = (next: boolean) => () => {
    printing = next
    apply()
  }
  const onBeforePrint = setPrinting(true)
  const onAfterPrint = setPrinting(false)
  const device = window.matchMedia(DEVICE_DARK)
  device.addEventListener('change', apply)
  window.addEventListener('beforeprint', onBeforePrint)
  window.addEventListener('afterprint', onAfterPrint)
  setting = readSetting()
  apply()
  return () => {
    device.removeEventListener('change', apply)
    window.removeEventListener('beforeprint', onBeforePrint)
    window.removeEventListener('afterprint', onAfterPrint)
    setting = 'system'
    printing = false
  }
}
