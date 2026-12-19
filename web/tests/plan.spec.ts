import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { components } from '../src/api/schema'

type ActivitySummary = components['schemas']['ActivitySummary']

/**
 * Clicks one of the header's PDF buttons with the print dialog stubbed
 * out, then lays the page out for paper. `afterprint` never fires under the
 * stub, so the mode the button set holds while the test reads the page.
 * The plan's two PDFs are in the `Print or save as PDF` group, the next
 * week's in the group named after it.
 */
async function printFromButton(
  page: Page,
  button: 'As shown' | 'With every session' | 'PDF',
  group = 'Print or save as PDF',
): Promise<void> {
  await page.evaluate(() => {
    window.print = () => undefined
  })
  await page.getByRole('group', { name: group }).getByRole('button', { name: button, exact: true }).click()
  await page.emulateMedia({ media: 'print' })
}

// The All plans tab asks for every goal's versions, so a test that rewrites
// them can end with one in flight; ending it then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

/** Opens one of the plan page's tabs from its tab bar, as a reader does. */
async function openTab(page: Page, name: 'Summary' | 'Progression' | 'Schedule' | 'All plans'): Promise<void> {
  await page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name }).click()
  await expect(page.getByRole('navigation', { name: 'Plan pages' }).getByRole('link', { name })).toHaveAttribute(
    'aria-current',
    'page',
  )
}

/**
 * `/plan` opens the plan being trained to. The e2e store holds the five
 * kilometre goal, accepted, and a ten kilometre goal proposed after it and
 * awaiting a decision, both seeded by `scripts/e2e-api-server.mjs`; the
 * proposal is one link away, on the All plans tab.
 */
test("/plan opens the active goal while another goal's proposal waits", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('5 km under 25:00')

  await openTab(page, 'All plans')
  await expect(page).toHaveURL(/\/plan\?tab=plans$/)
  const card = page.locator('section', { has: page.getByRole('heading', { level: 2, name: '10 km under 55:00' }) })
  const proposal = card.getByRole('link', { name: /^Version 1/ })
  await expect(proposal).toContainText('Proposed')
  await proposal.click()
  await expect(page).toHaveURL(/\/plan\/e2e-ten-k\?version=1$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('10 km under 55:00')
})

/**
 * The plan view as it prints. The e2e store holds one accepted plan, seeded
 * by `scripts/e2e-api-server.mjs` from `tests/fixtures/plan-draft.json`, which
 * `/plan` opens; the browser's clock is fixed so the page does not drift with
 * the calendar.
 */
test('the plan prints without navigation and with the whole calendar', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.setViewportSize({ width: 794, height: 1123 })
  await page.emulateMedia({ media: 'print' })

  await expect(page.getByRole('navigation')).toBeHidden()
  await expect(page.getByRole('group', { name: 'Print or save as PDF' })).toBeHidden()
  // The grid, never the phone list, with all five weeks.
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Calendar' }) })
  const rows = calendar.getByRole('row').filter({ has: page.getByRole('rowheader') })
  await expect(rows).toHaveCount(5)
  for (let i = 0; i < 5; i++) await expect(rows.nth(i)).toBeVisible()

  // The charts redraw at print width, so their drawing is 1:1 with the page
  // rather than shrunk from the screen's width.
  const widths = await page.locator('svg[viewBox]').evaluateAll((els) =>
    els.map((el) => Number(el.getAttribute('viewBox')?.split(' ')[2])).filter((w) => w > 100),
  )
  expect(widths.length).toBeGreaterThan(1)
  for (const w of widths) expect(w).toBeLessThanOrEqual(700)

  const pdf = await page.pdf({ format: 'A4' })
  expect(pdf.length).toBeGreaterThan(10_000)
})

test('the plan has a button on screen for each of its two PDFs', async ({ page }) => {
  await page.goto('/plan')
  const pdf = page.getByRole('group', { name: 'Print or save as PDF' })
  await expect(pdf.getByRole('button')).toHaveText(['As shown', 'With every session'])
})

test('the short PDF prints the page as shown, without the session details', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const goal = await page.getByRole('heading', { level: 1 }).textContent()
  await printFromButton(page, 'As shown')

  expect(await page.title()).toBe(`Plan, ${goal ?? ''}`)
  const appendix = page.getByRole('heading', { level: 2, name: 'Session details' })
  await expect(appendix).toBeHidden()
  await expect(page.getByRole('heading', { level: 2, name: 'Next session' })).toBeVisible()
  // The assessment's reasoning stays closed, as on screen.
  await expect(page.getByText('A synthetic estimate for the end-to-end store.')).toBeHidden()

  // The page is put back once the dialog closes, and a print from the
  // browser's own menu, which sets no mode, is the short one too.
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  expect(await page.title()).toBe('activity-analysis')
  await expect(appendix).toBeHidden()
})

test('the week PDF prints the header and the next week only', async ({ page }) => {
  // A Saturday: the next week is the one starting on Monday 31 August.
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const goal = await page.getByRole('heading', { level: 1 }).textContent()
  const week = page.getByRole('heading', { level: 2, name: 'Week of 31 Aug to 6 Sep' })
  await expect(week).toBeHidden()

  await printFromButton(page, 'PDF', 'Week of 31 Aug')
  expect(await page.title()).toBe(`Plan, ${goal ?? ''}, week of 31 Aug`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(week).toBeVisible()
  const section = page.locator('section', { has: week })
  await expect(section).toContainText('Build. Test where the athlete stands')
  await expect(section.getByRole('heading', { level: 3 })).toHaveText([
    'Easy run',
    'Five kilometre time trial',
    'Long run',
  ])
  await expect(section.getByRole('img', { name: /^Workout profile: / })).toHaveCount(3)
  // Nothing else of the page is on the paper.
  for (const name of ['Next session', 'Assessment', 'Weekly distance', 'Session details']) {
    await expect(page.getByRole('heading', { level: 2, name })).toBeHidden()
  }
  await expect(page.getByRole('table')).toBeHidden()

  await expect(page.locator('footer')).toHaveCount(1)
  await expect(page.locator('footer')).toBeHidden()

  // The header and three sessions fill two pages, with no blank one after.
  const pdf = await page.pdf({ format: 'A4' })
  expect(pdf.toString('latin1').match(/\/Count (\d+)/)?.[1]).toBe('2')
})

test('the next week copies as text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const group = page.getByRole('group', { name: 'Week of 31 Aug' })
  await group.getByRole('button', { name: 'Copy as text' }).click()
  await expect(group.getByRole('button', { name: 'Copied' })).toBeVisible()

  const text = await page.evaluate(() => navigator.clipboard.readText())
  expect(text).toMatch(/^5 km under 25:00, week of 31 Aug to 6 Sep\nBuild\. Test where the athlete stands/)
  expect(text).toContain('\n\nThursday 3 September · Time trial · Five kilometre time trial\n')
  expect(text).toContain('\nSteps:\n- Warm-up ')
})

