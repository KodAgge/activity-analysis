import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import { PROJECT_ROOT, STORE_ROOT } from './e2eServers'

/**
 * `activity-analysis plan snapshot` over the e2e store, opened as the phone
 * opens it: from a file, with no server behind it. The store holds the two
 * goals `scripts/e2e-api-server.mjs` seeds, and the snapshot holds the
 * accepted one; the clock is fixed on the day it was proposed, as in
 * `plan.spec.ts`.
 *
 * The template is built here, since the suite runs on Vite's dev server
 * and a checkout's `web/dist` may be missing or older than its source.
 */
test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })
// One worker, so the template is built and the file written once rather
// than by every worker at the same time into the same `dist/`.
test.describe.configure({ mode: 'serial' })

let file = ''

test.beforeAll(() => {
  const web = `${PROJECT_ROOT}web`
  execFileSync('npx', ['vite', 'build', '-c', 'vite.snapshot.config.ts', '--logLevel', 'error'], { cwd: web })
  file = test.info().outputPath('training-plan.html')
  const { ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR: _folder, ...env } = process.env
  execFileSync('uv', ['run', 'activity-analysis', 'plan', 'snapshot', '--root', STORE_ROOT, '--output', file], {
    cwd: PROJECT_ROOT,
    env,
  })
})

test('the snapshot draws the plan from a file and asks nothing of the network', async ({ page }) => {
  const outside: string[] = []
  const errors: string[] = []
  page.on('request', (request) => {
    if (!/^(file|data):/.test(request.url())) outside.push(request.url())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'warning' || message.type() === 'error') errors.push(message.text())
  })
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('5 km under 25:00')
  await expect(page.getByText(/^Snapshot written .* · runs through /)).toBeVisible()
  // Three tabs, each a link in the fragment, since a page opened from a
  // file, a Windows path's included, can change only its fragment.
  const tabs = page.getByRole('navigation', { name: 'Plan pages' })
  await expect(tabs.getByRole('link')).toHaveText(['Summary', 'Progression', 'Schedule'])
  for (const link of await tabs.getByRole('link').all()) expect(await link.getAttribute('href')).toMatch(/\.html#\/plan\//)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways').toBeLessThanOrEqual(0)

  // Summary: the phone's glance card at the top, the plan card's counts,
  // the next session, fitness and fatigue, and the accumulated card's
  // switch, which is the page's own state and works from the file.
  for (const card of ['Next session', 'Fitness and fatigue']) {
    await expect(page.getByRole('heading', { level: 2, name: card })).toBeVisible()
  }
  // The next session's description is folded here as on the live page, and opens from the file.
  const fold = page.locator('details').filter({ has: page.getByText('Read the description', { exact: true }) })
  await expect(fold).not.toHaveAttribute('open', '')
  await fold.locator('summary').click()
  await expect(fold.locator('summary + div')).toBeVisible()
  const glance = page.getByRole('region', { name: 'Progress at a glance' })
  await expect(glance.getByText('Sessions done')).toBeVisible()
  await expect(glance.getByText('Run so far')).toBeVisible()
  await expect(glance.getByText('Race day')).toBeVisible()
  const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) })
  await expect(header.getByText('Sessions done')).toBeVisible()
  const accumulated = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Accumulated' }) })
  await accumulated.getByText('Load', { exact: true }).click()
  await expect(accumulated.getByTestId('accumulated-load')).toBeVisible()
  await expect(accumulated.getByTestId('accumulated-distance')).toBeHidden()

  // Progression: the charts, and the aerobic fitness card with its chart, from the embedded /api/trends.
  await tabs.getByRole('link', { name: 'Progression' }).click()
  expect(new URL(page.url()).hash).toMatch(/\?tab=progression$/)
  for (const chart of ['Weekly distance', 'Weekly load', 'Trajectory']) {
    await expect(page.getByRole('heading', { level: 2, name: chart })).toBeVisible()
  }
  const aerobic = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Aerobic fitness' }) })
  await expect(aerobic.getByText('Now', { exact: true })).toBeVisible()
  await expect(aerobic.getByText('Long-run decoupling')).toBeVisible()
  await expect(aerobic.getByRole('img', { name: /^Aerobic fitness from / })).toBeVisible()

  // Schedule: the phone's layout of the calendar, the list rather than the grid, and the checkpoints.
  await tabs.getByRole('link', { name: 'Schedule' }).click()
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Calendar' }) })
  await expect(calendar).toBeVisible()
  await expect(calendar.getByRole('row').filter({ has: page.getByRole('rowheader') })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 2, name: 'Checkpoints' })).toBeVisible()

  // Back steps through the tabs, in the fragment.
  await page.goBack()
  await expect(tabs.getByRole('link', { name: 'Progression' })).toHaveAttribute('aria-current', 'page')
  // Every request the view made was in the snapshot, so no chart says one failed.
  await expect(page.getByText(/could not be loaded|does not hold/)).toHaveCount(0)
  expect(outside).toEqual([])
  expect(errors).toEqual([])
})

test("a session's detail opens in the fragment, so back closes it", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)
  await page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name: 'Schedule' }).click()
  await page.locator('button[data-session-id]').first().click()
  await expect(page.locator('dialog[open]')).toBeVisible()
  expect(new URL(page.url()).hash).toMatch(/\?tab=schedule&session=/)
  await page.goBack()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
})

test('a version the file holds no requests for is dropped from the fragment, and the page opens as it does', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}#/plan?version=9&tab=schedule`)
  await expect(page.getByRole('navigation', { name: 'Plan pages' })).toBeVisible()
  await expect.poll(() => new URL(page.url()).hash).toMatch(/^#\/plan\/[^?]+\?tab=schedule$/)
  await expect(page.getByText(/this snapshot does not hold/)).toHaveCount(0)
})

