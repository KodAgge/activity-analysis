import { expect, test } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import type { components } from '../src/api/schema'
import { layoutSettled, loadSettled, resizeSettled } from './resize'
import { NO_VALUE } from '../src/format'

type ActivitySummary = components['schemas']['ActivitySummary']

/** Opens the plan card's `Save or print` menu, where the PDFs and the week's text are. */
async function openSaveMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save or print' }).click()
}

/** A goal's row on the All plans card, by the goal's title. */
function goalRow(page: Page, title: string): Locator {
  return page.locator('[data-plan-panel="plans"] li', { has: page.getByRole('heading', { level: 3, name: title }) })
}

/** Answers the five kilometre goal, which has one version, with two replaced ones before it. */
async function withOlderVersions(page: Page): Promise<void> {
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
}

const STOP_RULE = 'Left calf: stop and walk home if it tightens.'

/** Gives every session a stop rule: the fixture plan has no injury, so none of its own. */
async function withStopRules(page: Page): Promise<void> {
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as { versions: { plan: { weeks: { sessions: { stop_rule?: string }[] }[] } }[] }
    for (const session of detail.versions.flatMap((v) => v.plan.weeks).flatMap((w) => w.sessions)) session.stop_rule = STOP_RULE
    await route.fulfill({ response, json: detail })
  })
}

/**
 * Clicks one of the menu's PDF buttons with the print dialog stubbed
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
  await openSaveMenu(page)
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
  const proposal = goalRow(page, '10 km under 55:00').getByRole('link', { name: /^Version 1/ })
  await expect(proposal).toContainText('(proposed)')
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
  // All five weeks, the folded ones open: a session of the first and the last.
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Calendar' }) })
  await expect(calendar.locator('[data-week]')).toHaveCount(5)
  await expect(calendar.getByRole('button', { name: /^Sunday 23 August, Long run/ })).toBeVisible()
  await expect(calendar.getByRole('button', { name: /^Sunday 20 September, Race/ })).toBeVisible()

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

test('the save menu opens inside the screen, by the keyboard too, and closes on Escape', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const button = page.getByRole('button', { name: 'Save or print' })
  const pdf = page.getByRole('group', { name: 'Print or save as PDF' })
  for (const width of [1280, 320]) {
    await resizeSettled(page, { width, height: 800 })
    await expect(pdf).toHaveCount(0)
    await button.press('Enter')
    await expect(pdf.getByRole('button')).toHaveText(['As shown', 'With every session'])
    await expect(page.getByRole('group', { name: 'Week of 31 Aug' }).getByRole('button')).toHaveText(['PDF', 'Copy as text'])
    const list = await pdf.locator('..').boundingBox()
    expect(list !== null && list.x >= 0 && list.x + list.width <= width, `the menu leaves the ${String(width)} px screen`).toBe(true)
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  }
})

test('the short PDF prints the page as shown, without the session details', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const goal = await page.getByRole('heading', { level: 1, name: /under/ }).textContent()
  await printFromButton(page, 'As shown')

  expect(await page.title()).toBe(`Plan, ${goal ?? ''}`)
  const appendix = page.getByRole('heading', { level: 2, name: 'Session details' })
  await expect(appendix).toBeHidden()
  await expect(page.getByRole('heading', { level: 2, name: 'Next session' })).toBeVisible()
  // The verdict's reasoning stays closed, as on screen.
  await expect(page.getByText('A synthetic estimate for the end-to-end store.')).toBeHidden()

  // The page is put back once the dialog closes, and a print from the
  // browser's own menu, which sets no mode, is the short one too.
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  expect(await page.title()).toBe('activity-analysis')
  await expect(appendix).toBeHidden()
})

test('the week PDF prints how the plan stands and the next week only', async ({ page }) => {
  // A Saturday: the next week is the one starting on Monday 31 August.
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await withStopRules(page)
  await page.goto('/plan')
  const goal = await page.getByRole('heading', { level: 1, name: /under/ }).textContent()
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
  // Each session's stop rule is under its title, which it leaves on one line.
  await expect(section.getByText(STOP_RULE)).toHaveCount(3)
  const [title, rule] = await Promise.all([
    section.getByRole('heading', { level: 3, name: 'Long run' }).boundingBox(),
    section.getByText(STOP_RULE).last().boundingBox(),
  ])
  if (title === null || rule === null) throw new Error('the long run is not on the paper')
  expect(title.height, 'the title breaks').toBeLessThan(50)
  expect(rule.y).toBeGreaterThan(title.y + title.height)
  await expect(page.getByRole('heading', { level: 2, name: 'Am I on track?' })).toBeVisible()
  // Behind a mark on screen, or its card would be a title alone here.
  await expect(page.getByText(/^Version 1, written /)).toBeVisible()
  // Nothing else of the page is on the paper.
  await expect(page.getByText('Why this verdict')).toBeHidden()
  for (const name of ['Next session', 'This week', 'Weekly distance', 'Session details']) {
    await expect(page.getByRole('heading', { level: 2, name })).toBeHidden()
  }
  await expect(page.getByRole('table')).toBeHidden()

  // They and the three sessions fill two pages, with no blank one after.
  const pdf = await page.pdf({ format: 'A4' })
  expect(pdf.toString('latin1').match(/\/Count (\d+)/)?.[1]).toBe('2')
})

test('the next week copies as text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  await openSaveMenu(page)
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
  // The last week, folded, is opened by its name in the URL.
  await page.goto('/plan?tab=schedule&week=2026-09-14')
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

test('the verdict keeps its reasons closed on screen, and the long PDF prints them', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan')
  const track = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Am I on track?' }) })
  await expect(track.getByRole('img', { name: /^Feasibility: / })).toBeVisible()
  const why = track.locator('details')
  await expect(why.locator('summary')).toHaveText('Why this verdict')
  await expect(why).not.toHaveAttribute('open')
  const reasoning = track.getByText('A synthetic estimate for the end-to-end store.')
  const stand = track.getByRole('list', { name: 'Where you stand' })
  await expect(reasoning).toBeHidden()
  await expect(stand).toBeHidden()

  // Closed still, but the long PDF carries the reasoning.
  await printFromButton(page, 'With every session')
  await expect(why).not.toHaveAttribute('open')
  await expect(reasoning).toBeVisible()
  await expect(stand).toBeVisible()
})

test("a card's explanation opens by pointer and by keyboard, and only the long PDF prints it", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan?tab=progression')
  const card = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Am I doing the work?' }) })
  const mark = card.getByRole('button', { name: 'What this measures' })
  const method = card.getByText("Planned TRIMP is the plan's minutes in each zone times your recent TRIMP per minute in that zone.")
  await expect(method).toBeHidden()

  await mark.hover()
  await expect(method).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(method).toBeHidden()
  // Tab from the control before it opens it, and Enter closes and opens it.
  await mark.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(mark).toBeFocused()
  await expect(method).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(method).toBeHidden()
  await page.keyboard.press('Enter')
  await expect(method).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(method).toBeHidden()

  // The PDFs are saved from Summary; every tab prints.
  await openTab(page, 'Summary')
  await printFromButton(page, 'As shown')
  await expect(method).toBeHidden()
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.emulateMedia({ media: 'screen' })
  await printFromButton(page, 'With every session')
  await expect(method).toBeVisible()
  // Under its name, since paper has no mark, and in the card's own flow.
  await expect(mark).toBeHidden()
  expect(await method.evaluate((p) => getComputedStyle(p.closest('[popover]')!, '::before').content)).toBe('"What this measures"')
})

test('the phase strip and the intensity mix draw the plan', async ({ page }) => {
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
  await page.getByRole('group', { name: 'Measure' }).getByText('Kind', { exact: true }).click()
  const mix = page.getByRole('img', { name: /^Weekly intensity mix/ })
  await expect(mix).toBeVisible()
  await expect(mix.locator('[data-segment="outline"]')).toHaveCount(1)
  await expect(mix.locator('[data-week="2"][data-segment="quality"]')).toHaveCount(1)
  await expect(mix.locator('[data-week="3"][data-segment="race"]')).toHaveCount(1)
})

/** The lead-in's request answered with the fixture runs of the plan's first weeks, moved eight weeks back. */
async function leadInRuns(route: Route): Promise<void> {
  const url = new URL(route.request().url())
  url.searchParams.set('from', '2026-08-17')
  url.searchParams.set('to', '2026-08-31')
  const response = await route.fetch({ url: url.toString() })
  const runs = (await response.json()) as { items: { start_time_utc: string }[] }
  const weeksBack = 8 * 7 * 24 * 3600 * 1000
  for (const item of runs.items) {
    item.start_time_utc = new Date(Date.parse(item.start_time_utc) - weeksBack).toISOString()
  }
  await route.fulfill({ response, json: runs })
}

