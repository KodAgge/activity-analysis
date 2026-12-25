import { expect, test, type Page } from '@playwright/test'
import { resizeSettled } from './resize'

/**
 * The Overview's "Last 16 weeks" chart in a real layout: what jsdom cannot
 * measure, that its labels neither meet nor leave the card, and that a week
 * reads out by pointer, by tap and by keyboard. The weeks are synthetic,
 * across a year change, over the fixture store's own overview.
 */
const TODAY = '2027-02-03T12:00:00'
const WEEK_COUNT = 16

/** 16 weeks to the one holding `TODAY`, starting on the last Monday of a month, one week before the next month's first. */
const WEEKS = Array.from({ length: WEEK_COUNT }, (_, i) => {
  const monday = new Date(Date.UTC(2026, 9, 19 + 7 * i))
  const distanceM = i === 5 ? 0 : 8000 + 6500 * i
  return {
    period_start: monday.toISOString().slice(0, 10),
    runs: distanceM === 0 ? 0 : 3,
    distance_m: distanceM,
    moving_time_s: distanceM * 0.36,
  }
})

async function openChart(page: Page) {
  await page.clock.setFixedTime(new Date(TODAY))
  await page.route('**/api/overview', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), weeks: WEEKS } })
  })
  await page.goto('/')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Distance per week' }) })
  const panel = card.getByRole('group', { name: 'Weekly distance' })
  await panel.scrollIntoViewIfNeeded()
  return { card, panel, readout: page.getByTestId('weekly-distance-readout') }
}

async function expectNoSidewaysScroll(page: Page, at: string) {
  const [scroll, client] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ])
  expect(scroll, `scrolls sideways ${at}`).toBeLessThanOrEqual(client ?? 0)
}

test('at phone and desktop widths no label meets another or leaves the card, and the readout stays inside it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 })
  const { card, panel, readout } = await openChart(page)
  for (const width of [320, 390, 1024, 1440]) {
    const at = `at ${String(width)}px`
    // Off the chart, so the readout of the width before is gone.
    await page.mouse.move(0, 0)
    await expect(readout).toHaveCount(0)
    await resizeSettled(page, { width, height: 900 })
    await panel.scrollIntoViewIfNeeded()
    const edge = await card.boundingBox()
    if (edge === null) throw new Error('the card has no box')

    const boxes = (kind: string) =>
      panel.locator(`[data-label="${kind}"]`).evaluateAll((nodes) =>
        nodes.map((node) => {
          const { left, right, top, bottom } = node.getBoundingClientRect()
          return { left, right, top, bottom }
        }),
      )
    const months = await boxes('month')
    const distances = await boxes('distance')
    expect(distances, at).toHaveLength(3)
    expect(months.length, at).toBeGreaterThanOrEqual(4)
    months.forEach((box, i) => {
      const next = months[i + 1]
      if (next !== undefined) expect(box.right, `month labels meet ${at}`).toBeLessThan(next.left)
    })
    for (const box of [...months, ...distances]) {
      expect(box.left, `a label leaves the card ${at}`).toBeGreaterThanOrEqual(edge.x)
      expect(box.right, `a label leaves the card ${at}`).toBeLessThanOrEqual(edge.x + edge.width)
    }
    // The latest week is the highest here, so its halo stands on the top
    // rule, beside the widest label the chart can carry.
    const halo = await panel.locator('[data-mark="halo"]').boundingBox()
    for (const box of distances) expect(box.left, `a label meets the halo ${at}`).toBeGreaterThan((halo?.x ?? 0) + (halo?.width ?? 0))

    const before = await panel.boundingBox()
    if (before === null) throw new Error('the chart has no box')
    for (const mark of [panel.locator('[data-mark="week"]').first(), panel.locator('[data-mark="latest"]')]) {
      const week = await mark.boundingBox()
      if (week === null) throw new Error('the week has no mark')
      await page.mouse.move(week.x + week.width / 2, before.y + before.height / 2)
      await expect(readout).toBeVisible()
      const box = await readout.boundingBox()
      expect(box?.x, `the readout leaves the chart ${at}`).toBeGreaterThanOrEqual(before.x - 1)
      expect((box?.x ?? 0) + (box?.width ?? 0), `the readout leaves the chart ${at}`).toBeLessThanOrEqual(before.x + before.width + 1)
      await expectNoSidewaysScroll(page, at)
    }
    expect((await panel.boundingBox())?.height, at).toBe(before.height)
  }
})

test('the keyboard reads one week at a time, the unfinished one first', async ({ page }) => {
  const { panel, readout } = await openChart(page)
  // Tab, not `focus()`: that a keyboard reaches the chart is half the test.
  await page.getByRole('heading', { name: 'Last 16 weeks' }).click()
  await page.keyboard.press('Tab')
  await expect(panel).toBeFocused()
  await expect(readout).toContainText('Week of 1 February 2027, so far')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
  await expect(readout).toContainText('Week of 28 December 2026')
  await page.keyboard.press('Home')
  await expect(readout).toContainText('Week of 19 October 2026')
  await page.keyboard.press('Tab')
  await expect(readout).toHaveCount(0)
})

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a tap reads the week under it, and a tap elsewhere puts the readout away', async ({ page }) => {
    const { panel, readout } = await openChart(page)
    // The sixth week, the one without a run.
    const mark = await panel.locator('[data-mark="week"]').nth(5).boundingBox()
    if (mark === null) throw new Error('the week has no mark')
    await page.touchscreen.tap(mark.x + mark.width / 2, mark.y - 20)
    await expect(readout).toContainText('Week of 23 November 2026')
    await expect(readout).toContainText('No runs')
    await page.getByRole('heading', { name: 'Last 16 weeks' }).tap()
    await expect(readout).toHaveCount(0)
  })
})
