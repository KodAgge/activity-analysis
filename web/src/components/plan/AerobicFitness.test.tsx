import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { calendarDayOfDate } from '../../format'
import { bareTrendPoint, errorResult, jsonResult, trendsResult } from '../../testFixtures'
import type { ApiGetResult } from '../../testFixtures'
import { AerobicFitness } from './AerobicFitness'
import type { AerobicFitnessProps } from './AerobicFitness'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../../api/client', () => ({ api: { GET: getMock } }))

const hr = (date: string, bpm: number) => bareTrendPoint(date, { hr_at_median_smoothed_bpm: bpm })
const longRun = (date: string, pct: number) =>
  bareTrendPoint(date, { decoupling_smoothed_pct: pct, is_aerobic_long_run: true, fit_seconds: 3600 })

/** 2.7778 m/s is 6:00/km. */
const MEDIAN_MPS = 1000 / 360

/** Garmin's VO2max on two days, the newer one after the page's today. */
const DEVICE = [
  { calendar_date: '2026-12-02', vo2max_reported: 48 },
  { calendar_date: '2026-12-20', vo2max_reported: 51 },
]

function answer(result: ApiGetResult, fitness: ApiGetResult = jsonResult({ device: DEVICE })): void {
  getMock.mockImplementation((path: string) => Promise.resolve(path === '/api/trends' ? result : fitness))
}

/** On 5 December, a plan drawn from 1 October to a race on 10 January. */
const PROPS: AerobicFitnessProps = {
  question: 'Is the base growing?',
  today: new Date(2026, 11, 5),
  firstDay: calendarDayOfDate('2026-10-01'),
  raceDay: calendarDayOfDate('2027-01-10'),
  forecast: [
    { day: calendarDayOfDate('2026-12-06'), value: 48.2 },
    { day: calendarDayOfDate('2027-01-10'), value: 50.4 },
  ],
}

function renderCard(over: Partial<AerobicFitnessProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <AerobicFitness {...PROPS} {...over} />
    </QueryClientProvider>,
  )
}

/** The card's figures as label, value and any captions, in reading order. */
async function figures(): Promise<string[][]> {
  const heading = await screen.findByRole('heading', { name: 'Is the base growing?' })
  const card = heading.closest('section')
  if (card === null) throw new Error('the heading outside its card')
  await within(card).findAllByRole('term')
  return within(card)
    .getAllByRole('term')
    .map((term) => {
      const item = term.parentElement
      if (item === null) throw new Error('a term outside its item')
      // A detail whose room is kept holds its lines in one description.
      return Array.from(item.children).flatMap((c) => {
        const lines = Array.from(c.querySelectorAll(':scope > span > span'))
        return c.hasAttribute('data-room') && lines.length > 0 ? lines.map((l) => l.textContent ?? '') : [c.textContent ?? '']
      })
    })
}

beforeEach(() => {
  getMock.mockReset()
})

