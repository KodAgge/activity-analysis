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

  // Summary: the goal line and its four cards.
  for (const card of ['Next session', 'This week', 'Am I on track?', 'The plan']) {
    await expect(page.getByRole('heading', { level: 2, name: card })).toBeVisible()
  }
  // The next session's description is folded here as on the live page, and opens from the file.
  const fold = page.locator('details').filter({ has: page.getByText('Read the description', { exact: true }) })
  await expect(fold).not.toHaveAttribute('open', '')
  await fold.locator('summary').click()
  await expect(fold.locator('summary + div')).toBeVisible()
  // An explanation opens by a tap on its mark, and closes on a tap elsewhere.
  const estimate = page.getByText(/^If raced on /)
  await page.getByRole('button', { name: "About Claude's estimate" }).tap()
  await expect(estimate).toBeVisible()
  await page.touchscreen.tap(4, 4)
  await expect(estimate).toBeHidden()
  await expect(page.locator('header', { has: page.getByRole('heading', { level: 1 }) })).toContainText('22 days to go')
  await expect(page.getByText('2 of 3 sessions')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save or print' })).toBeVisible()
  // Progression: the charts, and the aerobic fitness card with its chart, from the embedded /api/trends.
  await tabs.getByRole('link', { name: 'Progression' }).click()
  expect(new URL(page.url()).hash).toMatch(/\?tab=progression$/)
  for (const chart of ['Am I getting faster?', 'Am I fresh enough?']) {
    await expect(page.getByRole('heading', { level: 2, name: chart })).toBeVisible()
  }
  // The work done has its switches as on the live page, their choice in the fragment.
  const training = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Am I doing the work?' }) })
  await training.getByText('Load', { exact: true }).click()
  await training.getByText('Added up', { exact: true }).click()
  await expect(training.locator('[data-view]').filter({ visible: true })).toHaveCount(1)
  await expect(training.locator('[data-view="load-added"]')).toBeVisible()
  expect(new URL(page.url()).hash).toMatch(/\?tab=progression&training=load&view=added$/)
  const aerobic = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Is the base growing?' }) })
  await expect(aerobic.getByText(/^Heart rate at /)).toBeVisible()
  await expect(aerobic.getByText('Long-run decoupling')).toBeVisible()
  await expect(aerobic.getByRole('img', { name: /^Aerobic fitness from .*Garmin VO2max expected/ })).toBeVisible()

  // Schedule: the calendar folded as in the app, a tap opening a week, and the key sessions.
  await tabs.getByRole('link', { name: 'Schedule' }).click()
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Calendar' }) })
  await expect(calendar).toBeVisible()
  const shown = calendar.locator('[data-session-id]').filter({ visible: true })
  await expect(shown).toHaveCount(6)
  await calendar.getByRole('button', { name: /^Week 1 / }).tap()
  await expect(shown).toHaveCount(8)
  await page.emulateMedia({ media: 'print' })
  await expect(shown).toHaveCount(11)
  await page.emulateMedia({ media: null })
  await expect(page.getByRole('heading', { level: 2, name: 'Key sessions' })).toBeVisible()

  // Back steps through the tabs, in the fragment.
  await page.goBack()
  await expect(tabs.getByRole('link', { name: 'Progression' })).toHaveAttribute('aria-current', 'page')
  // Every request the view made was in the snapshot, so no chart says one failed.
  await expect(page.getByText(/could not be loaded|does not hold/)).toHaveCount(0)
  expect(outside).toEqual([])
  expect(errors).toEqual([])
})