test('a session opens from the calendar, gives its instructions and closes with Escape', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=schedule')

  // Opened from the keyboard: the session is a native button.
  const session = page.getByRole('button', { name: /^Tuesday 25 August, Intervals: Intervals/ })
  await session.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Intervals' })
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/[?&]session=2026-08-25-intervals/)
  // The description as its blocks: a label over its list.
  await expect(dialog.getByRole('list', { name: 'Main set' })).toContainText('Six repeats of one kilometre')
  // The work step's 3.6 to 3.8 m/s, as paces and as treadmill km/h.
  const steps = dialog.getByRole('list', { name: 'Steps' }).getByRole('listitem')
  await expect(steps).toHaveCount(4)
  await expect(steps.nth(1)).toContainText('4:23-4:38/km')
  await expect(steps.nth(1)).toContainText('13.0-13.7 km/h')
  // Focus is trapped in the open dialog, starting on Close.
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  // The workout profile: the session in words, six reps among its segments.
  await expect(dialog.getByRole('img', { name: /^Workout profile: warm-up .*6 × 1 km at 4:23-4:38\/km/ })).toBeVisible()
  await expect(dialog.locator('[data-mark="segment"][data-role="work"]')).toHaveCount(6)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/session=/)
  await expect(session).toBeFocused()
})

test("the browser's back button closes a session, and its link opens it", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan?tab=schedule')
  await page.getByRole('button', { name: /^Thursday 3 September, Time trial/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Five kilometre time trial' })
  await expect(dialog).toBeVisible()

  await page.goBack()
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/session=/)

  // A link to a session alone, as one shared before the page had tabs, opens over Summary.
  await page.goto('/plan?session=2026-09-03-time-trial')
  await expect(dialog).toBeVisible()
  await page.goto('/plan?session=no-such-session')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('every session has a profile: a sparkline in the calendar, strides as spikes in the detail', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=schedule')
  const sessions = page.locator('button[data-session-id]')
  await expect(sessions).toHaveCount(11)
  await expect(page.locator('button[data-session-id] svg[aria-hidden="true"]')).toHaveCount(11)

  await page.getByRole('button', { name: /^Friday 18 September, Strides/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Easy run with strides' })
  await expect(dialog.getByRole('img', { name: /^Workout profile: 4 km at .*, 4 × 20 s strides\.$/ })).toBeVisible()
  await expect(dialog.locator('[data-mark="segment"][data-role="strides"]')).toHaveCount(4)
  // Keyed by effort, the hard running first: the strides, then the 4 km at easy pace as easy running.
  await expect(dialog.getByRole('list', { name: 'Key' }).getByRole('listitem')).toHaveText(['Strides', 'Easy running'])
  // A pointer over the profile reads the step out.
  const plot = dialog.getByRole('group', { name: 'Workout steps' })
  const box = await plot.boundingBox()
  if (box === null) throw new Error('the profile has no box')
  await page.mouse.move(box.x + 20, box.y + box.height / 2)
  await expect(dialog.getByTestId('profile-readout')).toContainText('Work')
})

test('on a phone the detail fills the screen', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // Short enough that the intervals' detail scrolls.
  await page.setViewportSize({ width: 390, height: 600 })
  await page.goto('/plan?session=2026-08-25-intervals')
  const dialog = page.getByRole('dialog', { name: 'Intervals' })
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  expect(box).toMatchObject({ x: 0, y: 0, width: 390, height: 600 })
  // The sheet scrolls here, and a scroller is focusable in Chromium, so
  // without a hand it takes the dialog's first focus and draws a ring.
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/session=/)
})

test('the session details print after the calendar in the long PDF and are hidden on screen', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const appendix = page.getByRole('heading', { level: 2, name: 'Session details' })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(appendix).toBeHidden()
  // Its profiles are not rendered on screen, so they add no tab stops.
  const printed = page
    .locator('section', { has: page.getByRole('heading', { level: 2, name: 'Session details', includeHidden: true }) })
    .getByRole('group', { name: 'Workout steps', includeHidden: true })
  await expect(printed).toHaveCount(11)
  const reachable = await printed.evaluateAll((els) =>
    els.filter((el) => {
      ;(el as HTMLElement).focus()
      return el.checkVisibility() || document.activeElement === el
    }).length,
  )
  expect(reachable).toBe(0)

  await printFromButton(page, 'With every session')
  expect(await page.title()).toMatch(/^Plan, .+, every session$/)
  await expect(appendix).toBeVisible()
  const section = page.locator('section', { has: appendix })
  // Every session of the four written-out weeks, in date order.
  await expect(section.getByRole('heading', { level: 3 })).toHaveText([
    'Easy run',
    'Long run',
    'Intervals',
    'Tempo run',
    'Long run',
    'Easy run',
    'Five kilometre time trial',
    'Long run',
    'Easy run',
    'Easy run with strides',
    'Race day',
  ])
  await expect(section.getByRole('list', { name: 'Main set' }).first()).toContainText('Six repeats of one kilometre')
  // Each prints its workout profile.
  await expect(section.getByRole('img', { name: /^Workout profile: / })).toHaveCount(11)
})

test('the assessment shows its verdict, keeps it closed on screen, and the long PDF prints it', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const assessment = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Assessment' }) })
  await expect(assessment.getByRole('list', { name: 'Verdict' })).toBeVisible()
  const why = assessment.locator('details')
  await expect(why.locator('summary')).toHaveText('Why this verdict')
  await expect(why).not.toHaveAttribute('open')
  const reasoning = assessment.getByText('A synthetic estimate for the end-to-end store.')
  const stand = assessment.getByRole('list', { name: 'Where you stand' })
  await expect(reasoning).toBeHidden()
  await expect(stand).toBeHidden()

  // Closed still, but the long PDF carries the reasoning.
  await printFromButton(page, 'With every session')
  await expect(why).not.toHaveAttribute('open')
  await expect(reasoning).toBeVisible()
  await expect(stand).toBeVisible()
})

test("a card's folded explanation opens by tap and by keyboard, and only the long PDF prints it", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan?tab=progression')
  const card = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Weekly load' }) })
  const about = card.locator('details')
  const summary = about.locator('summary')
  const method = card.getByText("Planned TRIMP is the plan's minutes in each zone times your recent TRIMP per minute in that zone.")
  await expect(card.getByText('Planned against the TRIMP of runs and HIIT sessions.')).toBeVisible()
  await expect(summary).toHaveText(/What this measures/)
  await expect(method).toBeHidden()

  await summary.click()
  await expect(method).toBeVisible()
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(method).toBeHidden()

  // The PDF buttons are in the header, on Summary; every tab prints.
  await openTab(page, 'Summary')
  await printFromButton(page, 'As shown')
  await expect(method).toBeHidden()
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.emulateMedia({ media: 'screen' })
  await printFromButton(page, 'With every session')
  await expect(about).not.toHaveAttribute('open')
  await expect(method).toBeVisible()
})

