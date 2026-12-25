import { expect, test } from '@playwright/test'
import { resizeSettled } from './resize'

/**
 * A run whose watch read the start wrong. None of the fixture runs has one, so
 * the reference run's own answers are served with its first 12 minutes wrong;
 * `tests/test_hr_misreading_pipeline.py` covers how the API comes to say so.
 */
const RUN = '854fd775d479ca9f'
const END_S = 720

test('a wrong start is explained, shaded and keyed at phone and desktop widths', async ({ page }) => {
  await page.route(`**/api/activities/${RUN}`, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.derived.hr_misreading = {
      end_t_s: END_S,
      step_t_s: END_S - 9,
      rise_s: 10,
      hr_before_bpm: 125,
      hr_after_bpm: 158,
      speed_before_mps: 2.5,
      speed_after_mps: 2.51,
      cadence_before_spm: 165,
      cadence_after_spm: 166,
      trimp: 100,
      trimp_estimated: 24,
    }
    await route.fulfill({ response, json: body })
  })
  await page.route(`**/api/activities/${RUN}/streams`, async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { t_s: number[]; hr_bpm: (number | null)[] }
    body.hr_bpm = body.hr_bpm.map((hr, i) => ((body.t_s[i] ?? 0) < END_S ? null : hr))
    await route.fulfill({ response, json: body })
  })
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(`/activities/${RUN}`)

  const note = page.getByTestId('hr-misreading')
  for (const width of [390, 1440]) {
    await resizeSettled(page, { width, height: 900 })
    await expect(note).toContainText('The watch read heart rate too low for the first 12:00')
    await expect(note).toContainText('it rose 33 bpm in 10 seconds, from 125 to 158, while pace and cadence stayed the same')
    await expect(note).toContainText("24% of this run's load")
    await expect(page.getByText('read too low, left out')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Time in zone' })).toContainText('Without the first 12:00')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }
})
