import { expect, test, type Locator, type Page } from '@playwright/test'
import { BUILT_ORIGIN } from './e2eServers'

/**
 * The card the Plan and the chart pages share, `components/Card`, and the
 * layout of the Distributions controls. All of it is CSS, which jsdom does
 * not lay out, and it runs on the production build, because rules from two
 * stylesheets meet on one element here and only the bundle decides their
 * order.
 */

const CHART_PAGES = ['/', '/trends', '/trends?tab=race-times', '/trends?tab=load', '/records', '/distributions?variable=distance']
const PHONE = { width: 390, height: 844 }

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${BUILT_ORIGIN}${path}`)
  await page.getByRole('heading', { level: 1 }).waitFor()
  await page.locator('main h2').first().waitFor()
  await page.waitForLoadState('networkidle')
}

/** Where the first line of an element's text starts, rather than its box. */
async function textLeft(target: Locator): Promise<number> {
  return target.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return Math.round(range.getBoundingClientRect().left)
  })
}

async function surface(target: Locator): Promise<Record<string, string>> {
  return target.evaluate((el) => {
    const { borderTopLeftRadius, boxShadow, borderTopWidth, backgroundColor } = getComputedStyle(el)
    return { borderTopLeftRadius, boxShadow, borderTopWidth, backgroundColor }
  })
}

const card = (page: Page) => page.locator('main section', { has: page.locator('> h2, > div h2') }).first()

test('the chart pages draw the Plan card, on its text edge at a phone width', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await open(page, '/plan')
  const plan = { edge: await textLeft(card(page).locator('h2').first()), surface: await surface(card(page)) }
  expect(plan.surface.borderTopLeftRadius).toBe('16px')

  for (const path of CHART_PAGES) {
    await open(page, path)
    expect(await surface(card(page)), `the card on ${path}`).toEqual(plan.surface)
    expect(await textLeft(page.getByRole('heading', { level: 1 })), `the title on ${path}`).toBe(plan.edge)
    for (const heading of await page.locator('main h2').all()) {
      expect(await textLeft(heading), `${(await heading.textContent()) ?? ''} on ${path}`).toBe(plan.edge)
    }
  }

  await open(page, '/activities')
  expect(await surface(page.getByRole('list', { name: 'Activities' })), 'the feed').toEqual(plan.surface)
})

test('the keyboard focus ring goes round the whole row of the feed, inside its card', async ({ page }) => {
  await open(page, '/activities')
  const entry = page.locator('main li', { has: page.locator('h2') }).first()
  const link = entry.locator('h2 a')
  await link.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  const ring = await link.evaluate((el) => {
    const { outlineStyle, left, right, width, height } = getComputedStyle(el, '::after')
    return { outlineStyle, left: parseFloat(left), right: parseFloat(right), width: parseFloat(width), height: parseFloat(height) }
  })
  const row = (await entry.boundingBox())!
  const feed = (await page.getByRole('list', { name: 'Activities' }).boundingBox())!
  expect(ring.outlineStyle).toBe('solid')
  expect(ring.width).toBeGreaterThanOrEqual(row.width)
  expect(ring.height).toBeGreaterThanOrEqual(row.height - 1)
  expect(row.x + ring.left).toBeGreaterThanOrEqual(feed.x)
  expect(row.x + row.width - ring.right).toBeLessThanOrEqual(feed.x + feed.width)
})

test('every chart stays inside its card as the window narrows and widens', async ({ page }) => {
  for (const path of CHART_PAGES) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, path)
    for (const width of [1440, 1024, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      // uPlot follows its box through a ResizeObserver, a frame or more later.
      await expect
        .poll(
          () =>
            page.locator('main section canvas, main section svg[role]').evaluateAll((charts) =>
              charts.filter((chart) => {
                const section = chart.closest('section')
                if (section === null || !chart.checkVisibility()) return false
                const style = getComputedStyle(section)
                const box = section.getBoundingClientRect()
                const { left, right } = chart.getBoundingClientRect()
                return (
                  left < box.left + parseFloat(style.paddingLeft) - 1 ||
                  right > box.right - parseFloat(style.paddingRight) + 1
                )
              }).length,
            ),
          { message: `charts outside their card on ${path} at ${String(width)}px` },
        )
        .toBe(0)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `${path} scrolls sideways at ${String(width)}px`).toBeLessThanOrEqual(0)
    }
  }
})

test.describe('the Distributions controls', () => {
  const box = async (target: Locator) => {
    const found = await target.boundingBox()
    if (found === null) throw new Error('a control is not laid out')
    return found
  }

  for (const width of [390, 1440]) {
    test(`stand at one height and fill their columns at ${String(width)}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page, '/distributions?variable=distance&compare=periods&period=custom&from=2026-01-01&to=2026-07-01')

      const heights = await page
        .locator('main select, main input[type="date"], main fieldset label > span')
        .evaluateAll((els) =>
          // A field's box holds its touch area too, as clear borders around what is drawn.
          els.map((el) =>
            getComputedStyle(el).backgroundClip === 'padding-box' ? el.clientHeight : el.getBoundingClientRect().height,
          ),
        )
      // Four selects, two dates and two rows of three buttons.
      expect(heights).toHaveLength(12)
      expect([...new Set(heights)]).toEqual([36])

      const [variable, compare, against] = [
        await box(page.getByLabel('Variable')),
        await box(page.getByLabel('Compare')),
        await box(page.getByRole('combobox', { name: 'Against' })),
      ]
      expect(variable.y).toBe(compare.y)
      expect(variable.width).toBeCloseTo(compare.width, 0)
      expect(against.width).toBeCloseTo(variable.width, 0)
      const [from, to] = [await box(page.getByRole('textbox', { name: 'From' })), await box(page.getByRole('textbox', { name: 'To' }))]
      expect(from.y).toBe(to.y)
    })
  }

  test('leave the chart its heading, higher up a phone than one control a line did', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await open(page, '/distributions?variable=distance')
    await expect(page.getByRole('heading', { level: 2, name: 'Distance' })).toBeVisible()
    const chart = await box(page.getByRole('listbox'))
    expect(chart.y).toBeLessThan(500)
  })
})

test('a bucket lists its runs on a card whose band reaches the card edges', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await open(page, '/distributions?variable=distance')
  const chart = page.getByRole('listbox')
  await chart.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  const band = page.getByRole('heading', { level: 2, name: /^All runs, / })
  await band.waitFor()
  const edges = await band.evaluate((el) => {
    const list = el.closest('section')?.parentElement
    if (list == null) throw new Error('the list has no card')
    const [a, b] = [el.getBoundingClientRect(), list.getBoundingClientRect()]
    return { left: a.left - b.left, right: b.right - a.right, top: a.top - b.top, card: getComputedStyle(list).borderTopLeftRadius }
  })
  expect(edges).toEqual({ left: 0, right: 0, top: 0, card: '16px' })
})
