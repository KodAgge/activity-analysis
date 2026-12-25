import type { Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { withinRecordRange } from '../src/charts/progressionMath'
import { resizeSettled } from './resize'

/**
 * `/trends` over the whole history. The view's default is the last 12
 * months counted back from today, and the fixture store's runs are dated,
 * so a bare `/trends` would draw nothing once they are a year old.
 */
const TRENDS_ALL_TIME = '/trends?period=all'
const RACE_TIMES_ALL_TIME = `${TRENDS_ALL_TIME}&tab=race-times`
const LOAD_ALL_TIME = `${TRENDS_ALL_TIME}&tab=load`

/**
 * The browser suite for `/trends` and for the chart `/records` opens under a distance.
 *
 * ## What runs, and what guards itself
 *
 * All four phase 4 endpoints serve rows on the fixture store the suite runs
 * against.
 *
 * The tests that read `/api/trends`, `/api/fitness` or
 * `/api/progression/{distance_key}` still guard on exactly the endpoints
 * their own assertions read, and skip naming which was empty, so a store
 * that has not been recomputed skips rather than fails.
 *
 * Figures are fetched live rather than pinned, for the reason
 * `smoke.spec.ts` gives: the phase 4 tables grow with every recompute.
 */

/**
 * Which of the phase 4 endpoints actually carry rows, so a test can skip on
 * exactly the ones its own assertions read and say which was empty.
 *
 * Guarding on the wrong endpoint is not hypothetical here: the efficiency
 * fits and the fitness series fill different tables, so `/api/trends` can
 * carry rows while `/api/fitness` is still empty. A test that counts the
 * Fitness tab's canvases and looks for the VO2max caveat, but skips only on
 * `/api/trends`, un-skips in that window and fails, because there is
 * then no VO2max card.
 */
async function emptyEndpoints(page: Page, paths: readonly string[]): Promise<string[]> {
  const empty: string[] = []
  for (const path of paths) {
    const body = (await (await page.request.get(path)).json()) as { items?: unknown[] }
    if ((body.items ?? []).length === 0) empty.push(path)
  }
  return empty
}

/** The skip reason, naming the endpoints that are still empty rather than skipping bare. */
function needsRows(empty: string[]): string {
  return `needs rows a recompute has not written; still empty on this store: ${empty.join(', ')}`
}

/**
 * Whether `/api/training-load` carries a week with TRIMP, which is when the
 * Trends view draws its training load card rather than one notice that no run
 * has a heart rate and a resting and maximum heart rate to weigh it by.
 */
async function loadIsWeighed(page: Page): Promise<boolean> {
  const body = (await (await page.request.get('/api/training-load?runs=false')).json()) as { weeks?: { trimp: number }[] }
  return (body.weeks ?? []).some((w) => w.trimp > 0)
}

/**
 * Whether a week on `/api/training-load` has minutes in an estimated zone,
 * which is when the Load tab has a heart-rate mix card.
 */
async function mixIsZoned(page: Page): Promise<boolean> {
  const body = (await (await page.request.get('/api/training-load?runs=false')).json()) as {
    weeks?: { zone_minutes: number[] | null }[]
  }
  return (body.weeks ?? []).some((w) => (w.zone_minutes ?? []).some((m) => m > 0))
}

/** `/api/training-load`'s decay fields: where the stored series ends and whether a decayed day is served. */
async function loadDecay(
  page: Page,
): Promise<{ measured_through: string | null; decay_warning: string | null; days: { decayed: boolean }[] }> {
  return (await (await page.request.get('/api/training-load?runs=false')).json()) as never
}

/**
 * The efforts the open distance's chart draws, with the API's own counts alongside:
 * `items` leaves out what the view leaves out, by the view's own rule.
 */
async function progressionRows(page: Page, key: string): Promise<{ items: { activity_id: string; is_record: boolean; is_eligible: boolean; elapsed_time_s: number }[]; effort_count: number }> {
  const body = (await (await page.request.get(`/api/progression/${key}`)).json()) as {
    items: { activity_id: string; is_record: boolean; is_eligible: boolean; elapsed_time_s: number }[]
    distance_m: number
    effort_count: number
  }
  return { ...body, items: withinRecordRange(body.items, body.distance_m).kept }
}

/** The distances `/api/records` lists, shortest first. */
async function recordDistanceKeys(page: Page): Promise<string[]> {
  const records = (await (await page.request.get('/api/records')).json()) as { items: { distance_key: string }[] }
  return records.items.map((r) => r.distance_key)
}

/**
 * Navigates and waits for the page to stop moving under the pointer.
 *
 * `AppShell`'s store-stale banner is rendered from the `/api/health`
 * response, so it arrives after the first paint and inserts a multi-line
 * alert above `<main>`: measured in Chromium at 390px, the chart's first
 * point moved down 140px when it appeared. A test that locates a point and
 * then hovers it can have the point slide out from under the pointer in
 * between, and the hover-only readout then never appears at all. This is
 * the same trap `smoke.spec.ts` records for its own overflow test - wait
 * for the content, not just for the frame around it.
 */
async function openSettled(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await page.locator('h1').first().waitFor()
  await page.waitForLoadState('networkidle')
}

/**
 * Waits until `document.querySelectorAll(selector)`'s count is at least
 * `minimum` and unchanged across two consecutive animation frames - "every
 * chart on the screen has settled", read from outside, without this caller
 * having to know how many charts there are or find each one's own `Absent`
 * message to confirm it rendered instead of a legend.
 *
 * Not a fixed count: how many of a given kind of element the settled page
 * carries can be a fact about the store rather than about the page (see
 * the trend-legend test below), and asserting an exact number here would
 * make this helper hang for the full timeout on a store where that number
 * is legitimately different.
 */
async function waitForStableCount(page: Page, selector: string, minimum: number): Promise<void> {
  await page.waitForFunction(
    ({ selector, minimum }) => {
      const state = window as typeof window & { __stableCount?: number }
      const count = document.querySelectorAll(selector).length
      if (count < minimum) {
        state.__stableCount = undefined
        return false
      }
      const stable = state.__stableCount === count
      state.__stableCount = count
      return stable
    },
    { selector, minimum },
    { polling: 'raf' },
  )
}

/**
 * Waits until `chart`'s box holds still across two animation frames, so a
 * pointer moved to it lands where the plot is rather than where it was
 * before a scroll or a late chart above it moved it.
 */
async function waitForBoxToSettle(page: Page, chart: Locator): Promise<void> {
  const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))))
  await expect
    .poll(async () => {
      const first = await chart.boundingBox()
      await frame()
      await frame()
      const second = await chart.boundingBox()
      return first !== null && second !== null && first.y === second.y && first.height === second.height
    })
    .toBe(true)
}

