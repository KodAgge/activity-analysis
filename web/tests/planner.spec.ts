import { expect, test } from '@playwright/test'
import { loadSettled } from './resize'

/**
 * The planning chat end to end: the real API server, run with
 * `serve --planner`, the real Vite proxy and the real browser, with a
 * stand-in for the Claude API that `scripts/e2e-api-server.mjs` serves on
 * a local port. The stand-in calls one read-only tool, so these tests
 * write nothing to the store the other specs read.
 */
test('the chat runs a turn: a tool step, the answer from its result, and the cost', async ({ page }) => {
  await page.goto('/plan')
  await page.getByRole('button', { name: 'Plan with Claude' }).click()
  const panel = page.getByRole('complementary', { name: 'Plan with Claude' })
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('button', { name: 'About this chat' })).toBeVisible()

  const box = panel.getByRole('textbox', { name: 'Your message' })
  await box.fill('How fresh is my data?')
  await box.press('Enter')

  await expect(panel.getByText('How fresh is my data?')).toBeVisible()
  await expect(panel.getByText('read /freshness')).toBeVisible()
  await expect(panel.getByText('Your newest run is from 2026-08-28.')).toBeVisible()
  await expect(panel.getByText(/^This session: about \$0\.\d\d$/)).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled()
  await expect(box).toBeEnabled()

  // The chip opens to what the tool answered.
  await panel.getByText('read /freshness').click()
  await expect(panel.getByText(/"newest_run_local_date": ?"2026-08-28"/)).toBeVisible()

  // A reload keeps the conversation: the server holds it, the tab its id.
  await page.reload()
  await page.getByRole('button', { name: 'Plan with Claude' }).click()
  await expect(panel.getByText('Your newest run is from 2026-08-28.')).toBeVisible()
  await expect(panel.getByText('How fresh is my data?')).toBeVisible()
})

test('on a phone the chat is a bottom sheet over the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plan')
  await page.getByRole('button', { name: 'Plan with Claude' }).click()
  const panel = page.getByRole('complementary', { name: 'Plan with Claude' })
  const box = await panel.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.width).toBe(390)
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(844)
  expect(box?.y).toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('on a desktop the chat stands beside the plan, which moves over for it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/plan')
  const title = page.getByRole('heading', { level: 1 })
  await expect(title).toBeVisible()
  const main = page.locator('main')
  const padding = () => main.evaluate((element) => getComputedStyle(element).paddingRight)
  const unpadded = await padding()
  await page.getByRole('button', { name: 'Plan with Claude' }).click()
  const panel = await page.getByRole('complementary', { name: 'Plan with Claude' }).boundingBox()
  const heading = await title.boundingBox()
  expect(panel?.x).toBeGreaterThan((heading?.x ?? 0) + (heading?.width ?? 0))
  expect(panel?.height).toBe(900)
  expect(await padding()).not.toBe(unpadded)

  // Another view does not draw the chat, so it keeps the whole width.
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Trends' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Trends' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Plan with Claude' })).toHaveCount(0)
  expect(await padding()).toBe(unpadded)
})

/**
 * Accept writes the store, so the request is answered here rather than by
 * the server, whose pending ten kilometre goal `plan.spec.ts` reads; the
 * Python suite covers what the route itself writes.
 */
test('a proposal is accepted by its button, which refetches the plan', async ({ page }) => {
  const accepted: unknown[] = []
  await page.route('**/api/plans/e2e-ten-k/accept', async (route) => {
    accepted.push(route.request().postDataJSON())
    await route.fulfill({ json: { goal_id: 'e2e-ten-k', number: 1, status: 'accepted', snapshot: null } })
  })
  await page.goto('/plan/e2e-ten-k')
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Proposed: version 1' }) })
  await expect(card.getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await expect(card).not.toContainText('uv run activity-analysis plan accept')

  const refetched = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/plans')
  await card.getByRole('button', { name: 'Accept', exact: true }).click()
  await refetched
  // The button names the version it was on, so a newer proposal is never accepted unseen.
  expect(accepted).toEqual([{ version: 1 }])
})

/**
 * The page is tabs with a bar pinned to the top of the screen (`PlanTabs`);
 * the chat's button and a pending proposal stand over them.
 */
test('on a phone every tab opens with the chat button and the proposal in reach', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/plan/e2e-ten-k')
  const tabs = page.getByRole('navigation', { name: 'Plan pages' })
  const chat = page.getByRole('button', { name: 'Plan with Claude' })
  const accept = page.getByRole('button', { name: 'Accept', exact: true })
  await expect(accept).toBeInViewport()
  for (const name of ['Schedule', 'All plans', 'Progression', 'Summary']) {
    // From the end of one tab, over the bar pinned there, to the top of the next.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await tabs.getByRole('link', { name }).click()
    await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await expect(chat).toBeInViewport({ ratio: 1 })
    await expect(accept).toBeInViewport({ ratio: 1 })
  }

  // The sheet covers the pinned bar, so no tab is tapped through it.
  await chat.click()
  const sheet = page.getByRole('complementary', { name: 'Plan with Claude' })
  await expect(sheet).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  const bar = await tabs.boundingBox()
  const middle = (bar?.y ?? Number.NaN) + (bar?.height ?? Number.NaN) / 2
  expect(middle).toBeGreaterThan((await sheet.boundingBox())?.y ?? Number.NaN)
  const covered = await page.evaluate((y) => document.elementFromPoint(180, y)?.closest('aside') !== null, middle)
  expect(covered).toBe(true)
})