test('the weeks before the plan stack the runs by the tags the app gave them', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  // The fixture runs all fall inside the plan, so the lead-in's request is
  // answered with them moved eight weeks back, each with the tags the
  // store's own list served it.
  await page.route(/\/api\/activities\?.*from=2026-06-22/, (route) => leadInRuns(route))
  const details: string[] = []
  page.on('request', (request) => {
    if (/\/api\/activities\/[^/?]+$/.test(new URL(request.url()).pathname)) details.push(request.url())
  })
  await page.goto('/plan?tab=progression')

  const leadIn = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'The 8 weeks before the plan' }) })
  const chart = leadIn.getByRole('img', { name: /^Run distance per week/ })
  // The weeks summed up on one line, which opens to their chart, from the keyboard too, and prints open.
  const line = leadIn.getByText(/^[\d.]+ km and [\d.]+ runs? a week, longest [\d.]+ km, \d+ quality sessions?$/)
  await expect(line).toBeVisible()
  await expect(chart).toBeHidden()
  await page.emulateMedia({ media: 'print' })
  await expect(chart).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
  await expect(chart).toBeHidden()
  await line.focus()
  await page.keyboard.press('Enter')
  await expect(chart).toBeVisible()
  await expect(chart.locator('[data-slot]')).toHaveCount(8)
  // Every fixture run carries an effort tag on the list, so none is
  // drawn unclassified, and no run's detail is asked for.
  await expect(chart.locator('[data-segment]').first()).toBeVisible()
  await expect(chart.locator('[data-segment="unclassified"]')).toHaveCount(0)
  expect(details).toEqual([])
})

test('the weekly load and the heart-rate zones draw the plan, and a session states its ceiling', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression&training=load')

  // The fixture runs carry a TRIMP but give no threshold estimate, so the
  // version has no TRIMP per minute stamp: the two weeks begun by the fixed
  // day draw run bars and none draws a planned bar, which the chart says.
  const load = page.getByRole('img', { name: /^Weekly load/ })
  await expect(load).toBeVisible()
  await expect(load.locator('[data-bar="run"]')).toHaveCount(2)
  await expect(load.locator('[data-bar="planned"]')).toHaveCount(0)
  const training = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Am I doing the work?' }) })
  await expect(training.getByRole('status').filter({ hasText: 'This version predates planned TRIMP' })).toBeVisible()

  // The four weeks that had not ended when the plan was written carry zone
  // minutes; the first had, and is frozen without them. Week 2 plans 130,
  // 20 and 30 minutes: three bands.
  await training.getByText('Zones', { exact: true }).click()
  const mix = page.getByRole('img', { name: /^Heart-rate mix/ })
  await expect(mix.locator('[data-bar="planned"][data-week="1"]')).toHaveCount(0)
  await expect(mix.locator('[data-bar="planned"][data-week="2"]')).toHaveCount(3)

  await page.goto('/plan?session=2026-09-01-easy')
  const dialog = page.getByRole('dialog', { name: 'Easy run' })
  await expect(dialog.getByRole('list', { name: 'Steps' })).toContainText('up to 150 bpm')
})

test('the trajectory draws the expected line and the measured lines, ending at the table\'s trend', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')

  const section = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Am I getting faster?' }) })
  const chart = section.getByRole('img', { name: /^Predicted time, the plan's and measured/ })
  await expect(chart).toBeVisible()
  // Dashed from the series' value at data_through through the four weeks
  // that carry an expected VDOT; solid where the fixture runs measured each model.
  await expect(chart.locator('polyline[data-series="expected"]')).toHaveCount(1)
  await expect(chart.locator('polyline[data-series="best_efforts"]')).toHaveCount(1)
  await expect(chart.locator('polyline[data-series="ordinary_runs"]')).toHaveCount(1)
  await expect(chart.locator('[data-mark="target"]')).toHaveCount(1)
  // The plan is stored on the real clock, after its race, so it has no race time to expect.
  await expect(section.getByRole('status')).toHaveText('The plan has no race time: this version was written on race day or later.')

  // The trajectory's trend and today's prediction are the predictions table's
  // at 5 km. The API's clock is the real one, so the fixture runs are out of
  // the last 90 days and race day has no time.
  const predictions = (await (await page.request.get('/api/predictions')).json()) as {
    items: { distance_key: string; models: { model: string; predicted_time_s: number }[] }[]
    race_day: { times: { distance_m: number; predicted_time_s: number }[] }
  }
  const clock = (s: number) => `${String(Math.floor(Math.round(s) / 60))}:${String(Math.round(s) % 60).padStart(2, '0')}`
  const raceDayS = predictions.race_day.times.find((t) => t.distance_m === 5000)?.predicted_time_s
  const raceDay = raceDayS === undefined ? NO_VALUE : clock(raceDayS)
  const trend = clock(
    predictions.items.find((item) => item.distance_key === '5k')?.models.find((m) => m.model === 'best_efforts')
      ?.predicted_time_s ?? Number.NaN,
  )
  const figure = (label: string) =>
    section.getByText(label, { exact: true }).first().locator('xpath=ancestor::dt/following-sibling::dd[1]')
  await expect(figure('Could race today')).toHaveText(raceDay)
  await expect(figure('Trend now')).toHaveText(trend)
})

test('a version stamped with a TRIMP per minute draws its planned load', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  // The fixture store gives no threshold estimate, so its version has no
  // stamp; the plan's detail is answered with one on every version.
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as { versions: { plan: { provenance: Record<string, unknown> } }[] }
    for (const version of detail.versions) version.plan.provenance.trimp_per_minute = [1, 1.5, 2, 2.5, 3]
    await route.fulfill({ response, json: detail })
  })
  await page.goto('/plan?tab=progression&training=load')

  // The four weeks with zone minutes each draw a planned bar, and the
  // section has nothing to explain.
  const loadSection = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Am I doing the work?' }) })
  const load = loadSection.getByRole('img', { name: /^Weekly load/ })
  await expect(load).toBeVisible()
  await expect(load.locator('[data-bar="planned"]')).toHaveCount(4)
  await expect(loadSection.getByRole('status')).toHaveCount(0)
})

