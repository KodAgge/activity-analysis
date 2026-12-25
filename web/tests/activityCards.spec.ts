import { expect, test } from '@playwright/test'

/**
 * The activity feed's route thumbnails, end to end: the stored tracks
 * `/api/activities` serves, drawn on each row, and the basemap image the
 * one shared renderer draws under a covered one, read through the API's own
 * byte-range serving of the stand-in area `scripts/e2e-api-server.mjs`
 * installs.
 *
 * At a 360 px phone width, where the picture, the date and the figures share
 * the least room.
 */

test.use({ viewport: { width: 360, height: 740 } })

test('each GPS row shows its route on a map, left of its date and figures', async ({ page }) => {
  // The MapLibre chunk is the largest thing the dev server transforms, and
  // the first test to ask for it pays for that: see `basemap.spec.ts`.
  test.setTimeout(90_000)
  await page.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => route.abort(),
  )
  const ranges: number[] = []
  page.on('response', (r) => {
    if (r.url().includes('/api/basemap/areas/')) ranges.push(r.status())
  })

  await page.goto('/activities')
  const feed = page.getByRole('list', { name: 'Activities' })
  const rows = feed.getByRole('listitem')
  await expect(rows.first()).toBeVisible()

  // Every fixture run recorded its position, so every row has a trace, and
  // the stand-in area covers them, so the first row gets its map.
  const first = rows.first()
  const thumb = first.getByTestId('track-thumb')
  await expect(thumb).toHaveAttribute('data-state', 'map', { timeout: 60_000 })
  const drawn = await thumb.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)
  expect(drawn).toBeGreaterThan(0)
  expect(ranges.length).toBeGreaterThan(0)
  expect(ranges.every((s) => s === 206)).toBe(true)

  // The picture stands left of the date, and the four figures share one line
  // beside it.
  const box = await first.boundingBox()
  if (box === null) throw new Error('the first row has no box')
  const thumbBox = await thumb.boundingBox()
  const heading = await first.getByRole('heading', { level: 2 }).boundingBox()
  if (thumbBox === null || heading === null) throw new Error('no thumbnail or heading box')
  expect(thumbBox.x).toBeGreaterThanOrEqual(box.x)
  expect(thumbBox.x + thumbBox.width).toBeLessThanOrEqual(heading.x)
  const figures = await first.locator('dd').evaluateAll((values) =>
    values.map((value) => {
      const { top, right } = value.getBoundingClientRect()
      return { top: Math.round(top), right }
    }),
  )
  expect(figures).toHaveLength(4)
  expect(new Set(figures.map((figure) => figure.top)).size).toBe(1)
  for (const { right } of figures) expect(right).toBeLessThanOrEqual(box.x + box.width + 1)

  await expect(page.getByRole('link', { name: '© OpenStreetMap' })).toBeVisible()

  // A tap on the picture still opens the run: the row is one link, and the
  // picture lets the tap through to it. By position, because what is under
  // the pointer there is the link's overlay, which is the point.
  await page.mouse.click(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2)
  await expect(page).toHaveURL(/\/activities\/[0-9a-f]{16}$/)
})

test('a badge too wide to sit beside the date stays clear of the picture and inside the row', async ({ page }) => {
  // The fixture's 10 km run set twelve records, and its badge is wider at
  // 360 px than what the date leaves beside it.
  await page.goto('/activities')
  const rows = page.getByRole('list', { name: 'Activities' }).getByRole('listitem')
  await expect(rows.first()).toBeVisible()
  const badged = rows.filter({ hasText: /PR .*10k/ })
  await expect(badged).toHaveCount(1)
  const badge = badged.getByText(/^PR /)
  const thumb = badged.getByTestId('track-thumb')
  const badgeBox = await badge.boundingBox()
  const thumbBox = await thumb.boundingBox()
  const rowBox = await badged.boundingBox()
  if (badgeBox === null || thumbBox === null || rowBox === null) throw new Error('no badge, thumbnail or row box')
  const overlaps =
    badgeBox.x < thumbBox.x + thumbBox.width &&
    thumbBox.x < badgeBox.x + badgeBox.width &&
    badgeBox.y < thumbBox.y + thumbBox.height &&
    thumbBox.y < badgeBox.y + badgeBox.height
  expect(overlaps, 'the PR badge overlaps the route thumbnail').toBe(false)
  expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width)
})

test('a card with no stored track says No GPS', async ({ page }) => {
  // The fixtures are all outdoor runs, so the treadmill case is answered here.
  await page.route('**/api/activities?*', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { items: { track: unknown }[] }
    for (const item of body.items) item.track = null
    await route.fulfill({ response, json: body })
  })
  await page.goto('/activities')
  const thumbs = page.getByTestId('track-thumb')
  await expect(thumbs.first()).toHaveAttribute('data-state', 'no-gps')
  await expect(thumbs.first()).toHaveText('No GPS')
  await expect(page.getByRole('link', { name: '© OpenStreetMap' })).toHaveCount(0)
})
