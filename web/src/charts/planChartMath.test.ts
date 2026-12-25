import { describe, expect, it } from 'vitest'
import {
  LABEL_CHAR_PX,
  PLAN_CHART_HEIGHT_PX,
  clearestBox,
  labelBox,
  distanceLadder,
  linearScale,
  plotBox,
  roundedTopBar,
  spanEndLabels,
  placeStripLabels,
  thinLabels,
  timeLadder,
  trajectoryLayout,
  trajectoryDays,
  volumeSlots,
  heartRateLadder,
  weekStride,
  vo2maxLadder,
  wholeLadder,
  hoverDays,
  mondayOf,
  planWeekHeading,
  pointOn,
} from './planChartMath'

describe('distanceLadder', () => {
  it('rules zero, a whole-kilometre half and twice that, the top at or above the largest week', () => {
    expect(distanceLadder(33000)).toEqual({ min: 0, max: 40000, ticks: [0, 20000, 40000] })
    expect(distanceLadder(9000)).toEqual({ min: 0, max: 10000, ticks: [0, 5000, 10000] })
    // A half of 2.5 km would not be whole kilometres, so it rounds up to 3.
    expect(distanceLadder(5000)).toEqual({ min: 0, max: 6000, ticks: [0, 3000, 6000] })
    expect(distanceLadder(40000)).toEqual({ min: 0, max: 40000, ticks: [0, 20000, 40000] })
  })

  it('keeps a kilometre step for a plan with no distance at all', () => {
    expect(distanceLadder(0)).toEqual({ min: 0, max: 2000, ticks: [0, 1000, 2000] })
    expect(distanceLadder(300)).toEqual({ min: 0, max: 2000, ticks: [0, 1000, 2000] })
  })
})

describe('wholeLadder', () => {
  it('rules zero, a whole half and its double for a unitless count', () => {
    expect(wholeLadder(320)).toEqual({ min: 0, max: 400, ticks: [0, 200, 400] })
    expect(wholeLadder(150)).toEqual({ min: 0, max: 160, ticks: [0, 80, 160] })
    expect(wholeLadder(0)).toEqual({ min: 0, max: 2, ticks: [0, 1, 2] })
  })
})

describe('heartRateLadder', () => {
  it('brackets the beats strictly on whole steps, in at most three intervals', () => {
    expect(heartRateLadder([146, 148.5])).toEqual({ min: 144, max: 150, ticks: [144, 146, 148, 150] })
    expect(heartRateLadder([139, 152])).toEqual({ min: 130, max: 160, ticks: [130, 140, 150, 160] })
  })
})

describe('vo2maxLadder', () => {
  it('spans at least ten on rules five apart, whatever the values, so a change of one stays small', () => {
    expect(vo2maxLadder([47, 47])).toEqual({ min: 40, max: 50, ticks: [40, 45, 50] })
    expect(vo2maxLadder([46, 47.4])).toEqual({ min: 40, max: 50, ticks: [40, 45, 50] })
    expect(vo2maxLadder([48, 49.2])).toEqual({ min: 45, max: 55, ticks: [45, 50, 55] })
    // A value on a rule already has one either side of it.
    expect(vo2maxLadder([50])).toEqual({ min: 45, max: 55, ticks: [45, 50, 55] })
  })

  it('widens its step for a wide range', () => {
    expect(vo2maxLadder([38, 56])).toEqual({ min: 30, max: 60, ticks: [30, 40, 50, 60] })
  })
})

describe('timeLadder', () => {
  it('brackets every value strictly, in half minutes', () => {
    // 25:00 lies on a half minute, so the ladder reaches one step past it.
    expect(timeLadder([1500, 1563, 1548])).toEqual({
      min: 1470,
      max: 1590,
      ticks: [1470, 1500, 1530, 1560, 1590],
    })
  })

  it('widens the step to whole multiples of half a minute when the values spread', () => {
    // 30 s and 60 s steps need more than four intervals for 25:00 to 30:00.
    expect(timeLadder([1500, 1800])).toEqual({
      min: 1440,
      max: 1920,
      ticks: [1440, 1560, 1680, 1800, 1920],
    })
  })

  it('brackets a single value from both sides', () => {
    expect(timeLadder([1500])).toEqual({ min: 1470, max: 1530, ticks: [1470, 1500, 1530] })
    expect(timeLadder([1511])).toEqual({ min: 1500, max: 1530, ticks: [1500, 1530] })
  })
})

describe('linearScale', () => {
  it('maps the domain onto the range, either way round', () => {
    const y = linearScale(1470, 1590, 10, 130)
    expect(y(1470)).toBe(10)
    expect(y(1500)).toBe(40)
    expect(y(1590)).toBe(130)
  })

  it('puts a degenerate domain at the middle of the range', () => {
    expect(linearScale(5, 5, 0, 100)(5)).toBe(50)
  })
})

describe('plotBox', () => {
  it('leaves the ladder its gutter on the right and the labels room below', () => {
    const plot = plotBox(600, PLAN_CHART_HEIGHT_PX)
    expect(plot.left).toBeGreaterThanOrEqual(0)
    expect(plot.right).toBeLessThan(600)
    expect(plot.top).toBeGreaterThan(0)
    expect(plot.bottom).toBeLessThan(PLAN_CHART_HEIGHT_PX)
  })
})