test("no stat row's figures print over each other, however wide its values", async ({ page }) => {
  test.slow()
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // The widest figures the rows carry: the TRIMP so far against its plan,
  // which needs a TRIMP per minute stamp, and the best-efforts range, which
  // the five fixture runs are too few for. Both are answered here.
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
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

  await page.setViewportSize({ width: 1280, height: 900 })
  for (const tab of ['summary', 'progression']) {
    await page.goto(tab === 'summary' ? '/plan' : `/plan?tab=${tab}&training=load&view=added`)
    for (const width of [1280, 1600, 390]) {
      await resizeSettled(page, { width, height: 900 })
      if (tab === 'progression') {
        await expect(page.getByText(/^Two in three fall within /).first()).toBeAttached()
        await expect(page.locator('[data-part="stats"]').getByText(/of [\d,]+ TRIMP planned by today/)).toBeVisible()
      } else {
        await expect(page.locator(`[data-plan-panel="${tab}"] h2`).first()).toBeVisible()
      }
      await layoutSettled(page)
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
      if (tab === 'progression') expect(rows.length).toBeGreaterThan(0)
      for (const stats of rows) {
        for (const [i, a] of stats.entries()) {
          for (const b of stats.slice(i + 1)) {
            const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
            expect(overlap, `at ${String(width)} px, "${a.text}" overlaps "${b.text}"`).toBe(false)
          }
        }
      }
    }
  }
})

test('fitness and fatigue draw the measured weeks, and say why nothing is expected', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')

  // The fixture store gives no threshold estimate, so `propose` priced no
  // week and stamped no expected load; the fixture runs' weeks are measured.
  const section = page.locator('section', {
    has: page.getByRole('heading', { level: 2, name: 'Am I fresh enough?', exact: true }),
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
    const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Next session', exact: true }) })
    const fold = card.locator('details').filter({ hasText: 'Read the description' })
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
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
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
  await expect(session).toHaveAccessibleName(/ Done Run /)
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
    await expect(session).toHaveAccessibleName(/ Done Run /)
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
      session_time_s: 720,
      elapsed_time_s: 720,
      timer_time_s: 720,
    })
    runs.total += 1
    await route.fulfill({ response, json: runs })
  })
  await page.goto('/plan?tab=schedule')
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Calendar', exact: true }) })
  // The weeks before this one are behind one row, which counts it at the end of the dates' line.
  const group = calendar.getByRole('button', { name: /^Weeks 1 to 2 17-30 Aug$/ })
  const count = calendar.getByText(/^\d missed$/)
  const missed = page.getByRole('button', { name: /^Sunday 30 August, Long run/ })
  await expect(count).toBeVisible()
  await expect(missed).toBeHidden()
  // On paper there is no such row, and every week prints.
  await page.emulateMedia({ media: 'print' })
  await expect(missed).toBeVisible()
  await expect(group).toBeHidden()
  await page.emulateMedia({ media: null })
  for (const width of [390, 320, 1280]) {
    await resizeSettled(page, { width, height: 900 })
    const [dates, said] = [await group.locator('span').last().boundingBox(), await count.boundingBox()]
    expect(Math.abs((dates?.y ?? 0) - (said?.y ?? 99)), `the count's line at ${String(width)} px`).toBeLessThan(6)
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }
  await group.press('Enter')
  // Its week is over and folded, and the row says it; the row opens where it is pressed.
  const week = calendar.locator('[data-week="2"]')
  // The row's button lies over its words, so the press is on the button.
  await week.getByText('Long run missed', { exact: true }).click({ force: true })
  await expect(missed).toContainText('Missed')
  await expect(page.getByRole('button', { name: /^Thursday 3 September/ })).not.toContainText('Missed')
  await expect(calendar.getByRole('list', { name: 'Key' })).toContainText('Missed')
  await missed.click()
  await expect(page.getByRole('dialog').getByText('✗ Missed · No run on this day')).toBeVisible()
})

test("the next easy run's estimated pace arrives without moving anything", async ({ page }) => {
  // The long run of 30 August is behind, and the easy run of 1 September,
  // up to 150 bpm, is next.
  await page.clock.setFixedTime(new Date('2026-08-31T12:00:00'))
  // The five fixture runs are too few for an estimate.
  let release = (): void => undefined
  await page.route('**/api/ceiling-paces', async (route) => {
    await new Promise<void>((resolve) => (release = resolve))
    await route.fulfill({
      json: {
        newest_run_date: '2026-08-28',
        runs: 12,
        long_runs: 0,
        items: [{ ceiling_bpm: 150, speed_mps: 1000 / 372, long_speed_mps: null }],
      },
    })
  })
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const asked = page.waitForRequest('**/api/ceiling-paces')
    await page.goto('/plan')
    const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Next session', exact: true }) })
    const figure = card.locator('div', { has: page.locator('dt', { hasText: 'Estimated pace' }) }).last()
    await expect(figure).toContainText('–')
    await asked
    await expect(page.getByText('Loading the runs')).toHaveCount(0)
    await page.evaluate(() => document.fonts.ready)
    const boxes = () => card.locator('dt, dd, summary').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect).map((r) => [r.x, r.y]))
    const before = await boxes()
    release()
    await expect(figure).toContainText('about 6:20/km')
    expect(await boxes(), `at ${String(width)} px`).toEqual(before)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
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
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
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
  // Reps at 4:09, 4:27, 4:26, 4:28 and 4:33/km against 4:23-4:38.
  await expect(actual.getByText(/^Reps: 4 of 5 on pace, 1 fast by 14 s\/km$/)).toBeVisible()
  const table = actual.getByRole('table')
  const reps = table.locator('tr[data-role="work"]')
  await expect(reps).toHaveCount(5)
  await expect(reps.nth(0)).toContainText('Fast by 14 s/km')
  await expect(reps.nth(1)).toContainText('In range')
  await expect(table.locator('tr[data-role="recovery"]')).toHaveCount(4)
  await expect(table.locator('tr[data-role="warmup"]')).toContainText('2 laps')
  await expect(table.locator('tr[data-role="cooldown"]')).toHaveCount(1)
})

