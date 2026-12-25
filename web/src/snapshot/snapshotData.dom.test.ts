import { describe, expect, it } from 'vitest'
import {
  SNAPSHOT_ELEMENT_ID,
  SNAPSHOT_FORMAT,
  SnapshotUnreadable,
  readSnapshot,
  requestKey,
  snapshotMiddleware,
  writtenLabel,
} from './snapshotData'
import type { SnapshotData } from './snapshotData'

function page(text: string): Document {
  const doc = document.implementation.createHTMLDocument('snapshot')
  const script = doc.createElement('script')
  script.type = 'application/json'
  script.id = SNAPSHOT_ELEMENT_ID
  script.textContent = text
  doc.body.append(script)
  return doc
}

const SNAPSHOT: SnapshotData = {
  format: SNAPSHOT_FORMAT,
  goal_id: '5k-2027-03-13',
  generated_at: '2026-11-16T21:04:33+01:00',
  data_through: '2026-11-15',
  version: 2,
  responses: {
    '/api/plans': { status: 200, body: { items: [] } },
    '/api/predictions/history?distance_m=5000': { status: 404, body: { detail: 'no history' } },
  },
}

describe('readSnapshot', () => {
  it('reads the data the command wrote', () => {
    expect(readSnapshot(page(JSON.stringify(SNAPSHOT)))).toEqual(SNAPSHOT)
  })

  it('says the template holds no plan while it still holds the placeholder', () => {
    expect(() => readSnapshot(page('__PLAN_SNAPSHOT_DATA__'))).toThrow(SnapshotUnreadable)
    expect(() => readSnapshot(page('__PLAN_SNAPSHOT_DATA__'))).toThrow(/template/)
  })

  it('refuses data of another format', () => {
    expect(() => readSnapshot(page(JSON.stringify({ ...SNAPSHOT, format: 99 })))).toThrow(/another version/)
  })
})

describe('requestKey', () => {
  it('is the path, then the parameters decoded and sorted', () => {
    expect(requestKey('file:///api/activities?sport=running&to=2027-03-15&from=2027-02-08&limit=200&offset=0')).toBe(
      '/api/activities?from=2027-02-08&limit=200&offset=0&sport=running&to=2027-03-15',
    )
  })

  it('is the bare path without parameters, whatever the page was opened from', () => {
    expect(requestKey('content://com.example.docs/api/plans')).toBe('/api/plans')
    expect(requestKey('file:///api/plans/5k-2027-03-13')).toBe('/api/plans/5k-2027-03-13')
  })

  // The app asks for `/api/...`, which the browser resolves against the
  // page's own URL. On a Windows drive the URL standard keeps the drive
  // letter, so Windows Chrome asks for `file:///C:/api/plans`.
  it.each([
    ['a Windows Downloads folder', 'file:///C:/Users/runner/Downloads/training-plan.html'],
    ['another Windows drive', 'file:///d:/Plans/training-plan.html'],
    ["a phone's storage", 'file:///storage/emulated/0/Download/training-plan.html'],
    ["a phone's files app", 'content://com.android.providers.downloads.documents/document/msf%3A1000000042'],
  ])('is the same for a page opened from %s', (_, page) => {
    expect(requestKey(new URL('/api/plans', page).href)).toBe('/api/plans')
    expect(requestKey(new URL('/api/predictions/history?distance_m=5000', page).href)).toBe(
      '/api/predictions/history?distance_m=5000',
    )
  })
})

describe('snapshotMiddleware', () => {
  async function ask(url: string, misses: string[] = []): Promise<Response> {
    const middleware = snapshotMiddleware(SNAPSHOT.responses, (key) => misses.push(key))
    const answer = await middleware.onRequest?.({
      request: new Request(url),
      schemaPath: '',
      params: {},
      id: 'test',
      options: {} as never,
    })
    if (!(answer instanceof Response)) throw new Error('the middleware let a request through')
    return answer
  }

  it('answers a request the snapshot holds with its status and body', async () => {
    const plans = await ask('file:///api/plans')
    expect(plans.status).toBe(200)
    expect(await plans.json()).toEqual({ items: [] })
    const history = await ask('file:///api/predictions/history?distance_m=5000')
    expect(history.status).toBe(404)
    expect(await history.json()).toEqual({ detail: 'no history' })
  })

  it('answers a request a Windows browser resolved under the drive letter', async () => {
    const plans = await ask('file:///C:/api/plans')
    expect(plans.status).toBe(200)
    expect(await plans.json()).toEqual({ items: [] })
  })

  it('answers any other request itself, as a 503 that says the snapshot does not hold it', async () => {
    const misses: string[] = []
    const answer = await ask('file:///api/activities?sport=running', misses)
    expect(answer.status).toBe(503)
    expect(await answer.json()).toEqual({ detail: 'this snapshot does not hold /api/activities?sport=running' })
    expect(misses).toEqual(['/api/activities?sport=running'])
  })

  it('does not read a key off the object prototype', async () => {
    expect((await ask('file:///constructor')).status).toBe(503)
  })
})

describe('writtenLabel', () => {
  it("states the PC's own wall clock, whatever zone the phone is in", () => {
    expect(writtenLabel('2026-11-16T21:04:33+01:00')).toBe('Snapshot written 16 November 2026, 21:04')
  })
})
