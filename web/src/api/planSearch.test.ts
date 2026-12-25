import { describe, expect, it } from 'vitest'
import { planSearchRedirectTarget, validatePlanSearch } from './planSearch'

describe('validatePlanSearch', () => {
  it('keeps a positive whole version number, as a number or as digits', () => {
    expect(validatePlanSearch({ version: 2 })).toEqual({ version: 2 })
    expect(validatePlanSearch({ version: '3' })).toEqual({ version: 3 })
  })

  it('keeps a session id beside the version', () => {
    expect(validatePlanSearch({ session: 'w1-intervals' })).toEqual({ session: 'w1-intervals' })
    expect(validatePlanSearch({ version: 2, session: '2026-08-25-intervals' })).toEqual({
      version: 2,
      session: '2026-08-25-intervals',
    })
    // The router's parser hands a numeric id over as a number; ids may be all digits.
    expect(validatePlanSearch({ session: 12 })).toEqual({ session: '12' })
  })

  it('keeps a calendar week by its date, and nothing else under its name', () => {
    expect(validatePlanSearch({ tab: 'schedule', week: '2026-08-24' })).toEqual({ tab: 'schedule', week: '2026-08-24' })
    expect(validatePlanSearch({ week: 'next' })).toEqual({})
  })

  it('keeps a tab past Summary beside the version and the session', () => {
    expect(validatePlanSearch({ tab: 'progression' })).toEqual({ tab: 'progression' })
    expect(validatePlanSearch({ tab: 'schedule', version: 2, session: 'w1-intervals' })).toEqual({
      tab: 'schedule',
      version: 2,
      session: 'w1-intervals',
    })
    expect(validatePlanSearch({ tab: 'plans' })).toEqual({ tab: 'plans' })
  })

  it('keeps what Progression measures, and added up only where that adds up', () => {
    const progression = { tab: 'progression' } as const
    expect(validatePlanSearch({ ...progression, view: 'added' })).toEqual({ ...progression, view: 'added' })
    expect(validatePlanSearch({ ...progression, training: 'load', view: 'added' })).toEqual({
      ...progression,
      training: 'load',
      view: 'added',
    })
    expect(validatePlanSearch({ ...progression, training: 'zones', view: 'added' })).toEqual({ ...progression, training: 'zones' })
    expect(validatePlanSearch({ ...progression, training: 'distance', view: 'week' })).toEqual(progression)
    expect(validatePlanSearch({ tab: 'schedule', training: 'load', view: 'added' })).toEqual({ tab: 'schedule' })
  })
})

describe('planSearchRedirectTarget', () => {
  it('is null for a URL that already says what the view shows', () => {
    expect(planSearchRedirectTarget({})).toBeNull()
    expect(planSearchRedirectTarget({ version: 2 })).toBeNull()
    expect(planSearchRedirectTarget({ version: 2, session: 'w1-intervals' })).toBeNull()
    expect(planSearchRedirectTarget({ tab: 'schedule', session: 'w1-intervals' })).toBeNull()
  })

  it('names the clean search for one that does not', () => {
    expect(planSearchRedirectTarget({ version: 'x', week: 2 })).toEqual({})
    expect(planSearchRedirectTarget({ version: '2' })).toEqual({ version: 2 })
    expect(planSearchRedirectTarget({ session: 'Not an id' })).toEqual({})
    expect(planSearchRedirectTarget({ tab: 'calendar', version: 2 })).toEqual({ version: 2 })
    expect(planSearchRedirectTarget({ tab: 'summary' })).toEqual({})
  })
})
