import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { resizeSettled } from './resize'

/**
 * A track run in the browser: its badge in the feed and on its own page,
 * and the comparison of surfaces on `/distributions`.
 *
 * One of the five committed fixtures is a real track session, so the store
 * the suite builds holds exactly one track run and four road runs. At phone
 * widths, where the badge's explanation has to open by a tap and fit.
 */

interface Item {
  activity_id: string
  surface: string | null
}

async function theTrackRun(page: Page): Promise<string> {
  const body = (await (await page.request.get('/api/activities')).json()) as { items: Item[] }
  const track = body.items.filter((item) => item.surface === 'track')
  expect(track, 'the fixture store holds one track run').toHaveLength(1)
  return track[0]?.activity_id ?? ''
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true })

  test('the feed marks the one track run', async ({ page }) => {
    const id = await theTrackRun(page)
    await page.goto('/activities')
    const cards = page.getByRole('list', { name: 'Activities' }).getByRole('listitem')
    await expect(cards.first()).toBeVisible()
    const marked = cards.filter({ has: page.getByText('Track', { exact: true }) })
    await expect(marked).toHaveCount(1)
    await expect(marked.getByRole('link')).toHaveAttribute('href', new RegExp(`/activities/${id}`))
  })

  test('comparing surfaces draws one chart per surface that has runs', async ({ page }) => {
    await page.goto('/distributions?variable=distance')
    await page.getByLabel('Compare').selectOption({ label: 'Road, track and treadmill' })
    await expect(page.getByRole('listbox')).toHaveCount(2)
    await expect(page.getByRole('listbox', { name: 'Distance, Road' })).toBeVisible()
    await expect(page.getByRole('listbox', { name: 'Distance, Track' })).toBeVisible()
    await expect(page.getByText('Treadmill: no runs')).toBeVisible()

    const about = page.getByText(/^A track run is one/)
    await expect(about).toBeHidden()
    await page.getByRole('button', { name: 'How the surfaces are told apart' }).tap()
    await expect(about).toBeVisible()
    for (const width of [360, 412]) {
      await resizeSettled(page, { width, height: 800 })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `at ${String(width)}px`).toBeLessThanOrEqual(0)
    }
  })
})

for (const width of [360, 412]) {
  test.describe(`at ${String(width)}px`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true })

    test('a tap on the badge explains it, inside the screen, and a tap elsewhere closes it', async ({ page }) => {
      await page.goto(`/activities/${await theTrackRun(page)}`)
      const badge = page.getByRole('button', { name: 'Track', exact: true })
      await badge.waitFor()
      await page.waitForLoadState('networkidle')
      const reason = page.getByRole('tooltip', { includeHidden: true }).filter({ hasText: 'follows a 400 m track' })
      await expect(reason).toBeHidden()

      await badge.tap()
      await expect(reason).toBeVisible()
      const open = await reason.boundingBox()
      if (open === null) throw new Error('the explanation has no box')
      expect(open.x).toBeGreaterThanOrEqual(0)
      expect(open.x + open.width).toBeLessThanOrEqual(width)

      await page.getByRole('heading', { level: 1 }).tap()
      await expect(reason).toBeHidden()
    })
  })
}
