import { describe, expect, it } from 'vitest'
import { SPIKE_REFERENCE_RATIO, spikePercent, spikeScale, spikeSentence } from './runSpikeMath'

describe('spikeSentence', () => {
  it('names the longest run\'s length once, whichever way the run compares', () => {
    expect([1.14, 0.5, 1].map((ratio) => spikeSentence(ratio, '10.0 km'))).toEqual([
      '14% longer than any run in the previous 30 days. The longest was 10.0 km.',
      '50% shorter than your longest run of the previous 30 days, 10.0 km.',
      'As long as your longest run of the previous 30 days, 10.0 km.',
    ])
  })

  it('reads a run within half a percent as equal, as the whole percent shows', () => {
    expect(spikePercent(1.004)).toBe(0)
    expect(spikeSentence(1.004, '10.0 km')).toMatch(/^As long as/)
  })
})

describe('spikeScale', () => {
  it('spans at least 1.25, so a short run still shows the longest and the line', () => {
    const scale = spikeScale(0.5)
    expect(scale.runPct).toBeCloseTo(40)
    expect(scale.longestPct).toBeCloseTo(80)
    expect(scale.referencePct).toBeCloseTo(88)
  })

  it('reaches past a large step, so the bar never touches the end', () => {
    // 2.2 x 1.1 = 2.42 is the end.
    const scale = spikeScale(2.2)
    expect(scale.runPct).toBeCloseTo((2.2 / 2.42) * 100)
    expect(scale.longestPct).toBeCloseTo((1 / 2.42) * 100)
    expect(scale.referencePct).toBeCloseTo((SPIKE_REFERENCE_RATIO / 2.42) * 100)
  })

  it('keeps the line on the scale and after the longest run whatever the ratio', () => {
    for (const ratio of [0, 0.3, 1, 1.1, 1.3, 5]) {
      const scale = spikeScale(ratio)
      expect(scale.referencePct).toBeGreaterThan(scale.longestPct)
      expect(scale.referencePct).toBeLessThan(100)
      expect(scale.runPct).toBeLessThan(100)
    }
  })
})
