import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { components } from '../../api/schema'
import { calendarDayOfDate } from '../../format'
import { activitySummaryFixture } from '../../testFixtures'
import { PlanCheckpoints } from './PlanCheckpoints'
import type { SessionState } from './planMath'

type S = components['schemas']

const TRIAL = {
  id: 'tt',
  date: '2027-01-27',
  kind: 'time_trial',
  title: '3 km time trial',
  description: '',
  steps: [{ role: 'work', repeat: 1, distance_m: 3000 }],
} as unknown as S['Session']

const RUN = activitySummaryFixture({ activity_id: 'run-tt' })

function version(checkpoint: Partial<S['Checkpoint']> = {}): S['PlanVersion'] {
  return {
    goal: { distance_m: 5000, target_time_s: 1200, race_date: '2027-02-21' },
    weeks: [{ start_date: '2027-01-25', phase: 'build', focus: '', planned_distance_m: 0, detailed: true, sessions: [TRIAL] }],
    changes: [],
    outcomes: [],
    checkpoints: [{ session_id: 'tt', description: 'A 3 km trial', target_time_s: 690, ...checkpoint }],
    provenance: { number: 1, revises: null, created_at: '2027-01-24T10:00:00Z', data_through: '2027-01-23', snapshot: [] },
  } as unknown as S['PlanVersion']
}

function renderCard(v: S['PlanVersion'], states: Map<string, SessionState>, todayDay = calendarDayOfDate('2027-01-30')) {
  return render(<PlanCheckpoints version={v} states={states} result={null} todayDay={todayDay} />)
}

describe('PlanCheckpoints', () => {
  it("leaves a run checkpoint's time a dash until Claude records it, and closes on the race to come", () => {
    renderCard(version(), new Map([['tt', { state: 'ran', runs: [RUN] }]]))
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0]).toHaveTextContent('3 km time trial')
    expect(rows[0]).toHaveTextContent('11:30')
    expect(within(rows[0] as HTMLElement).getByText('Run, no time')).toBeInTheDocument()
    expect(within(rows[0] as HTMLElement).getAllByText('–')).toHaveLength(1)
    expect(rows[1]).toHaveTextContent('Race, 5 km')
    expect(rows[1]).toHaveTextContent('20:00')
    expect(rows[1]).toHaveTextContent('In 22 days')
  })

  it('says behind its i why a run checkpoint has no time yet, and how it gets one', () => {
    renderCard(version(), new Map([['tt', { state: 'ran', runs: [RUN] }]]))
    const about = screen.getByText('What this measures').closest('details') as HTMLElement
    expect(about).not.toHaveAttribute('open')
    expect(about).toHaveTextContent('Until then the row says Run, no time; revising the plan with /training-plan records it.')
  })

  it("states Claude's recorded time, and an outside margin as outside", () => {
    renderCard(version({ result_time_s: 702 }), new Map([['tt', { state: 'ran', runs: [RUN] }]]))
    const row = screen.getAllByRole('row')[1] as HTMLElement
    expect(row).toHaveTextContent('recorded by Claude')
    expect(within(row).getByText('12 s outside')).toHaveAttribute('data-look', 'outside')
  })

  it('shows a checkpoint not run as missed, and one to come with a dash', () => {
    const { unmount } = renderCard(version(), new Map([['tt', { state: 'missed' }]]))
    expect(screen.getByText('Missed')).toBeInTheDocument()
    unmount()
    renderCard(version(), new Map(), calendarDayOfDate('2027-01-25'))
    const row = screen.getAllByRole('row')[1] as HTMLElement
    expect(within(row).getByText('In 2 days')).toBeInTheDocument()
    expect(within(row).getAllByText('–')).toHaveLength(1)
  })

  it('draws nothing for a plan without checkpoints', () => {
    const { container } = renderCard({ ...version(), checkpoints: [] }, new Map())
    expect(container).toBeEmptyDOMElement()
  })
})