test('the phase strip, the intensity mix and the target paces draw the plan', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan')

  // Base, build and taper, adjacent weeks of one phase merged.
  const phases = page.getByRole('img', { name: /^Plan phases/ })
  await expect(phases).toBeVisible()
  await expect(phases.locator('[data-mark="phase"]')).toHaveCount(3)
  await expect(phases.locator('[data-mark="checkpoint"]')).toHaveCount(1)
  await expect(phases.locator('[data-mark="race"]')).toHaveCount(1)
  await expect(phases.locator('[data-mark="today"]')).toHaveCount(1)

  // Five weeks, the outline week one hatched bar.
  await openTab(page, 'Progression')
  const mix = page.getByRole('img', { name: /^Weekly intensity mix/ })
  await expect(mix).toBeVisible()
  await expect(mix.locator('[data-segment="outline"]')).toHaveCount(1)
  await expect(mix.locator('[data-week="2"][data-segment="quality"]')).toHaveCount(1)
  await expect(mix.locator('[data-week="3"][data-segment="race"]')).toHaveCount(1)

  // The intervals' one work step with a speed, against the goal's 5:00/km.
  await openTab(page, 'Schedule')
  const paces = page.getByRole('img', { name: /^Target paces/ })
  await expect(paces).toBeVisible()
  await expect(paces.locator('[data-mark="pace"]')).toHaveCount(1)
  await expect(paces.getByText('Goal 5:00/km')).toBeVisible()
})

test('the weeks before the plan stack the runs by the tags the app gave them', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  // The fixture runs all fall inside the plan, so the lead-in's request is
  // answered with them moved eight weeks back, each with the tags the
  // store's own list served it.
  await page.route(/\/api\/activities\?.*from=2026-06-22/, async (route) => {
    const url = new URL(route.request().url())
    url.searchParams.set('from', '2026-08-17')
    url.searchParams.set('to', '2026-08-31')
    const response = await route.fetch({ url: url.toString() })
    const page_ = (await response.json()) as { items: { start_time_utc: string }[] }
    const weeksBack = 8 * 7 * 24 * 3600 * 1000
    for (const item of page_.items) {
      item.start_time_utc = new Date(Date.parse(item.start_time_utc) - weeksBack).toISOString()
    }
    await route.fulfill({ response, json: page_ })
  })
  const details: string[] = []
  page.on('request', (request) => {
    if (/\/api\/activities\/[^/?]+$/.test(new URL(request.url()).pathname)) details.push(request.url())
  })
  await page.goto('/plan?tab=progression')

  const leadIn = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'The 8 weeks before the plan' }) })
  const chart = leadIn.getByRole('img', { name: /^Run distance per week/ })
  await expect(chart).toBeVisible()
  // The stat row over the chart: the weeks summed up, each figure under its label.
  await expect(leadIn.getByText('Runs a week')).toBeVisible()
  await expect(leadIn.getByText('Longest run')).toBeVisible()
  await expect(chart.locator('[data-slot]')).toHaveCount(8)
  // Every fixture run carries an effort tag on the list, so none is
  // drawn unclassified, and no run's detail is asked for.
  await expect(chart.locator('[data-segment]').first()).toBeVisible()
  await expect(chart.locator('[data-segment="unclassified"]')).toHaveCount(0)
  expect(details).toEqual([])
})

test('the weekly load, the heart-rate mix and the VO2max outlook draw the plan, and a session states its ceiling', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')

  // The fixture runs carry a TRIMP but give no threshold estimate, so the
  // version has no TRIMP per minute stamp: the two weeks begun by the fixed
  // day draw run bars and none draws a planned bar, which the chart says.
  const load = page.getByRole('img', { name: /^Weekly load/ })
  await expect(load).toBeVisible()
  await expect(load.locator('[data-bar="run"]')).toHaveCount(2)
  await expect(load.locator('[data-bar="planned"]')).toHaveCount(0)
  const loadSection = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Weekly load' }) })
  await expect(loadSection.getByRole('status').filter({ hasText: 'This version predates planned TRIMP' })).toBeVisible()

  // The four weeks that had not ended when the plan was written carry zone
  // minutes; the first had, and is frozen without them. Week 2 plans 130,
  // 20 and 30 minutes: three bands.
  const mix = page.getByRole('img', { name: /^Heart-rate mix/ })
  await expect(mix.locator('[data-bar="planned"][data-week="1"]')).toHaveCount(0)
  await expect(mix.locator('[data-bar="planned"][data-week="2"]')).toHaveCount(3)

  // VDOT and Garmin's own, the target, the estimate and the four expected weeks.
  const outlook = page.getByRole('img', { name: /^VO2max outlook/ })
  await expect(outlook.locator('[data-panel]')).toHaveCount(2)
  await expect(outlook.locator('[data-panel="vdot"] [data-mark="target"]')).toHaveCount(1)
  await expect(outlook.locator('[data-panel="vdot"] [data-mark="measured"]')).toHaveCount(1)
  await expect(outlook.locator('[data-panel="vdot"] [data-mark="expected"] circle')).toHaveCount(4)

  await page.goto('/plan?session=2026-09-01-easy')
  const dialog = page.getByRole('dialog', { name: 'Easy run' })
  await expect(dialog.getByRole('list', { name: 'Steps' })).toContainText('up to 150 bpm')
})

