import { expect, test, type Page } from '@playwright/test'

/**
 * Layout of the lists and tables: the separator dots and the splits table.
 * All of it is CSS, which jsdom does not lay out.
 */

const REFERENCE_ACTIVITY = '854fd775d479ca9f'
/** The interval session of 25 August, with named stops, reps and recoveries. */
const INTERVALS_ACTIVITY = '6116b2e90f551a6c'
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

/** An age grade and a track run at the watch's distance, which the fixtures have none of, are what wrap a row on a phone. */
async function lengthenEveryRecord(page: Page): Promise<void> {
  const age_grade = { grade: 0.752, sex: 'male', standard_s: 1 }
  await page.route('**/api/records', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { items: object[] }
    const items = body.items.map((item) => ({ ...item, age_grade, is_uncorrected_track: true }))
    await route.fulfill({ response, json: { ...body, items } })
  })
}

/** Each separator dot that shows on the first thing of its line. */
async function lineStartingDots(page: Page, run: string, fragment: string): Promise<{ lines: number; dots: string[] }> {
  return page.locator(run).evaluateAll((runs, selector) => {
    let lines = 0
    const dots: string[] = []
    for (const element of runs) {
      const left = element.getBoundingClientRect().left
      const clip = /inset\(0px 0px 0px ([\d.]+)px\)/.exec(getComputedStyle(element).clipPath)
      const visibleFrom = left + Number(clip?.[1] ?? 0)
      let top = -Infinity
      let first = true
      for (const item of element.querySelectorAll<HTMLElement>(selector)) {
        const box = item.getBoundingClientRect()
        if (box.width === 0) continue
        const startsLine = box.top > top + 2
        top = box.top
        if (!startsLine) continue
        if (!first) lines += 1
        first = false
        const separator = item.querySelector('[aria-hidden="true"]')
        const generated = getComputedStyle(item, '::before').content
        const dotRight = separator
          ? separator.getBoundingClientRect().right
          : generated.includes('·')
            ? box.left + 1
            : -Infinity
        if (dotRight > visibleFrom + 0.5) dots.push(item.textContent ?? '')
      }
    }
    return { lines, dots }
  }, fragment)
}

test('no wrapped line of a record starts with a separator dot', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await lengthenEveryRecord(page)
  await page.goto('/records')
  await page.getByText('Track, watch distance').first().waitFor()

  const found = await lineStartingDots(page, 'ol li > button > span:nth-child(3)', ':scope > span')
  expect(found.lines, 'no row wraps, so this test proves nothing').toBeGreaterThan(0)
  expect(found.dots).toEqual([])
})

test('the runs of a Distributions bucket keep their date and time on one line at 960 px', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 900 })
  await page.route('**/api/distributions', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { runs: object[] }
    const runs = body.runs.map((run) => ({ ...run, start_time_utc: '2026-08-26T18:44:00Z', utc_offset_s: 7200 }))
    await route.fulfill({ response, json: { ...body, runs } })
  })
  await page.goto('/distributions?variable=distance')
  const chart = page.getByRole('listbox', { name: /^Distance, runs per bucket$/ })
  await chart.locator('canvas').waitFor()
  await chart.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')

  const labels = page.locator('ol li > a > span:first-child')
  await expect(labels.first()).toHaveText('Wed 26 Aug 2026 20:44')
  const lines = await labels.evaluateAll((elements) =>
    elements.map((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getClientRects().length
    }),
  )
  for (const count of lines) expect(count).toBe(1)
})

test('the splits table fits a phone with split, pace, bar and heart rate', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await page.goto(`/activities/${REFERENCE_ACTIVITY}`)
  const table = page.locator('table').filter({ hasText: 'Split' })
  await table.waitFor()

  await expect(table.locator('th:visible')).toHaveText(['Split', 'Pace', 'Pace, relative', 'Heart rate'])
  const overflow = await table.evaluate((element) => {
    const wrap = element.parentElement as HTMLElement
    return wrap.scrollWidth - wrap.clientWidth
  })
  expect(overflow).toBeLessThanOrEqual(0)

  // The rows start and end on the page's text edge.
  const title = (await page.getByRole('heading', { name: 'Splits' }).boundingBox())!
  const edges = await table.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => {
      const cells = [...row.children].filter((cell) => cell.getBoundingClientRect().width > 0)
      const [first, last] = [cells[0], cells[cells.length - 1]]
      if (first === undefined || last === undefined) throw new Error('a row has no visible cell')
      return {
        left: first.getBoundingClientRect().left + parseFloat(getComputedStyle(first).paddingLeft),
        right: last.getBoundingClientRect().right - parseFloat(getComputedStyle(last).paddingRight),
      }
    }),
  )
  for (const { left, right } of edges) {
    expect(left).toBeCloseTo(title.x, 0)
    expect(right).toBeCloseTo(PHONE.width - title.x, 0)
  }
})

test('the splits table shows every column on desktop, and fits its box at any width', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await page.goto(`/activities/${INTERVALS_ACTIVITY}`)
  const table = page.locator('table').filter({ hasText: 'Split' })
  await table.waitFor()

  await expect(table.locator('th:visible')).toHaveText([
    'Split',
    'Distance',
    'Time',
    'Pace',
    'Pace, relative',
    'Heart rate',
    'Cadence',
    'Elevation',
  ])
  // Named stops, bold reps and long lap names make this run's table the
  // widest, and none of it may need scrolling to; a box too narrow for the
  // eight columns, as beside the map at 1024 px, shows four.
  const overflow = () =>
    table.evaluate((element) => {
      const wrap = element.parentElement as HTMLElement
      return wrap.scrollWidth - wrap.clientWidth
    })
  expect(await overflow()).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1024, height: 800 })
  await expect(table.locator('td:visible').nth(3)).toContainText('bpm')
  expect(await overflow()).toBeLessThanOrEqual(0)
})