describe('trajectoryLayout', () => {
  it('without checkpoints is the plot and the date labels under it', () => {
    const { plot, dateY, stripY, height } = trajectoryLayout(600, 5, false)
    expect(plot.left).toBe(plotBox(600, 0).left)
    expect(plot.right).toBe(plotBox(600, 0).right)
    expect(stripY).toBeNull()
    expect(dateY).toBeGreaterThan(plot.bottom)
    expect(height).toBeGreaterThan(dateY)
  })

  it('seats the checkpoints in a row of their own below the date labels, off the time axis', () => {
    const { plot, dateY, stripY, height } = trajectoryLayout(600, 5, true)
    if (stripY === null) throw new Error('a strip was asked for')
    // A diamond of 5 px clears the date labels' descent, and the drawing holds it.
    expect(stripY - 5).toBeGreaterThan(dateY + 3)
    expect(height).toBeGreaterThan(stripY + 6)
    expect(plot.bottom).toBeLessThan(dateY)
  })

  it('draws a shorter plot for three predictions or fewer at a phone width', () => {
    const tall = trajectoryLayout(366, 4, false).plot
    const short = trajectoryLayout(366, 3, false).plot
    expect(short.bottom - short.top).toBeLessThan(tall.bottom - tall.top)
    // A desktop keeps the full height.
    const wide = trajectoryLayout(600, 3, false).plot
    expect(wide.bottom - wide.top).toBe(tall.bottom - tall.top)
  })
})

describe('trajectoryLayout heights', () => {
  it('is one of the chart heights with and without checkpoints, compact or not', () => {
    // A phone's width with three predictions is compact.
    expect(trajectoryLayout(366, 3, false).height).toBe(112)
    expect(trajectoryLayout(366, 3, true).height).toBe(176)
    expect(trajectoryLayout(600, 8, false).height).toBe(176)
    expect(trajectoryLayout(600, 8, true).height).toBe(224)
  })
})

describe('weekStride', () => {
  it('labels every week when they have room', () => {
    expect(weekStride([50, 150, 250, 350])).toEqual([true, true, true, true])
  })

  it('labels W1 and every kth week after it when they are crowded', () => {
    const centres = Array.from({ length: 35 }, (_, i) => 4 + i * 9)
    const shown = weekStride(centres)
    expect(shown[0]).toBe(true)
    const kept = shown.flatMap((s, i) => (s ? [i] : []))
    const gaps = new Set(kept.slice(1).map((k, i) => k - (kept[i] as number)))
    // One even stride, wide enough for `W35` at the label size.
    expect(gaps.size).toBe(1)
    const stride = [...gaps][0] as number
    expect(stride * 9).toBeGreaterThanOrEqual(3 * LABEL_CHAR_PX)
  })
})

describe('clearestBox', () => {
  const over = labelBox(100, 40, 50)
  const under = labelBox(100, 40, 70)

  it('takes the first place no line passes through, within a segment as well as at its ends', () => {
    const line = [{ x: 0, y: 45 }, { x: 200, y: 45 }]
    expect(clearestBox([over, under], [], [])).toBe(over)
    expect(clearestBox([over, under], [line], [])).toBe(under)
    // A line that ends before the label, or passes above it, is not in its way.
    expect(clearestBox([over, under], [[{ x: 0, y: 45 }, { x: 90, y: 45 }], [{ x: 0, y: 30 }, { x: 200, y: 30 }]], [])).toBe(over)
    // A steep one is read where it passes the label, not by its whole height.
    expect(clearestBox([over, under], [[{ x: 0, y: 400 }, { x: 100, y: 100 }, { x: 200, y: 90 }]], [])).toBe(over)
  })

  it('keeps clear of a label already placed, and covers the fewest where nothing is clear', () => {
    expect(clearestBox([over, under], [], [labelBox(120, 40, 50)])).toBe(under)
    const both = [{ x: 0, y: 45 }, { x: 110, y: 45 }, { x: 110, y: 66 }, { x: 200, y: 66 }]
    expect(clearestBox([over, under], [both], [labelBox(120, 40, 70)])).toBe(over)
  })

  it('crosses any number of lines rather than cover a label', () => {
    const through = [64, 66, 68].map((y) => [{ x: 0, y }, { x: 200, y }])
    expect(clearestBox([over, under], through, [labelBox(120, 40, 50)])).toBe(under)
  })
})

describe('volumeSlots', () => {
  it('splits the plot into one slot per week, the planned bar left of the run bar', () => {
    const slots = volumeSlots(4, 0, 400)
    expect(slots.map((s) => s.centre)).toEqual([50, 150, 250, 350])
    for (const s of slots) {
      expect(s.plannedX + s.barWidth).toBeLessThanOrEqual(s.runX)
      expect(s.plannedX).toBeGreaterThan(s.centre - 50)
      expect(s.runX + s.barWidth).toBeLessThan(s.centre + 50)
    }
  })

  it('caps the bar width, so a five-week plan on a desktop column is not five slabs', () => {
    const [slot] = volumeSlots(1, 0, 1200)
    expect(slot?.barWidth).toBeLessThanOrEqual(32)
  })
})

