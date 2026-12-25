import { expect, test, type Page } from '@playwright/test'

/**
 * A row of `components/Stat`s in a browser: its numbers share one line
 * whichever label wraps. All of it is CSS, which jsdom does not lay out.
 */

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

interface Figure {
  label: string
  /** The left edge of the figure's column, and the right. */
  left: number
  columnRight: number
  /** The bottom of the label, and the top and right edge of the number. */
  labelBottom: number
  numberTop: number
  right: number
  size: string
  unitColour: string | null
}

/** Every visible group's figures in the order they are drawn, and the right edge each has to stay inside. */
async function groups(page: Page): Promise<{ right: number; figures: Figure[] }[]> {
  return page.locator('dl[data-count]').evaluateAll((lists) =>
    lists
      .filter((list) => list.checkVisibility())
      .map((list) => ({
        right: list.getBoundingClientRect().right,
        figures: [...list.children]
          .sort((a, b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order))
          .map((stat) => {
            const [label, value] = [stat.querySelector('dt'), stat.querySelector('dd')]
            const [number, unit] = [value?.children[0], value?.children[1]]
            if (label == null || value == null || number === undefined) throw new Error('a stat without a label or a number')
            return {
              label: label.textContent ?? '',
              left: stat.getBoundingClientRect().left,
              columnRight: stat.getBoundingClientRect().right,
              labelBottom: label.getBoundingClientRect().bottom,
              numberTop: number.getBoundingClientRect().top,
              right: (unit ?? number).getBoundingClientRect().right,
              size: getComputedStyle(number).fontSize,
              unitColour: unit === undefined ? null : getComputedStyle(unit).color,
            }
          }),
      })),
  )
}

/**
 * The figures of each line of a group, from figures in drawn order. A line
 * ends where the next figure starts no further right, so where a number
 * stands on its line does not decide which line it is on.
 */
function lines(figures: Figure[]): Figure[][] {
  const out: Figure[][] = []
  for (const f of figures) {
    const line = out.at(-1)
    const previous = line?.at(-1)
    if (line === undefined || previous === undefined || f.left <= previous.left) out.push([f])
    else line.push(f)
  }
  return out
}

async function expectAligned(page: Page, where: string): Promise<void> {
  const all = await groups(page)
  expect(all.length, `${where} draws stats`).toBeGreaterThan(0)
  for (const group of all) {
    for (const line of lines(group.figures)) {
      const names = line.map((f) => f.label).join(', ')
      const spread = (of: (f: Figure) => number) => Math.max(...line.map(of)) - Math.min(...line.map(of))
      expect(spread((f) => f.numberTop), `${where}: the numbers of ${names}`).toBeLessThanOrEqual(1)
      expect(spread((f) => f.labelBottom), `${where}: the labels of ${names}`).toBeLessThanOrEqual(1)
    }
    for (const f of group.figures) {
      expect(f.right, `${where}: ${f.label} stays inside its row`).toBeLessThanOrEqual(group.right + 1)
      expect(f.right, `${where}: ${f.label} stays inside its column`).toBeLessThanOrEqual(f.columnRight + 1)
      expect(['18px', '24px'], `${where}: ${f.label} is one of the two sizes`).toContain(f.size)
    }
  }
  const colours = new Set(all.flatMap((g) => g.figures.flatMap((f) => (f.unitColour === null ? [] : [f.unitColour]))))
  expect(colours.size, `${where}: one unit colour`).toBeLessThanOrEqual(1)
}

/** Makes one label of a group wrap, as a long name or a wider font does. */
async function wrapLabel(page: Page, label: string): Promise<void> {
  await page.locator('dl[data-count] dt:visible', { hasText: label }).first().evaluate((dt) => {
    dt.textContent = `${dt.textContent ?? ''} with a name too long for one line of its column, whatever the width it is drawn at here`
  })
}

for (const [name, size] of [['a phone', PHONE], ['a desktop', DESKTOP]] as const) {
  test(`the numbers of a row share one line on ${name}, also beside a label that wraps`, async ({ page }) => {
    test.slow()
    await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
    await page.setViewportSize(size)
    for (const [path, label] of [
      ['/', 'Last 4 weeks'],
      ['/trends', 'Average run (VDOT)'],
      ['/plan', 'Chance of 25:00'],
      ['/plan?tab=progression', 'Still to gain'],
    ] as const) {
      await page.goto(path)
      await expect(page.locator('dl[data-count] dt:visible', { hasText: label }).first()).toBeVisible()
      await expectAligned(page, `${path} at ${String(size.width)} px`)
      await wrapLabel(page, label)
      const wrapped = (await groups(page)).flatMap((g) => lines(g.figures)).find((l) => l.some((f) => f.label.startsWith(`${label} with a name`)))
      expect(wrapped?.length, `${path} at ${String(size.width)} px: ${label} has a figure beside it`).toBeGreaterThan(1)
      await expectAligned(page, `${path} at ${String(size.width)} px with a long label`)
    }
  })
}

test("a gap of over ten minutes keeps clear of the figure beside it on a phone", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-29T12:00:00'))
  await page.route(/\/api\/predictions\/history\?/, async (route) => {
    const response = await route.fetch()
    const history = (await response.json()) as { points: { start_time_utc: string; best_efforts_s: number }[] }
    const last = history.points.at(-1)
    if (last === undefined) throw new Error('no prediction history')
    // A newer run than the one the plan's expected line starts from.
    const nextDay = new Date(Date.parse(last.start_time_utc) + 86_400_000).toISOString()
    history.points.push({ ...last, start_time_utc: nextDay, best_efforts_s: last.best_efforts_s - 900 })
    await route.fulfill({ response, json: history })
  })
  await page.setViewportSize({ width: 360, height: 844 })
  await page.goto('/plan')
  await expect(page.locator('dt', { hasText: 'Against plan' }).first().locator('xpath=following-sibling::dd[1]')).toHaveText(/^\d\d:\d\d ahead$/)
  await expectAligned(page, '/plan at 360 px with a long gap')
})
