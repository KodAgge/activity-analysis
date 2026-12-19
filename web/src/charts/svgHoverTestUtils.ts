import { fireEvent, screen } from '@testing-library/react'
import { PLAN_CHART_FALLBACK_WIDTH_PX, PLAN_CHART_HEIGHT_PX, plotBox } from './planChartMath'

/**
 * Moves the pointer over a plain SVG chart at `x` in its viewBox's units,
 * as `useSvgHover` reads it. jsdom lays nothing out, so the SVG is given a
 * box as wide as its viewBox first: one unit is one pixel, as on screen.
 * A tap on a touch screen reaches the chart as the same `mousemove`.
 */
export function hoverSvgAt(svg: Element, x: number): void {
  const width = Number(svg.getAttribute('viewBox')?.split(/[\s,]+/)[2] ?? 0)
  const height = Number(svg.getAttribute('viewBox')?.split(/[\s,]+/)[3] ?? 0)
  svg.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
  const panel = svg.parentElement
  if (panel === null) throw new Error('the svg has no panel')
  fireEvent.mouseMove(panel, { clientX: x, clientY: height / 2 })
}

/** Moves the pointer off the chart, or taps elsewhere on a touch screen. */
export function leaveSvg(svg: Element): void {
  const panel = svg.parentElement
  if (panel === null) throw new Error('the svg has no panel')
  fireEvent.mouseLeave(panel)
}

/** The chart's one SVG with a role, the plot. */
export function chartSvg(name: RegExp): Element {
  return screen.getByRole('img', { name })
}

/** Each row of a `ChartReadout` as its cells' text: name, value and the third column when there is one. */
export function readoutRows(readout: HTMLElement): Record<string, string[]> {
  return Object.fromEntries(
    Array.from(readout.querySelectorAll<HTMLElement>('[data-row]'), (row) => [
      row.dataset.row ?? '',
      Array.from(row.children, (cell) => cell.textContent),
    ]),
  )
}

/** A `ChartReadout`'s notes, the dim lines under its rows. */
export function readoutNotes(readout: HTMLElement): string[] {
  return Array.from(readout.querySelectorAll(':scope > p'), (p) => p.textContent).slice(1)
}

/**
 * The middle of week `index` of `count` across a weekly plan chart drawn
 * at its jsdom fallback width, where `useSvgHover` reads that week.
 */
export function weekCentreX(count: number, index: number): number {
  const plot = plotBox(PLAN_CHART_FALLBACK_WIDTH_PX, PLAN_CHART_HEIGHT_PX)
  return plot.left + ((plot.right - plot.left) / count) * (index + 0.5)
}

/** Where `day` is across a date-axis plan chart's plot at the jsdom fallback width, from `firstDay` to `lastDay`. */
export function dayX(day: number, firstDay: number, lastDay: number): number {
  const plot = plotBox(PLAN_CHART_FALLBACK_WIDTH_PX, 0)
  return plot.left + ((day - firstDay) / (lastDay - firstDay)) * (plot.right - plot.left)
}
