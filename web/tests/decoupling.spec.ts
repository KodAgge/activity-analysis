import { expect, test } from '@playwright/test'

/**
 * The aerobic decoupling section against the fixture store; see
 * docs/reference/frontend.md. The reference run is
 * the 2026-08-28 fixture.
 */
const REFERENCE_RUN = '854fd775d479ca9f'

test('the reference run shows its decoupling, both halves and the 5% reading', async ({ page }) => {
  await page.goto(`/activities/${REFERENCE_RUN}`)
  const section = page.getByRole('region', { name: 'Aerobic decoupling' })
  await expect(section.getByText('+2.8%')).toBeVisible()
  await expect(section.getByText('Below the 5% durability line')).toBeVisible()
  await expect(section.getByRole('row', { name: /Pace/ })).toContainText('6:42/km')
  await expect(section.getByRole('row', { name: /Pace/ })).toContainText('6:41/km')
  await expect(section.getByRole('row', { name: /Heart rate/ })).toContainText('159 bpm')
  await expect(section.getByRole('row', { name: /Heart rate/ })).toContainText('163 bpm')
  await section.getByRole('button', { name: 'What this measures' }).hover()
  await expect(section.getByText(/^After the first 10:00,/)).toBeVisible()
})

test('the trend link lands on the decoupling chart, not the top of the Trends page', async ({ page }) => {
  await page.goto(`/activities/${REFERENCE_RUN}`)
  await page.getByRole('link', { name: 'Decoupling trend' }).click()
  await expect(page).toHaveURL(/\/trends#decoupling$/)
  await expect(page.locator('#decoupling')).toBeInViewport()
})
