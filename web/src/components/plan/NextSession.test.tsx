import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NextSession } from './NextSession'
import type { CeilingPaceSource, CeilingPaces } from './ceilingPace'
import type { Session } from './planMath'
import { explanationOf, figuresInTheOpen } from '../../testAbout'

// No session here follows a training rule, so the card asks for none of them.
vi.mock('@tanstack/react-query', () => ({ useQuery: vi.fn(() => ({})), queryOptions: (o: unknown) => o }))

const EASY: Session = {
  id: 'w1-easy',
  date: '2026-11-21',
  kind: 'easy',
  title: 'Easy run',
  description: 'Keep it conversational.\n\nFinish relaxed.',
  planned_distance_m: 8000,
  planned_duration_s: 2880,
  rules: [],
  steps: [{ role: 'work', repeat: 1, distance_m: 8000, heart_rate: { high_bpm: 150 } }],
}

const INTERVALS: Session = {
  ...EASY,
  kind: 'intervals',
  title: '6 x 800 m',
  steps: [
    { role: 'warmup', repeat: 1, distance_m: 2000, heart_rate: { high_bpm: 150 } },
    { role: 'work', repeat: 6, distance_m: 800, speed: { low_mps: 3.75, high_mps: 3.9 } },
    { role: 'recovery', repeat: 6, duration_s: 90 },
  ],
}

/** 150 bpm at 6:12/km. */
const PACES: CeilingPaces = {
  newest_run_date: '2026-11-18',
  runs: 12,
  long_runs: 0,
  items: [{ ceiling_bpm: 150, speed_mps: 1000 / 372, long_speed_mps: null }],
}

function draw(session: Session | null, ceilingPaces: CeilingPaceSource = PACES) {
  return render(
    <NextSession
      entry={session === null ? null : { session, phase: 'build' }}
      today={new Date(2026, 10, 20)}
      zoneBoundaries={[140, 155, 165, 175]}
      ceilingPaces={ceilingPaces}
    />,
  )
}

/** The fold with Claude's description. */
const folds = (container: HTMLElement) => Array.from(container.querySelectorAll('details'))

const profile = () => screen.getByRole('img', { name: /^Workout profile/ })

describe('NextSession', () => {
  it('says a one-step run whole in its figures and its profile, whose time axis ends at the planned time', () => {
    draw(EASY)
    expect(screen.getByText('Tomorrow, Saturday 21 November')).toBeInTheDocument()
    expect(screen.getAllByText('Easy run')).toHaveLength(1)
    expect(figuresInTheOpen()).toEqual([
      ['Distance', '8 km'],
      ['Time', '48 min'],
      ['Heart rate', 'up to 150 bpm (Z2)'],
      ['Estimated pace', 'about 6:20/km'],
    ])
    expect(profile().querySelectorAll('[data-mark="segment"]')).toHaveLength(1)
    expect(profile()).toHaveTextContent('40 min')
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
  })

  it('keeps the place of a pace it cannot estimate, and says why behind the i', () => {
    draw(EASY, 'loading')
    expect(figuresInTheOpen()[3]).toEqual(['Estimated pace', '–'])
    expect(explanationOf('About the pace')).toHaveTextContent('The pace is loading.')
  })

  it('keeps the steps of a session with more than one, and gives its work pace', () => {
    draw(INTERVALS)
    expect(figuresInTheOpen()[2]).toEqual(['Work pace', '4:16-4:27/km'])
    // A planned pace, and a warm-up's ceiling, get no estimate.
    expect(screen.queryByText(/about \d/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'About the pace' })).toBeNull()
    expect(screen.getByText('Intervals')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Steps' })).toBeInTheDocument()
    expect(profile().querySelectorAll('[data-role="work"]')).toHaveLength(6)
  })

  it("lists no steps for a one-step run, whose note comes first in the description unless that says it", () => {
    const [step] = EASY.steps
    if (step === undefined) throw new Error('no step')
    const noted = (note: string, over: Partial<Session> = {}) => draw({ ...EASY, steps: [{ ...step, note }], ...over })
    const paragraphs = (container: HTMLElement) =>
      folds(container).flatMap((fold) => Array.from(fold.querySelectorAll('p'), (p) => p.textContent))
    const first = noted('Flat course')
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
    expect(paragraphs(first.container)).toEqual(['Flat course', 'Keep it conversational.', 'Finish relaxed.'])
    first.unmount()
    const said = noted('keep it conversational.')
    expect(paragraphs(said.container)).toEqual(['Keep it conversational.', 'Finish relaxed.'])
    said.unmount()
    expect(paragraphs(noted('Flat course', { description: '' }).container)).toEqual(['Flat course'])
  })

  it('gives the pace of a one-step run in its figures, not in a table', () => {
    draw({ ...EASY, steps: [{ role: 'work', repeat: 1, distance_m: 8000, speed: { low_mps: 2.7, high_mps: 2.9 } }] })
    expect(figuresInTheOpen()[2]).toEqual(['Work pace', '5:45-6:10/km'])
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
  })

  it('shows the stop rule without a tap, and nothing for a session without one', () => {
    const { container, unmount } = draw({ ...EASY, stop_rule: 'Left calf: stop if it tightens.' })
    const rule = screen.getByText(/Left calf: stop if it tightens\./)
    expect(rule).toHaveTextContent('Stop rule. Left calf: stop if it tightens.')
    expect(rule.closest('details')).toBeNull()
    expect(folds(container)).toHaveLength(1)
    unmount()
    draw(EASY)
    expect(screen.queryByText(/Stop rule/)).toBeNull()
  })

  it("folds Claude's description, which stays in the document for paper, and has no fold without one", () => {
    const { container, unmount } = draw(EASY)
    const [fold] = folds(container)
    expect(fold?.open).toBe(false)
    expect(fold).toHaveTextContent('Keep it conversational.')
    const summary = within(fold as HTMLElement).getByText('Read the description')
    expect(summary.tagName).toBe('SUMMARY')
    fireEvent.click(summary)
    expect(fold?.open).toBe(true)
    unmount()
    expect(folds(draw({ ...EASY, description: '  \n ' }).container)).toEqual([])
  })

  it.each([
    [{ duration_s: 2700 }, ['Time', '45 min']],
    [{ distance_m: 20000 }, ['Distance', '20 km']],
  ])('gives the length of a cross-training step whose session states none: %o', (length, figure) => {
    draw({
      ...EASY,
      kind: 'cross_training',
      planned_distance_m: null,
      planned_duration_s: null,
      steps: [{ role: 'work', repeat: 1, heart_rate: { high_bpm: 150 }, ...length }],
    })
    expect(figuresInTheOpen()).toEqual([figure, ['Heart rate', 'up to 150 bpm (Z2)']])
  })

  it('draws no card when no session is left', () => {
    expect(draw(null).container).toBeEmptyDOMElement()
  })
})
