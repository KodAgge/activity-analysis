import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { calendarDayOfDate } from '../../format'
import { bareTrendPoint, errorResult, jsonResult, trendsResult } from '../../testFixtures'
import type { ApiGetResult } from '../../testFixtures'
import { AerobicFitness } from './AerobicFitness'

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }))
vi.mock('../../api/client', () => ({ api: { GET: getMock } }))

const hr = (date: string, bpm: number) => bareTrendPoint(date, { hr_at_median_smoothed_bpm: bpm })
const longRun = (date: string, pct: number) =>
  bareTrendPoint(date, { decoupling_smoothed_pct: pct, is_aerobic_long_run: true, fit_seconds: 3600 })

/** 2.7778 m/s is 6:00/km. */
const MEDIAN_MPS = 1000 / 360

function answer(result: ApiGetResult): void {
  getMock.mockImplementation((path: string) =>
    Promise.resolve(path === '/api/trends' ? result : errorResult('not answered in this test', 503)),
  )
}

/** The chart's axis: from 1 October to a race on 10 January. */
const CHART_DAYS = { firstDay: calendarDayOfDate('2026-10-01'), lastDay: calendarDayOfDate('2027-01-10') }

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <AerobicFitness today={new Date(2026, 11, 5)} chartDays={CHART_DAYS} />
    </QueryClientProvider>,
  )
}

/** The card's figures as label, value and any captions, in reading order. */
async function figures(): Promise<string[][]> {
  const heading = await screen.findByRole('heading', { name: 'Aerobic fitness' })
  const card = heading.closest('section')
  if (card === null) throw new Error('the heading outside its card')
  await within(card).findAllByRole('term')
  return within(card)
    .getAllByRole('term')
    .map((term) => {
      const item = term.parentElement
      if (item === null) throw new Error('a term outside its item')
      return Array.from(item.children).map((c) => c.textContent ?? '')
    })
}

beforeEach(() => {
  getMock.mockReset()
})

describe('AerobicFitness', () => {
  it('states heart rate at the median reference pace now and 4 and 12 weeks back, and the long-run decoupling', async () => {
    answer(
      jsonResult(
        trendsResult(
          [hr('2026-09-08', 150.4), hr('2026-11-03', 146), longRun('2026-11-22', 4.26), hr('2026-12-01', 143.6)],
          MEDIAN_MPS,
        ),
      ),
    )
    renderCard()
    expect(await figures()).toEqual([
      ['Now', '144 bpm', 'Newest run 1 December'],
      ['4 weeks ago', '146 bpm', '2 bpm lower now', '3 November'],
      ['12 weeks ago', '150 bpm', '6 bpm lower now', '8 September'],
      ['Long-run decoupling', '+4.3%', 'Below the 5% durability line', 'Newest long run 22 November'],
    ])
    expect(screen.getByText(/Heart rate at 6:00\/km, the median reference pace, a 42-day mean/)).toBeVisible()
    // How to read the figures folds behind the card's `About`.
    const reading = screen.getByText(/Lower heart rate at the same pace is fitter/)
    expect(reading).not.toBeVisible()
    expect(reading).toHaveTextContent(/Decoupling is the heart rate's drift against pace over the long easy runs/)
  })

  it('says when the history is too short for 12 weeks and no long run has decoupling', async () => {
    answer(jsonResult(trendsResult([hr('2026-11-03', 146), hr('2026-12-01', 144)], MEDIAN_MPS)))
    renderCard()
    const shown = await figures()
    expect(shown[2]).toEqual(['12 weeks ago', 'Not yet', 'Needs 12 weeks of runs with heart rate'])
    expect(shown[3]).toEqual([
      'Long-run decoupling',
      'None yet',
      'Needs an easy or steady run of 40 minutes or more with heart rate',
    ])
  })

  it('says when no run fell near a comparison day', async () => {
    answer(jsonResult(trendsResult([hr('2026-06-01', 152), hr('2026-11-03', 146), hr('2026-12-01', 144)])))
    renderCard()
    expect((await figures())[2]).toEqual(['12 weeks ago', 'No run', 'No run with heart rate near then'])
    // Without reference paces the note names the pace by its role.
    expect(screen.getByText(/Heart rate at the median reference pace, a 42-day mean/)).toBeInTheDocument()
  })

  it('says so when no run has heart rate at reference pace', async () => {
    answer(jsonResult(trendsResult([bareTrendPoint('2026-12-01', { cadence_at_median_smoothed_spm: 172 })])))
    renderCard()
    expect(await screen.findByText('No run has heart rate at reference pace yet.')).toBeInTheDocument()
    expect(screen.queryByRole('term')).toBeNull()
  })

  it("states the server's reason when the trend cannot be loaded", async () => {
    answer(errorResult('the derived layer is being rebuilt', 503))
    renderCard()
    expect(
      await screen.findByText(/The heart rate at reference pace could not be loaded: the derived layer is being rebuilt/),
    ).toBeInTheDocument()
  })

  it('charts the two series over the plan, leaving out the runs before its axis', async () => {
    answer(
      jsonResult(
        trendsResult(
          [
            hr('2026-09-08', 150.4),
            hr('2026-11-03', 146),
            longRun('2026-11-22', 4.26),
            hr('2026-11-24', 145),
            hr('2026-12-01', 143.6),
          ],
          MEDIAN_MPS,
        ),
      ),
    )
    const { container } = renderCard()
    const chart = await screen.findByRole('img', { name: /^Aerobic fitness from 1 Oct to 10 Jan/ })
    // 8 September is before the axis, so the line runs from 3 November.
    expect(chart).toHaveAccessibleName(
      'Aerobic fitness from 1 Oct to 10 Jan: heart rate at the median reference pace, 42-day mean, 146 bpm on 3 Nov to 144 bpm on 1 Dec; long-run decoupling, 90-day mean, +4.3% on 22 Nov.',
    )
    const heartRate = container.querySelector('[data-panel="heart-rate"] polyline[data-mark="measured"]')
    expect(heartRate?.getAttribute('points')?.split(' ')).toHaveLength(3)
    // One long run is a dot, under the 5% durability line it is read against.
    const decoupling = container.querySelector('[data-panel="decoupling"]')
    expect(decoupling?.querySelectorAll('circle[data-mark="measured"]')).toHaveLength(1)
    expect(decoupling?.querySelector('[data-mark="reference"]')).not.toBeNull()
    expect(within(chart).getByText('5% durability')).toBeInTheDocument()
  })

  it('says over the chart that no run of these weeks has a reading, when only earlier runs do', async () => {
    answer(jsonResult(trendsResult([hr('2026-08-01', 150), hr('2026-09-01', 148)], MEDIAN_MPS)))
    renderCard()
    expect(await screen.findByText('No run over these weeks has heart rate at reference pace.')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /^Aerobic fitness from/ })).toBeNull()
  })

  it('draws no chart when no run has heart rate at reference pace at all, which the card already says', async () => {
    answer(jsonResult(trendsResult([bareTrendPoint('2026-12-01', { cadence_at_median_smoothed_spm: 172 })])))
    renderCard()
    expect(await screen.findByText('No run has heart rate at reference pace yet.')).toBeInTheDocument()
    expect(screen.queryByText('No run over these weeks has heart rate at reference pace.')).toBeNull()
  })
})
