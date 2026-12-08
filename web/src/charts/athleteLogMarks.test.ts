import { describe, expect, it } from 'vitest'
import { calendarDayOfDate } from '../format'
import { entriesOn, entriesWithin, entryLabel, entryMarks, statusesPresent, type BodyEntry } from './athleteLogMarks'

function entry(id: string, status: BodyEntry['status'], site = 'left calf', severity = 4): BodyEntry {
  return { id, date: id.slice(0, 10), site, status, severity, note: null, recorded_at: '2026-11-20T19:00:00Z' }
}

describe('athleteLogMarks', () => {
  it('marks each day once, at its middle, with the most severe status it holds, oldest first', () => {
    const entries = [
      entry('2026-11-04-2', 'niggle', 'right knee'),
      entry('2026-10-28-1', 'resolved', 'left calf', 0),
      entry('2026-11-04-1', 'injury'),
    ]
    const marks = entryMarks(entries)
    expect(marks.map((m) => [m.date, m.status, m.entries.length])).toEqual([
      ['2026-10-28', 'resolved', 1],
      ['2026-11-04', 'injury', 2],
    ])
    expect(marks[0]?.x).toBe(calendarDayOfDate('2026-10-28') + 0.5)
  })

  it('finds a day’s entries and the statuses present, most severe first', () => {
    const entries = [entry('2026-11-04-1', 'niggle'), entry('2026-11-05-1', 'resolved', 'left calf', 0)]
    expect(entriesOn(entries, '2026-11-04').map((e) => e.id)).toEqual(['2026-11-04-1'])
    expect(entriesOn(entries, '2026-11-06')).toEqual([])
    expect(statusesPresent(entries)).toEqual(['niggle', 'resolved'])
    expect(statusesPresent([])).toEqual([])
  })

  it('keeps the entries inside a half-open day range, its first day in and its end out', () => {
    const entries = [
      entry('2026-11-01-1', 'injury'),
      entry('2026-11-02-1', 'niggle'),
      entry('2026-11-08-1', 'niggle'),
      entry('2026-11-09-1', 'resolved', 'left calf', 0),
    ]
    const range = [calendarDayOfDate('2026-11-02'), calendarDayOfDate('2026-11-09')] as const
    expect(entriesWithin(entries, range).map((e) => e.id)).toEqual(['2026-11-02-1', '2026-11-08-1'])
  })

  it('states an entry with its severity, and a resolved one without', () => {
    expect(entryLabel(entry('2026-11-04-1', 'injury', 'left calf', 6))).toBe('Left calf, injury 6/10')
    expect(entryLabel(entry('2026-11-05-1', 'resolved', 'left calf', 0))).toBe('Left calf, resolved')
  })
})