test("the snapshot starts in the device's theme, changes it from its top line, and prints light", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`file://${file}`)
  const button = page.getByRole('button', { name: 'Theme' })
  await button.waitFor()
  const dark = await ground()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(ground).not.toBe(dark)
  const light = await ground()

  const group = page.getByRole('group', { name: 'Theme' })
  await expect(group).toHaveCount(0)
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    // On the line about the file, which is no taller for it.
    const heights = await page.evaluate(() => {
      const main = document.querySelector('main')
      const theme = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Theme')?.parentElement
      if (!(theme instanceof HTMLElement) || main === null) throw new Error('no theme button')
      const top = () => main.querySelector('h1')?.getBoundingClientRect().top
      const shown = top()
      theme.style.display = 'none'
      const without = top()
      theme.style.display = ''
      return [shown, without]
    })
    expect(heights[0], `the plan's top at ${String(width)} px`).toBe(heights[1])
    await button.tap()
    await expect(group.getByRole('radio', { name: 'System' })).toBeChecked()
    for (const label of ['System', 'Light', 'Dark']) {
      await expect(group.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 })
    }
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
    // A tap elsewhere closes it; the title is partly under the panel here.
    await page.getByRole('heading', { level: 2, name: 'Next session' }).tap()
    await expect(group).toHaveCount(0)
  }

  await button.tap()
  await group.getByText('Dark', { exact: true }).tap()
  await expect.poll(ground).toBe(dark)
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()

  // Paper is white in both themes, so the ink is what shows which printed.
  const ink = () => page.evaluate(() => getComputedStyle(document.body).color)
  await page.emulateMedia({ media: 'print' })
  await expect(button).toBeHidden()
  const inkFromDark = await ink()
  await page.emulateMedia({ media: null })
  await button.tap()
  await group.getByText('Light', { exact: true }).tap()
  await expect.poll(ground).toBe(light)
  expect(inkFromDark).toBe(await ink())
  expect(errors).toEqual([])
})

test('the snapshot keeps a theme while it is open where the phone refuses it storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get: () => {
        throw new DOMException('denied', 'SecurityError')
      },
    })
  })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`file://${file}`)
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme)
  await page.getByRole('button', { name: 'Theme' }).tap()
  await page.getByRole('group', { name: 'Theme' }).getByText('Dark', { exact: true }).tap()
  await expect.poll(theme).toBe('dark')
  await page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name: 'Schedule' }).tap()
  await expect(page.getByRole('heading', { level: 2, name: 'Calendar' })).toBeVisible()
  expect(await theme()).toBe('dark')
  expect(errors).toEqual([])
})

test('the page on how the plan is made opens from the file, with its rules, and leads back', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)
  await page.getByRole('link', { name: 'How your plan is made' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'How your plan is made' })).toBeVisible()
  // One distance at a time on a phone.
  await page.getByText('Half', { exact: true }).tap()
  await expect(page.getByRole('radio', { name: 'Half', exact: true })).toBeChecked()
  const sources = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Sources' }) })
  const study = sources.getByRole('link', { name: 'Frandsen et al. 2025' })
  await page.setViewportSize({ width: 390, height: 844 })
  await sources.locator('summary').first().click()
  await expect(study).toBeHidden()
  const subjects = sources.locator('details')
  for (const [i, subject] of (await subjects.all()).entries()) {
    const summary = subject.locator('summary')
    if (i === 0) await summary.tap()
    else await summary.press(i % 2 === 0 ? 'Enter' : 'Space')
    await expect(subject).toHaveAttribute('open', '')
  }
  await expect(study).toBeVisible()
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways').toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('5 km under 25:00')
})

test("a session's detail opens in the fragment, so back closes it", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)
  // From This week, over Summary, a done session with its run from the file.
  await page.getByRole('button', { name: /^Tuesday 25 August Intervals / }).tap()
  await expect(page.locator('dialog[open]').getByTestId('plan-vs-actual')).toBeVisible()
  expect(new URL(page.url()).hash).toMatch(/^#\/plan\/[^?]+\?session=2026-08-25-intervals$/)
  await page.goBack()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name: 'Schedule' }).click()
  await page.locator('button[data-session-id]').filter({ visible: true }).first().click()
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
  await page.locator('button[data-session-id]').filter({ visible: true }).first().click()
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
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Am I doing the work?' }) })
  const svg = card.locator('[data-view="distance-week"] svg[role="img"]')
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
