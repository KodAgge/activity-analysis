import { expect, type Page } from '@playwright/test'

/**
 * Resizes the open page and waits for its layout to settle, so one page load
 * can be checked at several widths.
 *
 * A chart redraws itself from a `ResizeObserver`, a frame or more after the
 * resize, and until then its old canvas can be wider than the new page.
 */
export async function resizeSettled(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size)
  await page.waitForFunction((width) => document.documentElement.clientWidth === width, size.width)
  await layoutSettled(page)
}

/**
 * Waits until the page has all its answers and has stopped moving, for a test
 * that compares positions it reads one after another.
 *
 * A view draws what it has before its last answer arrives, and the line that
 * says the rest is loading leaves with it, which moves everything below.
 */
export async function loadSettled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/^Loading/)).toHaveCount(0)
  await layoutSettled(page)
}

/** Waits until every element has kept its place and size for five frames. */
export async function layoutSettled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let last = ''
        let same = 0
        const check = () => {
          const now = [...document.body.querySelectorAll('*')]
            .map((el) => {
              const { left, top, width, height } = el.getBoundingClientRect()
              return [left, top, width, height].join(' ')
            })
            .join('\n')
          same = now === last ? same + 1 : 0
          last = now
          if (same === 5) resolve()
          else requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      }),
  )
}