test('on a desktop the chat keeps its reply across tabs, clear of the tab bar, and leaves the page where it is', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await page.goto('/plan')
  await page.getByRole('button', { name: 'Plan with Claude' }).click()
  const panel = page.getByRole('complementary', { name: 'Plan with Claude' })
  const box = panel.getByRole('textbox', { name: 'Your message' })
  await box.fill('How fresh is my data?')

  const tabs = page.getByRole('navigation', { name: 'Plan pages' })
  await tabs.getByRole('link', { name: 'Schedule' }).click()
  await expect(page).toHaveURL(/tab=schedule/)
  await expect(box).toHaveValue('How fresh is my data?')
  const bar = await tabs.boundingBox()
  expect((bar?.x ?? 0) + (bar?.width ?? 0)).toBeLessThanOrEqual((await panel.boundingBox())?.x ?? 0)

  // The chat follows its own newest line; the tab beside it stays put.
  await loadSettled(page)
  await page.evaluate(() => window.scrollTo(0, 300))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(300)
  await box.press('Enter')
  await expect(panel.getByText('Your newest run is from 2026-08-28.')).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(300)
})

/**
 * Docked, the chat leaves a small desktop a phone's width for the plan, so
 * the cards take their phone layouts there, and the desktop ones again
 * where the window holds both.
 */
test('beside the chat the plan is laid out for the room it has', async ({ page }) => {
  await page.route('**/api/plans/e2e-ten-k', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { versions: { plan: { changes: unknown[] } }[] }
    const version = body.versions[0]
    if (version === undefined) throw new Error('the ten kilometre goal has no version')
    version.plan.changes = [
      { title: 'Week 2 cut from 32 to 26 km', reason: 'The easy run was missed.', goal_change: false, session_ids: [] },
    ]
    await route.fulfill({ json: body })
  })
  await page.setViewportSize({ width: 960, height: 900 })
  await page.goto('/plan/e2e-ten-k?tab=schedule')
  const chat = page.getByRole('button', { name: 'Plan with Claude' })
  const reason = page.getByText('The easy run was missed.')
  const accept = page.getByRole('button', { name: 'Accept', exact: true })
  const sideBySide = async () => {
    const [text, button] = await Promise.all([reason.boundingBox(), accept.boundingBox()])
    return (text?.x ?? Number.NaN) + (text?.width ?? Number.NaN) <= (button?.x ?? Number.NaN)
  }
  // The narrowest desktop, without the chat, has the desktop layouts.
  await expect.poll(sideBySide).toBe(true)

  await chat.click()
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(sideBySide).toBe(false)
    const [text, button] = await Promise.all([reason.boundingBox(), accept.boundingBox()])
    expect(text?.y).toBeGreaterThan((button?.y ?? Number.NaN) + (button?.height ?? Number.NaN))
    const panel = await page.getByRole('complementary', { name: 'Plan with Claude' }).boundingBox()
    const card = page.locator('section', { has: page.getByRole('heading', { name: 'Proposed: version 1' }) })
    const box = await card.boundingBox()
    expect((box?.x ?? Number.NaN) + (box?.width ?? Number.NaN)).toBeLessThanOrEqual(panel?.x ?? Number.NaN)
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(sideBySide).toBe(true)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(sideBySide).toBe(false)
  await chat.click()
  await expect.poll(sideBySide).toBe(true)
})