test('the trajectory draws the expected line and the measured lines, ending at the header\'s prediction', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')

  const section = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Trajectory' }) })
  const chart = section.getByRole('img', { name: /^Predicted time, expected and measured/ })
  await expect(chart).toBeVisible()
  // Dashed from the series' value at data_through through the four weeks
  // that carry an expected VDOT; solid where the fixture runs measured each model.
  await expect(chart.locator('polyline[data-series="expected"]')).toHaveCount(1)
  await expect(chart.locator('polyline[data-series="best_efforts"]')).toHaveCount(1)
  await expect(chart.locator('polyline[data-series="ordinary_runs"]')).toHaveCount(1)
  await expect(chart.locator('[data-mark="target"]')).toHaveCount(1)
  await expect(section.getByRole('status')).toHaveCount(0)

  // The header's prediction, the trajectory's latest and the predictions
  // table's 5 km are one number.
  const predictions = (await (await page.request.get('/api/predictions')).json()) as {
    items: { distance_key: string; models: { model: string; predicted_time_s: number }[] }[]
  }
  const seconds = Math.round(
    predictions.items.find((item) => item.distance_key === '5k')?.models.find((m) => m.model === 'best_efforts')
      ?.predicted_time_s ?? Number.NaN,
  )
  const time = `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
  const header = page.locator('header[data-plan-week]')
  await expect(header.getByText('Predicted today, best efforts').locator('xpath=following-sibling::dd[1]')).toHaveText(time)
  await expect(section.getByText('Latest prediction').locator('xpath=following-sibling::dd[1]')).toHaveText(time)
})

test('a version stamped with a TRIMP per minute draws its planned load', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  // The fixture store gives no threshold estimate, so its version has no
  // stamp; the plan's detail is answered with one on every version.
  await page.route(/\/api\/plans\/[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as { versions: { plan: { provenance: Record<string, unknown> } }[] }
    for (const version of detail.versions) version.plan.provenance.trimp_per_minute = [1, 1.5, 2, 2.5, 3]
    await route.fulfill({ response, json: detail })
  })
  await page.goto('/plan?tab=progression')

  // The four weeks with zone minutes each draw a planned bar, and the
  // section has nothing to explain.
  const loadSection = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Weekly load' }) })
  const load = loadSection.getByRole('img', { name: /^Weekly load/ })
  await expect(load).toBeVisible()
  await expect(load.locator('[data-bar="planned"]')).toHaveCount(4)
  await expect(loadSection.getByRole('status')).toHaveCount(0)
})

test("no stat row's figures print over each other, however wide its values", async ({ page }) => {
  test.slow()
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // The widest figures the rows carry: this week's TRIMP against its plan,
  // which needs a TRIMP per minute stamp, and the best-efforts range, which
  // the five fixture runs are too few for. Both are answered here.
  await page.route(/\/api\/plans\/[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as { versions: { plan: { provenance: Record<string, unknown> } }[] }
    for (const version of detail.versions) version.plan.provenance.trimp_per_minute = [1, 1.5, 2, 2.5, 3]
    await route.fulfill({ response, json: detail })
  })
  await page.route(/\/api\/predictions\/history\?/, async (route) => {
    const response = await route.fetch()
    const history = (await response.json()) as {
      points: { best_efforts_s: number | null; best_efforts_low_s: number | null; best_efforts_high_s: number | null }[]
    }
    for (const p of history.points) {
      if (p.best_efforts_s === null) continue
      p.best_efforts_low_s = p.best_efforts_s * 0.93
      p.best_efforts_high_s = p.best_efforts_s * 1.09
    }
    await route.fulfill({ response, json: history })
  })

  for (const [width, tab] of [1280, 1600, 390].flatMap((w) => ['summary', 'progression', 'schedule'].map((t) => [w, t] as const))) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(tab === 'summary' ? '/plan' : `/plan?tab=${tab}`)
    if (tab === 'progression') {
      await expect(page.getByText('Two in three within')).toBeVisible()
      await expect(page.locator('[data-part="stats"]').getByText(/ of [\d,]+ TRIMP$/)).toBeVisible()
    } else {
      await expect(page.locator(`[data-plan-panel="${tab}"] h2`).first()).toBeVisible()
    }
    // Each figure's printed extent, its text rather than its box, since a
    // value too wide for its column spills out of the box it is laid out in.
    // The tab on screen's rows: the others are not laid out.
    const rows = await page.locator('dl[data-part="stats"]').evaluateAll((lists) =>
      lists.filter((list) => list.checkVisibility()).map((list) =>
        [...list.children].map((stat) => {
          const range = document.createRange()
          range.selectNodeContents(stat)
          const r = range.getBoundingClientRect()
          return { text: stat.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom }
        }),
      ),
    )
    if (tab !== 'schedule') expect(rows.length).toBeGreaterThan(0)
    for (const stats of rows) {
      for (const [i, a] of stats.entries()) {
        for (const b of stats.slice(i + 1)) {
          const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
          expect(overlap, `at ${String(width)} px, "${a.text}" overlaps "${b.text}"`).toBe(false)
        }
      }
    }
  }
})

test('fitness and fatigue draw the measured weeks, and say why nothing is expected', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan')

  // The fixture store gives no threshold estimate, so `propose` priced no
  // week and stamped no expected load; the fixture runs' weeks are measured.
  const section = page.locator('section', {
    has: page.getByRole('heading', { level: 2, name: 'Fitness and fatigue', exact: true }),
  })
  const chart = section.getByRole('img', { name: /^Fitness and fatigue/ })
  await expect(chart).toBeVisible()
  await expect(chart.locator('[data-panel="load"] [data-mark="measured"]')).toHaveCount(1)
  await expect(chart.locator('[data-mark="expected"]')).toHaveCount(0)
  await expect(section.getByRole('status')).toContainText('This version carries no expected fitness and fatigue')
})

test("the week PDF opens with the week's load note", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  await printFromButton(page, 'PDF', 'Week of 31 Aug')

  // The fixture store gives no threshold estimate, so the version carries no
  // expected load: the note stands alone, with no table or chart, above the
  // first session.
  const section = page.locator('section', {
    has: page.getByRole('heading', { level: 2, name: 'Week of 31 Aug to 6 Sep' }),
  })
  const note = section.getByText('The time trial is the week')
  await expect(note).toBeVisible()
  await expect(section.getByRole('table', { name: 'Fitness and fatigue over the week' })).toHaveCount(0)
  const noteBox = await note.boundingBox()
  const firstSession = await section.getByRole('heading', { level: 3 }).first().boundingBox()
  expect(noteBox?.y ?? Infinity).toBeLessThan(firstSession?.y ?? 0)
})

test("the next session's description is folded on the page, open in the dialog and on paper", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/plan')
    const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Description', exact: true }) })
    const fold = card.locator('details')
    await expect(fold).not.toHaveAttribute('open', '')
    await expect(fold.locator('summary')).toHaveText('Read the description')
    const prose = fold.locator('summary + div')
    await expect(prose).toBeHidden()
    await fold.locator('summary').click()
    await expect(prose).toBeVisible()
    await fold.locator('summary').click()
    await expect(prose).toBeHidden()
    // Paper prints every card whole, the folded description too.
    await page.emulateMedia({ media: 'print' })
    await expect(prose).toBeVisible()
    await page.emulateMedia({ media: 'screen' })
  }
  // The dialog writes the same description out open, with no fold around it.
  await page.goto('/plan?session=2026-08-30-long')
  const dialog = page.getByRole('dialog', { name: 'Long run' })
  await expect(dialog.getByText('11 km steady and relaxed')).toBeVisible()
  await expect(dialog.locator('details', { hasText: '11 km steady and relaxed' })).toHaveCount(0)
})

test('on a phone a done session in the calendar has no Done word and no Note, and the note is in its detail', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 360, height: 900 })
  // Claude's verdict on the session, with a note: the fixture plan judges none.
  const note = 'Reps held evenly, the last one strongest.'
  const runs = (await (await page.request.get('/api/activities?sport=running&limit=50')).json()) as { items: ActivitySummary[] }
  const run = runs.items.find((r) => r.start_time_utc.startsWith('2026-08-25'))
  if (run === undefined) throw new Error('no fixture run on 25 August')
  await page.route(/\/api\/plans\/[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as {
      versions: { plan: { outcomes: { session_id: string; verdict: string; activity_ids: string[]; note: string }[] } }[]
    }
    for (const version of detail.versions) {
      version.plan.outcomes = [{ session_id: '2026-08-25-intervals', verdict: 'done', activity_ids: [run.activity_id], note }]
    }
    await route.fulfill({ response, json: detail })
  })
  await page.goto('/plan?tab=schedule')
  const session = page.getByRole('button', { name: /^Tuesday 25 August, Intervals: Intervals/ })
  await expect(session).toContainText('Run 9.2 km')
  await expect(session).toHaveAccessibleName(/Done$/)
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Calendar', exact: true }) })
  // Said to a screen reader in a clipped span, never drawn as a word.
  for (const word of await calendar.getByText('Done', { exact: true }).all()) {
    expect((await word.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1)
  }
  await expect(calendar.locator('summary', { hasText: 'Note' })).toHaveCount(0)
  await expect(calendar.getByText(note)).toHaveCount(0)
  const box = await session.boundingBox()
  expect(box?.width ?? 0).toBeLessThanOrEqual(360)

  await session.click()
  await expect(page.getByRole('dialog', { name: 'Intervals' }).getByText(note)).toBeVisible()
})

test('a session with a run on its day reads done, in the calendar and its detail, at both widths', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/plan?tab=schedule')
    // The fixture run of 25 August, 9.2 km, on the intervals' day, which
    // Claude has not judged: the block is filled and holds the run.
    const session = page.getByRole('button', { name: /^Tuesday 25 August, Intervals: Intervals/ })
    await expect(session).toContainText('Run 9.2 km')
    await expect(session).toHaveAccessibleName(/Done$/)
    const fill = await session.evaluate((el) => getComputedStyle(el).backgroundColor)
    const upcoming = page.getByRole('button', { name: /^Tuesday 1 September, Easy/ })
    await expect(upcoming).not.toContainText('Run')
    expect(fill).not.toBe(await upcoming.evaluate((el) => getComputedStyle(el).backgroundColor))
    // The run is in the block, not a chip beside it.
    const calendar = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Calendar', exact: true }) })
    await expect(calendar.getByRole('button', { name: /^Tuesday 25 August, Intervals/ })).toBeVisible()
    await expect(calendar.getByRole('link', { name: /9\.2 km/ })).toHaveCount(0)

    await session.click()
    const dialog = page.getByRole('dialog', { name: 'Intervals' })
    await expect(dialog.getByText(/^✓ Done · Run at \d\d:\d\d, 9\.2 km$/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()
  }
  // Every session of the first plan week before 29 August has its run.
  await expect(page.getByRole('img', { name: /^Week 2: 2 of 3 sessions run/ })).toBeVisible()
})

test('a past session with no run on its day reads missed', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-02T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  // The fixture runs end on 28 August, and a day is missed only once a
  // later day has a run, so the plan's runs gain one on Monday 31 August,
  // a day with no session: a copy of the 28 August run moved there and cut
  // to a 2 km shakeout, far from any session's length, so it does not do
  // Sunday's long run a day late.
  await page.route(/\/api\/activities\?.*from=2026-08-17/, async (route) => {
    const response = await route.fetch()
    const runs = (await response.json()) as { items: ActivitySummary[]; total: number }
    const last = runs.items.find((r) => r.start_time_utc.startsWith('2026-08-28'))
    if (last === undefined) throw new Error('no fixture run on 28 August')
    runs.items.push({
      ...last,
      activity_id: 'later-run',
      start_time_utc: '2026-08-31T06:00:00Z',
      distance_m: 2000,
      moving_time_s: 720,
      elapsed_time_s: 720,
      timer_time_s: 720,
    })
    runs.total += 1
    await route.fulfill({ response, json: runs })
  })
  await page.goto('/plan?tab=schedule')
  const missed = page.getByRole('button', { name: /^Sunday 30 August, Long run/ })
  await expect(missed).toContainText('Missed')
  await expect(page.getByRole('button', { name: /^Thursday 3 September/ })).not.toContainText('Missed')
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Calendar', exact: true }) })
  await expect(calendar.getByRole('list', { name: 'Key' })).toContainText('Missed')
  await missed.click()
  await expect(page.getByRole('dialog').getByText('✗ Missed · No run on this day')).toBeVisible()
})

test("the next session moves on once today's session has a run", async ({ page }) => {
  // Evening of 28 August: the tempo run was run at 18:19 UTC.
  await page.clock.setFixedTime(new Date('2026-08-28T22:00:00'))
  await page.goto('/plan')
  const next = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Next session', exact: true }) })
  await expect(next.getByRole('heading', { level: 3 })).toHaveText('Long run')
})

test("a done session's detail compares the run with the plan, and says when its laps do not line up", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 900 })
  // The 25 August fixture run laps five 1 km reps and four 90 s recoveries
  // by hand, then runs the sixth rep and its recovery into one 1 km
  // auto-lap: six planned reps do not line up with it.
  await page.goto('/plan?session=2026-08-25-intervals')
  const dialog = page.getByRole('dialog', { name: 'Intervals' })
  const actual = dialog.getByTestId('plan-vs-actual')
  await expect(actual.getByRole('heading', { name: 'How it went' })).toBeVisible()
  await expect(actual).toContainText('9.2 km')
  await expect(actual.getByText(/^This run's 14 laps do not line up with the planned steps/)).toBeVisible()
  await expect(actual.getByRole('table')).toHaveCount(0)
  // On a phone the card fits the sheet's width.
  const box = await actual.boundingBox()
  expect(box?.width ?? 0).toBeLessThanOrEqual(390)
})

test('a run whose laps line up is compared step by step, each with a verdict', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  // Planned as five reps, the run lines up: two auto-lapped warm-up laps,
  // five reps with four recoveries between, and the cool-down after.
  await page.route(/\/api\/plans\/[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as {
      versions: { plan: { weeks: { sessions: { id: string; steps: { role: string; repeat: number }[] }[] }[] } }[]
    }
    for (const version of detail.versions) {
      for (const session of version.plan.weeks.flatMap((w) => w.sessions)) {
        if (session.id !== '2026-08-25-intervals') continue
        for (const step of session.steps) if (step.role === 'work' || step.role === 'recovery') step.repeat = 5
      }
    }
    await route.fulfill({ response, json: detail })
  })
  await page.goto('/plan?session=2026-08-25-intervals')
  const actual = page.getByRole('dialog', { name: 'Intervals' }).getByTestId('plan-vs-actual')
  // Reps at 4:12, 4:27, 4:26, 4:28 and 4:33/km against 4:23-4:38.
  await expect(actual.getByText(/^Reps: 4 of 5 on pace, 1 fast by 11 s\/km$/)).toBeVisible()
  const table = actual.getByRole('table')
  const reps = table.locator('tr[data-role="work"]')
  await expect(reps).toHaveCount(5)
  await expect(reps.nth(0)).toContainText('Fast by 11 s/km')
  await expect(reps.nth(1)).toContainText('In range')
  await expect(table.locator('tr[data-role="recovery"]')).toHaveCount(4)
  await expect(table.locator('tr[data-role="warmup"]')).toContainText('2 laps')
  await expect(table.locator('tr[data-role="cooldown"]')).toHaveCount(1)
})

test("the quality reps card counts each week's reps in range, and opens a session's detail, at both widths", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Quality reps' }) })
  const intervals = card.locator('[data-session-quality="2026-08-25-intervals"]')

  // As planned, six reps do not line up with the fixture run's laps: the
  // session is not judged, never counted as missed.
  await page.goto('/plan?tab=schedule')
  await expect(intervals).toContainText('Not judged: its laps do not line up with the planned reps.')
  await expect(intervals.locator('[data-verdict]')).toHaveCount(0)

  // Planned as five, the run lines up and its reps are judged as the
  // session's detail judges them.
  await page.route(/\/api\/plans\/[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as {
      versions: { plan: { weeks: { sessions: { id: string; steps: { role: string; repeat: number }[] }[] }[] } }[]
    }
    for (const version of detail.versions) {
      for (const session of version.plan.weeks.flatMap((w) => w.sessions)) {
        if (session.id !== '2026-08-25-intervals') continue
        for (const step of session.steps) if (step.role === 'work' || step.role === 'recovery') step.repeat = 5
      }
    }
    await route.fulfill({ response, json: detail })
  })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/plan?tab=schedule')
    // Reps at 4:12, 4:27, 4:26, 4:28 and 4:33/km against 4:23-4:38.
    const chips = intervals.locator('[data-verdict]')
    await expect(chips).toHaveCount(5)
    expect(await chips.evaluateAll((els) => els.map((e) => e.getAttribute('data-verdict')))).toEqual([
      'fast',
      'in',
      'in',
      'in',
      'in',
    ])
    await expect(card.locator('[data-week]').filter({ has: page.locator('[data-session-quality="2026-08-25-intervals"]') })).toContainText(/\d+ of \d+ reps? in range/)
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }
  await intervals.getByRole('button').click()
  const actual = page.getByRole('dialog', { name: 'Intervals' }).getByTestId('plan-vs-actual')
  await expect(actual.getByText(/^Reps: 4 of 5 on pace, 1 fast by 11 s\/km$/)).toBeVisible()
})

test('the plan card counts the sessions and kilometres, and splits the strip by session, at both widths', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/plan')
    const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) })
    // The fixture runs end on 28 August: the first week's two sessions
    // have runs, and so do the second week's first two.
    await expect(header.getByText('Sessions done')).toBeVisible()
    await expect(header.getByText('Run so far')).toBeVisible()
    await expect(header.getByText(/^of [\d.]+ km planned by today$/)).toBeVisible()
    await expect(header.locator('[data-session="done"]').first()).toBeVisible()
    // The four counts sit apart, none over another.
    const counts = await header.locator('dl').first().evaluate((list) =>
      [...list.children].map((c) => {
        const r = c.getBoundingClientRect()
        return { text: c.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom }
      }),
    )
    expect(counts).toHaveLength(4)
    for (const [i, a] of counts.entries()) {
      for (const b of counts.slice(i + 1)) {
        const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
        expect(overlap, `at ${String(width)} px, "${a.text}" overlaps "${b.text}"`).toBe(false)
      }
    }
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }
})

test("the phone's glance card opens the page with the header's counts, and stays off a desktop and paper", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plan')
  const glance = page.getByRole('region', { name: 'Progress at a glance' })
  const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) })
  await expect(glance.getByText('Sessions done')).toBeVisible()
  // The very top of the page, above the header, with the header's figures.
  const [glanceBox, headerBox] = await Promise.all([glance.boundingBox(), header.boundingBox()])
  expect(glanceBox !== null && headerBox !== null && glanceBox.y + glanceBox.height <= headerBox.y).toBe(true)
  for (const label of ['Race day', 'Sessions done', 'Run so far']) {
    const inHeader = await header.getByText(label, { exact: true }).locator('xpath=..').locator('dd').first().textContent()
    await expect(glance.getByText(label, { exact: true }).locator('xpath=..').locator('dd').first()).toHaveText(
      (inHeader ?? '').replace(/\s+/g, ' ').trim(),
    )
  }
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)

  await page.emulateMedia({ media: 'print' })
  await expect(glance).toHaveCount(0)
  await page.emulateMedia({ media: 'screen' })
  await expect(glance).toBeVisible()

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(glance).toHaveCount(0)
  await expect(header.getByText('Sessions done')).toBeVisible()
})

test('the aerobic fitness card states heart rate at reference pace from the trend, on a phone and a desktop', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plan?tab=progression')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Aerobic fitness' }) })
  await expect(card.getByText('Now', { exact: true })).toBeVisible()
  // The newest run's smoothed value, as /api/trends serves it.
  const trends = (await (await page.request.get('/api/trends')).json()) as {
    items: { hr_at_median_smoothed_bpm: number | null }[]
  }
  const newest = trends.items.map((p) => p.hr_at_median_smoothed_bpm).filter((v) => v !== null).at(-1)
  expect(newest, 'the e2e store has a run with heart rate at reference pace').toBeDefined()
  await expect(card.getByText('Now', { exact: true }).locator('xpath=..').locator('dd').first()).toHaveText(
    `${String(Math.round(newest ?? 0))} bpm`,
  )
  for (const label of ['4 weeks ago', '12 weeks ago', 'Long-run decoupling']) {
    await expect(card.getByText(label, { exact: true })).toBeVisible()
  }
  // Its three heart rates stand in one row at a phone's width.
  const tops = await card.locator('[data-aerobic^="now"], [data-aerobic^="weeks-"]').evaluateAll((items) =>
    items.map((item) => Math.round(item.getBoundingClientRect().top)),
  )
  expect(new Set(tops).size).toBe(1)
  // Under the figures, the chart of the two series over the plan's weeks.
  const chart = card.getByRole('img', { name: /^Aerobic fitness from / })
  await expect(chart).toBeVisible()
  await expect(chart.locator('[data-panel="heart-rate"] [data-mark="measured"]').first()).toBeVisible()
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(card.getByText('Now', { exact: true })).toBeVisible()
  await expect(chart).toBeVisible()
})

test('on a desktop each Progression pair starts its titles, notes and plots on one line', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')
  const card = (name: string) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
  const box = async (locator: Locator) => {
    const b = await locator.boundingBox()
    expect(b, 'laid out').not.toBeNull()
    return b ?? { x: 0, y: 0, width: 0, height: 0 }
  }
  await expect(card('Aerobic fitness').getByRole('img', { name: /^Aerobic fitness from / })).toBeVisible()
  await expect(page.getByRole('img', { name: /^VO2max outlook/ })).toBeVisible()

  for (const [left, right] of [
    ['VO2max outlook', 'Aerobic fitness'],
    ['Weekly distance', 'Weekly load'],
    ['Heart-rate mix', 'Weekly intensity mix'],
  ] as const) {
    const [a, b] = [card(left), card(right)]
    const [aBox, bBox] = [await box(a), await box(b)]
    expect(bBox.x, `${right} stands beside ${left}`).toBeGreaterThan(aBox.x + aBox.width)
    expect(Math.abs(aBox.y - bBox.y), `${left} and ${right} start on one line`).toBeLessThanOrEqual(1)
    const [aTitle, bTitle] = [await box(a.getByRole('heading', { level: 2 })), await box(b.getByRole('heading', { level: 2 }))]
    expect(Math.abs(aTitle.y - bTitle.y), `${left}'s and ${right}'s titles on one line`).toBeLessThanOrEqual(1)
    const [aNote, bNote] = [await box(a.locator('h2 + p')), await box(b.locator('h2 + p'))]
    expect(Math.abs(aNote.y - bNote.y), `${left}'s and ${right}'s notes on one line`).toBeLessThanOrEqual(1)
    // Each note one title line under its title's top: a title row stretched
    // by its partner would push the note down by the partner's whole card.
    expect(aNote.y - aTitle.y, `${left}'s note under its title`).toBeLessThanOrEqual(32)
    expect(bNote.y - bTitle.y, `${right}'s note under its title`).toBeLessThanOrEqual(32)
  }

  // The outlook's plot and the aerobic fitness chart start on the plot row's line.
  const outlookPlot = await box(page.getByRole('img', { name: /^VO2max outlook/ }))
  const aerobicPlot = await box(card('Aerobic fitness').getByRole('img', { name: /^Aerobic fitness from / }))
  expect(Math.abs(outlookPlot.y - aerobicPlot.y), 'the outlook and aerobic fitness plots on one line').toBeLessThanOrEqual(1)

  // The bar charts of a pair are one height with their top rules at one
  // height in them, so when the plots start on one line the rules line up
  // and neither leaves a band of white over its key.
  const geometry = (name: string) =>
    card(name)
      .getByRole('img')
      .evaluate((svg) => {
        const { top, height } = svg.getBoundingClientRect()
        const rules = [...svg.querySelectorAll('line')].filter((l) => l.getAttribute('y1') === l.getAttribute('y2'))
        return { height, rule: Math.min(...rules.map((l) => l.getBoundingClientRect().top - top)) }
      })
  for (const [left, right] of [
    ['Weekly distance', 'Weekly load'],
    ['Heart-rate mix', 'Weekly intensity mix'],
  ] as const) {
    const [a, b] = [await geometry(left), await geometry(right)]
    expect(Math.abs(a.height - b.height), `${left} and ${right} one height`).toBeLessThanOrEqual(1)
    expect(Math.abs(a.rule - b.rule), `${left}'s and ${right}'s top rules at one height`).toBeLessThanOrEqual(1)
  }
})

