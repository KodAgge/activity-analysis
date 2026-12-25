import { useState, type FocusEvent, type KeyboardEvent } from 'react'

/** Spread on the focusable panel around a chart whose points are read one at a time. */
export interface ChartKeyProps {
  tabIndex: 0
  onFocus: (event: FocusEvent<HTMLElement>) => void
  onBlur: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

/**
 * Reading a chart's points with the arrow keys, Home and End, beside
 * `useSvgHover`'s pointer: `active` is the point the keys are on, else the
 * hovered one. Focus from the keyboard starts on the last point; the
 * chart calls `release` when the pointer moves, which takes over.
 */
export function useChartKeys(
  count: number,
  hovered: number | null,
): { active: number | null; release: () => void; keyProps: ChartKeyProps } {
  const [keyed, setKeyed] = useState<number | null>(null)
  const last = count - 1
  const active = keyed === null ? hovered : Math.min(keyed, last)

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const from = active ?? last
    const target = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key]
    if (target === undefined) return
    event.preventDefault()
    setKeyed(Math.min(last, Math.max(0, target)))
  }

  return {
    active,
    release: () => setKeyed(null),
    keyProps: {
      tabIndex: 0,
      // Keyboard focus only. A tap focuses the chart too, before the point it
      // hovered has rendered, and would read the last point instead.
      onFocus: (event) => {
        if (event.currentTarget.matches(':focus-visible')) setKeyed(last)
      },
      onBlur: () => setKeyed(null),
      onKeyDown,
    },
  }
}
