import { expect, test, type Page } from '@playwright/test'
import type { components } from '../src/api/schema'
import { CHART_HEIGHT_PX } from '../src/charts/chartHeights'
import { BUILT_ORIGIN } from './e2eServers'

/**
 * That the charts look alike: four heights, one rule colour, 11px axis text,
 * the scale on the right and the legend above. Layout and computed styles,
 * which jsdom does not have, so it runs on the production build.
 */

/** The four heights a chart may have, as the design states them. */
const SPEC_HEIGHTS = { small: 112, normal: 176, tall: 224, hero: 320 }
const HEIGHTS = Object.values(SPEC_HEIGHTS)

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${BUILT_ORIGIN}${path}`)
  await page.getByRole('heading', { level: 1 }).waitFor()
  await page.waitForLoadState('networkidle')
}

/** Each chart's canvas or SVG, measured: not the maps, the route's trace or a session's profile. */
async function charts(page: Page) {
  return page.locator('main').evaluate((main) =>
    [...main.querySelectorAll<HTMLElement | SVGElement>('.uplot, svg[role="img"]')]
      .filter((chart) => chart.checkVisibility() && chart.getBoundingClientRect().width > 250)
      .filter((chart) => !/route|trace|profile|strength|steps|map/i.test(chart.getAttribute('aria-label') ?? ''))
      .filter((chart) => chart.closest('[aria-label="Workout steps"]') === null)
      .map((chart) => {
        const box = chart.getBoundingClientRect()
        const over = chart.querySelector('.u-over')?.getBoundingClientRect()
        return {
          name: chart.getAttribute('aria-label') ?? chart.closest('section')?.querySelector('h2,h3')?.textContent ?? '',
          height: Math.round(box.height),
          left: over === undefined ? null : Math.round(over.left - box.left),
          right: over === undefined ? null : Math.round(box.right - over.right),
        }
      }),
  )
}

/** Each page and how many charts it draws over the fixture store. */
const PAGES = [
  ['/', 3],
  ['/trends?period=all', 4],
  ['/trends?period=all&tab=race-times', 1],
  ['/trends?period=all&tab=load', 1],
  ['/records', 1],
  ['/distributions?variable=distance', 1],
  ['/plan?tab=progression', 4],
  ['/plan?tab=progression&view=added', 4],
] as const

for (const width of [390, 1440]) {
  test(`every chart is one of the four heights at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    for (const [path, count] of PAGES) {
      await open(page, path)
      await expect.poll(async () => (await charts(page)).length, { message: `charts on ${path}` }).toBe(count)
      const drawn = await charts(page)
      for (const chart of drawn) {
        expect(HEIGHTS, `${chart.name} on ${path}`).toContain(chart.height)
      }
    }
  })
}

test('an activity’s streams keep their scale on the right, at one plot height', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '/activities')
  await page.locator('main li h2 a').first().click()
  await page.locator('main .uplot').first().waitFor()
  const streams = await charts(page)
  expect(streams.length).toBeGreaterThan(0)
  for (const chart of streams) {
    // The last carries the time axis under the plot the others have.
    expect(chart.height, chart.name).toBe(chart === streams.at(-1) ? 118 : 96)
    expect(chart.right, chart.name).toBeGreaterThan(chart.left ?? 0)
  }
})

test('the height tokens and the numbers beside them are the four heights', async ({ page }) => {
  await open(page, '/')
  const tokens = await page.evaluate((names) => {
    const probe = document.body.appendChild(document.createElement('div'))
    const heights = names.map((name) => {
      probe.style.height = `var(--chart-${name})`
      return [name, probe.getBoundingClientRect().height] as const
    })
    probe.remove()
    return Object.fromEntries(heights)
  }, Object.keys(SPEC_HEIGHTS))
  expect(tokens).toEqual(SPEC_HEIGHTS)
  expect(CHART_HEIGHT_PX).toEqual(SPEC_HEIGHTS)
})

/**
 * Garmin's latest VO2max in one population, which the fixtures lack since it
 * comes from a Garmin account export: it draws the one SVG chart on Trends.
 */
async function withPopulation(page: Page): Promise<void> {
  const id = 'synthetic'
  const day = '2026-08-25'
  const placed = { population_id: id, band_from_age: 30, band_to_age: 39, percentile: 50, beyond: null }
  const populations: components['schemas']['DeviceVo2maxPopulations'] = {
    bands: [
      {
        population_id: id,
        sex: 'male',
        from_age: 30,
        to_age: 39,
        n: 100,
        mean: 45,
        sd: 8,
        anchors: [],
        lowest_percentile: 1,
        highest_percentile: 99,
      },
    ],
  }
  await page.route('**/api/fitness/populations', (route) => route.fulfill({ json: populations }))
  await page.route('**/api/fitness', async (route) => {
    const response = await route.fetch()
    const fitness = (await response.json()) as components['schemas']['Fitness']
    fitness.device = [{ calendar_date: day, vo2max: 45, vo2max_reported: 45 }]
    fitness.latest_device_percentiles = { calendar_date: day, sex: 'male', age_years: 35, items: [placed] }
    fitness.populations = [
      { population_id: id, name: 'Synthetic', population: 'Synthetic', test: 'Treadmill', citation: '', licence: '', url: '' },
    ]
    await route.fulfill({ response, json: fitness })
  })
}

