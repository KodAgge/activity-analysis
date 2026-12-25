import { describe, expect, it } from 'vitest'
import contract from './distanceContract.json'
import { sessionDistance, weekDistance } from './planDistance'
import type { Session, Week } from './planMath'

/**
 * The contract the CLI and the Plan view share: `tests/test_plan_distance.py`
 * holds the Python rule to the same answers, so a change to one side fails
 * until the other follows it.
 */
const cases = contract.cases.map((c) => ({ ...c, session: { steps: [], ...c.session } as unknown as Session }))

describe('sessionDistance', () => {
  it.each(cases)('$name', ({ session, distance_m }) => {
    const distance = sessionDistance(session)
    if (distance_m === null) expect(distance).toBeNull()
    else expect(distance).toBeCloseTo(distance_m, 6)
  })
})

function session(id: string): Session {
  const found = cases.find((c) => c.session.id === id)
  if (found === undefined) throw new Error(id)
  return found.session
}

describe('weekDistance', () => {
  it('sums a detailed week’s runs and overrules the distance a stored version states', () => {
    const week = {
      start_date: '2027-02-08',
      phase: 'build',
      focus: 'Speed',
      planned_distance_m: 36000,
      detailed: true,
      sessions: [session('w1-intervals'), session('w1-easy'), session('bike'), session('rest')],
    } as Week
    expect(weekDistance(week)).toBeCloseTo(11379.825 + 10579.825, 6)
  })

  it('takes an outline week’s stated distance', () => {
    const week = { start_date: '2027-03-01', phase: 'build', focus: 'Volume', planned_distance_m: 34000, detailed: false, rules: [], sessions: [] } as Week
    expect(weekDistance(week)).toBe(34000)
  })
})
