import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { misreadingFixture } from '../testFixtures'
import { HrMisreadingNote } from './HrMisreadingNote'
import { estimatedLoadShare } from './hrMisreadingMath'

describe('HrMisreadingNote', () => {
  it('renders nothing for a run whose watch read right', () => {
    const { container } = render(<HrMisreadingNote misreading={null} hasAverage />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says how long was wrong, how that shows and what the load does about it', () => {
    render(<HrMisreadingNote misreading={misreadingFixture()} hasAverage />)
    const note = screen.getByTestId('hr-misreading')
    expect(note).toHaveTextContent(
      'The watch read heart rate too low for the first 15:09, so that part is left out.',
    )
    expect(note).toHaveTextContent('At 15:00 it rose 33 bpm in 10 seconds, from 125 to 158, while pace and cadence stayed the same')
    expect(note).toHaveTextContent("at an estimated heart rate, 24% of this run's load.")
  })

  it('states where pace or cadence went when either moved', () => {
    render(
      <HrMisreadingNote misreading={misreadingFixture({ speed_after_mps: 2.6 })} hasAverage />,
    )
    expect(screen.getByTestId('hr-misreading')).toHaveTextContent(
      /while pace went from 5:33\s*\/km to 6:25\s*\/km and cadence went from 170 spm to 171 spm/,
    )
  })

  it('leaves cadence out of the evidence when the run has none', () => {
    render(
      <HrMisreadingNote
        misreading={misreadingFixture({ cadence_before_spm: null, cadence_after_spm: null })}
        hasAverage
      />,
    )
    const note = screen.getByTestId('hr-misreading')
    expect(note).toHaveTextContent('while pace stayed the same')
    expect(note).not.toHaveTextContent('cadence')
  })

  it('says when too little is left for an average, and nothing of a load the run has not', () => {
    render(
      <HrMisreadingNote misreading={misreadingFixture({ trimp: null, trimp_estimated: null })} hasAverage={false} />,
    )
    const note = screen.getByTestId('hr-misreading')
    expect(note).toHaveTextContent('too little remains for an average')
    expect(note).not.toHaveTextContent('Training load')
  })
})

describe('estimatedLoadShare', () => {
  it('is the estimated part of the summed load, and null when none is', () => {
    expect(estimatedLoadShare([{ trimp: 60, trimp_estimated: 20 }, { trimp: 40, trimp_estimated: 0 }])).toBe('20%')
    expect(estimatedLoadShare([{ trimp: 1000, trimp_estimated: 1 }])).toBe('under 1%')
    expect(estimatedLoadShare([{ trimp: 60, trimp_estimated: 0 }])).toBeNull()
    expect(estimatedLoadShare([{ trimp: null, trimp_estimated: null }])).toBeNull()
    expect(estimatedLoadShare([])).toBeNull()
  })
})
