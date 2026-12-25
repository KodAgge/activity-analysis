import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { About, AboutHeading } from './About'

// How the pop-up opens and closes is `usePopup`'s, tested through `Tag`.
describe('About', () => {
  it('is a button named by what it explains, its text hidden until it is pressed', () => {
    render(<About name="What counts, and why">The rule.</About>)

    const mark = screen.getByRole('button', { name: 'What counts, and why', expanded: false })
    expect(screen.getByText('The rule.')).not.toBeVisible()

    // Enter, Space and a screen reader's press arrive as a click of no pointer.
    fireEvent.click(mark)
    expect(screen.getByText('The rule.')).toBeVisible()
    expect(mark).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(mark)
    expect(screen.getByText('The rule.')).not.toBeVisible()
  })

  it('takes Escape from the page around it only while it is open', () => {
    const onKeyDown = vi.fn()
    render(
      <div onKeyDown={onKeyDown}>
        <About>
          <a href="/source">The source</a>
        </About>
      </div>,
    )
    const mark = screen.getByRole('button', { name: 'What this measures' })
    fireEvent.click(mark)
    const link = screen.getByRole('link', { name: 'The source' })
    link.focus()

    fireEvent.keyDown(link, { key: 'Escape' })
    expect(onKeyDown).not.toHaveBeenCalled()
    // The link is gone from the screen, so the focus is back on the mark.
    expect(mark).toHaveFocus()

    fireEvent.keyDown(mark, { key: 'Escape' })
    expect(onKeyDown).toHaveBeenCalledOnce()
  })

  it('leaves a heading its own name, and is not drawn without a text', () => {
    const { rerender } = render(<AboutHeading text="The method.">Pace</AboutHeading>)
    expect(screen.getByRole('heading', { name: 'Pace' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'What this measures' })).toBeInTheDocument()

    rerender(<AboutHeading text={null}>Pace</AboutHeading>)
    expect(screen.getByRole('heading', { name: 'Pace' })).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
