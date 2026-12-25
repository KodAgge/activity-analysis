import { readFileSync } from 'node:fs'
import type { Page, Route } from '@playwright/test'
import { expect, test } from '@playwright/test'

/**
 * The map reaching MapLibre's `load` in a real browser, with nothing read
 * from the store's basemap.
 *
 * `basemap.spec.ts` reads the area `scripts/e2e-api-server.mjs` installs in
 * the end-to-end store through the API's own serving; this test does not.
 * It answers `/api/basemap` with one synthetic area around the reference
 * activity and serves that area's archive, sprite and glyphs from fixtures,
 * so it holds whatever basemap the API behind the dev server has.
 * The "Map style" switch renders only after `load`, which needs the style,
 * the sprite, the archive's header and the viewport's tiles, all decoded in
 * MapLibre's web worker. A worker that fails to start leaves the bare trace
 * and no switch, which is how this test fails.
 *
 * `fixtures/basemap-z0.pmtiles` is the single zoom 0 tile of an extract
 * around the fixture runs; `fixtures/README.md` records its provenance. Every
 * request to a host other than the dev server is aborted, so the test
 * sends nothing off the machine even if a style URL were to name one.
 */

/** The reference activity of `docs/reference/test-fixtures.md`, the one `smoke.spec.ts` uses. */
const REFERENCE_ACTIVITY = '854fd775d479ca9f'

const ARCHIVE = readFileSync(new URL('./fixtures/basemap-z0.pmtiles', import.meta.url))

/** A valid 1 x 1 transparent PNG: the sprite sheet of an empty sprite index. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

/** The fixture archive's own header bounds, which hold the reference activity's route. */
const AREA = { id: 'fixture', west: 14.05, south: 57.7, east: 14.3, north: 57.85 }

/**
 * The archive by byte range, as `FileResponse` serves the real one.
 *
 * The `pmtiles` reader rejects a 200 whose body is longer than the range it
 * asked for, taking it for a server without byte serving.
 */
async function serveByRange(route: Route, body: Buffer) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers()['range'] ?? '')
  const headers = { 'content-type': 'application/vnd.pmtiles', 'accept-ranges': 'bytes' }
  if (match === null) {
    await route.fulfill({ status: 200, body, headers })
    return
  }
  const start = Number(match[1])
  const end = Math.min(match[2] ? Number(match[2]) : body.length - 1, body.length - 1)
  await route.fulfill({
    status: 206,
    body: body.subarray(start, end + 1),
    headers: { ...headers, 'content-range': `bytes ${String(start)}-${String(end)}/${String(body.length)}` },
  })
}

async function serveFixtureBasemap(page: Page): Promise<string[]> {
  const requested: string[] = []
  await page.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => route.abort(),
  )
  await page.route('**/api/basemap', (route) =>
    route.fulfill({ json: { areas: [AREA], attribution: 'fixture &copy; OpenStreetMap', sprites: ['light', 'grayscale', 'dark', 'black'] } }),
  )
  await page.route('**/api/basemap/areas/*.pmtiles', (route) => serveByRange(route, ARCHIVE))
  await page.route('**/api/basemap/assets/**', (route) => {
    const path = new URL(route.request().url()).pathname
    requested.push(path)
    if (path.endsWith('.json')) return route.fulfill({ json: {} })
    if (path.endsWith('.png')) return route.fulfill({ body: PNG_1X1, contentType: 'image/png' })
    // A glyph range: an empty protobuf is a valid message holding no glyphs.
    return route.fulfill({ body: Buffer.alloc(0), contentType: 'application/x-protobuf' })
  })
  return requested
}

test('a covered route loads its map from fixtures, and a flavour switch keeps it', async ({ page }) => {
  // A cold dev server's first MapLibre chunk and worker; see the same
  // allowance in `basemap.spec.ts`.
  test.setTimeout(90_000)
  const requested = await serveFixtureBasemap(page)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(`/activities/${REFERENCE_ACTIVITY}`)
  const style = page.getByRole('radiogroup', { name: 'Map style' })
  // Chunk, worker, style, sprite, header and one tile, cold in a dev server.
  await expect(style).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('route-underlay')).toBeHidden()

  const grey = page.getByRole('radio', { name: 'Grey' })
  await grey.check()
  await expect(grey).toBeChecked()
  await expect.poll(() => requested.some((p) => p.endsWith('/sprites/v4/grayscale.json'))).toBe(true)
  await expect(style).toBeVisible()
  await expect(page.getByTestId('route-underlay')).toBeHidden()
  expect(errors).toEqual([])
})