/**
 * The hover readout's box, or null when it is not on the page.
 *
 * Read in one `evaluate` rather than through a locator, because
 * `Locator.boundingBox()` *waits* for a missing element instead of
 * reporting its absence: polling it would block on the inner call for the
 * whole action timeout rather than retrying. The readout is hover-only and
 * unmounts the moment the pointer leaves, so "absent right now" is an
 * ordinary state a caller has to be able to see and retry on.
 */
async function readoutBox(
  page: Page,
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="progression-readout"]')
    if (el === null) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

async function documentOverflow(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return page.evaluate(() => ({
    scrollWidth: Math.round(document.documentElement.scrollWidth),
    clientWidth: document.documentElement.clientWidth,
  }))
}

/** `#bd1f44` as the browser reports a computed colour. */
function hexToRgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`
}

// ---------------------------------------------------------------------------
// Hold on any store.
// ---------------------------------------------------------------------------

test('the nav leads to Trends and to Records, and has no entry for the page Records took in', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Trends' }).click()
  await page.waitForURL('**/trends')
  await expect(page.getByRole('heading', { level: 1, name: 'Trends' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Progression' })).toHaveCount(0)
})

test('an old /progression link opens its distance on Records, in sight on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/progression?distance=10k')
  await expect(page).toHaveURL(/\/records\?distance=10k#distance$/)
  const row = page.getByRole('button', { name: /^10 km/ })
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('img', { name: 'Every effort at 10 km over time' })).toBeVisible()
})

test('a distance opens under its row on a phone and beside the list on a desktop, and stays open in the URL', async ({ page }) => {
  const chart = page.getByRole('img', { name: 'Every effort at 1 km over time' })
  const row = page.getByRole('button', { name: /^1 km/ })
  const { effort_count } = await progressionRows(page, '1k')

  await page.setViewportSize({ width: 390, height: 844 })
  await openSettled(page, '/records')
  const top = (await row.boundingBox())?.y
  await row.click()
  await expect(chart).toBeVisible()
  await expect(page).toHaveURL(/[?&]distance=1k$/)
  await page.getByRole('button', { name: 'What counts, and why' }).click()
  await expect(page.getByText(new RegExp(`^${String(effort_count)} efforts`))).toBeVisible()
  await page.keyboard.press('Escape')
  // The row holds its place, though the chart open under another row has gone.
  expect((await row.boundingBox())?.y).toBeCloseTo(top ?? 0, 0)
  const under = [await row.boundingBox(), await chart.boundingBox()]
  expect(under[1]?.y).toBeGreaterThan((under[0]?.y ?? 0) + (under[0]?.height ?? 0) - 1)

  await resizeSettled(page, { width: 1440, height: 900 })
  await expect(chart).toBeVisible()
  const beside = [await row.boundingBox(), await chart.boundingBox()]
  expect(beside[1]?.x).toBeGreaterThan((beside[0]?.x ?? 0) + (beside[0]?.width ?? 0))
})

test('neither page scrolls sideways at the width that caught the previous branch', async ({ page }) => {
  // 606px is the header's old intrinsic floor (see `smoke.spec.ts`); 390px
  // is a phone in portrait.
  for (const path of [TRENDS_ALL_TIME, RACE_TIMES_ALL_TIME, LOAD_ALL_TIME, '/records?distance=5k']) {
    await page.setViewportSize({ width: 606, height: 900 })
    await openSettled(page, path)
    for (const width of [606, 390]) {
      await resizeSettled(page, { width, height: 900 })
      const overflow = await documentOverflow(page)
      expect(overflow.scrollWidth, `${path} at ${String(width)}px scrolls sideways`).toBeLessThanOrEqual(
        overflow.clientWidth,
      )
    }
  }
})

// ---------------------------------------------------------------------------
// Need real rows; skip, by name, until plans 008 and 009 have landed.
// ---------------------------------------------------------------------------

test('/trends draws the band of paces on both channels, and each tab its own charts', async ({ page }) => {
  // Both endpoints: the key and two canvases come from `/api/trends`, a
  // third canvas from `/api/fitness`.
  const empty = await emptyEndpoints(page, ['/api/trends', '/api/fitness', '/api/predictions'])
  test.skip(empty.length > 0, needsRows(empty))
  const trends = (await (await page.request.get('/api/trends')).json()) as {
    references: { slow_mps: number; median_mps: number; fast_mps: number }
  }

  await page.goto(TRENDS_ALL_TIME)
  // The labels are paces computed from the payload's own reference speeds.
  const [slow, median, fast] = [trends.references.slow_mps, trends.references.median_mps, trends.references.fast_mps].map(
    (mps) => {
      const seconds = Math.round(1000 / mps)
      return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
    },
  )
  await expect(page.getByRole('heading', { level: 2, name: `At the same pace, ${median ?? ''}/km` })).toBeVisible()
  // One key for both charts: the band the outer two paces bound, the middle
  // pace's line, and its raw scatter, there so the smoothing cannot hide its
  // own inputs.
  const key = page.getByRole('list', { name: 'At the same pace legend' })
  await expect(key.getByRole('listitem')).toHaveText([`At ${fast ?? ''} to ${slow ?? ''}/km`, '42-day mean', 'Each run'])
  // Heart rate, cadence, VO2max and decoupling.
  await expect(page.locator('canvas')).toHaveCount(4)

  const tabs = page.getByRole('navigation', { name: 'Trends pages' })
  await tabs.getByRole('link', { name: 'Race times' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Race predictions' })).toBeVisible()
  await expect(page.locator('canvas')).toHaveCount(1)

  const weighed = await loadIsWeighed(page)
  const zoned = weighed && (await mixIsZoned(page))
  await tabs.getByRole('link', { name: 'Load' }).click()
  if (weighed) await expect(page.getByRole('heading', { level: 2, name: 'Training load' })).toBeVisible()
  else await expect(page.getByText(/to weigh it by yet/)).toBeVisible()
  await expect(page.locator('canvas')).toHaveCount((weighed ? 1 : 0) + (zoned ? 1 : 0))
})

test('/trends draws the time over time of the distance chosen in the table, ending at the time the table prints', async ({
  page,
}) => {
  const empty = await emptyEndpoints(page, ['/api/predictions'])
  test.skip(empty.length > 0, needsRows(empty))
  type Model = { model: string; predicted_time_s: number }
  const predictions = (await (await page.request.get('/api/predictions')).json()) as {
    items: { distance_key: string; distance_m: number; models: Model[] }[]
  }
  const fiveK = predictions.items.find((item) => item.distance_key === '5k')
  test.skip(fiveK === undefined, 'the store has no 5 km prediction')
  const history = (await (await page.request.get(`/api/predictions/history?distance_m=${String(fiveK?.distance_m)}`)).json()) as {
    points: { best_efforts_s: number | null }[]
  }
  // The line's last point is the time the table prints: one stored series.
  const lastLine = history.points.findLast((point) => point.best_efforts_s !== null)?.best_efforts_s
  const tableTime = fiveK?.models.find((model) => model.model === 'best_efforts')?.predicted_time_s
  expect(lastLine).toBeDefined()
  expect(lastLine).toBeCloseTo(tableTime ?? Number.NaN, 6)

  await page.goto(RACE_TIMES_ALL_TIME)
  const section = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Race predictions' }) })
  const distance = (name: string) => section.getByRole('button', { name, exact: true })
  await expect(distance('5 km')).toHaveAttribute('aria-pressed', 'true')
  await expect(section.getByRole('img', { name: 'Predicted 5 km time' })).toBeVisible()
  // Two lines and the ordinary-runs band, keyed once rather than by its two edges.
  const legend = section.getByRole('list', { name: 'Predicted 5 km time legend' })
  await expect(legend.getByRole('listitem')).toHaveCount(3)
  await expect(legend.getByText('Best efforts', { exact: true })).toBeVisible()
  await expect(legend.getByText('Ordinary runs', { exact: true })).toBeVisible()
  await expect(legend.getByText('Ordinary runs range', { exact: true })).toBeVisible()

  // Another distance asks for its own history, and its whole row takes the press.
  const asked = page.waitForRequest((request) => {
    const url = new URL(request.url())
    return url.pathname === '/api/predictions/history' && url.searchParams.get('distance_m') === '10000'
  })
  const row = (await section.getByRole('row').filter({ has: page.getByRole('button', { name: '10 km', exact: true }) }).boundingBox())!
  await page.mouse.click(row.x + row.width - 12, row.y + row.height / 2)
  await asked
  await expect(distance('10 km')).toHaveAttribute('aria-pressed', 'true')
  await expect(section.getByRole('img', { name: 'Predicted 10 km time' })).toBeVisible()
})

test('the open distance draws both prediction lines over the efforts from 1 km up, and none under it', async ({
  page,
}) => {
  const keys = await recordDistanceKeys(page)
  test.skip(!keys.includes('5k'), 'the store has no 5 km efforts')
  await page.goto('/records?distance=5k')
  await expect(page.locator('polyline[data-series="best_efforts"]').first()).toBeVisible()
  await expect(page.locator('polyline[data-series="ordinary_runs"]').first()).toBeVisible()
  const key = page.getByRole('list', { name: 'Predicted time' })
  await expect(key.getByText('Best-efforts prediction')).toBeVisible()
  await expect(key.getByText('Ordinary runs')).toBeVisible()

  test.skip(!keys.includes('400m'), 'the store has no 400 m efforts')
  await page.goto('/records?distance=400m')
  await expect(page.getByRole('img', { name: 'Every effort at 400 m over time' })).toBeVisible()
  await expect(page.locator('polyline[data-series]')).toHaveCount(0)
  await expect(key).toHaveCount(0)
})

test('the best-efforts swatch is shaded with its range', async ({ page }) => {
  const keys = await recordDistanceKeys(page)
  test.skip(!keys.includes('5k'), 'the store has no 5 km efforts')
  // The fixture runs span too little time to measure a band, so one is put around the served line.
  await page.route('**/api/predictions/history?*', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { points: Record<string, unknown>[] }
    for (const point of body.points) {
      const time = point['best_efforts_s']
      if (typeof time !== 'number') continue
      point['best_efforts_low_s'] = time * 0.95
      point['best_efforts_high_s'] = time * 1.05
    }
    await route.fulfill({ response, json: body })
  })
  await page.goto('/records?distance=5k')
  const item = page.getByRole('list', { name: 'Predicted time' }).getByRole('listitem').filter({ hasText: 'range' })
  const swatch = (await item.locator('span').boundingBox())!
  expect(swatch.height).toBeGreaterThanOrEqual(8)
})

test('/trends draws the training load card with its figures, its key and a readout', async ({ page }) => {
  test.skip(!(await loadIsWeighed(page)), needsRows(['/api/training-load']))

  await openSettled(page, LOAD_ALL_TIME)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Training load' }) })
  const chart = section.getByRole('img', { name: 'Training load' })
  await chart.locator('canvas').waitFor()
  for (const label of ['Fitness (CTL)', 'Fatigue (ATL)', 'Form']) {
    await expect(section.getByText(label, { exact: true })).toBeVisible()
  }
  // Four series with the bars' other cardio beside them, and a sixth entry for
  // the decayed days when the store's last session is before today.
  const decayed = (await loadDecay(page)).decay_warning !== null
  const legend = section.getByRole('list', { name: 'Training load legend' })
  await expect(legend.getByRole('listitem')).toHaveCount(decayed ? 6 : 5)

  // The canvas is built at the height of the box the stylesheet gives it,
  // so neither is cut off nor leaves a gap under the date axis.
  await waitForBoxToSettle(page, chart)
  const heights = await chart.evaluate((box) => ({
    box: box.getBoundingClientRect().height,
    canvas: box.querySelector('canvas')?.getBoundingClientRect().height,
  }))
  expect(heights.box).toBeGreaterThan(0)
  expect(heights.canvas).toBe(heights.box)

  // The readout names the week under the pointer, and the chart keeps its
  // height while it shows, for the reason `UPlot.tsx` records.
  await chart.scrollIntoViewIfNeeded()
  await waitForBoxToSettle(page, chart)
  const before = await chart.boundingBox()
  const plot = await chart.locator('.u-over').boundingBox()
  if (before === null || plot === null) throw new Error('the training load chart has no box')
  await page.mouse.move(plot.x + plot.width * 0.5, plot.y + plot.height * 0.3)
  await expect(page.getByTestId('load-readout')).toBeVisible()
  await expect(page.getByTestId('load-readout')).toContainText(/Week of/i)
  expect((await chart.boundingBox())?.height).toBe(before.height)

  // The explanation's paragraphs stand apart.
  await section.getByRole('button', { name: 'What this measures' }).hover()
  const second = section.locator('[popover] p').nth(1)
  expect(await second.evaluate((p) => parseFloat(getComputedStyle(p).marginTop))).toBeGreaterThan(0)
})

test('/trends draws the heart-rate mix in its own card, on the training load plot\'s x, with a readout', async ({ page }) => {
  test.skip(!(await loadIsWeighed(page)) || !(await mixIsZoned(page)), needsRows(['/api/training-load zone_minutes']))

  // A phone, where the two cards stand in one column.
  await page.setViewportSize({ width: 390, height: 844 })
  await openSettled(page, LOAD_ALL_TIME)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Heart-rate mix' }) })
  const chart = section.getByRole('img', { name: /^Heart-rate mix\./ })
  await chart.locator('canvas').waitFor()
  const legend = section.getByRole('list', { name: 'Heart-rate mix legend' })
  await expect(legend.getByRole('listitem')).toHaveText(['Zones 1-2', 'Zone 3', 'Zones 4-5'])

  await waitForBoxToSettle(page, chart)
  const heights = await chart.evaluate((box) => ({
    box: box.getBoundingClientRect().height,
    canvas: box.querySelector('canvas')?.getBoundingClientRect().height,
  }))
  expect(heights.box).toBeGreaterThan(0)
  expect(heights.canvas).toBe(heights.box)

  // Its plot spans the load chart's, so a week's stack stands under its bar.
  const loadPlot = await page.getByRole('img', { name: 'Training load' }).locator('.u-over').boundingBox()
  const plot = await chart.locator('.u-over').boundingBox()
  if (loadPlot === null || plot === null) throw new Error('a chart has no plot')
  expect(Math.abs(plot.x - loadPlot.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(plot.width - loadPlot.width)).toBeLessThanOrEqual(1)

  await chart.scrollIntoViewIfNeeded()
  await waitForBoxToSettle(page, chart)
  const before = await chart.boundingBox()
  const over = await chart.locator('.u-over').boundingBox()
  if (before === null || over === null) throw new Error('the heart-rate mix has no box')
  await page.mouse.move(over.x + over.width * 0.5, over.y + over.height * 0.5)
  await expect(page.getByTestId('zone-mix-readout')).toContainText(/Week of/i)
  expect((await chart.boundingBox())?.height).toBe(before.height)
})

test('/trends warns that the days after the last loaded session assume no training, and draws them apart', async ({ page }) => {
  test.skip(!(await loadIsWeighed(page)), needsRows(['/api/training-load']))
  const body = await loadDecay(page)
  // The fixture runs are from August 2026, so any later day has decayed days.
  test.skip(body.decay_warning === null || body.measured_through === null, 'the store has a run today, so nothing is decayed')
  expect(body.decay_warning).toContain('assume no training')
  expect(body.decay_warning).toContain('fatigue is understated if a session since then has not been loaded')
  expect(body.days.at(-1)?.decayed).toBe(true)

  await openSettled(page, LOAD_ALL_TIME)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Training load' }) })
  const chart = section.getByRole('img', { name: 'Training load' })
  await chart.locator('canvas').waitFor()
  const lastLoaded = new Date(`${body.measured_through ?? ''}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
  const note = section.getByTestId('load-decay-warning')
  await expect(note).toBeVisible()
  await expect(note).toContainText(`No run or other cardio loaded since ${lastLoaded}`)
  await expect(note).toContainText('assume no training, so fatigue is too low if a session is missing')
  await expect(section.getByRole('list', { name: 'Training load legend' }).getByText('Nothing loaded, assumes no training')).toBeVisible()

  // The right end of the plot is today, a decayed day, and the readout says so.
  await chart.scrollIntoViewIfNeeded()
  await waitForBoxToSettle(page, chart)
  const plot = await chart.locator('.u-over').boundingBox()
  if (plot === null) throw new Error('the training load chart has no plot')
  await page.mouse.move(plot.x + plot.width - 2, plot.y + plot.height * 0.3)
  await expect(page.getByTestId('load-readout')).toContainText('Assumes no training after')
})

