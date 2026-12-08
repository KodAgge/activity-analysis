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
  await expect(page.getByRole('heading', { level: 2, name: 'Next session' })).toBeVisible()
  for (const chart of ['Weekly distance', 'Weekly load', 'Fitness and fatigue', 'Trajectory']) {
    await expect(page.getByRole('heading', { level: 2, name: chart })).toBeVisible()
  }
  // Every request the view made was in the snapshot, so no chart says one failed.
  await expect(page.getByText(/could not be loaded|does not hold/)).toHaveCount(0)
  // The phone's layout: the calendar is the list, not the grid.
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Calendar' }) })
  await expect(calendar.getByRole('row').filter({ has: page.getByRole('rowheader') })).toHaveCount(0)
  // The phone's glance card at the top, the plan card's counts, the
  // checkpoints, and the accumulated card's switch, which is the page's own
  // state and works from the file.
  const glance = page.getByRole('region', { name: 'Progress at a glance' })
  await expect(glance.getByText('Sessions done')).toBeVisible()
  await expect(glance.getByText('Run so far')).toBeVisible()
  await expect(glance.getByText('Race day')).toBeVisible()
  const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) })
  await expect(header.getByText('Sessions done')).toBeVisible()
  // The aerobic fitness card, from the embedded /api/trends.
  const aerobic = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Aerobic fitness' }) })
  await expect(aerobic.getByText('Now', { exact: true })).toBeVisible()
  await expect(aerobic.getByText('Long-run decoupling')).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Checkpoints' })).toBeVisible()
  const accumulated = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Accumulated' }) })
  await accumulated.getByText('Load', { exact: true }).click()
  await expect(accumulated.getByTestId('accumulated-load')).toBeVisible()
  await expect(accumulated.getByTestId('accumulated-distance')).toBeHidden()
  expect(outside).toEqual([])
  expect(errors).toEqual([])
})

test("a session's detail opens in the fragment, so back closes it", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto(`file://${file}`)
  await page.locator('button[data-session-id]').first().click()
  await expect(page.locator('dialog[open]')).toBeVisible()
  expect(new URL(page.url()).hash).toMatch(/\?session=/)
  await page.goBack()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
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
