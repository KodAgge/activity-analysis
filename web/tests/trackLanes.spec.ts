import type { APIRequestContext } from '@playwright/test'
import { expect, test } from '@playwright/test'
import type { components } from '../src/api/schema'

/**
 * Giving a track run its lanes in the app: chosen and saved at phone width,
 * kept across a reload because the server stored them, said to be waiting
 * for a recompute, and removed.
 *
 * Nothing here recomputes, since the store is shared by every test: that the
 * numbers then follow is `tests/test_track_lanes_pipeline.py`'s to prove.
 */

type ActivityPage = components['schemas']['ActivityPage']

async function runOn(request: APIRequestContext, surface: string): Promise<string> {
  const page = (await (await request.get('/api/activities')).json()) as ActivityPage
  const found = page.items.find((item) => item.surface === surface)
  if (found === undefined) throw new Error(`the fixture store holds no ${surface} run`)
  return found.activity_id
}

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true })

test('lanes set on a track run are kept, wait for a recompute, and are removed', async ({ page }) => {
  const id = await runOn(page.request, 'track')
  const cleared = await page.request.delete(`/api/activities/${id}/track-lanes`)
  expect([204, 404]).toContain(cleared.status())

  await page.goto(`/activities/${id}`)
  const lanes = page.getByRole('region', { name: 'Average lane' })
  await expect(lanes.getByLabel('Rest')).toHaveValue('7.5')
  await expect(lanes.getByRole('button', { name: 'Save' })).toBeDisabled()
  await lanes.getByLabel('Reps').selectOption({ label: 'Lane 1.5' })
  await lanes.getByRole('button', { name: 'Save' }).tap()

  await expect(lanes.getByText(/^Saved, but not in this page's numbers yet/)).toBeVisible()
  await expect(lanes.getByText(/^On the track: .* The whole run: .* corrected\.$/)).toBeVisible()
  // The page's own numbers have not moved.
  await expect(page.locator('dt', { hasText: /^Distance$/ })).toBeVisible()

  await page.reload()
  await expect(lanes.getByLabel('Reps')).toHaveValue('1.5')
  await expect(lanes.getByText(/^Saved, but not in this page's numbers yet/)).toBeVisible()

  const about = lanes.getByText(/^A lap is 400 m in lane 1/)
  await expect(about).toBeHidden()
  await lanes.getByRole('button', { name: 'What the lanes change' }).tap()
  await expect(about).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  await lanes.getByRole('button', { name: 'Remove' }).tap()
  await expect(lanes.getByLabel('Reps')).toHaveValue('')
  await expect(lanes.getByText(/^Saved/)).toHaveCount(0)
  expect((await page.request.delete(`/api/activities/${id}/track-lanes`)).status()).toBe(404)
})

test('a road run has no lanes to give', async ({ page }) => {
  await page.goto(`/activities/${await runOn(page.request, 'road')}`)
  await expect(page.getByRole('region', { name: 'How it felt' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Average lane' })).toHaveCount(0)
})
