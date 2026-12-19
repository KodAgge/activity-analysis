import type { Middleware } from 'openapi-fetch'
import { calendarDate } from '../format'

/**
 * The plan snapshot's embedded data, as `activity-analysis plan snapshot`
 * writes it into `plan-snapshot.html` (`activity_analysis/plan/snapshot.py`).
 *
 * `responses` holds the body and status the server gave for every request
 * the Plan view makes for one goal, keyed by `requestKey`, so the page can
 * answer them with no server behind it.
 */
export interface SnapshotData {
  format: typeof SNAPSHOT_FORMAT
  goal_id: string
  /** When the file was written, ISO 8601 with the PC's offset. */
  generated_at: string
  /** `GET /api/overview`'s `last_activity_local_date`: where the store's history ends. */
  data_through: string | null
  /**
   * The goal's version the page can show, the one it opens on, null for a
   * goal with no version: `responses` holds the requests of no other, so a
   * `?version=N` for another is dropped by the router.
   */
  version: number | null
  responses: Record<string, SnapshotResponse>
}

export interface SnapshotResponse {
  status: number
  body: unknown
}

/** Bumped with the shape above; `snapshot.py`'s `SNAPSHOT_FORMAT` is the other side. */
export const SNAPSHOT_FORMAT = 2

/** The `<script type="application/json">` the data sits in. */
export const SNAPSHOT_ELEMENT_ID = 'plan-snapshot-data'

/**
 * Why the page holds no snapshot, said in its place: the template opened
 * as it was built, or a file whose data does not parse.
 */
export class SnapshotUnreadable extends Error {}

/**
 * The embedded data, read from the page. The template's placeholder is not
 * JSON, so the template itself, served or opened before `plan snapshot`
 * filled it, is told apart from a damaged file only by its message.
 */
export function readSnapshot(doc: Document): SnapshotData {
  const text = doc.getElementById(SNAPSHOT_ELEMENT_ID)?.textContent ?? ''
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new SnapshotUnreadable(
      'This page holds no plan. It is the template `activity-analysis plan snapshot` fills; open the file that command writes.',
    )
  }
  if (!isSnapshot(parsed)) {
    throw new SnapshotUnreadable(
      'This snapshot was written by another version of activity-analysis. Write it again with `activity-analysis plan snapshot`.',
    )
  }
  return parsed
}

function isSnapshot(value: unknown): value is SnapshotData {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    v.format === SNAPSHOT_FORMAT &&
    typeof v.goal_id === 'string' &&
    typeof v.generated_at === 'string' &&
    (v.version === null || typeof v.version === 'number') &&
    typeof v.responses === 'object' &&
    v.responses !== null
  )
}

/**
 * A request as the snapshot keys it: the path, then every query parameter
 * as `name=value`, decoded and sorted, so the order a client happens to
 * build them in does not matter. `snapshot.py`'s `request_key` builds the
 * same string from the parameters it asks the server with.
 *
 * Read from the URL alone, whatever it is resolved against: on a file the
 * page's own URL is a `file:` or `content:` one, and the app's `/api/...`
 * resolves under it. The path is taken below the root `/` resolves to in
 * that same URL, not from the URL's first slash, because the URL standard
 * keeps a Windows drive letter there: a page double-clicked in
 * `C:\Users\...\Downloads` asks for `file:///C:/api/plans`, whose root is
 * `file:///C:/`.
 */
export function requestKey(url: string): string {
  const parsed = new URL(url)
  const root = new URL('/', parsed).pathname
  const path = parsed.pathname.slice(root.length - 1)
  const params = [...parsed.searchParams.entries()]
    .map(([name, value]) => `${name}=${value}`)
    .sort()
  return params.length === 0 ? path : `${path}?${params.join('&')}`
}

/**
 * The client middleware that answers every request from the snapshot, so
 * not one request leaves the page. A request the snapshot does not hold is
 * answered 503 with a detail saying so, which the Plan view states where
 * the chart would be, and `onMiss` hears of it.
 */
export function snapshotMiddleware(
  responses: Record<string, SnapshotResponse>,
  onMiss: (key: string) => void = () => undefined,
): Middleware {
  return {
    onRequest({ request }) {
      const key = requestKey(request.url)
      const hit = Object.hasOwn(responses, key) ? responses[key] : undefined
      if (hit === undefined) {
        onMiss(key)
        return json(503, { detail: `this snapshot does not hold ${key}` })
      }
      return json(hit.status, hit.body)
    },
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/**
 * `Snapshot written 16 November 2026, 21:04`, from the PC's own wall clock
 * as `generated_at` carries it, so the phone's time zone does not move it.
 */
export function writtenLabel(generatedAt: string): string {
  const date = generatedAt.slice(0, 10)
  const time = generatedAt.slice(11, 16)
  return `Snapshot written ${calendarDate(date)}, ${time}`
}
