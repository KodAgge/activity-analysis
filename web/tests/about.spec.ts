import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { loadSettled } from './resize'

/**
 * The information mark's pop-up where only a browser can show it: its place
 * in the window and over everything else, and a hover, a tap and Escape as
 * the browser sends them. `docs/reference/frontend.md`, "The shared
 * primitives", has the rules; `About.test.tsx` and `Tag.test.tsx` cover the
 * states and `popupMath.dom.test.ts` the arithmetic.
 */

/** The pop-up of the mark, whole inside the window with nothing drawn over it. */
async function expectInWindow(page: Page, mark: Locator): Promise<Locator> {
  const popup = page.locator(`[id="${(await mark.getAttribute('aria-controls')) ?? ''}"]`)
  await expect(popup).toBeVisible()
  const faults = await popup.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect()
    const found: string[] = []
    if (left < 0 || top < 0 || right > document.documentElement.clientWidth || bottom > window.innerHeight)
      found.push(`outside the window: ${String([left, top, right, bottom])}`)
    if (el.scrollWidth > el.clientWidth) found.push('wider than its box')
    for (const [x, y] of [[left + 4, top + 4], [right - 4, bottom - 4]] as const)
      if (!el.contains(document.elementFromPoint(x, y))) found.push(`covered at ${String([x, y])}`)
    return found
  })
  expect(faults).toEqual([])
  return popup
}

const pageSize = (page: Page) =>
  page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth])

for (const width of [320, 390]) {
  test.describe(`on a ${String(width)} px phone`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true })

    test('a tap opens an explanation in the window, moves nothing, and a tap outside closes it', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
      await page.goto('/plan?tab=progression')
      const marks = page.locator('[data-plan-panel="progression"] button[aria-controls][aria-label]:visible')
      await expect(page.getByRole('img', { name: /^Aerobic fitness from / })).toBeVisible()
      await loadSettled(page)
      const before = await pageSize(page)
      // At the page's top, where it opens under the mark, and at its foot, over the tab bar's edge.
      for (const mark of [marks.first(), marks.last()]) {
        await mark.tap()
        const popup = await expectInWindow(page, mark)
        expect(await pageSize(page)).toEqual(before)
        await page.touchscreen.tap(width - 2, 2)
        await expect(popup).toBeHidden()
      }
    })
  })
}

test('the pointer can move onto a pop-up and reach a link in it, and Escape in a dialog closes the pop-up alone', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/plan?tab=progression')
  const card = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Am I getting faster?' }) })
  await loadSettled(page)
  const explains = card.getByRole('button', { name: 'What this measures' })
  await explains.hover()
  const link = (await expectInWindow(page, explains)).getByRole('link').first()
  await link.hover()
  // Past the time a pop-up outlives the pointer.
  await page.waitForTimeout(400)
  await expect(link).toBeVisible()

  await page.goto('/plan?session=2026-08-25-intervals')
  const dialog = page.getByRole('dialog', { name: 'Intervals' })
  const mark = dialog.getByRole('button', { name: 'What the numbers mean' }).first()
  await mark.hover()
  const popup = await expectInWindow(page, mark)
  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