test('/trends marks the logged niggles and injuries on the training load chart, with the caveat behind the mark', async ({ page }) => {
  test.skip(!(await loadIsWeighed(page)), needsRows(['/api/training-load']))
  // The fixture store has no athlete log, so the entries are served here,
  // dated inside the fixture runs' weeks; the endpoint itself is tested in
  // tests/test_api_athlete_log.py.
  const entries = [
    { id: '2026-08-23-1', date: '2026-08-23', site: 'left calf', status: 'injury', severity: 6, note: 'Stopped after 3 km', recorded_at: '2026-08-23T20:00:00Z' },
    { id: '2026-08-26-1', date: '2026-08-26', site: 'right knee', status: 'niggle', severity: 2, note: null, recorded_at: '2026-08-26T20:00:00Z' },
  ]
  // The log answers last here, on a phone, and must not push down the card below.
  await page.setViewportSize({ width: 390, height: 844 })
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/athlete-log*', async (route) => {
    await held
    await route.fulfill({ json: { entries } })
  })

  await page.goto(LOAD_ALL_TIME)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Training load' }) })
  const chart = section.getByRole('img', { name: 'Training load' })
  await chart.locator('canvas').waitFor()
  const before = (await section.boundingBox())!.height
  answer()
  const legend = section.getByRole('list', { name: 'Training load legend' })
  await expect(legend.getByText('Injury logged')).toBeVisible()
  await waitForBoxToSettle(page, chart)
  const after = (await section.boundingBox())!.height
  expect(after).toBeLessThanOrEqual(before)
  // No more than the one key row a missing status may give back.
  expect(before - after).toBeLessThan(24)
  await section.getByRole('button', { name: 'What this measures' }).click()
  await expect(section.getByText('A few logged niggles are an anecdote, not a finding.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(legend.getByText('Niggle logged')).toBeVisible()
  await expect(legend.getByText('Resolved logged')).toHaveCount(0)

  // Sweep the pointer across the plot until the readout lists the injury.
  await chart.scrollIntoViewIfNeeded()
  await waitForBoxToSettle(page, chart)
  const plot = await chart.locator('.u-over').boundingBox()
  if (plot === null) throw new Error('the training load chart has no plot')
  const listed: string[] = []
  for (let x = plot.x + 1; x < plot.x + plot.width; x += 2) {
    await page.mouse.move(x, plot.y + plot.height * 0.3)
    const shown = await page.getByTestId('load-readout-entry').allTextContents()
    if (shown.length > 0) listed.push(...shown)
    if (listed.some((t) => t.includes('injury'))) break
  }
  expect(listed).toContain('Left calf, injury 6/10Stopped after 3 km')
})