test('the accumulated card swaps distance for load in place, and prints distance', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/plan')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Accumulated' }) })
  const distance = card.getByTestId('accumulated-distance')
  const load = card.getByTestId('accumulated-load')
  await expect(distance).toBeVisible()
  await expect(load).toBeHidden()
  await expect(distance.locator('[data-series="run"]')).toBeAttached()

  await card.getByText('Load', { exact: true }).click()
  await expect(load).toBeVisible()
  await expect(distance).toBeHidden()
  await expect(load).toContainText('shared over its sessions by their planned time')

  await page.emulateMedia({ media: 'print' })
  await expect(distance).toBeVisible()
  await expect(load).toBeHidden()
  await expect(card.getByRole('group', { name: 'Accumulate' })).toBeHidden()
})

test('the checkpoints card lists the time trial to come and the race last', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/plan?tab=schedule')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Checkpoints' }) })
  const rows = card.getByRole('row').filter({ has: page.getByRole('rowheader') })
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('5 km time trial')
  await expect(rows.nth(0)).toContainText('25:20')
  await expect(rows.nth(0)).toContainText('In 5 days')
  await expect(rows.nth(1)).toContainText('Race, 5 km')
  await expect(rows.nth(1)).toContainText('In 22 days')
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBeLessThanOrEqual(0)
})