test("a done session shows its run against the plan, and reads done in the calendar, from the file", async ({
  page,
}) => {
  const outside: string[] = []
  page.on('request', (request) => {
    if (!/^(file|data):/.test(request.url())) outside.push(request.url())
  })
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)
  await page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name: 'Schedule' }).click()
  const session = page.getByRole('button', { name: /^Tuesday 25 August, Intervals: Intervals/ })
  await expect(session).toContainText('Run 9.2 km')
  await session.click()
  const actual = page.locator('dialog[open]').getByTestId('plan-vs-actual')
  await expect(actual.getByRole('heading', { name: 'How it went' })).toBeVisible()
  // The laps were embedded, so the card judges them rather than waiting or failing.
  await expect(actual.getByText(/laps do not line up with the planned steps/)).toBeVisible()
  await expect(actual.getByText(/Loading|Could not load/)).toHaveCount(0)
  expect(outside).toEqual([])
})

test('a run links to a page saying the snapshot holds the plan only', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}#/activities/abc`)
  await expect(page.getByRole('heading', { level: 1, name: 'Not in this snapshot' })).toBeVisible()
  await page.getByRole('link', { name: 'Back to the plan' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('5 km under 25:00')
})

test('the tab bar stays at the bottom of the screen, clear of the last card and under a session, and not on paper', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(`file://${file}`)
  const tabs = page.getByRole('navigation', { name: 'Plan pages' })
  await expect(tabs.getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
  const height = 740

  for (const name of ['Summary', 'Progression', 'Schedule'] as const) {
    await tabs.getByRole('link', { name }).click()
    await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    // At the bottom on arrival, and at the bottom at the tab's end.
    for (const end of [false, true]) {
      if (end) await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const bar = await tabs.boundingBox()
      expect(bar, 'the tab bar is not laid out').not.toBeNull()
      if (bar === null) return
      expect(bar.y + bar.height, `the tab bar is not at the bottom on ${name}`).toBeLessThanOrEqual(height)
      expect(bar.y + bar.height, `the tab bar is not at the bottom on ${name}`).toBeGreaterThan(height - 32)
      expect(bar.x, 'the tab bar is off the screen').toBeGreaterThanOrEqual(0)
      expect(bar.x + bar.width, 'the tab bar is off the screen').toBeLessThanOrEqual(360)
    }
    // Scrolled to its end, the tab's last card ends above the bar.
    const last = await page.evaluate((tab) => {
      const panel = document.querySelector(`[data-plan-panel="${tab}"]`)
      const cards = Array.from(panel?.children ?? []).filter((child) => child.getBoundingClientRect().height > 0)
      return cards.at(-1)?.getBoundingClientRect().bottom ?? null
    }, name.toLowerCase())
    const bar = await tabs.boundingBox()
    expect(last !== null && bar !== null && last <= bar.y, `the last card on ${name} ends under the tab bar`).toBe(true)
  }
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 360 px').toBeLessThanOrEqual(0)

  // A session's dialog is over the bar.
  await page.locator('button[data-session-id]').first().click()
  await expect(page.locator('dialog[open]')).toBeVisible()
  const bar = await tabs.boundingBox()
  if (bar === null) return
  expect(
    await page.evaluate(
      (point) => document.elementFromPoint(point.x, point.y)?.closest('dialog') !== null,
      { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 },
    ),
    'the tab bar shows through the session dialog',
  ).toBe(true)
  await page.keyboard.press('Escape')

  await page.emulateMedia({ media: 'print' })
  await expect(tabs).toBeHidden()
})


test.describe('on a desktop', () => {
  test.use({ isMobile: false, hasTouch: false })

  test('the tab bar at the bottom spans the content column the snapshot shell centres', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
    await page.goto(`file://${file}`)
    const tabs = page.getByRole('navigation', { name: 'Plan pages' })
    const strip = page.getByText(/^Snapshot written .* · runs through /)
    // Below the column's cap with the gutters, where it fills the page
    // less its scrollbar, and above it, where the shell centres it.
    for (const width of [1000, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(tabs.getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
      const bar = await tabs.boundingBox()
      const column = await strip.boundingBox()
      expect(bar !== null && column !== null, 'the tab bar or the column is not laid out').toBe(true)
      if (bar === null || column === null) return
      expect(Math.abs(bar.x - column.x), `the tab bar's left edge leaves the column at ${String(width)} px`).toBeLessThanOrEqual(1)
      expect(
        Math.abs(bar.x + bar.width - (column.x + column.width)),
        `the tab bar's right edge leaves the column at ${String(width)} px`,
      ).toBeLessThanOrEqual(1)
    }
  })
})

test("a tap reads a chart out from the file, as on the live page", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)
  // Tapped, not clicked: a click leaves a mouse resting on the tab bar,
  // which a phone does not have, and the browser moves it back over the
  // page whenever the page's layout changes.
  await page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name: 'Progression' }).tap()
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Weekly distance' }) })
  const svg = card.locator('[data-chart] svg[role="img"]')
  await svg.scrollIntoViewIfNeeded()
  const box = await svg.boundingBox()
  if (box === null) throw new Error('no chart')
  await page.touchscreen.tap(box.x + box.width * 0.3, box.y + box.height / 2)
  const readout = card.locator('[data-readout]')
  await expect(readout).toBeVisible()
  await expect(readout.locator('p').first()).toHaveText(/^W\d+ · week of \d+ \w{3}$/)
  await expect(readout).toContainText('Planned')
  const shown = await readout.boundingBox()
  expect((shown?.x ?? 0) + (shown?.width ?? 0)).toBeLessThanOrEqual(412)
  await card.getByRole('heading', { level: 2 }).tap()
  await expect(readout).toHaveCount(0)
})
