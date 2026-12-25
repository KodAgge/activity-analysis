import { within } from '@testing-library/react'
import { expect } from 'vitest'

/**
 * The pop-up behind the information mark called `name`, hidden as the page
 * draws it. In `scope`, or anywhere on the page.
 */
export function explanationOf(name: string | RegExp, scope: HTMLElement = document.body): HTMLElement {
  const popup = document.getElementById(
    within(scope).getByRole('button', { name }).getAttribute('aria-controls') ?? '',
  )
  if (popup === null) throw new Error(`the mark ${String(name)} has no pop-up`)
  expect(popup).not.toBeVisible()
  return popup
}

/** What one of a card's figures says in the open, as label, value and captions, without what is behind its mark. */
export function inTheOpen(figure: Element | null | undefined): (string | null)[] {
  return Array.from(figure?.children ?? [])
    .filter((part) => !part.hasAttribute('popover'))
    .map((part) => part.textContent)
}

/** Every figure in `scope`, `inTheOpen`, in reading order. */
export function figuresInTheOpen(scope: HTMLElement = document.body): (string | null)[][] {
  return within(scope).getAllByRole('term').map((term) => inTheOpen(term.parentElement))
}