for (const [path, svgCharts] of [
  ['/plan?tab=progression', 4],
  ['/plan?tab=progression&view=added', 4],
  ['/records', 1],
  ['/trends?period=all', 1],
] as const) {
  test(`the SVG charts on ${path} share one rule colour and 11px axis text`, async ({ page }) => {
    await withPopulation(page)
    await open(page, path)
    const drawn = page.locator('main svg[role="img"]:visible').filter({ has: page.locator('line') })
    await expect(drawn).toHaveCount(svgCharts)
    const measured = await drawn.evaluateAll((svgs) => {
      const probe = document.body.appendChild(document.createElement('div'))
      probe.style.color = 'var(--chart-rule)'
      const ruleColour = getComputedStyle(probe).color
      probe.remove()
      return svgs.map((svg) => {
        const width = svg.getBoundingClientRect().width
        // A line with a `data-mark` is a target, a reference or zero, not the grid.
        const rules = [...svg.querySelectorAll('line:not([data-mark])')].filter((line) => {
          const box = line.getBoundingClientRect()
          return box.height < 1 && box.width > width / 2
        })
        const plotRight = Math.max(...rules.map((line) => line.getBoundingClientRect().right))
        const texts = [...svg.querySelectorAll('text')].map((text) => ({
          words: text.textContent ?? '',
          left: text.getBoundingClientRect().left,
          size: getComputedStyle(text).fontSize,
        }))
        return {
          name: svg.getAttribute('aria-label') ?? '',
          ruleColour,
          rules: rules.map((line) => getComputedStyle(line).stroke),
          scale: texts.filter((t) => /\d/.test(t.words) && t.left >= plotRight),
          dates: texts.filter((t) => /^(W\d+|\d{1,2} [A-Z][a-z]{2}|[A-Z][a-z]{2} \d{4})$/.test(t.words)),
        }
      })
    })
    for (const chart of measured) {
      expect(chart.rules.length, `${chart.name}: rules`).toBeGreaterThan(1)
      expect(new Set(chart.rules), `${chart.name}: rule colour`).toEqual(new Set([chart.ruleColour]))
      expect(chart.scale.length, `${chart.name}: scale on the right`).toBeGreaterThan(1)
      for (const label of [...chart.scale, ...chart.dates]) expect(label.size, `${chart.name}: ${label.words}`).toBe('11px')
    }
  })
}

for (const [path, keys] of [
  ['/plan?tab=progression', 4],
  ['/trends?period=all', 4],
  ['/trends?period=all&tab=race-times', 1],
  ['/trends?period=all&tab=load', 1],
] as const) {
  test(`every key on ${path} sits above its plot`, async ({ page }) => {
    await withPopulation(page)
    await open(page, path)
    const found = page
      .locator('main')
      .locator(
        '[data-chart] [data-part="key"], [aria-label$=" legend"], [aria-label="Populations"], [aria-label="Point styles"], [aria-label="Predicted time"]',
      )
      .locator('visible=true')
    await expect(found).toHaveCount(keys)
    const gaps = await found.evaluateAll((elements) =>
      elements.map((key) => {
        const plots = '.uplot, svg[role="img"]'
        let chart = key.parentElement
        while (chart !== null && chart.querySelector(plots) === null) chart = chart.parentElement
        const plot = chart?.querySelector(plots)
        return {
          name: key.getAttribute('aria-label') ?? plot?.getAttribute('aria-label') ?? '',
          gap: plot == null ? null : plot.getBoundingClientRect().top - key.getBoundingClientRect().bottom,
        }
      }),
    )
    for (const { name, gap } of gaps) expect(gap ?? -1, name).toBeGreaterThanOrEqual(0)
  })
}

// Under the plot, where the two charts keep one figure and one sentence over it.
for (const [path, name] of [
  ['/records', 'Point styles'],
  ['/', 'Zones'],
] as const) {
  test(`the ${name} key on ${path} sits under its plot and clear of it`, async ({ page }) => {
    await open(page, path)
    const key = page.getByRole('list', { name })
    const gap = await key.evaluate((el) => {
      const plot = el.closest('section')?.querySelector('.uplot, svg[role="img"]')
      return plot == null ? null : el.getBoundingClientRect().top - plot.getBoundingClientRect().bottom
    })
    expect(gap ?? -1).toBeGreaterThanOrEqual(0)
  })
}

test('the Decoupling trend link is in the text’s ink, not the browser’s blue', async ({ page }) => {
  await open(page, '/activities')
  await page.locator('main li h2 a', { hasText: /./ }).last().waitFor()
  for (const href of await page.locator('main li h2 a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))) {
    await open(page, href ?? '/')
    const link = page.getByRole('link', { name: 'Decoupling trend' })
    if ((await link.count()) === 0) continue
    const [color, ink] = await link.evaluate((el) => [
      getComputedStyle(el).color,
      getComputedStyle(el.closest('p') ?? document.body).getPropertyValue('--ink'),
    ])
    expect(ink).not.toBe('')
    expect(color).toBe('rgb(16, 36, 58)')
    return
  }
  throw new Error('no fixture run shows the decoupling trend link')
})