const NO_ORDINARY_PREDICTION =
  'no heart-rate VO2max estimate in the window, so there is no prediction from ordinary runs'

/**
 * Loads a `/trends` card at `width` without its occasional notes and again
 * with them: without them they leave no gap, and with them they stand under
 * the chart and move nothing above them.
 */
async function notesLeaveNoGap(
  page: Page,
  { url, title, notes, width }: { url: string; title: string; notes: string[]; width: number },
): Promise<void> {
  let noted = false
  const run = {
    activity_id: 'best-run',
    start_time_utc: '2026-08-28T16:00:00Z',
    utc_offset_s: 7200,
    distance_m: 5000,
    elapsed_time_s: 1500,
  }
  await page.route('**/api/predictions', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { race_day: object }
    // With the notes there is no best run, which is a line of its own.
    const race_day = { ...body.race_day, run: noted ? null : { ...run, is_uncorrected_track: false } }
    await route.fulfill({ json: { ...body, race_day, insufficient_data: noted, reason: noted ? NO_ORDINARY_PREDICTION : null } })
  })

  await page.setViewportSize({ width, height: 844 })
  const section = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: title }) })
  // Where the card's parts stand, from its own top: its chart, and its end.
  const measure = async () => {
    await openSettled(page, url)
    await section.locator('canvas').waitFor()
    const [card, canvas] = [(await section.boundingBox())!, (await section.locator('canvas').boundingBox())!]
    return { chart: canvas.y - card.y, chartEnd: canvas.y - card.y + canvas.height, end: card.height }
  }
  const without = await measure()
  for (const note of notes) await expect(section.getByText(note)).toHaveCount(0)
  noted = true
  const withNotes = await measure()
  const at = `${title} at ${String(width)}px`
  expect(withNotes.chart, at).toBe(without.chart)
  let above = withNotes.chartEnd
  let room = 0
  for (const note of notes) {
    const box = (await section.getByText(note).boundingBox())!
    const top = box.y - (await section.boundingBox())!.y
    expect(top, at).toBeGreaterThan(above)
    above = top + box.height
    room += box.height
  }
  // The card is shorter without them by all the room they took.
  expect(withNotes.end - without.end, at).toBeGreaterThanOrEqual(room)
}

