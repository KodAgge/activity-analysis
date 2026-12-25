import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '../../api/schema'
import { chartSvg, hoverSvgAt, readoutRows } from '../../charts/svgHoverTestUtils'
import { OnTrack } from './OnTrack'
import type { OnTrackProps } from './OnTrack'
import type { PlanVersion } from './planMath'
import { trendStandingStats } from './trendStanding'
import type { TrendStanding } from './trendStanding'
import { explanationOf, figuresInTheOpen } from '../../testAbout'

type Odds = components['schemas']['GoalOdds']
type Point = components['schemas']['GoalOddsPoint']
type Assessment = components['schemas']['Assessment']

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }))
vi.mock('@tanstack/react-query', () => ({ useQuery: queryMock, queryOptions: (o: unknown) => o }))

const TODAY = new Date(2027, 1, 28)

// Written before the training rules, so the card asks for none of them.
const ASSESSMENT: Assessment = {
  summary:
    'Why it can work:\n- Volume holds at 30 km a week\n\nVerdict:\n- 25:00 is possible\n- About 2% faster than today\n\nWhat decides it:\n- The time trial',
  estimate_s: 1530,
  estimate_reasoning: 'From the store:\n- The 5 km best effort',
  verdict: 'possible',
  rules: [],
  citations: [{ label: 'Predictions on 1 March', pointer: '/predictions/items/0' }],
}

function version(assessment: Partial<Assessment> = {}): PlanVersion {
  return {
    goal: { goal_id: '5k', distance_m: 5000, target_time_s: 1500, race_date: '2027-05-29' },
    provenance: { number: 2, created_at: '2027-02-20T12:00:00Z', data_through: '2027-02-20' },
    assessment: { ...ASSESSMENT, ...assessment },
    rule_exceptions: [],
    checkpoints: [],
    weeks: [],
  } as unknown as PlanVersion
}

/** 25:34 where the plan's trend is 25:30, toward 25:00. */
const STANDING: TrendStanding = {
  known: true,
  hasLine: true,
  hasRunOnLine: true,
  trendS: 1534,
  range: null,
  gap: { day: 0, measuredS: 1534, expectedS: 1530.2, gapS: 3.8 },
  targetS: 1500,
  raceOver: false,
  raceAhead: true,
}
const UNKNOWN: TrendStanding = { ...STANDING, known: false, hasRunOnLine: false, trendS: null, gap: null }

/** One point a day ending on 28 February 2027, the newest last. */
function points(probabilities: number[], over: (i: number) => Partial<Point> = () => ({})): Point[] {
  return probabilities.map((probability, i) => ({
    local_date: new Date(Date.UTC(2027, 1, 28 - (probabilities.length - 1 - i))).toISOString().slice(0, 10),
    version: 2,
    target_time_s: 1500,
    race_date: '2027-05-29',
    probability,
    ...over(i),
  }))
}

function draw(over: Partial<OnTrackProps> = {}) {
  return render(
    <OnTrack
      version={version()}
      standing={STANDING}
      standingNote={null}
      raceDay={{ kind: 'toGo', days: 90 }}
      today={TODAY}
      {...over}
    />,
  )
}

function answer(odds: Partial<Odds>): void {
  queryMock.mockReturnValue({ data: { points: [], reason: null, races: null, ...odds } })
}

const marks = (mark: string) => Array.from(chartSvg(/^Chance of the target/).querySelectorAll(`[data-mark="${mark}"]`))
const labels = (kind: string) =>
  Array.from(chartSvg(/^Chance of the target/).querySelectorAll(`[data-label="${kind}"]`), (t) => t.textContent)

beforeEach(() => {
  queryMock.mockReset()
  answer({})
})

