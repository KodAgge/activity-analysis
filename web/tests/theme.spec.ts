import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

/**
 * The dark theme in a real browser: the control, the first paint, and what
 * only a browser holds, the pixels a canvas keeps after its colours change.
 * `theme.dom.test.ts` covers the setting itself.
 */

// The map pages wait for MapLibre's `load`; see `basemap.spec.ts`.
test.describe.configure({ timeout: 90_000 })

/** `ActivityDetail`'s run in `smoke.spec.ts`: five reps, with a covered route. */
const RUN = '/activities/6116b2e90f551a6c'

/**
 * Every canvas on the page as it looks, in order: a picture of the page
 * where each one is, not `canvas.screenshot()`, which waits for its canvas
 * to be visible. The bare trace under a map is until the map is drawn and
 * then never again, so a look taken as a map is rebuilt would wait for it
 * until the test ran out of time, over a page that was right.
 */
async function canvases(page: Page): Promise<string[]> {
  const boxes = await page
    .locator('canvas')
    .filter({ visible: true })
    .evaluateAll((all) =>
      all.map((canvas) => {
        const { x, y, width, height } = canvas.getBoundingClientRect()
        return { x: x + window.scrollX, y: y + window.scrollY, width, height }
      }),
    )
  const shots: string[] = []
  for (const clip of boxes) {
    shots.push((await page.screenshot({ clip, fullPage: true, animations: 'disabled' })).toString('base64'))
  }
  return shots
}

/** The canvases once two looks in a row agree: charts redraw at their first measured size, and a map's names fade in after its `load`. */
async function settled(page: Page, map: boolean): Promise<string[]> {
  if (map) await page.getByRole('radiogroup', { name: 'Map style' }).waitFor({ timeout: 30_000 })
  await page.waitForLoadState('networkidle')
  let last: string[] = []
  await expect(async () => {
    const before = last
    last = await canvases(page)
    expect(last.length).toBeGreaterThan(0)
    expect(sameEach(last, before)).toEqual(last.map(() => true))
  }).toPass({ intervals: [500], timeout: 30_000 })
  return last
}

/** Which canvases match, by place: a failure names them rather than printing two pictures. */
const sameEach = (a: string[], b: string[]) => a.map((shot, i) => shot === b[i])

const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)

for (const { path, map } of [
  { path: '/', map: false },
  { path: RUN, map: true },
  { path: '/trends?period=all', map: false },
  { path: '/trends?period=all&tab=race-times', map: false },
  { path: '/trends?period=all&tab=load', map: false },
  { path: '/distributions', map: false },
  { path: '/territory', map: true },
]) {
  test(`every canvas on ${path} follows a switch to dark and back as if loaded in it`, async ({ page }) => {
    const all = <T,>(of: T[]) => of.map(() => true)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(path)
    const dark = await settled(page, map)

    await page.emulateMedia({ colorScheme: 'light' })
    await page.reload()
    const light = await settled(page, map)
    expect(sameEach(light, dark)).not.toContain(true)

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(async () => expect(sameEach(await canvases(page), dark)).toEqual(all(dark))).toPass({ timeout: 20_000 })
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(async () => expect(sameEach(await canvases(page), light)).toEqual(all(light))).toPass({ timeout: 20_000 })
  })
}

test('the theme is one tap away on desktop, two on a phone, and is remembered with no light first frame', async ({
  page,
}) => {
  await page.goto('/')
  const theme = page.getByRole('group', { name: 'Theme' })
  await expect(theme.getByRole('radio', { name: 'System' })).toBeChecked()
  const light = await ground(page)
  await theme.getByText('Dark', { exact: true }).click()
  await expect.poll(() => ground(page)).not.toBe(light)
  const dark = await ground(page)
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0B0F14')

  // The page's own script never runs, so what is painted is the head's work alone.
  await page.route('**/src/main.tsx*', (route) => route.abort())
  await page.reload()
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  await page.unroute('**/src/main.tsx*')

  await page.setViewportSize({ width: 320, height: 568 })
  await page.reload()
  await expect.poll(() => ground(page)).toBe(dark)
  await expect(theme).toBeHidden()
  await page.getByRole('button', { name: 'More' }).click()
  const sheet = theme.getByText('Light', { exact: true })
  await expect(sheet).toBeInViewport({ ratio: 1 })
  await sheet.click()
  await expect.poll(() => ground(page)).toBe(light)
  // Choosing does not close the sheet, so a reader can compare.
  await expect(theme).toBeVisible()

  // A desktop window shorter than the rail still reaches it.
  await page.setViewportSize({ width: 1280, height: 320 })
  await theme.getByText('System', { exact: true }).scrollIntoViewIfNeeded()
  await expect(theme.getByText('System', { exact: true })).toBeInViewport({ ratio: 1 })
})

test('a page printed from the dark theme is laid out in light, its canvases included', async ({ page }) => {
  await page.goto('/')
  const lightCanvases = await settled(page, false)
  const colours = () =>
    page.evaluate(() => {
      const probe = getComputedStyle(document.documentElement)
      return ['--ink', '--raised', '--accent', '--series-1'].map((name) => probe.getPropertyValue(name).trim())
    })
  const light = await colours()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(colours).not.toEqual(light)
  // The stylesheet's half, which needs no event.
  await page.emulateMedia({ colorScheme: 'dark', media: 'print' })
  expect(await colours()).toEqual(light)
  await page.emulateMedia({ colorScheme: 'dark', media: 'screen' })
  // The canvases' half: the pixels are light by the time the browser lays the page out.
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(async () => expect(sameEach(await canvases(page), lightCanvases)).not.toContain(false)).toPass()
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect.poll(colours).not.toEqual(light)
})