for (const width of [390, 1440]) {
  test(`the race predictions card's occasional notes leave no gap and move nothing above them, at ${String(width)} px`, async ({
    page,
  }) => {
    const empty = await emptyEndpoints(page, ['/api/predictions'])
    test.skip(empty.length > 0, needsRows(empty))
    const notes = ['of the last 90 days, and there is none', NO_ORDINARY_PREDICTION]
    await notesLeaveNoGap(page, { url: RACE_TIMES_ALL_TIME, title: 'Race predictions', notes, width })
  })
}

test('the race predictions card keeps its height on a phone when its data arrives', async ({ page }) => {
  const empty = await emptyEndpoints(page, ['/api/predictions'])
  test.skip(empty.length > 0, needsRows(empty))
  await page.setViewportSize({ width: 390, height: 844 })
  // The fixture runs hold no best run for race day, which would add a line at the card's end.
  const run = {
    activity_id: 'best-run',
    start_time_utc: '2026-08-28T16:00:00Z',
    utc_offset_s: 7200,
    distance_m: 5000,
    elapsed_time_s: 1500,
    is_uncorrected_track: false,
  }
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/predictions', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { race_day: object }
    await held
    await route.fulfill({ response, json: { ...body, race_day: { ...body.race_day, run } } })
  })
  // The fixture runs span too little time to measure a best-efforts band, so one is put around the served line.
  await page.route('**/api/predictions/history?*', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { points: Record<string, unknown>[] }
    for (const point of body.points) {
      const time = point['best_efforts_s']
      if (typeof time !== 'number') continue
      point['best_efforts_low_s'] = time * 0.95
      point['best_efforts_high_s'] = time * 1.05
    }
    await route.fulfill({ response, json: body })
  })

  await page.goto(RACE_TIMES_ALL_TIME)
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { level: 2, name: 'Race predictions' }) })
  await expect(section.getByText('Loading the predicted times…')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const loading = (await section.boundingBox())!.height
  answer()
  await section.locator('canvas').waitFor()
  await expect(section.getByText('Best efforts range')).toBeVisible()
  await waitForBoxToSettle(page, section)
  expect((await section.boundingBox())!.height).toBe(loading)
})