describe('OnTrack', () => {
  it('states the trend against the plan, the chance and the estimate, over the verdict and its first point', () => {
    answer({ points: points([0.405]) })
    draw()
    expect(figuresInTheOpen()).toEqual([
      ['Trend now', '25:34'],
      ['Against plan', '4 s behind', "plan's trend 25:30"],
      ['Still to gain', '34 s', 'target 25:00'],
      ['Chance of 25:00', 'About 40%'],
      ["Claude's estimate", '25:30'],
    ])
    expect(explanationOf('About Against plan').textContent).toBe(
      'You can be ahead of plan today and still have time to gain by race day.',
    )
    expect(explanationOf("About Claude's estimate")).toHaveTextContent(/^If raced on 20 February,/)
    // The scale says its step in words, since its dashes are drawn for the eye.
    const scale = screen.getByRole('img', {
      name: 'Feasibility: Possible, step 2 of 3 on a scale of unlikely, possible and likely',
    })
    expect(scale.querySelectorAll('[data-state="done"]')).toHaveLength(2)
    expect(scale.nextElementSibling?.querySelector('[class*="stepOn"]')).toHaveTextContent('Possible')
    expect(screen.getByText('25:00 is possible').closest('details')).toBeNull()

    // Everything else is behind the disclosure, in order.
    const details = screen.getByText('Why this verdict').closest('details')
    expect(details?.open).toBe(false)
    for (const name of ['Verdict', 'Why it can work', 'What decides it', 'From the store']) {
      expect(screen.getByRole('list', { name, hidden: true }).closest('details')).toBe(details)
    }
    const further = screen.getByRole('list', { name: 'Verdict', hidden: true })
    expect(within(further).getAllByRole('listitem', { hidden: true }).map((li) => li.textContent)).toEqual([
      'About 2% faster than today',
    ])
    expect(details).toHaveTextContent('with the gain the plan still expects.')
    expect(details).not.toHaveTextContent('past races')
    expect(details).toHaveTextContent('Cited: Predictions on 1 March')
  })

  it('has no disclosure when there is nothing past the verdict, and shows a one-line summary whole', () => {
    const { container } = draw({
      version: version({ summary: 'Within reach but not yet likely.', estimate_reasoning: '', citations: [] }),
    })
    expect(screen.getByText('Within reach but not yet likely.')).toBeInTheDocument()
    expect(container.querySelector('details')).toBeNull()
  })

  it('holds the places of its figures while they load and with no run on the plan\'s line', () => {
    queryMock.mockReturnValue({ isPending: true })
    const { unmount } = draw({ standing: UNKNOWN, standingNote: { text: 'Loading the measured predictions.', loading: true } })
    const pending = [
      ['Trend now', '–'],
      ['Against plan', '–', "plan's trend –"],
      ['Still to gain', '–', 'target 25:00'],
      ['Chance of 25:00', '–'],
      ["Claude's estimate", '25:30'],
    ]
    expect(figuresInTheOpen()).toEqual(pending)
    // There before the answer too, from the plan's own race, so its mark moves nothing as it arrives.
    expect(explanationOf('About Chance of 25:00')).toHaveTextContent('The chance is rough: the race is over 8 weeks away.')
    unmount()
    draw({ standing: { ...STANDING, hasRunOnLine: false, gap: null } })
    expect(figuresInTheOpen()[1]).toEqual(['Against plan', '–', 'no run yet'])
  })

  it.each<[string, Partial<TrendStanding>, string[][]]>([
    [
      'ahead of plan with time still to gain',
      { gap: { day: 0, measuredS: 1534, expectedS: 1540, gapS: -6 } },
      [['Against plan', '6 s ahead'], ['Still to gain', '34 s', 'target 25:00']],
    ],
    [
      'behind plan with the target reached',
      { trendS: 1445 },
      [['Against plan', '4 s behind'], ['Still to gain', 'None', '55 s to spare']],
    ],
    ['right on the target', { trendS: 1500.3 }, [['Against plan'], ['Still to gain', 'None', 'target 25:00']]],
    ['no trend at the newest run', { trendS: null, gap: null }, [['Against plan', '–', 'no recent best run'], ['Still to gain', '–', 'target 25:00']]],
    ["a version with no trend of the plan's", { hasLine: false, gap: null }, [['Still to gain', '34 s', 'target 25:00']]],
    ['a race that has passed', { raceOver: true, raceAhead: false }, [['Against plan', '4 s behind']]],
  ])('keeps the two comparisons apart: %s', (_, over, expected) => {
    const stats = trendStandingStats({ ...STANDING, ...over }).slice(1)
    expect(stats).toHaveLength(expected.length)
    expected.forEach(([label, value, detail], i) =>
      expect(stats[i]).toMatchObject({ label, ...(value && { value }), ...(detail && { detail }) }),
    )
  })

  it('says why a figure is missing: a failed request, too little history, a version with no expected line', () => {
    queryMock.mockReturnValue({ isError: true, error: new Error('down') })
    const { container, unmount } = draw({
      standing: { ...UNKNOWN, hasLine: false },
      standingNote: { text: 'The measured predictions could not be loaded: down.', loading: false },
    })
    expect(screen.getByText('The chance of the target could not be loaded: down.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^About Chance/ })).toBeNull()
    expect(container).toHaveTextContent('The measured predictions could not be loaded: down.')
    expect(figuresInTheOpen().map((f) => f[0])).not.toContain('Against plan')
    unmount()

    answer({ points: points(Array<number>(20).fill(0.4)), reason: 'It takes 365 days.' })
    const { container: short } = draw()
    expect(screen.getByText('No chance yet. It takes 365 days.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^About Chance/ })).toBeNull()
    expect(short).not.toHaveTextContent('About 40%')
    // What was known before still draws.
    expect(marks('line')).toHaveLength(1)
  })

  it.each([
    ['2027-04-25', false],
    ['2027-04-26', true],
  ])('calls the chance rough past 8 weeks to the race: %s', (race_date, rough) => {
    answer({ points: points([0.4], () => ({ race_date })), races: { races: 11, ahead: 4 } })
    draw()
    expect(explanationOf('About Chance of 25:00').textContent).toBe(
      rough
        ? 'The chance is rough: the race is over 8 weeks away. It leaves out weather and course.'
        : 'The chance leaves out weather and course.',
    )
    expect(screen.getByText(/4 of your 11 past races beat the trend\./).closest('details')).not.toBeNull()
  })

  it('dates a chance whose last day has passed, with the target it was for, and speaks of a past race as past', () => {
    answer({ points: points([0.4], () => ({ local_date: '2027-02-10', target_time_s: 1560 })) })
    draw({ standing: null, raceDay: { kind: 'archived' } })
    expect(screen.getByRole('heading', { level: 2, name: 'Was I on track?' })).toBeInTheDocument()
    expect(screen.queryByText(/^You can be ahead of plan/)).toBeNull()
    expect(figuresInTheOpen()).toEqual([
      ['Chance of 26:00', 'About 40%', 'on 10 February'],
      ["Claude's estimate", '25:30'],
    ])
  })
})

describe("OnTrack's chance over time", () => {
  it.each([
    [0, 'Under 5%'],
    [0.049, 'Under 5%'],
    [0.05, 'About 5%'],
    [0.43, 'About 45%'],
    [0.95, 'About 95%'],
    [1, 'Over 95%'],
  ])('prints %f as %s, to 5 points and never as certain', (probability, text) => {
    answer({ points: points([probability]) })
    draw()
    expect(figuresInTheOpen()[3]).toEqual(['Chance of 25:00', text])
  })

  it('shows the number without a chart under two weeks of history', () => {
    answer({ points: points(Array<number>(14).fill(0.4)) })
    const { unmount } = draw()
    expect(screen.queryByRole('group', { name: 'Chance over time', hidden: true })).toBeNull()
    expect(screen.getByText('Two weeks of history draw a chart here.')).toBeInTheDocument()
    unmount()
    answer({ points: points(Array<number>(15).fill(0.4)) })
    draw()
    expect(screen.getByRole('group', { name: 'Chance over time', hidden: true })).toBeInTheDocument()
  })

  it('breaks the line at a changed target and at a day without odds, and names each target', () => {
    // A new target on the 10th day, a new race day on the 15th, and the 18th day missing.
    const all = points(
      Array.from({ length: 21 }, (_, i) => (i < 10 ? 0.6 : 0.4)),
      (i) => ({ target_time_s: i < 10 ? 1560 : 1500, race_date: i < 15 ? '2027-05-15' : '2027-05-29' }),
    )
    answer({ points: all.filter((_, i) => i !== 18) })
    draw()
    expect(marks('line')).toHaveLength(4)
    expect(marks('change')).toHaveLength(2)
    expect(labels('change')).toEqual(['26:00', '25:00', 'Race 29 May'])
    expect(labels('chance')).toEqual(['0%', '50%', '100%'])
    expect(labels('date')).toEqual(['8 Feb', '28 Feb'])
    expect(chartSvg(/^Chance of the target/)).toHaveAttribute(
      'aria-label',
      'Chance of the target per day. For 26:00 on 15 May 2027: about 60% on 8 February 2027; ' +
        'the target became 25:00 on 15 May 2027: about 60% on 17 February 2027, about 40% on 18 February 2027; ' +
        'the target became 25:00 on 29 May 2027: about 40% on 22 February 2027, about 40% on 23 February 2027; ' +
        'latest about 40% on 28 February 2027.',
    )
  })

  it("keeps the newest target's label when two changes stand too close for both, and dots a target's only day", () => {
    answer({
      points: points(Array<number>(30).fill(0.4), (i) => ({ target_time_s: i < 28 ? 1560 : i === 28 ? 1530 : 1500 })),
    })
    draw()
    expect(marks('change')).toHaveLength(2)
    expect(labels('change')).toEqual(['26:00', '25:00'])
    // The two last targets had a day each.
    expect(marks('lone-day')).toHaveLength(2)
  })

  it('reads a day under the pointer and with the keys', () => {
    answer({ points: points(Array.from({ length: 15 }, (_, i) => (i + 1) / 20)) })
    draw()
    fireEvent.click(screen.getByText('Why this verdict'))
    hoverSvgAt(chartSvg(/^Chance of the target/), 8)
    expect(screen.getByTestId('goal-odds-readout')).toHaveTextContent('14 February 2027')
    expect(readoutRows(screen.getByTestId('goal-odds-readout'))).toEqual({
      chance: ['Chance', 'About 5%'],
      target: ['Target', '25:00'],
      race: ['Race', '29 May 2027'],
    })
    const panel = screen.getByRole('group', { name: 'Chance over time' })
    fireEvent.keyDown(panel, { key: 'End' })
    expect(screen.getByTestId('goal-odds-readout')).toHaveTextContent('28 February 2027')
    fireEvent.keyDown(panel, { key: 'ArrowLeft' })
    expect(readoutRows(screen.getByTestId('goal-odds-readout')).chance).toEqual(['Chance', 'About 70%'])
  })
})
