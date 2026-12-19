import { useState, type MouseEvent } from 'react'

/** The point under the pointer, as a hand-drawn SVG chart's `ChartReadout` places itself by it. */
export interface SvgHover {
  /** Which of the chart's hover positions is nearest the pointer. */
  index: number
  /** That position's offset from the panel's left edge, in CSS pixels. */
  anchorPx: number
  /** The panel's drawn width in CSS pixels. */
  panelWidthPx: number
}

/**
 * The index of the position in `xs` nearest `x`, or null when `x` is
 * outside `[left, right]` or there is no position. Ties go to the first.
 */
export function nearestIndex(xs: readonly number[], x: number, left: number, right: number): number | null {
  if (x < left || x > right) return null
  let best: number | null = null
  let bestDistance = Infinity
  xs.forEach((value, i) => {
    const distance = Math.abs(value - x)
    if (distance < bestDistance) {
      best = i
      bestDistance = distance
    }
  })
  return best
}

/**
 * Hover for a plain SVG chart whose `viewBox` is its panel's measured
 * width, as the Plan view's charts are: the pointer's x read into viewBox
 * units, the nearest of the chart's hover positions (a week's slot
 * centre, a point's day), and where that position is on the screen.
 *
 * It listens to mouse events on the panel around the SVG, as `UPlot`'s
 * cursor and `SessionProfile` do, which is what makes a tap on a touch
 * screen show the readout: a tap fires the compatibility `mousemove`, and
 * the next tap elsewhere its `mouseleave`. A swipe that scrolls fires
 * neither, so scrolling past a chart never raises one.
 *
 * The hook is called before a chart's early returns, as hooks must be,
 * and returns a function the chart calls once its layout is known, with
 * its positions `xs` and the plot's `left` and `right` in viewBox units:
 * over the ladder's labels in the right gutter, or outside, nothing is
 * read out.
 */
export function useSvgHover(): (xs: readonly number[], left: number, right: number) => SvgHoverBinding {
  const [hover, setHover] = useState<SvgHover | null>(null)

  return (xs, left, right) => {
    function onMouseMove(event: MouseEvent<HTMLElement>): void {
      const svg = event.currentTarget.querySelector('svg')
      const box = svg?.getBoundingClientRect()
      // Read from the attribute: jsdom implements no `viewBox.baseVal`.
      const viewWidth = Number(svg?.getAttribute('viewBox')?.split(/[\s,]+/)[2] ?? 0)
      if (box === undefined || box.width <= 0 || viewWidth <= 0) return
      const scale = box.width / viewWidth
      const index = nearestIndex(xs, (event.clientX - box.left) / scale, left, right)
      const x = index === null ? undefined : xs[index]
      if (index === null || x === undefined) {
        setHover(null)
        return
      }
      const anchorPx = x * scale
      setHover((previous) =>
        previous?.index === index && previous.anchorPx === anchorPx && previous.panelWidthPx === box.width
          ? previous
          : { index, anchorPx, panelWidthPx: box.width },
      )
    }

    // A position that is gone, since the data changed under a resting
    // pointer, reads nothing rather than a neighbour's value.
    const shown = hover !== null && hover.index < xs.length ? hover : null
    return {
      hover: shown,
      x: shown === null ? null : (xs[shown.index] ?? null),
      panelProps: { onMouseMove, onMouseLeave: () => setHover(null) },
    }
  }
}

export interface SvgHoverBinding {
  /** The hovered position, or null with the pointer away. */
  hover: SvgHover | null
  /** The hovered position's x in viewBox units, where a `ReadoutGuide` goes, or null. */
  x: number | null
  /** Spread on the panel that holds the SVG and the readout. */
  panelProps: {
    onMouseMove: (event: MouseEvent<HTMLElement>) => void
    onMouseLeave: () => void
  }
}