test('the same-pace card keeps its height when a short history with one effort arrives', async ({ page }) => {
  const empty = await emptyEndpoints(page, ['/api/trends'])
  test.skip(empty.length > 0, needsRows(empty))
  let answer = () => {}
  let held = Promise.resolve()
  // One effort, and runs a day apart, so there is none 12 weeks before the last to compare with.
  await page.route('**/api/trends', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { items: { start_time_utc: string }[] }
    const items = body.items.map((item, i) => ({
      ...item,
      effort_tag: 'easy',
      start_time_utc: `2026-08-${String(i + 1).padStart(2, '0')}T16:00:00Z`,
    }))
    await held
    await route.fulfill({ response, json: { ...body, items } })
  })
  const section = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: /^At the same pace/ }) })
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    held = new Promise<void>((resolve) => (answer = resolve))
    await page.goto(TRENDS_ALL_TIME)
    await expect(section.getByText('Loading the trends…').first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const loading = (await section.boundingBox())!.height
    answer()
    await expect(section.locator('canvas')).toHaveCount(2)
    await expect(section.getByRole('checkbox')).toHaveCount(1)
    await expect(section.getByText('vs 12 weeks before')).toHaveCount(0)
    await waitForBoxToSettle(page, section)
    expect((await section.boundingBox())!.height, `at ${String(width)}px`).toBe(loading)
  }
})

test('the decoupling card names its population behind its mark', async ({ page }) => {
  const empty = await emptyEndpoints(page, ['/api/trends'])
  test.skip(empty.length > 0, needsRows(empty))

  await page.goto(TRENDS_ALL_TIME)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Aerobic decoupling' }) })
  await section.locator('canvas').waitFor()

  // The population is stated, because this is the only series on the
  // page sampled on a population of its own.
  await section.getByRole('button', { name: 'What this measures' }).hover()
  await expect(section.getByText(/^Easy and steady runs of 40 minutes or more/)).toBeVisible()
})

test('every trend line on the screen is drawn at one width, so weight never encodes an ordering', async ({ page }) => {
  const empty = await emptyEndpoints(page, ['/api/trends', '/api/fitness'])
  test.skip(empty.length > 0, needsRows(empty))

  await openSettled(page, TRENDS_ALL_TIME)

  // Read off the legend swatches, which carry the same width the canvas
  // strokes: weight used to encode the ordering - a 1px line against a
  // 2.4px one for two positions on one ordinal scale - and no longer does.
  //
  // Across every key on the tab: the reference-pace charts draw their outer
  // two series as a band, so their shared key has one line, the VO2max
  // chart's has its smoothed series and Garmin's own line when a Garmin
  // export is ingested, and the decoupling chart's its mean. No two of them
  // may differ in weight.
  const SWATCH_SELECTOR = 'ul[aria-label$="legend"] span[style*="border-top-width"]'
  const swatches = page.locator(SWATCH_SELECTOR)
  // `openSettled` waits for the network, not for React to have committed
  // every chart's own key, so reading widths at once can undercount.
  //
  // Not a fixed `toHaveCount`: how many swatches the settled page carries is
  // a fact about the store. A chart with no values draws no key, and the
  // decoupling chart's population is a subset a recompute can empty. Two
  // consecutive animation frames with one count is what "every chart has
  // drawn its key or said why it is empty" looks like from outside.
  await waitForStableCount(page, SWATCH_SELECTOR, 3)
  const widths = await swatches.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth))
  expect(widths.length).toBeGreaterThanOrEqual(3)
  expect(new Set(widths).size).toBe(1)
})

test('hovering a trend chart leaves its height unchanged', async ({ page }) => {
  // The heart rate chart is `/api/trends` alone, but the page it is measured
  // on renders the VO2max chart too, and a height assertion wants the whole
  // page in its filled state.
  const empty = await emptyEndpoints(page, ['/api/trends', '/api/fitness'])
  test.skip(empty.length > 0, needsRows(empty))

  await openSettled(page, TRENDS_ALL_TIME)
  const chart = page.getByRole('img', { name: 'Heart rate at the reference paces' })
  await chart.locator('canvas').waitFor()
  // `boundingBox` reports page coordinates while `mouse.move` takes viewport
  // ones, so a chart below the fold would never get the pointer.
  await chart.scrollIntoViewIfNeeded()
  await waitForBoxToSettle(page, chart)
  const before = await chart.boundingBox()
  if (before === null) throw new Error('the heart rate chart has no box')

  const over = chart.locator('.u-over')
  const plot = await over.boundingBox()
  if (plot === null) throw new Error('the heart rate chart has no plot area')
  await page.mouse.move(plot.x + plot.width * 0.5, plot.y + plot.height * 0.5)
  await expect(page.getByTestId('trend-readout')).toBeVisible()

  const after = await chart.boundingBox()
  expect(after?.height).toBe(before.height)
})

