import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import type { components } from '../src/api/schema'

type ActivityPage = components['schemas']['ActivityPage']

/** The fixture intervals run of 25 August, the day of the e2e plan's intervals session. */
const RUN_DAY = '2026-08-25'

/**
 * The reference run of 28 August, which no test sets an effort on: the phone
 * test runs beside the one that sets the intervals run's.
 */
const RUN_WITHOUT_EFFORT = '854fd775d479ca9f'

/** The intervals run's id, read from the store rather than pinned, as the other specs read theirs. */
async function intervalsRun(request: APIRequestContext): Promise<string> {
  const response = await request.get(`/api/activities?from=${RUN_DAY}&to=2026-08-26`)
  expect(response.ok()).toBe(true)
  const page = (await response.json()) as ActivityPage
  expect(page.items).toHaveLength(1)
  return page.items[0]!.activity_id
}

/** The run's logged effort as the server stores it, or null. */
async function storedEffort(request: APIRequestContext, id: string) {
  const response = await request.get('/api/efforts')
  expect(response.ok()).toBe(true)
  const { items } = (await response.json()) as components['schemas']['EffortsOut']
  return items.find((e) => e.activity_id === id) ?? null
}

/** The run's page, reached by clicking its card in the feed, as `smoke.spec.ts` asks of every detail concern. */
async function openRunByClicking(page: Page, id: string): Promise<void> {
  await page.goto(`/activities?sport=all&from=${RUN_DAY}&to=2026-08-26`)
  await page.locator(`a[href="/activities/${id}"]`).click()
  await page.waitForURL(`**/activities/${id}`)
}

/**
 * Setting how a run felt in the app, end to end: tapped in a done session's
 * dialog on the Plan view's Schedule tab, shown on the run's own page, its
 * note saved there, kept across a reload because the server stored it, and
 * removed. The e2e store is shared by every test and outlives a run outside
 * CI, so the run's effort is cleared first.
 */
test('an effort set in the plan shows on the run, keeps its note across a reload and is removed', async ({
  page,
}) => {
  const id = await intervalsRun(page.request)
  const cleared = await page.request.delete(`/api/activities/${id}/effort`)
  expect([204, 404]).toContain(cleared.status())

  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=schedule')
  await page.getByRole('button', { name: /^Tuesday 25 August, Intervals: Intervals/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Intervals' })
  await expect(dialog.getByRole('heading', { name: 'How it felt' })).toBeVisible()
  const felt = dialog.getByRole('group', { name: 'How hard the run felt' })
  await felt.getByRole('button', { name: '7', exact: true }).click()
  await expect(felt.getByRole('button', { name: '7', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByRole('status')).toHaveText('Saved')
  expect((await storedEffort(page.request, id))?.rpe).toBe(7)

  // Escape closes the dialog by going back in history; navigating before
  // that lands aborts the navigation, so wait for the session to leave the URL.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/session=/)
  await openRunByClicking(page, id)
  const region = page.getByRole('region', { name: 'How it felt' })
  const values = region.getByRole('group', { name: 'How hard the run felt, 1 to 10' })
  await expect(region.getByText('7 of 10, hard')).toBeVisible()
  await region.getByRole('button', { name: 'Change' }).click()
  await expect(values.getByRole('button', { pressed: true })).toHaveText('7')

  await region.getByRole('textbox').fill('Legs heavy after the gym')
  await region.getByRole('button', { name: 'Done' }).click()
  await expect(region.getByRole('textbox')).toBeHidden()
  await expect(region.getByText('Legs heavy after the gym')).toBeVisible()
  await page.reload()
  await expect(region.getByText('Legs heavy after the gym')).toBeVisible()
  await region.getByRole('button', { name: 'Change' }).click()
  await expect(region.getByRole('textbox')).toHaveValue('Legs heavy after the gym')

  await region.getByRole('button', { name: 'Remove' }).click()
  await expect(region.getByRole('status')).toHaveText('Removed')
  await page.reload()
  await expect(values.getByRole('button')).toHaveCount(10)
  await expect(values.getByRole('button', { pressed: true })).toHaveCount(0)
  expect(await storedEffort(page.request, id)).toBeNull()
})

/**
 * On a phone the ten values sit in two rows of five, each wide and tall
 * enough for a thumb, and nothing on the page scrolls sideways.
 */
test('on a phone the effort control fits the screen with thumb-sized values', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto(`/activities/${RUN_WITHOUT_EFFORT}`)
  const values = page
    .getByRole('region', { name: 'How it felt' })
    .getByRole('group', { name: 'How hard the run felt, 1 to 10' })
  await expect(values.getByRole('button')).toHaveCount(10)

  const boxes = await values.getByRole('button').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { top: Math.round(r.top), left: r.left, right: r.right, width: r.width, height: r.height }
    }),
  )
  expect(new Set(boxes.map((b) => b.top)).size).toBe(2)
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(360)
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBe(0)
})
