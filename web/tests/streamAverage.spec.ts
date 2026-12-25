import { expect, test, type Page } from '@playwright/test'

/**
 * Each stream panel's line is the mean of its own trace, and the page
 * says why that differs from the header's Pace; see
 * docs/reference/frontend.md. The reference run is
 * the 2026-08-28 fixture: its header reads
 * 6:33/km over 7.46 km and its speed trace averages 6:40/km, 7.33 km over
 * the same moving time.
 */
const REFERENCE_RUN = '854fd775d479ca9f'

const paceSection = (page: Page) => page.getByRole('region', { name: 'Pace', exact: true })

test("the pace legend reads the trace's mean and its mark names both distances", async ({ page }) => {
  await page.goto(`/activities/${REFERENCE_RUN}`)
  const section = paceSection(page)
  await section.locator('canvas').waitFor()
  await expect(section.getByText(/^average/)).toContainText('6:40/km')
  await section.getByRole('button', { name: 'About Pace' }).hover()
  await expect(
    section.getByText("The dashed pace is the watch's own speed over 7.33 km; 6:33/km uses the run's 7.46 km."),
  ).toBeVisible()
})
