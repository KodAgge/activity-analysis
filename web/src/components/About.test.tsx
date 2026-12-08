import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { About } from './About'

describe('About', () => {
  it('is closed by default, so its explanation is out of the way and out of the accessibility tree', () => {
    const { container } = render(
      <About>
        <p>How the number is computed.</p>
      </About>,
    )

    const details = container.querySelector('details')
    expect(details).not.toBeNull()
    expect(details).not.toHaveAttribute('open')
    expect(screen.getByText('How the number is computed.')).not.toBeVisible()
  })

  it('is named by its summary alone, the information mark being decoration', () => {
    const { container } = render(
      <About summary="What counts, and why">
        <p>The rule.</p>
      </About>,
    )

    const summary = container.querySelector('summary')
    expect(summary).toHaveTextContent('iWhat counts, and why')
    expect(summary?.querySelector('[aria-hidden="true"]')).toHaveTextContent('i')
    expect(screen.getByText('What counts, and why')).toBeInTheDocument()
  })

  it('says what it measures when no other name is given', () => {
    const { container } = render(
      <About>
        <p>The method.</p>
      </About>,
    )

    expect(container.querySelector('summary')).toHaveTextContent('What this measures')
  })

  it('opens from its summary and shows the explanation', () => {
    const { container } = render(
      <About>
        <p>The method.</p>
      </About>,
    )

    fireEvent.click(screen.getByText('What this measures'))

    expect(container.querySelector('details')).toHaveAttribute('open')
    expect(screen.getByText('The method.')).toBeVisible()
  })
})