describe('AerobicFitness', () => {
  it('states heart rate at the reference pace against 4 and 12 weeks back, the decoupling and Garmin\'s VO2max', async () => {
    answer(
      jsonResult(
        trendsResult(
          [hr('2026-09-08', 150.4), hr('2026-11-03', 146), longRun('2026-11-22', 4.26), hr('2026-12-01', 143.6)],
          MEDIAN_MPS,
        ),
      ),
    )
    renderCard()
    await screen.findByText('Heart rate at 6:00/km')
    expect(await figures()).toEqual([
      ['Heart rate at 6:00/km', '144 bpm', '2 lower than 4 weeks ago, 6 lower than 12'],
      ['Long-run decoupling', '+4.3%', 'below the 5% line'],
      ['Garmin VO2max', '48', '50 expected in January'],
    ])
    // How to read the figures folds behind the card's `About`.
    const reading = screen.getByText(/Lower heart rate at the same pace is fitter/)
    expect(reading).not.toBeVisible()
  })

  it('dates each figure older than its averaging window, and none that is not', async () => {
    answer(
      jsonResult(trendsResult([longRun('2026-09-05', 4.26), hr('2026-10-23', 146)], MEDIAN_MPS)),
      jsonResult({
        device: [
          { calendar_date: '2025-12-20', vo2max_reported: 47 },
          { calendar_date: '2026-10-23', vo2max_reported: 48 },
        ],
      }),
    )
    const details = async () => (await figures()).map((f) => f.filter((part) => part.startsWith('from ')))
    // 5 December is 43 days after 23 October and 91 after 5 September; the day before, 42 and 90.
    const stale = renderCard()
    await screen.findByText('Heart rate at 6:00/km')
    await screen.findByText('48')
    expect(await details()).toEqual([['from 23 October'], ['from 5 September'], ['from 23 October']])
    stale.unmount()
    const fresh = renderCard({ today: new Date(2026, 11, 4) })
    await screen.findByText('Heart rate at 6:00/km')
    await screen.findByText('48')
    expect(await details()).toEqual([[], [], []])
    fresh.unmount()
    // Another year's day carries its year.
    renderCard({ raceDay: calendarDayOfDate('2026-10-01') })
    await screen.findByText('47')
    expect((await details()).at(-1)).toEqual(['from 20 December 2025'])
  })

  it('says what would give a decoupling when no long run has one, and nothing of a VO2max neither measured nor expected', async () => {
    answer(jsonResult(trendsResult([hr('2026-11-03', 146), hr('2026-12-01', 144)])), jsonResult({ device: [] }))
    renderCard({ forecast: [] })
    // Without reference paces the label names the pace by its role.
    await screen.findByText('Heart rate at reference pace')
    expect(await figures()).toEqual([
      ['Heart rate at reference pace', '144 bpm', '2 lower than 4 weeks ago', '12 weeks ago: no runs that far back'],
      ['Long-run decoupling', 'None yet', 'needs an easy or steady run of 40 minutes or more with heart rate'],
    ])
  })

  it('holds the place of every figure while they load', async () => {
    getMock.mockReturnValue(new Promise(() => undefined))
    renderCard()
    expect(await figures()).toEqual([
      ['Heart rate', '– bpm', ''],
      ['Long-run decoupling', '–'],
      ['Garmin VO2max', '–', '50 expected in January'],
    ])
    expect(screen.getByText('Loading heart rate. Loading VO2max.')).toBeInTheDocument()
  })

  it('says so when no run has heart rate at reference pace, and still states and draws the VO2max', async () => {
    answer(jsonResult(trendsResult([bareTrendPoint('2026-12-01', { cadence_at_median_smoothed_spm: 172 })])))
    renderCard()
    expect(await screen.findByText('No run has heart rate at reference pace yet.')).toBeInTheDocument()
    expect(await figures()).toEqual([['Garmin VO2max', '48', '50 expected in January']])
    expect(screen.getByRole('img')).toHaveAccessibleName(
      'Aerobic fitness from 1 Oct to 10 Jan: Garmin VO2max measured, 48 on 2 Dec; Garmin VO2max expected, 48.2 on 6 Dec to 50.4 on 10 Jan.',
    )
  })

  it('draws neither the card nor its question with no heart rate and no VO2max, once both are in', async () => {
    let settle: (result: ApiGetResult) => void = () => undefined
    const fitness = new Promise<ApiGetResult>((resolve) => {
      settle = resolve
    })
    getMock.mockImplementation((path: string) =>
      path === '/api/trends' ? Promise.resolve(jsonResult(trendsResult([]))) : fitness,
    )
    const { container } = renderCard({ forecast: [] })
    await screen.findByText('No run has heart rate at reference pace yet.')
    expect(screen.getByRole('heading', { name: 'Is the base growing?' })).toBeInTheDocument()
    settle(jsonResult({ device: [] }))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it("states the server's reason when the trend cannot be loaded", async () => {
    answer(errorResult('the derived layer is being rebuilt', 503))
    renderCard()
    expect(
      await screen.findByText(/The heart rate at reference pace could not be loaded: the derived layer is being rebuilt/),
    ).toBeInTheDocument()
  })

  it('says the VO2max could not be loaded beside what is expected of it', async () => {
    answer(jsonResult(trendsResult([hr('2026-12-01', 144)])), errorResult('busy', 503))
    renderCard()
    expect(await screen.findByText('could not be loaded')).toBeInTheDocument()
    expect((await figures()).at(-1)).toEqual(['Garmin VO2max', '–', 'could not be loaded', '50 expected in January'])
  })

  it('charts what was measured so far and what the plan expects, to race day', async () => {
    const items = [hr('2026-09-08', 150.4), hr('2026-11-03', 146), hr('2026-11-24', 145), hr('2026-12-01', 143.6)]
    answer(
      jsonResult(trendsResult(items, MEDIAN_MPS)),
      jsonResult({ device: [{ calendar_date: '2026-11-03', vo2max_reported: 47 }, ...DEVICE] }),
    )
    const { container } = renderCard()
    await screen.findByText('Heart rate at 6:00/km')
    await screen.findByText('48')
    // 8 September is before the axis, so the line runs from 3 November; 20 December is after today.
    expect(screen.getByRole('img')).toHaveAccessibleName(
      'Aerobic fitness from 1 Oct to 10 Jan: heart rate at the median reference pace, 42-day mean, 146 bpm on 3 Nov to 144 bpm on 1 Dec; Garmin VO2max measured, 47 on 3 Nov to 48 on 2 Dec; Garmin VO2max expected, 48.2 on 6 Dec to 50.4 on 10 Jan.',
    )
    const marks = (panel: string) =>
      Array.from(container.querySelectorAll(`[data-panel="${panel}"] polyline`), (l) => [
        l.getAttribute('data-mark'),
        l.getAttribute('points')?.split(' ').length,
      ])
    expect(marks('heart-rate')).toEqual([['measured', 3]])
    expect(marks('vo2max')).toEqual([
      ['measured', 2],
      ['expected', 2],
    ])
    expect(container.querySelectorAll('[data-mark="race"]')).toHaveLength(1)
  })

  it('says that no run of these weeks has a reading when only earlier runs do, over the VO2max or in the chart\'s place', async () => {
    const none = 'No run over these weeks has heart rate at reference pace.'
    answer(jsonResult(trendsResult([hr('2026-08-01', 150), hr('2026-09-01', 148)], MEDIAN_MPS)), jsonResult({ device: [] }))
    const forecast = renderCard()
    expect(await screen.findByText(none)).toBeInTheDocument()
    expect(screen.getByRole('img')).toHaveAccessibleName(/10 Jan: Garmin VO2max expected/)
    forecast.unmount()
    renderCard({ forecast: [] })
    expect(await screen.findByText(none)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull())
  })
})