/** Opens the schedule the day after the fixture runs end, and finds its Key sessions card. */
async function openKeySessions(page: Page): Promise<{ card: Locator; intervals: Locator }> {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.goto('/plan?tab=schedule')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Key sessions' }) })
  return { card, intervals: card.locator('[data-key-session="2026-08-25-intervals"]') }
}

/**
 * Plans the 25 August intervals as five reps, so the fixture run's laps line up
 * and its reps are judged as the session's detail judges them, and makes the
 * time trial's row the widest one.
 */
async function withJudgedReps(page: Page): Promise<void> {
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as {
      versions: { plan: { weeks: { sessions: { id: string; kind: string; title: string; steps: Record<string, unknown>[] }[] }[] } }[]
    }
    for (const version of detail.versions) {
      for (const session of version.plan.weeks.flatMap((w) => w.sessions)) {
        // A long word, and two paces in one session, which the row prints one under the other.
        if (session.id === '2026-09-03-time-trial') {
          session.kind = 'threshold'
          session.title = 'Threshold 4 x 5 min'
          for (const speed of [{ low_mps: 4.0, high_mps: 4.1667 }, { low_mps: 3.4965, high_mps: 3.7037 }]) {
            session.steps.push({ role: 'work', repeat: 1, distance_m: 1000, speed })
          }
        }
        if (session.id !== '2026-08-25-intervals') continue
        for (const step of session.steps) if (step.role === 'work' || step.role === 'recovery') step.repeat = 5
      }
    }
    await route.fulfill({ response, json: detail })
  })
}

// As planned, six reps do not line up with the fixture run's laps: the session
// is not judged, never counted as missed.
test('a key session whose laps do not line up is listed unjudged, and the time trial and race by their times', async ({
  page,
}) => {
  const { card, intervals } = await openKeySessions(page)
  await expect(intervals).toContainText('25 Aug, ✓ done, reps not judged')
  await expect(intervals).toContainText('4:23-4:38')
  // The time trial and the race aim at a time.
  await expect(card.locator('[data-key-session="2026-09-03-time-trial"]')).toContainText('3 Sep, in 5 days–25:20–')
  await expect(card.locator('[data-key-session="2026-09-20-race"]')).toContainText('20 Sep, in 22 days–25:00–')
})

for (const width of [1280, 390, 320]) {
  test(`the key sessions list their paces and reps in range within their card, at ${String(width)} px`, async ({ page }) => {
    await withJudgedReps(page)
    await page.setViewportSize({ width, height: 900 })
    const { card, intervals } = await openKeySessions(page)
    // Reps at 4:09, 4:27, 4:26, 4:28 and 4:33/km against 4:23-4:38.
    await expect(intervals.getByRole('cell').last()).toHaveText('4 of 5 reps in range')
    const threshold = card.locator('[data-key-session="2026-09-03-time-trial"]')
    const fast = await threshold.getByText('4:00-4:10').boundingBox()
    const slow = await threshold.getByText('4:30-4:46').boundingBox()
    expect(
      fast !== null && slow !== null && slow.y >= fast.y + fast.height,
      `the ranges share a line at ${String(width)} px`,
    ).toBe(true)
    const lines = await threshold.getByText('Threshold 4 x 5 min').evaluate((title) => {
      const word = document.createRange()
      const text = title.firstChild as Text
      word.setStart(text, 0)
      word.setEnd(text, 'Threshold'.length)
      return word.getClientRects().length
    })
    expect(lines, `the title breaks inside a word at ${String(width)} px`).toBe(1)
    const [frame, table] = await Promise.all([card.boundingBox(), card.getByRole('table').boundingBox()])
    expect(
      (table?.x ?? Number.NaN) + (table?.width ?? Number.NaN),
      `the table runs out of its card at ${String(width)} px`,
    ).toBeLessThan((frame?.x ?? Number.NaN) + (frame?.width ?? Number.NaN) - 15)
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  })
}

// The whole row opens it, the chevron at its end too, which the narrowest phones leave out.
test("the chevron at the end of a key session's row opens the session's detail", async ({ page }) => {
  await withJudgedReps(page)
  await page.setViewportSize({ width: 390, height: 900 })
  const { intervals } = await openKeySessions(page)
  await loadSettled(page)
  await intervals.scrollIntoViewIfNeeded()
  const chevron = await intervals.evaluate((row) => {
    const cell = row.lastElementChild
    if (cell === null) throw new Error('no last cell')
    const mark = getComputedStyle(cell, '::after')
    const frame = row.getBoundingClientRect()
    return {
      x: frame.right - parseFloat(mark.right) - parseFloat(mark.width) / 2,
      y: frame.top + parseFloat(mark.top) + parseFloat(mark.height) / 2,
    }
  })
  await page.mouse.click(chevron.x, chevron.y)
  const actual = page.getByRole('dialog', { name: 'Intervals' }).getByTestId('plan-vs-actual')
  await expect(actual.getByText(/^Reps: 4 of 5 on pace, 1 fast by 14 s\/km$/)).toBeVisible()
})

