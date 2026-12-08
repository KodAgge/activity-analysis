import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RunSpike, SPIKE_REFERENCE_CAPTION, SPIKE_REFERENCE_CAPTION_COMPACT } from './RunSpike'

describe('RunSpike', () => {
  it('states the step as a fact beside the scale and the reference line', () => {
    render(<RunSpike ratio={1.14} longestPriorM={10000} absentReason={null} />)
    expect(screen.getByText('+14%')).toBeInTheDocument()
    expect(screen.getByText('14% longer than any run in the previous 30 days')).toBeInTheDocument()
    expect(
      screen.getByRole('img', {
        name: 'This run at 114% of the longest run of the previous 30 days, 10.0 km; the dashed line marks 110%.',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('Longest, 10.0 km')).toBeInTheDocument()
    expect(screen.getByText('10% longer')).toBeInTheDocument()
  })

  it('keeps the line naming the source and its limits in the open, and folds the study behind it', () => {
    render(<RunSpike ratio={0.6} longestPriorM={10000} absentReason={null} />)
    expect(screen.getByText(SPIKE_REFERENCE_CAPTION_COMPACT)).toBeVisible()
    const full = screen.getByText(SPIKE_REFERENCE_CAPTION)
    expect(full).not.toBeVisible()
    expect(full.closest('details')).toHaveTextContent('About the dashed line')
    expect(SPIKE_REFERENCE_CAPTION).toContain('Frandsen et al. 2025')
    expect(SPIKE_REFERENCE_CAPTION).toContain('not a rule')
  })

  it('says a run after 30 days without one has nothing to be measured against', () => {
    render(<RunSpike ratio={null} longestPriorM={0} absentReason={null} />)
    expect(
      screen.getByText('The first run in 30 days: the 30 days before it hold no run to measure it against.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it("renders the API's reason when the longest prior run is not known", () => {
    const reason = 'Not known until the store is recomputed.'
    render(<RunSpike ratio={null} longestPriorM={null} absentReason={reason} />)
    expect(screen.getByText(reason)).toBeInTheDocument()
  })

  it('gives the compact form a one-line caption naming the source, and no figure', () => {
    render(<RunSpike compact ratio={1.14} longestPriorM={10000} absentReason={null} />)
    expect(screen.getByText('14% longer than any run in the previous 30 days')).toBeInTheDocument()
    expect(screen.queryByText('+14%')).toBeNull()
    expect(screen.queryByText(SPIKE_REFERENCE_CAPTION)).toBeNull()
    expect(screen.getByText(SPIKE_REFERENCE_CAPTION_COMPACT)).toBeVisible()
    expect(SPIKE_REFERENCE_CAPTION_COMPACT).toContain('Frandsen et al. 2025')
    expect(SPIKE_REFERENCE_CAPTION_COMPACT).toContain('not a rule')
    expect(screen.getByText('10% longer')).toBeInTheDocument()
  })
})