test('records are drawn in the accent colour, higher than slower efforts', async ({ page }) => {
  const five = await progressionRows(page, '5k')
  test.skip(five.items.length === 0, needsRows(['/api/progression/5k']))
  const record = five.items.find((p) => p.is_record)
  const slower = five.items.find((p) => p.is_eligible && !p.is_record && record !== undefined && p.elapsed_time_s > record.elapsed_time_s)
  if (record === undefined || slower === undefined) throw new Error('fixture assumption: 5 km has a record and a slower eligible effort')

  await openSettled(page, '/records?distance=5k')
  const recordPoint = page.locator(`circle[data-activity-id="${record.activity_id}"]`)
  const slowerPoint = page.locator(`circle[data-activity-id="${slower.activity_id}"]`)
  await expect(recordPoint).toHaveAttribute('data-record', 'true')

  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())
  await expect(recordPoint).toHaveCSS('fill', hexToRgb(accent))
  await expect(slowerPoint).not.toHaveCSS('fill', hexToRgb(accent))

  const recordY = Number(await recordPoint.getAttribute('cy'))
  const slowerY = Number(await slowerPoint.getAttribute('cy'))
  expect(recordY).toBeLessThan(slowerY)
})

test('a progression readout stays inside the viewport at phone width, at either edge of the chart', async ({ page }) => {
  const five = await progressionRows(page, '5k')
  test.skip(five.items.length === 0, needsRows(['/api/progression/5k']))

  // Centred on its point with `translateX(-50%)`, so half the box hangs
  // either side: unclamped, the rightmost point's half joined the
  // document's scrollable area - measured 644px of document in a 606px
  // viewport, and 436px in a 390px one - and the time, pace and heart rate
  // rows sat off screen. The vertical half of the same trap: the flip to
  // below the point was a fraction of the viewBox, which at 390px is a
  // panel about 157px tall, so a readout of roughly 150px started above
  // the panel's own top edge.
  for (const width of [606, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await openSettled(page, '/records?distance=5k')
    const circles = page.locator('circle[data-activity-id]')
    await circles.first().waitFor()
    // Into the middle of the window before any point is measured. A pointer
    // move takes viewport coordinates, so a point below the fold, or under
    // the phone tab bar fixed along the bottom at 390px, is one no move can
    // reach, and a poll that retries an unreachable point only waits out
    // the test's timeout.
    await page
      .locator('svg[role="img"]')
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))

    // Every point's centre, measured, because **DOM order is no longer
    // chart order**: `inPaintOrder` draws the nine records last so that an
    // ordinary effort from the following week cannot cover one, which means
    // `circles.first()` is neither the earliest effort nor the leftmost
    // mark. Taking the extremes by DOM position silently stopped testing
    // the clamp this test exists for - it was hovering two arbitrary
    // interior points - and `.hover()` then failed outright, because the
    // leftmost mark is a record whose 6px disc covers the 3.5px one that
    // happened to be first in the document.
    const centres = await circles.evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect()
        return {
          id: el.getAttribute('data-activity-id'),
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
        }
      }),
    )
    expect(centres.length).toBeGreaterThan(1)

    // The two horizontal extremes for the clamp, and the fastest effort for
    // the flip: the fastest is the one point guaranteed to sit nearest the
    // panel's top edge.
    const fastest = five.items.reduce((best, item) =>
      item.elapsed_time_s < best.elapsed_time_s ? item : best,
    )
    const fastestCentre = centres.find((c) => c.id === fastest.activity_id)
    if (fastestCentre === undefined) throw new Error('the fastest effort drew no point')
    // Probes are identified by activity id rather than by the coordinates
    // measured above, because those coordinates go stale - see the poll.
    const probes: [string, string][] = [
      ['leftmost', centres.reduce((a, b) => (b.x < a.x ? b : a)).id ?? ''],
      ['rightmost', centres.reduce((a, b) => (b.x > a.x ? b : a)).id ?? ''],
      ['fastest', fastest.activity_id],
    ]

    for (const [which, activityId] of probes) {
      // Away from every point first, so each hover below is a genuine
      // enter. Without it the pointer can already be sitting on another
      // circle from the previous probe (or from the previous viewport
      // width, since the cursor survives `goto`), and the readout then
      // unmounts and remounts as the hover moves between the two - a
      // window in which it is briefly visible with no layout box at all.
      await page.mouse.move(0, 0)
      await expect(page.getByTestId('progression-readout')).toHaveCount(0)

      const where = `the ${which} point at ${String(width)}px`
      // Polled, because the readout appears on the pointer landing rather
      // than on the navigation settling, and it unmounts and remounts as the
      // pointer crosses between points.
      //
      // **The pointer move is inside the poll, not before it.** The panel
      // re-lays-out under load, the scatter sizing itself from its own
      // viewBox, and a pointer that landed before that leaves no enter
      // behind it. Nothing then re-triggers one, so polling the readout
      // alone only waits out its own timeout and reports an absence that a
      // second move would have fixed. Found when an unrelated test was
      // added to this suite and the worker scheduling shifted underneath
      // these two.
      //
      // **And the point is re-measured inside the poll too, which is the
      // other half of the same fault.** Moving the pointer again to a
      // coordinate read before that re-layout retries the same wrong place
      // for the whole timeout: the mark is no longer there, so no number of
      // retries can land on it. Measured on a loaded machine, the full
      // suite failed this test on every run while the test alone passed on
      // every run. Reading the mark's own centre each time is what makes
      // the retry a retry rather than a repeat.
      //
      // The pointer is put where the mark is, rather than asked for a
      // locator's own hover: points overlap by design in a 225-point cloud,
      // and which of two overlapping marks answers is the browser's
      // decision to make, not a reason to refuse the action. What is
      // asserted below is where the readout lands, which is a fact about
      // the x the pointer is at.
      // Asserted rather than annotated: the poll's closure assigns it, which
      // control-flow analysis cannot see, so an annotated `= null` would
      // narrow to null and the checks below would see `never`.
      let box = null as Awaited<ReturnType<typeof readoutBox>>
      await expect
        .poll(async () => {
          const centre = await page
            .locator(`circle[data-activity-id="${activityId}"]`)
            .evaluate((el) => {
              const r = el.getBoundingClientRect()
              return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
            })
          await page.mouse.move(centre.x, centre.y)
          box = await readoutBox(page)
          return box !== null
        }, { message: `no readout appeared for ${where}` })
        .toBe(true)
      if (box === null) throw new Error(`the readout for ${where} has no box`)
      expect(box.x, `readout left edge, ${where}`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `readout right edge, ${where}`).toBeLessThanOrEqual(width)
      expect(box.y, `readout top edge, ${where}`).toBeGreaterThanOrEqual(0)
      const overflow = await documentOverflow(page)
      expect(overflow.scrollWidth, `hovering widened the document, ${where}`).toBeLessThanOrEqual(
        overflow.clientWidth,
      )
    }
  }
})