test('Summary opens on what to do today, one column on a phone and two on a desktop', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await withStopRules(page)
  const titles = ['Next session', 'This week', 'Am I on track?', 'The plan']
  const cards = titles.map((name) => page.locator('section', { has: page.getByRole('heading', { level: 2, name, exact: true }) }))
  await page.goto('/plan')
  const [next, week, , plan] = cards as [Locator, Locator, Locator, Locator]
  // The fixture runs end on 28 August, which has both sessions so far of the week's three done.
  await expect(week).toContainText('2 of 3 sessions')
  await expect(plan.locator('[data-session="done"]').first()).toBeVisible()
  for (const width of [1280, 390, 320]) {
    await resizeSettled(page, { width, height: 900 })
    await expect(page.locator('header', { has: page.getByRole('heading', { level: 1 }) })).toContainText('22 days to go')
    await expect(next.getByText(STOP_RULE)).toBeVisible()
    await expect(next.getByRole('img', { name: /^Workout profile: / })).toBeVisible()
    await expect(week.locator('li svg')).toHaveCount(1)
    const [n, w, t, p] = await Promise.all(cards.map((c) => c.boundingBox()))
    if (n == null || w == null || t == null || p == null) throw new Error('a card is not drawn')
    expect(n.y + n.height, 'the week is under the next session').toBeLessThanOrEqual(w.y)
    expect(t.y + t.height, 'the plan is under the verdict').toBeLessThanOrEqual(p.y)
    if (width === 1280) {
      expect(t.y, 'the verdict stands beside the next session').toBe(n.y)
      expect(t.x).toBeGreaterThanOrEqual(n.x + n.width)
    } else {
      expect(w.y + w.height, 'the verdict is under the week').toBeLessThanOrEqual(t.y)
    }
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }

  // A row opens its session over Summary, by keyboard too, and closing it leaves the reader where they were.
  await resizeSettled(page, { width: 390, height: 600 })
  const row = week.getByRole('button', { name: /^Tuesday 25 August Intervals .* run Done$/ })
  for (const button of await week.locator('li button').all())
    expect((await button.boundingBox())?.height, 'a row is a thumb high').toBeGreaterThanOrEqual(44)
  await row.evaluate((button) => button.scrollIntoView({ block: 'center' }))
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled).toBeGreaterThan(0)
  const dialog = page.getByRole('dialog', { name: 'Intervals' })
  for (const close of ['Escape', 'back']) {
    await row.press('Enter')
    await expect(dialog.getByTestId('plan-vs-actual')).toBeVisible()
    await expect(page).toHaveURL(/\/plan\?session=2026-08-25-intervals$/)
    if (close === 'back') await page.goBack()
    else await page.keyboard.press(close)
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(/\/plan$/)
    await expect(row).toBeFocused()
    expect(await page.evaluate(() => window.scrollY), `the page moved on ${close}`).toBe(scrolled)
  }
})

test("Summary's cards line up: profiles in their kind's colour, one set of columns, labels in date order", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // Sunday's session as intervals with a three-word title beside it, and a second checkpoint three days after the trial, its name wider than the strip.
  const longTitle = 'Long run with the club along the river, over the bridges and home through the park, '.repeat(3).trim()
  await page.route(/\/api\/plans\/(?!rules)[^/?]+$/, async (route) => {
    const response = await route.fetch()
    type Session = { id: string; kind: string; title: string; steps: object[] }
    const detail = (await response.json()) as {
      versions: { plan: { checkpoints: object[]; weeks: { sessions: Session[] }[] } }[]
    }
    for (const { plan } of detail.versions) {
      const sessions = plan.weeks.flatMap((w) => w.sessions)
      for (const s of sessions) if (s.kind === 'easy') s.title = 'Easy recovery run'
      const sunday = sessions.find((s) => s.id.startsWith('2026-08-30'))
      if (sunday === undefined) throw new Error('no session on Sunday')
      Object.assign(sunday, {
        kind: 'intervals',
        title: 'Easy recovery run',
        steps: [
          { role: 'warmup', repeat: 1, distance_m: 2000 },
          { role: 'work', repeat: 6, distance_m: 800, speed: { low_mps: 3.2, high_mps: 3.4 } },
          { role: 'recovery', repeat: 6, duration_s: 90 },
        ],
      })
      const long = sessions.find((s) => s.id === '2026-09-06-long')
      if (long === undefined) throw new Error('no long run')
      long.title = longTitle
      plan.checkpoints.push({ session_id: '2026-09-06-long', description: '', target_time_s: 4300, result_time_s: null })
    }
    await route.fulfill({ response, json: detail })
  })
  await page.route(/\/api\/plans\/[^/]+\/odds/, async (route) => {
    const point = { local_date: '2026-08-29', version: 1, target_time_s: 1500, race_date: '2026-09-20', probability: 0.4 }
    await route.fulfill({ json: { points: [point], reason: null, races: null } })
  })
  await page.goto('/plan')
  const section = (name: string) => page.locator('section', { has: page.getByRole('heading', { level: 2, name, exact: true }) })
  await expect(section('This week')).toContainText('2 of 3 sessions')
  await expect(section('Am I on track?')).toContainText('About 40%')
  await expect(page.getByRole('img', { name: /^Plan phases/ })).toHaveAccessibleName(
    new RegExp(`checkpoint 3 Sep, Five kilometre time trial 25:20; checkpoint 6 Sep, ${longTitle} 1:11:40;`),
  )
  for (const width of [1280, 390, 320]) {
    await resizeSettled(page, { width, height: 900 })
    const labels = await page.locator('[data-label="checkpoint"]').evaluateAll((anchors) =>
      anchors.map((a) => {
        const text = (a.firstElementChild as HTMLElement).getBoundingClientRect()
        const strip = (a.closest('[role="img"]') as HTMLElement).getBoundingClientRect()
        return {
          mark: a.getBoundingClientRect().x,
          line: Math.round(a.getBoundingClientRect().y),
          out: Math.max(strip.left - text.left, text.right - strip.right),
          date: Math.max(...[...(a.firstElementChild as HTMLElement).children].map((c) => c.getBoundingClientRect().right)) - strip.right,
        }
      }),
    )
    expect(labels).toHaveLength(2)
    expect(Math.max(...labels.map((l) => l.date)), `a label's date leaves the strip at ${String(width)} px`).toBeLessThanOrEqual(1)
    expect(Math.max(...labels.map((l) => l.out)), `a label leaves the strip at ${String(width)} px`).toBeLessThanOrEqual(1)
    const [first, second] = labels.toSorted((a, b) => a.mark - b.mark)
    expect(first?.line, `the first checkpoint's label is over the second's at ${String(width)} px`).toBeLessThan(second?.line ?? 0)
    // The rows and the figures fit their lines down to 390 px.
    if (width === 320) continue
    const week = await section('This week').evaluate((card) => {
      const rows = [...card.querySelectorAll('li > button')]
      const box = (el: Element | null | undefined) => el?.getBoundingClientRect() ?? new DOMRect()
      return {
        lengths: new Set(rows.map((r) => Math.round(box(r.children[2]).x))).size,
        titles: rows.map((r) => {
          const range = document.createRange()
          range.selectNodeContents(r.children[1] as Element)
          return new Set([...range.getClientRects()].map((q) => Math.round(q.y))).size
        }),
        countsEnd: Math.round(Math.max(...[...card.querySelectorAll('h2 + span > span')].map((c) => box(c).right))),
        rowsEnd: Math.round(box(rows[0]).right),
        bar: rows.map((r) => getComputedStyle(r.children[1] as Element).borderLeftColor),
        work: rows.map((r) => [...r.querySelectorAll('[data-role="work"]')].map((s) => getComputedStyle(s).fill)),
      }
    })
    const at = `at ${String(width)} px`
    expect(week.lengths, `the lengths start at one place ${at}`).toBe(1)
    expect(week.titles, `a three-word title takes one line ${at}`).toEqual([1, 1, 1])
    expect(week.countsEnd, `the counts end at the rows' edge ${at}`).toBe(week.rowsEnd)
    expect(week.work.at(-1), `the reps are drawn in their kind's colour ${at}`).toEqual(Array<string>(6).fill(week.bar.at(-1) ?? ''))
    const values = await section('Am I on track?').locator('dl').first().locator('dt + dd').evaluateAll((d) => d.map((v) => Math.round(v.getBoundingClientRect().y)))
    expect(values, `three figures ${at}`).toHaveLength(3)
    expect(new Set(values).size, `the figures share a line ${at}`).toBe(1)
  }
  // Every other profile, the calendar's and the full one in a session's dialog: none falls back to SVG's black.
  await openTab(page, 'Schedule')
  const profiles = page.locator('[data-mark="segment"]:visible')
  await expect(profiles.first()).toBeVisible()
  expect(await profiles.evaluateAll((s) => s.map((r) => getComputedStyle(r).fill))).not.toContain('rgb(0, 0, 0)')
})

