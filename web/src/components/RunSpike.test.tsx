import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RunSpike } from './RunSpike'

describe('RunSpike', () => {
  it('says the step once, with the length it is measured against, beside the scale', () => {
    render(<RunSpike ratio={1.14} longestPriorM={10000} />)
    expect(screen.getByText('14% longer than any run in the previous 30 days. The longest was 10.0 km.')).toBeInTheDocument()
    expect(
      screen.getByRole('img', {
        name: 'This run at 114% of the longest run of the previous 30 days, 10.0 km; the dashed line marks 110%.',
      }),
    ).toBeInTheDocument()
  })

  it('says a run after 30 days without one has nothing to be measured against', () => {
    render(<RunSpike ratio={null} longestPriorM={0} />)
    expect(
      screen.getByText('The first run in 30 days: the 30 days before it hold no run to measure it against.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('says so when the longest prior run is not known', () => {
    render(<RunSpike ratio={null} longestPriorM={null} />)
    expect(screen.getByText('The longest run of the 30 days before it is not known.')).toBeInTheDocument()
  })
})
