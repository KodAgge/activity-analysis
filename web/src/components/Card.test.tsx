import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Card, CardGrid, CardStack, CardStackHead } from './Card'
import { ProgressDashes } from './plan/ProgressDashes'

describe('Card', () => {
  it('is a section under its own h2, with the note and the aside', () => {
    render(
      <Card title="Weekly distance" note="Planned against run." aside={<span>Key</span>}>
        <p>Body</p>
      </Card>,
    )
    const heading = screen.getByRole('heading', { level: 2, name: 'Weekly distance' })
    const section = heading.closest('section')
    expect(section).not.toBeNull()
    expect(section).toHaveTextContent('Planned against run.')
    expect(section).toHaveTextContent('Key')
    expect(section).toHaveTextContent('Body')
  })

  it('adds a block class to the card rather than replacing it', () => {
    render(
      <Card title="History" className="mine">
        <p>Body</p>
      </Card>,
    )
    const section = screen.getByRole('heading', { level: 2, name: 'History' }).closest('section')
    expect(section?.classList.contains('mine')).toBe(true)
    const plain = render(<Card title="Plain">Body</Card>).container.querySelector('section')
    expect(plain?.className).toBeTruthy()
    expect(section?.className).toBe(`${plain?.className ?? ''} mine`)
  })

  it('carries the anchor another page links to', () => {
    const { container } = render(
      <Card id="decoupling" title="Aerobic decoupling">
        <p>Body</p>
      </Card>,
    )
    expect(container.querySelector('section#decoupling')).toHaveTextContent('Aerobic decoupling')
  })
})

describe('CardStack', () => {
  it('is the page of cards under its own heading', () => {
    render(
      <CardStack className="mine">
        <CardStackHead>
          <h1>Trends</h1>
        </CardStackHead>
        <Card title="VO2max">
          <p>Body</p>
        </Card>
      </CardStack>,
    )
    const head = screen.getByRole('heading', { level: 1, name: 'Trends' }).closest('header')
    const card = screen.getByRole('heading', { level: 2, name: 'VO2max' }).closest('section')
    expect(head?.parentElement).toBe(card?.parentElement)
    expect(head?.parentElement?.classList.contains('mine')).toBe(true)
  })
})

describe('CardGrid', () => {
  it('sets the narrowest column only when asked', () => {
    const { container } = render(
      <>
        <CardGrid>
          <div />
        </CardGrid>
        <CardGrid min="16rem">
          <div />
        </CardGrid>
      </>,
    )
    const [plain, narrow] = Array.from(container.children) as HTMLElement[]
    expect(plain?.style.getPropertyValue('--card-min')).toBe('')
    expect(narrow?.style.getPropertyValue('--card-min')).toBe('16rem')
  })
})

describe('ProgressDashes', () => {
  it('draws one dash per item in its state and says the row in words', () => {
    const items = ['done', 'done', 'current', 'todo', 'todo'] as const
    render(<ProgressDashes items={items} label="Week 3 of 5, 2 done" />)
    const row = screen.getByRole('img', { name: 'Week 3 of 5, 2 done' })
    const dashes = Array.from(row.querySelectorAll('[data-state]'))
    expect(dashes.map((d) => d.getAttribute('data-state'))).toEqual(['done', 'done', 'current', 'todo', 'todo'])
  })
})