describe('trajectoryDays', () => {
  it('runs from the first point to the race', () => {
    expect(trajectoryDays([100, 112], [120], 135)).toEqual([100, 135])
  })

  it('reaches back to a checkpoint dated before the first point', () => {
    expect(trajectoryDays([100], [95], 135)).toEqual([95, 135])
  })


  it('gives a week before the race when nothing else is dated', () => {
    expect(trajectoryDays([], [], 135)).toEqual([128, 135])
    expect(trajectoryDays([135], [], 135)).toEqual([128, 135])
  })
})

describe('spanEndLabels', () => {
  it('names the day alone within a year, and adds the year to both ends across one', () => {
    const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000
    expect(spanEndLabels(day('2027-02-05'), day('2027-03-13'))).toEqual(['5 Feb', '13 Mar'])
    expect(spanEndLabels(day('2026-11-14'), day('2027-12-05'))).toEqual(['14 Nov 2026', '5 Dec 2027'])
  })
})

describe('thinLabels', () => {
  it('keeps the latest label and drops any that would sit too close to the one after it', () => {
    expect(thinLabels([0, 10, 100, 200], 48)).toEqual([false, true, true, true])
    expect(thinLabels([0, 30, 60], 48)).toEqual([true, false, true])
    expect(thinLabels([], 48)).toEqual([])
  })
})

describe('placeStripLabels', () => {
  // Diamonds of radius 5, labels 9 px from their centre, 8 px of padding,
  // inside a strip from 0 to 300.
  const place = (items: { cx: number; width: number }[]) => placeStripLabels(items, 0, 300, 9, 5, 8)

  it('reads a label rightward when it fits, else leftward', () => {
    expect(place([{ cx: 20, width: 80 }])).toEqual(['start'])
    // 290 + 9 + 80 runs past 300.
    expect(place([{ cx: 290, width: 80 }])).toEqual(['end'])
  })

  it('never covers another checkpoint\'s diamond', () => {
    // The later label reads rightward; the earlier one would run into it
    // and into the later diamond that way, so it reads left.
    expect(place([{ cx: 150, width: 80 }, { cx: 200, width: 80 }])).toEqual(['end', 'start'])
    // Close together near the right edge: rightward the later label runs
    // past the strip and leftward it covers the earlier diamond.
    expect(place([{ cx: 250, width: 60 }, { cx: 275, width: 60 }])).toEqual(['end', null])
  })

  it('drops a label with room on neither side rather than drawing one over another', () => {
    expect(place([{ cx: 100, width: 80 }, { cx: 130, width: 80 }, { cx: 160, width: 80 }])).toEqual([
      'end',
      null,
      'start',
    ])
  })
})

describe('roundedTopBar', () => {
  it('rounds the top corners by a quarter of the width, at most 4 px', () => {
    expect(roundedTopBar(10, 20, 8, 100)).toBe('M 10 100 V 22 Q 10 20 12 20 H 16 Q 18 20 18 22 V 100 Z')
    expect(roundedTopBar(0, 0, 40, 100)).toContain('Q 0 0 4 0')
  })

  it('never rounds more than the bar is tall, so a short bar stays flat-topped', () => {
    expect(roundedTopBar(0, 99, 20, 100)).toBe('M 0 100 V 100 Q 0 99 1 99 H 19 Q 20 99 20 100 V 100 Z')
    expect(roundedTopBar(0, 100, 20, 100)).toBe('M 0 100 V 100 Q 0 100 0 100 H 20 Q 20 100 20 100 V 100 Z')
  })
})

describe('the readout helpers', () => {
  it('reads out every day any series has a point on, once, in order, inside the span', () => {
    const a = [{ day: 12 }, { day: 10 }]
    const b = [{ day: 10 }, { day: 11 }, { day: 30 }]
    expect(hoverDays([a, b], 10, 20)).toEqual([10, 11, 12])
    expect(hoverDays([[], []], 10, 20)).toEqual([])
  })

  it("finds a point series' value on its own day only", () => {
    const points = [
      { day: 10, value: 1 },
      { day: 14, value: 2 },
    ]
    expect(pointOn(points, 14)?.value).toBe(2)
    expect(pointOn(points, 12)).toBeUndefined()
  })

  it("reads a double day's later run, as the series' last value of that day", () => {
    const points = [
      { day: 10, value: 1 },
      { day: 14, value: 2 },
      { day: 14, value: 3 },
    ]
    expect(pointOn(points, 14)?.value).toBe(3)
  })

  it("names a day's Monday and a plan week by its label and Monday", () => {
    // 2026-08-27, a Thursday, is day 20692; its Monday is 24 August.
    expect(mondayOf(20692)).toBe(20689)
    expect(mondayOf(20689)).toBe(20689)
    expect(mondayOf(20695.5)).toBe(20689)
    expect(planWeekHeading(2, 20689)).toBe('W2 · week of 24 Aug')
  })
})