for (const { followed, chance } of [
  { followed: false, chance: true },
  { followed: true, chance: true },
  { followed: false, chance: false },
]) {
  test(`Summary's cards keep their height while their data loads, ${followed ? 'with a run' : 'and no run'} since the version and ${chance ? 'a' : 'no'} chance`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(/^http:\/\/[^/]+\/api\/(activities\?|predictions\/history|efforts)/, async (route) => {
      await held
      await route.continue()
    })
    // The fixture's newest run is the one the version was written from.
    if (followed) {
      await page.route(/\/api\/predictions\/history\?/, async (route) => {
        await held
        const response = await route.fetch()
        const history = (await response.json()) as { points: { start_time_utc: string }[] }
        const last = history.points.at(-1)
        if (last === undefined) throw new Error('no prediction history')
        history.points.push({ ...last, start_time_utc: new Date(Date.parse(last.start_time_utc) + 86_400_000).toISOString() })
        await route.fulfill({ response, json: history })
      })
    }
    // Titles that fit beside a planned distance but not beside the longer `7.5 km run` and `Missed ✗`.
    await page.route(/\/api\/plans\/(?!rules)[^/?]+$/, async (route) => {
      const response = await route.fetch()
      const detail = (await response.json()) as { versions: { plan: { weeks: { sessions: { title: string }[] }[] } }[] }
      for (const { plan } of detail.versions)
        for (const { sessions } of plan.weeks) for (const session of sessions) session.title = 'Tempo 3 x 8 min'
      await route.fulfill({ response, json: detail })
    })
    // The server's reason for an athlete with too little history, its longest, as `tests/test_goal_odds.py` has it.
    const reason = 'It needs 365 days soon followed by a race or an all-out run, and has 336.'
    await page.route(/\/api\/plans\/[^/]+\/odds/, async (route) => {
      await held
      const point = { local_date: '2026-08-29', version: 1, target_time_s: 1500, race_date: '2026-09-20', probability: 0.4 }
      await route.fulfill({ json: chance ? { points: [point], reason: null, races: null } : { points: [], reason, races: null } })
    })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('/plan')
    const heights = () =>
      page.locator('[data-plan-panel="summary"] section').evaluateAll((sections) =>
        sections
          .filter((s) => ['This week', 'Am I on track?', 'The plan'].includes(s.querySelector('h2')?.textContent ?? ''))
          .map((s) => Math.round(s.getBoundingClientRect().height)),
      )
    await expect(page.getByRole('heading', { level: 2, name: 'This week' })).toBeVisible()
    await expect(page.getByRole('listitem').getByText('Tempo 3 x 8 min')).toHaveCount(3)
    await expect(page.getByText('2 of 3 sessions')).toHaveCount(0)
    await layoutSettled(page)
    const loading = await heights()
    expect(loading).toHaveLength(3)
    release()
    await expect(page.getByText('2 of 3 sessions')).toBeVisible()
    await expect(page.locator('[data-plan-panel="summary"]').getByText(/^plan's trend \d/)).toBeVisible()
    await expect(page.getByText(chance ? 'About 40%' : `No chance yet. ${reason}`)).toBeVisible()
    await layoutSettled(page)
    // Why there is no chance is said in the open once it is known, and nothing holds its room before.
    if (chance) expect(await heights()).toEqual(loading)
    else expect((await heights()).filter((height, i) => height !== loading[i])).toHaveLength(1)
  })
}

test('the aerobic fitness card states heart rate at reference pace from the trend, on a phone and a desktop', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plan?tab=progression')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Is the base growing?' }) })
  const heartRate = card.getByText(/^Heart rate at \d+:\d\d\/km$/)
  await expect(heartRate).toBeVisible()
  // The newest run's smoothed value, as /api/trends serves it.
  const trends = (await (await page.request.get('/api/trends')).json()) as {
    items: { hr_at_median_smoothed_bpm: number | null }[]
  }
  const newest = trends.items.map((p) => p.hr_at_median_smoothed_bpm).filter((v) => v !== null).at(-1)
  expect(newest, 'the e2e store has a run with heart rate at reference pace').toBeDefined()
  await expect(heartRate.locator('xpath=ancestor::dt/following-sibling::dd[1]')).toHaveText(
    `${String(Math.round(newest ?? 0))} bpm`,
  )
  await expect(card.getByText('Long-run decoupling', { exact: true })).toBeVisible()
  // Under the figures, the chart of what was measured and what the plan expects.
  const chart = card.getByRole('img', { name: /^Aerobic fitness from / })
  await expect(chart).toBeVisible()
  await expect(chart.locator('[data-panel="heart-rate"] [data-mark="measured"]').first()).toBeVisible()
  await expect(chart.locator('[data-panel="vo2max"] [data-mark="expected"]')).toBeVisible()
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(heartRate).toBeVisible()
  await expect(chart).toBeVisible()
})