test('the tabs fit a narrow phone, live in the URL, and survive a reload and the back button', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  const tabs = page.getByRole('navigation', { name: 'Plan pages' })
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/plan')
    await expect(tabs.getByRole('link')).toHaveText(['Summary', 'Progression', 'Schedule', 'All plans'])
    await expect(tabs.getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
    // Every tab whole and inside the screen, and nothing scrolls sideways.
    for (const link of await tabs.getByRole('link').all()) {
      const box = await link.boundingBox()
      expect(box !== null && box.x >= 0 && box.x + box.width <= width, `a tab off the ${String(width)} px screen`).toBe(true)
      expect(await link.evaluate((el) => el.scrollWidth <= el.clientWidth), `a tab label cut at ${String(width)} px`).toBe(true)
    }
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }

  await openTab(page, 'Schedule')
  await expect(page).toHaveURL(/\/plan\?tab=schedule$/)
  await expect(page.getByRole('heading', { level: 2, name: 'Calendar' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Next session' })).toBeHidden()
  await page.reload()
  await expect(tabs.getByRole('link', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 2, name: 'Calendar' })).toBeVisible()

  // A session opened on Schedule keeps the tab, and closing it stays there.
  await page.getByRole('button', { name: /^Thursday 3 September, Time trial/ }).click()
  await expect(page).toHaveURL(/tab=schedule&session=2026-09-03-time-trial|session=2026-09-03-time-trial&tab=schedule/)
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page).toHaveURL(/\/plan\?tab=schedule$/)

  await openTab(page, 'Progression')
  await expect(page.getByRole('heading', { level: 2, name: 'Trajectory' })).toBeVisible()
  await page.goBack()
  await expect(tabs.getByRole('link', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page')

  // An unknown tab is redirected out of the address bar, to Summary.
  await page.goto('/plan?tab=history')
  await expect(page).toHaveURL(/\/plan$/)
  await expect(tabs.getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
})

test('the All plans tab lists every goal, its newest version first and the older ones folded', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plan?tab=plans')
  const titles = page.locator('[data-plan-panel="plans"]').getByRole('heading', { level: 2 })
  await expect(titles).toHaveText(['10 km under 55:00', '5 km under 25:00'])
  const shown = page.locator('section', { has: page.getByRole('heading', { level: 2, name: '5 km under 25:00' }) })
  const newest = shown.getByRole('link').first()
  await expect(newest).toHaveAttribute('aria-current', 'page')
  await expect(newest).toContainText('Accepted')
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)
})

test('both PDFs list every version of a goal, the folded older ones included', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // The fixture goals have one version each; the five kilometre goal is
  // answered with two replaced versions before its accepted one.
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as { goal_id: string; versions: { number: number; status: string }[] }
    if (detail.goal_id === 'e2e-five-k') {
      const [accepted] = detail.versions
      if (accepted !== undefined) {
        detail.versions = [
          { ...accepted, number: 1, status: 'superseded' },
          { ...accepted, number: 2, status: 'superseded' },
          { ...accepted, number: 3 },
        ]
      }
    }
    await route.fulfill({ response, json: detail })
  })
  await page.goto('/plan?tab=plans')
  const card = page.locator('section', { has: page.getByRole('heading', { level: 2, name: '5 km under 25:00' }) })
  await expect(card.getByText('2 older versions')).toBeVisible()
  await expect(card.getByRole('link', { name: /^Version 1/ })).toBeHidden()

  // The PDF buttons are on Summary; every tab prints, All plans included.
  await openTab(page, 'Summary')
  for (const button of ['As shown', 'With every session'] as const) {
    await page.emulateMedia({ media: 'screen' })
    await printFromButton(page, button)
    for (const number of [3, 2, 1]) {
      const link = card.getByRole('link', { name: new RegExp(`^Version ${String(number)}`) })
      await expect(link, `${button} leaves out version ${String(number)}`).toBeVisible()
    }
  }
})