test('hovering a progression point shows its readout without moving the panel, and clicking it opens the activity', async ({ page }) => {
  const five = await progressionRows(page, '5k')
  test.skip(five.items.length === 0, needsRows(['/api/progression/5k']))
  const record = five.items.find((p) => p.is_record)
  if (record === undefined) throw new Error('fixture assumption: 5 km has a record')

  await openSettled(page, '/records?distance=5k')
  const panel = page.locator('svg[role="img"]').locator('xpath=..')
  const before = await panel.boundingBox()
  if (before === null) throw new Error('the scatter has no panel')

  // **Every mark stays hit-testable, and the staircase is what could stop
  // one being so.** It is drawn last, over the cloud, so it would take the
  // pointer on any point it crosses; `pointer-events: none` is what keeps
  // it decoration rather than a target, and nothing else in the file says
  // so. Asked of every point's own centre rather than of the staircase's
  // computed style, because what matters is the outcome: a centre that
  // lands on a neighbouring point's link is an ordinary consequence of 225
  // marks in one plot and still produces a readout, while a centre landing
  // on the staircase or on nothing is a point a reader cannot interrogate.
  // Measured 2026-09-13: 225 of 225 centres resolve to a point's link, at
  // 1280x720 and at 412x900 alike.
  //
  // **The panel is scrolled into view first, and it has to be.**
  // `document.elementFromPoint` takes viewport coordinates and returns null
  // for anything outside it, so on an unscrolled 1280x720 page - where this
  // chart starts 440px down - 196 of the 225 marks answer null because they
  // are below the fold, not because anything covers them. Reading that as a
  // failure is a test reporting a bug that is not there. Scrolling first is
  // also what `.hover()` does before it acts, so this measures the page in
  // the state a hover actually happens in.
  await panel.scrollIntoViewIfNeeded()
  const reach = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth
    const viewportHeight = document.documentElement.clientHeight
    const circles = [...document.querySelectorAll('circle[data-activity-id]')]
    const offScreen: string[] = []
    const covered: string[] = []
    for (const circle of circles) {
      const box = circle.getBoundingClientRect()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const id = circle.getAttribute('data-activity-id') ?? '?'
      if (x < 0 || y < 0 || x > viewportWidth || y > viewportHeight) {
        offScreen.push(id)
        continue
      }
      const hit = document.elementFromPoint(x, y)
      if (hit === null || hit.closest('a[href^="/activities/"]') === null) covered.push(id)
    }
    return { total: circles.length, offScreen, covered }
  })
  expect(reach.covered, 'these marks cannot be hovered: something is drawn over them').toEqual([])
  // And the whole cloud really was measured, rather than the assertion above
  // passing over an empty set because everything had scrolled away.
  expect(reach.offScreen, 'these marks were off screen, so nothing was asserted about them').toEqual([])
  expect(reach.total).toBe(five.items.length)

  const point = page.locator(`circle[data-activity-id="${record.activity_id}"]`)
  const readout = page.getByTestId('progression-readout')
  // Re-hovered on each attempt, for the reason the viewport test above
  // records at length: a single `hover()` can measure the point and then
  // move the pointer to where it used to be.
  await expect.poll(async () => {
    await point.hover()
    return readout.count()
  }, { message: 'no readout appeared for the record point' }).toBeGreaterThan(0)
  await expect(readout).toBeVisible()
  await expect(readout).toContainText('Record')
  await expect(readout).toContainText(/\/km/)
  const after = await panel.boundingBox()
  expect(after?.height).toBe(before.height)

  await point.click()
  await page.waitForURL(`**/activities/${record.activity_id}`)
})

test("the VO2max chart draws Garmin's own line and readout when a Garmin export is ingested", async ({ page }) => {
  const real = (await (await page.request.get('/api/fitness')).json()) as {
    items: { start_time_utc: string; hr_vo2max_smoothed: number | null }[]
    device: { calendar_date: string; vo2max: number; vo2max_reported: number }[]
  }
  test.skip(real.items.length === 0, needsRows(['/api/fitness']))
  // Garmin's own VO2max comes from a Garmin Connect account export's
  // metrics files, which the fixtures do not include, so the device series
  // is synthetic: one day per fixture run with an estimate, each reading
  // that run's own smoothed heart rate estimate, so it sits inside the
  // chart's range. The rest of the payload is the server's.
  const device = real.items
    .filter((item) => item.hr_vo2max_smoothed !== null)
    .map((item) => ({
      calendar_date: item.start_time_utc.slice(0, 10),
      vo2max: item.hr_vo2max_smoothed ?? 0,
      vo2max_reported: Math.round(item.hr_vo2max_smoothed ?? 0),
    }))
  const fitness = { ...real, device: real.device.length > 0 ? real.device : device }
  await page.route('**/api/fitness', (route) => route.fulfill({ json: fitness }))

  await page.goto(TRENDS_ALL_TIME)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'VO2max' }) })
  await expect(section.getByRole('list', { name: /legend$/ })).toContainText('Garmin (watch)')
  const latest = fitness.device.at(-1)?.vo2max_reported
  await expect(section.getByText('as the watch shows it')).toBeVisible()
  await expect(section.getByText(String(latest), { exact: true })).toBeVisible()
})