test('the Progression cards keep their places when late answers arrive, and on a desktop the pair starts its questions, titles and keys on one line', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // The prediction history and the plan's own runs wait until released.
  let release = () => {}
  let released = Promise.resolve()
  await page.route(/\/api\/activities\?.*from=2026-08-17/, async (route) => {
    await released
    await route.continue()
  })
  // The five fixture runs are too few for a best-efforts range, so one is
  // added on the second load.
  let withRange = false
  await page.route(/\/api\/predictions\/history\?/, async (route) => {
    await released
    const response = await route.fetch()
    const history = (await response.json()) as {
      points: { best_efforts_s: number | null; best_efforts_low_s: number | null; best_efforts_high_s: number | null }[]
    }
    for (const p of withRange ? history.points : []) {
      if (p.best_efforts_s === null) continue
      p.best_efforts_low_s = p.best_efforts_s * 0.94
      p.best_efforts_high_s = p.best_efforts_s * 1.04
    }
    await route.fulfill({ response, json: history })
  })
  // Each card's top under the first card's and its height, but for the last, under which nothing can move.
  const places = () =>
    page.locator('[data-plan-panel="progression"] section').evaluateAll((sections) => {
      const from = sections[0]?.getBoundingClientRect().top ?? 0
      return sections.slice(0, -1).map((section) => {
        const { top, height } = section.getBoundingClientRect()
        return `${section.querySelector('h2, h3')?.textContent ?? ''} at ${(top - from).toFixed(0)}, ${height.toFixed(0)} high`
      })
    })
  const atEachWidth = async () => {
    const found: Record<number, string[]> = {}
    for (const width of [360, 390, 1440]) {
      await resizeSettled(page, { width, height: 900 })
      found[width] = await places()
    }
    return found
  }
  const card = (name: string) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
  const box = async (locator: Locator) => {
    const b = await locator.boundingBox()
    expect(b, 'laid out').not.toBeNull()
    return b ?? { x: 0, y: 0, width: 0, height: 0 }
  }
  for (withRange of [false, true]) {
    released = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/plan?tab=progression')
    await expect(card('Is the base growing?').getByRole('img', { name: /^Aerobic fitness from / })).toBeVisible()
    await expect(card('Am I getting faster?').getByRole('status').filter({ hasText: 'Loading the measured predictions.' })).toBeVisible()
    await expect(card('Am I doing the work?').getByRole('status')).toHaveText('Loading the runs done on these days.')
    const waiting = await atEachWidth()
    release()
    await loadSettled(page)
    await expect(card('Am I getting faster?').locator('[data-part="stats"]')).toContainText(withRange ? 'Two in three fall within' : 'No range yet')
    expect(await atEachWidth(), `the cards while loading and after, ${withRange ? 'with' : 'without'} a trend range`).toEqual(waiting)
  }

  await resizeSettled(page, { width: 1280, height: 900 })
  const [aerobic, fitness] = [card('Is the base growing?'), card('Am I fresh enough?')]
  const [aBox, bBox] = [await box(aerobic), await box(fitness)]
  expect(bBox.x, 'the two stand side by side').toBeGreaterThan(aBox.x + aBox.width)
  const title = (of: Locator) => of.getByRole('heading', { level: 2 })
  for (const [what, a, b] of [
    ['cards', aerobic, fitness],
    ['titles', title(aerobic), title(fitness)],
    ['keys', aerobic.locator('[data-part="key"]'), fitness.locator('[data-part="key"]')],
    ['plots', aerobic.locator('[data-part="panel"]'), fitness.locator('[data-part="panel"]')],
  ] as const) {
    expect(Math.abs((await box(a)).y - (await box(b)).y), `the pair's ${what} on one line`).toBeLessThanOrEqual(1)
  }
  // A chart starts on its card's text edge, where the title does.
  for (const c of [aerobic, fitness]) {
    const rule = c.locator('[data-chart] svg[role="img"] line').first()
    expect(Math.abs((await box(rule)).x - (await box(title(c))).x), 'the plot on the text edge').toBeLessThanOrEqual(1)
  }
})

test('Training done switches by pointer and by keyboard, keeps its choice in the URL, and prints all six views', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto('/plan?tab=progression')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Am I doing the work?' }) })
  const view = (name: string) => card.locator(`[data-view="${name}"]`)
  const measure = card.getByRole('group', { name: 'Measure' })
  await expect(view('distance-week')).toBeVisible()
  await expect(card.locator('[data-view]').filter({ visible: true })).toHaveCount(1)

  await card.getByRole('group', { name: 'Show' }).getByText('Added up').click()
  await expect(view('distance-added')).toBeVisible()
  await expect(page).toHaveURL(/tab=progression&view=added$/)
  await measure.getByRole('radio', { name: 'Distance' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(view('load-added')).toBeVisible()
  await expect(measure.getByRole('radio', { name: 'Load' })).toBeFocused()
  await page.reload()
  await expect(view('load-added')).toBeVisible()
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 320 px').toBeLessThanOrEqual(0)

  await page.emulateMedia({ media: 'print' })
  await expect(measure).toBeHidden()
  await expect(card.locator('[data-view]').filter({ visible: true })).toHaveCount(6)
  for (const name of ['Distance per week', 'Load added up', 'Kind of running per week']) {
    await expect(card.getByRole('heading', { level: 4, name })).toBeVisible()
  }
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
  await expect(page.getByRole('heading', { level: 2, name: 'Am I getting faster?' })).toBeVisible()
  await page.goBack()
  await expect(tabs.getByRole('link', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page')

  // An unknown tab is redirected out of the address bar, to Summary.
  await page.goto('/plan?tab=history')
  await expect(page).toHaveURL(/\/plan$/)
  await expect(tabs.getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')
})

test('the All plans tab lists every goal, the active one first, its newest version in the open', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/plan?tab=plans')
  const titles = page.locator('[data-plan-panel="plans"]').getByRole('heading', { level: 3 })
  await expect(titles).toHaveText(['5 km under 25:00', '10 km under 55:00'])
  const newest = goalRow(page, '5 km under 25:00').getByRole('link').first()
  await expect(newest).toHaveAttribute('aria-current', 'page')
  await expect(newest).toHaveText(/^Version 1, .+: The first plan$/)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)
})

test('both PDFs list every version of a goal, the folded older ones included', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await withOlderVersions(page)
  await page.goto('/plan?tab=plans')
  const card = goalRow(page, '5 km under 25:00')
  await expect(card.getByText('2 older versions')).toBeVisible()
  await expect(card.getByRole('link', { name: /^Version 1/ })).toBeHidden()

  // The PDFs are saved from Summary; every tab prints, All plans included.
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
  await expect(page.getByRole('heading', { level: 2, name: 'Am I getting faster?' })).toBeVisible()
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
  const keys = page.getByRole('heading', { level: 2, name: 'Key sessions' })
  await keys.evaluate((heading) => heading.scrollIntoView())
  const pinned = await tabs.boundingBox()
  const heading = await keys.boundingBox()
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
const CHARTS: readonly [path: string, titles: string[]][] = [
  ['/plan?tab=progression', ['Am I getting faster?', 'Is the base growing?', 'Am I fresh enough?', 'Am I doing the work?', 'The 8 weeks before the plan']],
  ['/plan?tab=progression&view=added', ['Am I doing the work?']],
  ['/plan?tab=progression&training=load', ['Am I doing the work?']],
  ['/plan?tab=progression&training=zones', ['Am I doing the work?']],
  ['/plan?tab=progression&training=kind', ['Am I doing the work?']],
]

/** A plan card by its title, and its one visible chart. */
function chartIn(page: Page, title: string): { card: Locator; svg: Locator } {
  const card = page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  return { card, svg: card.locator('[data-chart] svg[role="img"]').filter({ visible: true }).first() }
}

for (const [path, titles] of CHARTS) {
  test(`every chart on ${path} reads out the week or the day under the pointer`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
    await page.setViewportSize({ width: 1280, height: 900 })
    // The fixture runs, all inside the plan, moved eight weeks back for the weeks before it.
    await page.route(/\/api\/activities\?.*from=2026-06-22/, (route) => leadInRuns(route))
    await page.goto(path)
    for (const title of titles) {
      const { card, svg } = chartIn(page, title)
      // The weeks before the plan are folded.
      if (title.startsWith('The 8 weeks')) await card.locator('summary').click()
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
  })
}

test('a printed plan carries no readout', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/plan?tab=progression')
  // Laid out for paper first, so the pointer lands on the chart as printed.
  await page.emulateMedia({ media: 'print' })
  const { card, svg } = chartIn(page, 'Am I doing the work?')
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
    // A late answer moves a chart, and a tap on where it was reads another day.
    await loadSettled(page)
    const { card, svg } = chartIn(page, 'Am I doing the work?')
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

    // A checkpoint's long name wraps inside its readout.
    await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replaceAll('Five kilometre time trial', 'All out in the park with the club on a flat and quiet loop')
      await route.fulfill({ response, body })
    })
    await page.reload()
    await loadSettled(page)
    await page.locator('[data-mark="checkpoint"][data-session="2026-09-03-time-trial"]').tap()
    const trajectory = page.getByTestId('plan-trajectory-readout')
    await expect(trajectory).toContainText('quiet loop, 5 km 25:20')
    const right = await trajectory.evaluate((box) =>
      Math.max(...[box, ...box.querySelectorAll('*')].map((el) => el.getBoundingClientRect().right)),
    )
    expect(right).toBeLessThanOrEqual(360)
  })
})