test('the tab bar stays at the top while the page scrolls, clear of the app bar and under a session, and not on paper', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 360, height: 740 })
  const tabs = page.getByRole('navigation', { name: 'Plan pages' })
  const views = page.getByRole('navigation', { name: 'Views' })
  // The longest tab, scrolled to its end.
  await page.goto('/plan?tab=progression')
  await expect(page.getByRole('heading', { level: 2, name: 'Trajectory' })).toBeVisible()
  const top = (await tabs.boundingBox())?.y ?? Number.NaN
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000)
  const bar = await tabs.boundingBox()
  expect(bar, 'the tab bar is not laid out').not.toBeNull()
  if (bar === null) return
  expect(bar.y, 'the tab bar left the top of the screen').toBeGreaterThanOrEqual(0)
  expect(bar.y, 'the tab bar left the top of the screen').toBeLessThanOrEqual(16)
  expect(top, 'the tab bar did not start in the page').toBeGreaterThan(bar.y)
  // Painted over the cards scrolling under it, and the app's own bar over neither.
  const over = (x: number, y: number) =>
    page.evaluate((point) => document.elementFromPoint(point.x, point.y)?.closest('nav')?.getAttribute('aria-label') ?? null, { x, y })
  expect(await over(bar.x + bar.width / 2, bar.y + bar.height / 2)).toBe('Plan pages')
  const app = await views.boundingBox()
  expect(app !== null && bar.y + bar.height < app.y, 'the tab bar meets the app bar').toBe(true)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 360 px').toBeLessThanOrEqual(0)

  // A tab switched at the end of a tab opens the next at its top, under the bar.
  await tabs.getByRole('link', { name: 'Schedule' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Calendar' })).toBeVisible()
  // A card scrolled into view stops below the bar, not under it.
  const reps = page.getByRole('heading', { level: 2, name: 'Quality reps' })
  await reps.evaluate((heading) => heading.scrollIntoView())
  const pinned = await tabs.boundingBox()
  const heading = await reps.boundingBox()
  expect(pinned !== null && heading !== null && heading.y >= pinned.y + pinned.height, 'a card scrolled into view is under the bar').toBe(
    true,
  )

  // A session's dialog is over the bar.
  await page.getByRole('button', { name: /^Thursday 3 September, Time trial/ }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  if (pinned === null) return
  expect(
    await page.evaluate(
      (point) => document.elementFromPoint(point.x, point.y)?.closest('dialog') !== null,
      { x: pinned.x + pinned.width / 2, y: pinned.y + pinned.height / 2 },
    ),
    'the tab bar shows through the session dialog',
  ).toBe(true)
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await page.emulateMedia({ media: 'print' })
  await expect(tabs).toBeHidden()
})

/**
 * Every chart on the plan page reads out what is under the pointer in the
 * readout the Overview's time in zone chart shows, `ChartReadout`: the week
 * or the day, then each series in its key's words with its value.
 */
const CHARTS_BY_TAB: Record<'Summary' | 'Progression' | 'Schedule', string[]> = {
  Summary: ['Accumulated', 'Fitness and fatigue'],
  Progression: [
    'Trajectory',
    'VO2max outlook',
    'Aerobic fitness',
    'Weekly distance',
    'Weekly load',
    'Heart-rate mix',
    'Weekly intensity mix',
    'The 8 weeks before the plan',
  ],
  Schedule: ['Target paces'],
}

/** A plan card by its title, and its one visible chart. */
function chartIn(page: Page, title: string): { card: Locator; svg: Locator } {
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) })
  return { card, svg: card.locator('[data-chart] svg[role="img"]').filter({ visible: true }).first() }
}

