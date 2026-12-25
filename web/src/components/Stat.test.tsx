import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NO_VALUE, decouplingMeasure, distanceMeasure, paceMeasure } from '../format'
import { Card } from './Card'
import { Stat, StatGroup } from './Stat'

/**
 * The stat primitive is shared by five screens, so the things asserted
 * here are the things a later screen is entitled to rely on: the markup is
 * a valid description list, the unit is a separate element from the
 * number, and a missing value carries no unit at all.
 */

function group(children: React.ReactNode) {
  return render(<StatGroup>{children}</StatGroup>)
}

describe('Stat', () => {
  it('renders the label and the value as one term and one description', () => {
    const { container } = group(<Stat label="This week" value={distanceMeasure(8000)} />)

    expect(screen.getByText('This week').tagName).toBe('DT')
    expect(container.querySelector('dd')?.textContent).toBe('8.00 km')
  })

  it('sets the unit in its own element, not stapled into the number', () => {
    // The whole reason `format` exposes a `Measure`: the number and the
    // unit have to be two boxes so the number can carry
    // `font-variant-numeric` and the unit can be set dim and smaller. A component that received
    // "8.00 km" as a single string could not do either without splitting a
    // formatted value, which `src/format` exists to prevent.
    const { container } = group(<Stat label="This week" value={distanceMeasure(8000)} />)

    const dd = container.querySelector('dd')
    const parts = Array.from(dd?.children ?? [], (child) => child.textContent)
    expect(parts).toEqual(['8.00', 'km'])
  })

  it('renders no unit element at all when the value is missing', () => {
    // Never "– km". A missing number has nothing to be the unit of.
    const { container } = group(<Stat label="This week" value={distanceMeasure(null)} />)

    const dd = container.querySelector('dd')
    expect(dd?.textContent).toBe(NO_VALUE)
    expect(dd?.children).toHaveLength(1)
  })

  it('sets a pace and a percentage against their number, without a space', () => {
    const { container } = group(
      <>
        <Stat label="Pace" value={paceMeasure(1000 / 270)} />
        <Stat label="Decoupling" value={decouplingMeasure(3.5)} />
      </>,
    )
    expect(Array.from(container.querySelectorAll('dd'), (dd) => dd.textContent)).toEqual(['4:30/km', '+3.5%'])
  })

  it('accepts a bare string for a value that has no unit to separate', () => {
    const { container } = group(<Stat label="Consistency" value="48 of 52" />)

    expect(container.querySelector('dd')?.textContent).toBe('48 of 52')
  })

  it('renders a detail as a second description of the same term, never a paragraph', () => {
    // Inside a `<dl>`, a group wrapper may contain only `<dt>` and `<dd>`
    // children. A `<p>` here is invalid markup that a parser is free to
    // reparent, which is how a detail line ends up outside the stat it
    // belongs to.
    const { container } = group(
      <Stat label="Longest streak" value="30 weeks" detail="through 10 November 2025" />,
    )

    const wrapper = screen.getByText('Longest streak').parentElement
    expect(wrapper?.tagName).toBe('DIV')
    expect(Array.from(wrapper?.children ?? [], (child) => child.tagName)).toEqual([
      'DT',
      'DD',
      'DD',
    ])
    expect(container.querySelector('p')).toBeNull()
    expect(screen.getByText('through 10 November 2025').tagName).toBe('DD')
  })

  it('hides the icon from a screen reader and keeps the label as the name', () => {
    const { container } = group(<Stat label="This week" icon="distance" value="8.00 km" />)
    expect(container.querySelector('dt')?.textContent).toBe('This week')
    expect(container.querySelector('dt svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('states a change under the value as signed text, the arrow only decoration', () => {
    const { container } = group(
      <Stat
        label="Distance"
        value="8.00 km"
        change={{ direction: 'down', amount: '-15%', against: 'vs the week before' }}
        detail="so far"
      />,
    )
    expect(Array.from(container.querySelectorAll('dd'), (dd) => dd.textContent)).toEqual([
      '8.00 km',
      '-15% vs the week before',
      'so far',
    ])
    expect(container.querySelector('dd svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it("opens its explanation over the label, clear of the number, and under it only for want of room", () => {
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(100)
    /** Whether the pop-up opens under its mark, with the mark this far down the window. */
    const opensUnder = (name: string, markTop: number) => {
      const mark = screen.getByRole('button', { name })
      mark.getBoundingClientRect = () => new DOMRect(100, markTop, 16, 16)
      fireEvent.click(mark)
      const top = Number.parseFloat(document.getElementById(mark.getAttribute('aria-controls') ?? '')?.style.top ?? '')
      fireEvent.click(mark)
      return top > markTop
    }
    render(
      <Card title="Lately" about="The card.">
        <StatGroup>
          <Stat label="Streak" value="5 weeks" about="The figure." />
        </StatGroup>
      </Card>,
    )

    expect(opensUnder('About Streak', 300)).toBe(false)
    expect(opensUnder('About Streak', 50)).toBe(true)
    // A title's mark has nothing under it to keep in sight.
    expect(opensUnder('What this measures', 300)).toBe(true)
    vi.restoreAllMocks()
  })

  it('omits the detail element entirely when there is none, rather than rendering an empty one', () => {
    const wrapper = group(<Stat label="This week" value="8.00 km" />).container
      .firstElementChild?.firstElementChild
    expect(Array.from(wrapper?.children ?? [], (child) => child.tagName)).toEqual(['DT', 'DD'])
  })
})

describe('StatGroup', () => {
  it('is a description list, because a set of named values is one', () => {
    const { container } = group(<Stat label="This week" value="8.00 km" />)
    expect(container.firstElementChild?.tagName).toBe('DL')
  })

  it('renders every child as its own group', () => {
    const { container } = group(
      <>
        <Stat label="One" value="1" />
        <Stat label="Two" value="2" />
        <Stat label="Three" value="3" />
        <Stat label="Four" value="4" />
        <Stat label="Five" value="5" share="half" />
      </>,
    )
    expect(container.querySelectorAll('dt')).toHaveLength(5)
    expect(container.firstElementChild?.children).toHaveLength(5)
  })
})

describe('how a group is laid out', () => {
  /**
   * jsdom applies no CSS module styles, so what is asserted here is the
   * hook the stylesheet hangs the layout on. That a row's numbers share
   * one line is asserted in a browser, by `tests/stats.spec.ts`.
   *
   * Vite hashes a CSS module's class names, so the name is matched as a
   * substring of the generated one rather than compared whole.
   */
  function classes(element: Element | null | undefined): string {
    return element?.className ?? ''
  }

  it('draws the smaller size unless asked for the larger', () => {
    const plain = render(<StatGroup><Stat label="A" value="1" /></StatGroup>).container
    const large = render(<StatGroup size="lg"><Stat label="A" value="1" /></StatGroup>).container
    expect(classes(plain.querySelector('dl'))).not.toMatch(/lg/)
    expect(classes(large.querySelector('dl'))).toMatch(/lg/)
  })

  it('states how many stats it holds and its row in a chart card', () => {
    const { container } = render(
      <StatGroup layout="fit" data-part="stats">
        {['A', 'B', 'C', 'D'].map((label) => (
          <Stat key={label} label={label} value="1" />
        ))}
      </StatGroup>,
    )
    const dl = container.querySelector('dl')
    expect(classes(dl)).toMatch(/fit/)
    expect(dl?.dataset['count']).toBe('4')
    expect(dl?.dataset['part']).toBe('stats')
  })

  it('gives each line of a caption a description of its own', () => {
    const { container } = group(<Stat label="A" value="1" detail={['one', 'two']} />)
    expect(Array.from(container.querySelectorAll('dd'), (dd) => dd.textContent)).toEqual(['1', 'one', 'two'])
  })

  it('keeps the room of a detail for all its lines together, so a short first line leaves no gap', () => {
    const { container } = group(
      <Stat label="A" value="1" detail={['from 23 October', '2 lower than 4 weeks ago']} room={{ detail: 'the longest' }} />,
    )
    const kept = container.querySelectorAll('[data-room="the longest"]')
    expect(kept).toHaveLength(1)
    for (const line of ['from 23 October', '2 lower than 4 weeks ago']) {
      expect(kept[0]).toContainElement(screen.getByText(line))
    }
  })

  it('takes a third of the group by default, and the share it is given otherwise', () => {
    // A row fills as three thirds, as two halves, or as one full-width stat.
    const byDefault = group(<Stat label="A" value="1" />).container
    const asHalf = group(<Stat label="C" value="3" share="half" />).container
    const asFull = group(<Stat label="D" value="4" share="full" />).container

    expect(classes(byDefault.querySelector('dl > div'))).toMatch(/third/)
    expect(classes(asHalf.querySelector('dl > div'))).toMatch(/half/)
    expect(classes(asFull.querySelector('dl > div'))).toMatch(/full/)
  })
})
