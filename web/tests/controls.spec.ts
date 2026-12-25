import type { Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

/**
 * What the shared controls and label type promise and only a browser can
 * measure: the height a control is drawn at and the height it can be
 * touched at, where a card puts its controls, and which glyphs the figure
 * font hands out. Needs no particular run in the store.
 */

const PHONE = { width: 390, height: 844 }
const DRAWN = 36
const TOUCH = 44

async function open(page: Page, path: string, title: string): Promise<void> {
  await page.goto(path)
  await page.getByRole('heading', { level: 1, name: title }).waitFor()
  await page.waitForLoadState('networkidle')
}

/**
 * How tall the area over an element's middle is in which a press reaches
 * the element's own control: itself, or its label's input.
 */
async function touchHeight(target: Locator): Promise<number> {
  await target.scrollIntoViewIfNeeded()
  return target.evaluate((el) => {
    const control = el.closest('label, button, a, select, input') ?? el
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2
    const hits = (y: number) => {
      const hit = document.elementFromPoint(x, y)
      return hit !== null && control.contains(hit)
    }
    const middle = box.y + box.height / 2
    let top = middle
    while (hits(top - 0.5)) top -= 0.5
    let bottom = middle
    while (hits(bottom + 0.5)) bottom += 0.5
    return bottom - top
  })
}

/** A field keeps its touch area inside its own box, as clear borders its background is clipped out of. */
async function drawnHeight(target: Locator): Promise<number> {
  return target.evaluate((el) =>
    getComputedStyle(el).backgroundClip === 'padding-box' ? el.clientHeight : el.getBoundingClientRect().height,
  )
}

const CONTROLS: { path: string; title: string; controls: [string, (page: Page) => Locator][] }[] = [
  {
    path: '/records',
    title: 'Records',
    controls: [['a pill', (p) => p.getByRole('group', { name: 'Period' }).getByText('All time')]],
  },
  {
    path: '/activities',
    title: 'Activities',
    controls: [
      ['a sort pill', (p) => p.getByRole('group', { name: 'Sort activities' }).getByRole('button').first()],
      ['the filter button', (p) => p.getByRole('button', { name: /^Filter/ })],
    ],
  },
  {
    path: '/distributions',
    title: 'Distributions',
    controls: [
      ['joined buttons', (p) => p.getByText('Kilometres', { exact: true })],
      ['a select', (p) => p.getByRole('combobox', { name: 'Variable' })],
    ],
  },
]

for (const { path, title, controls } of CONTROLS) {
  const names = controls.map(([name]) => name).join(' and ')
  test(`on ${title}, ${names} drawn ${String(DRAWN)}px tall and touched at ${String(TOUCH)}px`, async ({ page }) => {
    await page.setViewportSize(PHONE)
    await open(page, path, title)
    for (const [name, find] of controls) {
      const target = find(page)
      expect(await drawnHeight(target), `${name}, drawn`).toBeCloseTo(DRAWN, 0)
      expect(await touchHeight(target), `${name}, touched`).toBeCloseTo(TOUCH, 0)
    }
  })
}

test('a row of pills opens with its choice in view, without moving the page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  // Eight years, the oldest off the right end of the row.
  const years = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019]
  await page.route('**/api/records/seasons', async (route) => {
    const records = (await (await page.request.get('/api/records')).json()) as { items: object[] }
    await route.fulfill({ json: { items: years.map((year) => ({ ...records.items[0], year, is_record: false })) } })
  })
  await open(page, '/records?year=2019', 'Records')
  const row = page.getByRole('group', { name: 'Period' })
  await expect(row.getByText('2019', { exact: true })).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test('digits are one width in a column and the colon between them keeps its own', async ({ page }) => {
  await open(page, '/records', 'Records')
  const widths = await page.evaluate(async () => {
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;white-space:pre;font-size:100px;font-family:var(--font-figures)'
    document.body.append(probe)
    const width = (text: string) => {
      probe.textContent = text
      return probe.getBoundingClientRect().width
    }
    width('0:')
    await Promise.all([...document.fonts].map((font) => font.load()))
    const plain = (text: string) => {
      probe.style.fontFamily = 'var(--font-text)'
      const w = width(text)
      probe.style.fontFamily = 'var(--font-figures)'
      return w
    }
    return {
      digits: [...'0123456789'].map(width),
      marks: [...':.,%'].map((c) => [width(c), plain(c)]),
      plainDigits: [...'01'].map(plain),
    }
  })
  // The face's own digits are not one width, or this would prove nothing.
  expect(Math.abs((widths.plainDigits[0] ?? 0) - (widths.plainDigits[1] ?? 0))).toBeGreaterThan(5)
  for (const w of widths.digits) expect(w).toBeCloseTo(widths.digits[0] ?? 0, 1)
  for (const [figures, plain] of widths.marks) expect(figures).toBeCloseTo(plain ?? 0, 1)
})

test('no text outside a command or a path is in a typewriter font', async ({ page }) => {
  for (const [path, title] of [['/', 'Overview'], ['/records', 'Records'], ['/trends', 'Trends']] as const) {
    await open(page, path, title)
    const mono = await page.evaluate(() =>
      [...document.querySelectorAll('#root *')]
        .filter((el) => el.closest('code, pre') === null && /mono/i.test(getComputedStyle(el).fontFamily))
        .map((el) => el.outerHTML.slice(0, 120)),
    )
    expect(mono).toEqual([])
  }
})