test('every plan chart reads out the week or the day under the pointer', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan')
  for (const [tab, titles] of Object.entries(CHARTS_BY_TAB)) {
    await openTab(page, tab as keyof typeof CHARTS_BY_TAB)
    for (const title of titles) {
      const { card, svg } = chartIn(page, title)
      await svg.scrollIntoViewIfNeeded()
      const box = await svg.boundingBox()
      if (box === null) throw new Error(`${title} has no chart`)
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
      const readout = card.locator('[data-readout]')
      await expect(readout, title).toBeVisible()
      await expect(readout.locator('p').first(), title).toHaveText(
        /^(W\d+ · week of \d+ \w{3}|Week of \d+ \w{3}|\d+ \w+ \d{4})$/,
      )
      // The readout is the pointer's alone: a screen reader has the chart's name.
      await expect(readout).toHaveAttribute('aria-hidden', 'true')
      await page.mouse.move(0, 0)
      await expect(readout, title).toHaveCount(0)
    }
  }
})

test('a printed plan carries no readout', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')
  // Laid out for paper first, so the pointer lands on the chart as printed.
  await page.emulateMedia({ media: 'print' })
  const { card, svg } = chartIn(page, 'Weekly distance')
  await svg.scrollIntoViewIfNeeded()
  const box = await svg.boundingBox()
  if (box === null) throw new Error('no chart')
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  // The pointer is on the chart and the readout is rendered, but not drawn.
  await expect(card.locator('[data-readout]')).toHaveCount(1)
  await expect(card.locator('[data-readout]')).toBeHidden()
  await expect(card.locator('[data-mark="hover"]')).toHaveCSS('display', 'none')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true })

  test('a tap reads a chart out inside the screen, under the pinned tab bars, and a tap elsewhere hides it', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
    await page.goto('/plan?tab=progression')
    const { card, svg } = chartIn(page, 'Weekly distance')
    await svg.scrollIntoViewIfNeeded()
    const box = await svg.boundingBox()
    if (box === null) throw new Error('no chart')
    // Near the right edge, where a readout beside the pointer would run off a phone's screen.
    await page.touchscreen.tap(box.x + box.width * 0.85, box.y + box.height / 2)
    const readout = card.locator('[data-readout]')
    await expect(readout).toBeVisible()
    const shown = await readout.boundingBox()
    expect(shown?.x).toBeGreaterThanOrEqual(0)
    expect((shown?.x ?? 0) + (shown?.width ?? 0)).toBeLessThanOrEqual(360)

    // Scrolled under the plan's pinned tab bar, the bar stays on top of it.
    const tabs = page.getByRole('navigation', { name: 'Plan pages' })
    const bar = await tabs.boundingBox()
    if (bar === null || shown === null) throw new Error('no tab bar')
    await page.evaluate((by) => window.scrollBy(0, by), shown.y - (bar.y + bar.height / 2))
    await expect(readout).toBeVisible()
    const onTop = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.closest('nav')?.getAttribute('aria-label') ?? null,
      [shown.x + shown.width / 2, bar.y + bar.height / 2],
    )
    expect(onTop).toBe('Plan pages')

    // A tap outside the chart hides it.
    await card.getByRole('heading', { level: 2 }).tap()
    await expect(readout).toHaveCount(0)
  })
})