// The hero is at its shortest on a wide route at the narrowest width, where
// the pace key above and the replay's controls below have the least room.
test('the pace key stays clear of the replay controls at 320 px', async ({ page }) => {
  test.setTimeout(90_000)
  await serveFixtureBasemap(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(`/activities/${REFERENCE_ACTIVITY}`)
  await expect(page.getByRole('radiogroup', { name: 'Map style' })).toBeVisible({ timeout: 60_000 })

  const legend = page.getByTestId('pace-legend')
  // Wider paces than any run here: the key's width follows its two ends.
  await legend.locator('span').evaluateAll((ends) => ends.forEach((end) => (end.textContent = '19:59/km')))
  const replay = page.getByRole('button', { name: /^Replay/ })
  const clear = async () => {
    const key = await legend.boundingBox()
    const controls = await page.locator('[data-side]').boundingBox()
    expect((controls?.y ?? 0) - ((key?.y ?? 0) + (key?.height ?? 0))).toBeGreaterThan(4)
  }
  await clear()
  await replay.click()
  await expect(page.getByRole('radiogroup', { name: /speed/i })).toBeVisible()
  await clear()
})

// A WebGL canvas prints blank, so paper gets the SVG trace under the map,
// with its scale bar and pace key and none of what floats on the hero, from a
// loaded map and from the bare trace, whose replay shows an outline on screen.
test('prints the route line and its pace key in place of the map', async ({ page }) => {
  test.setTimeout(90_000)
  await serveFixtureBasemap(page)
  await page.goto(`/activities/${REFERENCE_ACTIVITY}`)
  const style = page.getByRole('radiogroup', { name: 'Map style' })
  await expect(style).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: /^Replay/ }).click()
  const hero = page.getByRole('region', { name: 'Route' })
  const trace = hero.getByTestId('route-underlay').getByRole('img', { name: 'Route map' })

  await page.emulateMedia({ media: 'print' })
  // A phone, an A4 page's width, and paper wide enough for the desktop layout.
  for (const width of [390, 794, 1123]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(trace).toBeVisible()
    await expect(style).toBeHidden()
    await expect(page.locator('.maplibregl-map')).toBeHidden()
    await expect(hero.getByRole('button')).toHaveCount(0)
    await expect(hero.getByRole('link')).toHaveCount(0)

    const drawn = await trace.boundingBox()
    if (drawn === null) throw new Error('the trace has no box')
    expect(drawn.height).toBeGreaterThan(100)
    expect(drawn.x).toBeGreaterThanOrEqual(0)
    expect(drawn.x + drawn.width).toBeLessThanOrEqual(width)
    // One column below 60rem, so centred on the page.
    if (width < 960) expect(Math.abs(drawn.x + drawn.width / 2 - width / 2)).toBeLessThan(2)
    const scaleRule = hero.getByTestId('route-underlay').getByTestId('scale-bar-rule')
    await expect(scaleRule).toBeVisible()
    const key = hero.getByTestId('pace-legend')
    expect((await key.boundingBox())?.y).toBeGreaterThanOrEqual(drawn.y + drawn.height)
    await expect(key.locator('div').first()).toHaveCSS('print-color-adjust', 'exact')
  }

  // No basemap: the bare trace is the picture, and it draws the replay.
  await page.emulateMedia({ media: 'screen' })
  await page.route('**/api/basemap', (route) => route.fulfill({ status: 500 }))
  await page.reload()
  await page.getByRole('button', { name: /^Replay/ }).click()
  const bare = hero.getByRole('img', { name: 'Route map' })
  const full = bare.locator('g[data-print-only] polyline').first()
  const outline = bare.locator('g[data-screen-only] polyline').first()
  await expect(outline).toBeVisible()
  await expect(full).toBeHidden()
  await page.emulateMedia({ media: 'print' })
  await expect(full).toBeVisible()
  await expect(outline).toBeHidden()
  await expect(hero.getByRole('button')).toHaveCount(0)
})
