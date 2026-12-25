import type { Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

/**
 * Dates typed digit by digit into the date filters. Only a browser shows
 * this: it drops the digits typed so far when a page writes to a date
 * input, which jsdom's single `value` has no notion of. Every step is typed
 * at a reader's pace, so the address has changed before the next digit.
 * Needs no particular run in the store.
 */

const VIEWS = [
  { path: '/trends?period=custom&', name: 'Trends', movesOther: true },
  { path: '/distributions?variable=distance&period=custom&', name: 'Distributions', movesOther: true },
  { path: '/activities?', name: 'Activities', movesOther: false },
]

/** The filter in the address, as `from..to`, with the exclusive end it holds. */
function filterIn(url: string): string {
  const search = new URL(url).searchParams
  return `${search.get('from') ?? ''}..${search.get('to') ?? ''}`
}

async function type(page: Page, field: string, keys: string[]): Promise<void> {
  await page.getByLabel(field, { exact: true }).focus()
  for (const key of keys) await page.keyboard.press(key, { delay: 60 })
}

/** Opens the browser's own calendar, which is outside the page: nothing in it says when it is up. */
async function openCalendar(page: Page, field: Locator, by: 'mouse' | 'keyboard'): Promise<void> {
  if (by === 'keyboard') await page.keyboard.press('F4')
  else {
    const box = await field.boundingBox()
    if (box === null) throw new Error('the date field is not drawn')
    await page.mouse.click(box.x + box.width - 18, box.y + box.height / 2)
  }
  await page.waitForTimeout(500)
}

for (const { path, name, movesOther } of VIEWS) {
  test(`${name} takes a date typed digit by digit, and leaves the other one alone`, async ({ page }) => {
    await page.goto(`${path}from=2026-10-05&to=2026-12-01`)
    if (name === 'Activities') await page.getByRole('button', { name: /^Filters/ }).click()
    const from = page.getByLabel('From', { exact: true })
    const to = page.getByLabel('To', { exact: true })
    await expect(to).toHaveValue('2026-11-30')
    await page.waitForLoadState('networkidle')
    const filters: string[] = []
    page.on('framenavigated', (frame) => filters.push(filterIn(frame.url())))
    const address = () => filterIn(page.url())

    // Month 12 passes through 1, before From; the year through 2, 20 and 202.
    await type(page, 'To', [...'12152026'])
    await expect(to).toHaveValue('2026-12-15')
    await expect.poll(address).toBe('2026-10-05..2026-12-16')
    await expect(from).toHaveValue('2026-10-05')
    expect(filters.filter((filter) => !/^2026-10-05\.\.2026-/.test(filter))).toEqual([])

    if (!movesOther) {
      // Back returns to the date held before the last digit that changed it.
      await page.goBack()
      await expect(to).toHaveValue('2026-12-01')
      await page.goForward()
      await expect(to).toHaveValue('2026-12-15')
    }

    // Half a date filters nothing, and leaving it puts the held one back.
    await type(page, 'To', ['0'])
    await expect(to).toHaveValue('')
    await to.blur()
    await expect(to).toHaveValue('2026-12-15')
    expect(address()).toBe('2026-10-05..2026-12-16')

    // From past To: 2026-12-20, by its month and then its day.
    await type(page, 'From', [...'1220'])
    await expect(from).toHaveValue('2026-12-20')
    await expect(to).toHaveValue('2026-12-15')
    if (name === 'Distributions') {
      // Leaving the field and changing another control in one task, before
      // the view renders between them, keeps both.
      await page.getByLabel('Include treadmill runs').evaluate((box: HTMLElement) => {
        ;(document.activeElement as HTMLElement).blur()
        box.click()
      })
    } else await from.blur()
    await expect.poll(address).toBe(movesOther ? '2026-12-20..2026-12-21' : '2026-12-20..2026-12-16')
    await expect(to).toHaveValue(movesOther ? '2026-12-20' : '2026-12-15')
    if (name === 'Distributions') expect(new URL(page.url()).searchParams.get('treadmill')).toBe('exclude')

    // A date picked from the calendar applies at once, past the other one
    // too, also after a typed month that waits. Its arrow keys move by a week.
    await type(page, 'To', ['1'])
    await expect(to).toHaveValue(movesOther ? '2026-01-20' : '2026-01-15')
    await openCalendar(page, to, 'mouse')
    await page.keyboard.press('ArrowUp')
    await expect.poll(address).toBe(movesOther ? '2026-01-13..2026-01-14' : '2026-12-20..2026-01-09')
    await expect(to).toBeFocused()
    await expect(from).toHaveValue(movesOther ? '2026-01-13' : '2026-12-20')
    await page.keyboard.press('Enter')

    await type(page, 'From', ['2'])
    await expect(from).toHaveValue(movesOther ? '2026-02-13' : '2026-02-20')
    await openCalendar(page, from, 'keyboard')
    await page.keyboard.press('ArrowDown')
    await expect.poll(address).toBe(movesOther ? '2026-02-20..2026-02-21' : '2026-02-27..2026-01-09')
    await expect(from).toBeFocused()
    await expect(to).toHaveValue(movesOther ? '2026-02-20' : '2026-01-08')
    await page.keyboard.press('Enter')

    await type(page, 'To', ['Backspace', 'ArrowRight', 'Backspace', 'ArrowRight', 'Backspace'])
    await to.blur()
    await expect.poll(address).toBe(movesOther ? '2026-02-20..' : '2026-02-27..')
    await expect(from).toHaveValue(movesOther ? '2026-02-20' : '2026-02-27')
  })
}