test("an older version's row spans its card, its date whole and clear of the status pill", async ({ page }) => {
  // A date outside the current year is written with its year, the longest a
  // row holds. The store stamps the version with the day the suite runs, so
  // any past year will do.
  await page.clock.setFixedTime(new Date('2025-01-10T12:00:00'))
  await withOlderVersions(page)
  await page.goto('/plan?tab=plans')
  const card = goalRow(page, '5 km under 25:00')
  await card.getByText('2 older versions').click()
  const row = card.getByRole('link', { name: /^Version 1/ })
  for (const width of [1440, 390, 320]) {
    await resizeSettled(page, { width, height: 900 })
    const [rowWidth, listWidth] = await row.evaluate((a) => [
      a.getBoundingClientRect().width,
      a.closest('ol')?.getBoundingClientRect().width ?? Infinity,
    ])
    expect(rowWidth, `at ${String(width)} px the row stops short of the card`).toBeGreaterThanOrEqual(listWidth ?? Infinity)
    const date = await row.getByText(/^\d+ \w+ \d{4}$/).evaluate((el) => {
      const text = document.createRange()
      text.selectNodeContents(el)
      const rects = [...text.getClientRects()]
      return { lines: rects.length, right: Math.max(...rects.map((r) => r.right)) }
    })
    if (width >= 390) expect(date.lines, `at ${String(width)} px the date breaks`).toBe(1)
    const pill = await row.getByText('Superseded', { exact: true }).boundingBox()
    expect(date.right, `at ${String(width)} px the date meets the pill`).toBeLessThanOrEqual(pill?.x ?? 0)
  }
})

test('the calendar opens this week and the next, fits every width, and the back button returns to a week opened', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  // A folded week whose titles take several lines, on a desktop too.
  await page.route(/\/api\/plans\/e2e-[^/?]+$/, async (route) => {
    const response = await route.fetch()
    const detail = (await response.json()) as {
      versions: { plan: { weeks: { sessions: { id: string; title: string }[] }[] } }[]
    }
    for (const session of detail.versions.flatMap((v) => v.plan.weeks.flatMap((w) => w.sessions)))
      if (session.id === '2026-09-15-easy') session.title = 'Easy run along the river and home '.repeat(8).trim()
    await route.fulfill({ response, json: detail })
  })
  await page.goto('/plan?tab=schedule')
  const calendar = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Calendar' }) })
  const first = calendar.getByRole('button', { name: /^Friday 21 August, Easy/ })
  await expect(calendar.getByRole('button', { name: /^Sunday 6 September, Long run/ })).toBeVisible()
  await expect(first).toBeHidden()
  // A press on a session's title, which the row's button lies over.
  await calendar.locator('[data-week="1"]').getByText('Long run').first().click({ force: true })
  await expect(first).toBeVisible()
  await expect(page).toHaveURL(/week=2026-08-17/)
  for (const width of [1280, 390, 320]) {
    await resizeSettled(page, { width, height: 900 })
    // Three days across on a desktop, one under the other on a phone.
    const tops = await calendar
      .locator('[data-week="3"] time')
      .evaluateAll((all) => new Set(all.map((t) => Math.round(t.getBoundingClientRect().top))).size)
    expect(tops, `the days' rows at ${String(width)} px`).toBe(width === 1280 ? 1 : 3)
    // Open or folded, the phase stands beside the week's name on the first line, and the distance ends the line of the dates.
    const headings = await calendar.locator('[data-week]').evaluateAll((weeks) =>
      weeks.map((week) => {
        const [name, phase, dates] = [...week.querySelectorAll('h3 span')].map((el) => el.getBoundingClientRect())
        const distance = week.querySelector('h3 + p')?.getBoundingClientRect()
        if (!name || !phase || !dates || !distance) return 'not drawn'
        const middle = (box: DOMRect) => box.top + box.height / 2
        const near = (a: DOMRect, b: DOMRect) => Math.abs(middle(a) - middle(b)) < 4
        const row = week.querySelector('h3')?.parentElement?.getBoundingClientRect()
        return near(name, phase) && near(dates, distance) && row !== undefined && name.top - row.top < 6
      }),
    )
    expect(headings, `the weeks' headings at ${String(width)} px`).toEqual(headings.map(() => true))
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(scroll, `the page scrolls sideways at ${String(width)} px`).toBeLessThanOrEqual(0)
  }

  await page.goto('/records')
  await page.goBack()
  await expect(first).toBeVisible()
})
