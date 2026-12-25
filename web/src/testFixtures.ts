import { within } from '@testing-library/react'
import type uPlot from 'uplot'
import { vi } from 'vitest'
import type { api } from './api/client'
import type { components } from './api/schema'

/**
 * The fixtures and test doubles more than one test file needs, one copy of
 * each. Before this module every such file wrote its own, and the copies
 * drifted: one of three `healthFixture`s went stale on `ANALYSIS_VERSION`
 * while the other two moved on. Not a test file itself, so Vitest does not
 * collect it.
 */

type ActivitySummary = components['schemas']['ActivitySummary']
type ActivityListItem = components['schemas']['ActivityListItem']
type Health = components['schemas']['Health']
type HrMisreading = components['schemas']['HrMisreading']
type Lap = components['schemas']['Lap']
type TrendPoint = components['schemas']['TrendPoint']
type Trends = components['schemas']['Trends']

/** What the mocked `api.GET` resolves to. */
export type ApiGetResult = Awaited<ReturnType<typeof api.GET>>

/** A successful `api.GET` result carrying `data`. */
export function jsonResult<T>(data: T): ApiGetResult {
  return { data, error: undefined, response: new Response() } as ApiGetResult
}

/** A failed `api.GET` result: the API's `{ detail }` body at an HTTP status, 404 unless given. */
export function errorResult(detail: string, status = 404): ApiGetResult {
  return { data: undefined, error: { detail }, response: new Response(null, { status }) } as ApiGetResult
}

/**
 * A `/api/health` payload for a store that is not stale.
 * The expected and stored analysis versions only need to agree with each other.
 * The value is deliberately not tied to `config.py`'s `ANALYSIS_VERSION`, so a version bump does not stale this fixture.
 */
export function healthFixture(overrides: Partial<Health> = {}): Health {
  return {
    root: '/data',
    canonical: '/data/canonical',
    derived: '/data/derived',
    counts: { activities: 1944 },
    expected_ingest_version: 2,
    expected_analysis_version: 4,
    stored_ingest_versions: [2],
    stored_analysis_versions: [4],
    stale: false,
    ...overrides,
  }
}

/**
 * Shaped from the generated `ActivitySummary` type, matching the
 * `/api/activities` payload checked against a running server, with the
 * 2026-08-28 reference fixture's own values: every field the endpoint
 * actually sends, not a subset a test happens to read.
 */
export function activitySummaryFixture(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
  return {
    activity_id: '854fd775d479ca9f',
    start_time_utc: '2026-08-28T18:19:14Z',
    utc_offset_s: 7200,
    sport: 'running',
    recorded_sport: 'running',
    sub_sport: 'generic',
    surface: 'road',
    name: 'Run',
    distance_m: 7456.06,
    recorded_distance_m: null,
    rep_lane: null,
    rest_lane: null,
    elapsed_time_s: 2931.205,
    timer_time_s: 2931.205,
    moving_time_s: 2931.0,
    session_time_s: 2931.0,
    ascent_m: 56.0,
    descent_m: 52.0,
    avg_speed_mps: 2.544,
    max_speed_mps: 2.855,
    avg_hr_bpm: 156.0,
    max_hr_bpm: 172.0,
    avg_cadence_spm: 162.75,
    calories: 660.0,
    source: 'strava_fit',
    pr_distance_keys: [],
    effort_tags: [],
    ...overrides,
  }
}

/**
 * One `/api/activities` row: the summary above and its card's track,
 * `null` by default - the treadmill case - so a test that draws a route
 * says which.
 */
export function activityListItemFixture(overrides: Partial<ActivityListItem> = {}): ActivityListItem {
  return { ...activitySummaryFixture(), track: null, ...overrides }
}

/** A one-kilometre lap with every field present; `lap_index` is the one field a caller must give. */
export function lapFixture(overrides: Partial<Lap> & { lap_index: number }): Lap {
  return {
    start_time_utc: '2026-08-25T15:41:23Z',
    trigger: 'distance',
    elapsed_time_s: 300,
    // A lap without a stop, whatever time the caller gives it.
    moving_time_s: overrides.elapsed_time_s === undefined ? 300 : overrides.elapsed_time_s,
    distance_m: 1000,
    moving_distance_m: overrides.distance_m === undefined ? 1000 : overrides.distance_m,
    avg_speed_mps: 3.3,
    avg_hr_bpm: 160,
    max_hr_bpm: 170,
    avg_cadence_spm: 170,
    ascent_m: 2,
    descent_m: 1,
    calories: 70,
    ...overrides,
  }
}

/**
 * The value of a `components/Stat`: the `<dd>` beside the `<dt>` reading
 * `label`, inside `container` (the whole document unless given). Scoped to
 * `<dt>` because the same word can appear elsewhere on a page, such as the
 * route hero's pace legend. Throws when there is no `<dd>`, so a missing
 * value fails at the read rather than as a confusing `null`.
 */
export function statValue(label: string, container: HTMLElement = document.body): string {
  // A label with a mark after it keeps its words in a span of their own.
  const term = within(container).getByText(label, { selector: 'dt, dt *' })
  const wrapper = term.closest('dt')?.parentElement ?? null
  if (wrapper === null) throw new Error(`no wrapper for "${label}"`)
  const dd = wrapper.querySelector('dd')
  if (dd === null) throw new Error(`no value rendered for "${label}"`)
  return dd.textContent ?? ''
}

/** Every `MockUPlot` constructed in this test file, oldest first. A file clears it itself where it needs to. */
export const uPlotInstances: MockUPlot[] = []

/**
 * A stand-in for the `uplot` package's default export, since jsdom has no
 * canvas for the real one to draw into. A test file installs it with
 *
 *     vi.mock('uplot', async () => ({ default: (await import('../testFixtures')).MockUPlot }))
 *
 * and reads each constructed chart back from `uPlotInstances` or
 * `lastInstance()`. Each test file gets its own copy of this module, so the
 * registry and the `paths.stepped` spy never carry over between files.
 */
export class MockUPlot {
  /**
   * The path builders the charts ask for. `stepped` is a spy so a test can
   * assert the options it was built with; it draws nothing.
   */
  static paths = { bars: () => undefined, stepped: vi.fn(() => () => null) }
  opts: uPlot.Options
  data: uPlot.AlignedData
  target: unknown
  setData = vi.fn()
  setSize = vi.fn()
  redraw = vi.fn()
  destroy = vi.fn()
  // The moment: a real cursor's own state, and the calls StreamPanel.tsx
  // makes against it, both recorded so a test can assert on them without
  // uPlot actually drawing anything.
  cursor = { idx: null as number | null, left: -10 }
  setCursorCalls: { left: number; top: number; fireHook: boolean | undefined }[] = []
  setCursor = (opts: { left: number; top: number }, fireHook?: boolean) => {
    this.setCursorCalls.push({ ...opts, fireHook })
  }
  // 1 (ready) by default, so most tests need not simulate uPlot's own
  // async startup by hand: a real chart's first commit, and therefore its
  // `ready` hook, fires as a microtask very soon after construction - well
  // before anything in a synchronous test body gets to run.
  // `StreamPanel.test.tsx`'s "not ready yet" test sets this back to 0 to
  // exercise that narrower window directly.
  status: 0 | 1 = 1
  // Unusable before the chart is ready, exactly like the real uPlot 1.6.32
  // (confirmed directly against it, in a browser): its x scale has no range
  // until the first commit's own `setScales()` runs, and `valToPos` returns
  // `Infinity` before that. Ready, the x scale is 10 px per unit, so a
  // pointer at `offsetX` 10 is over sample 1.
  valToPos = (v: number) => (this.status === 1 ? v * 10 : Infinity)
  posToIdx = (left: number) => Math.round(left / 10)
  over = document.createElement('div')
  constructor(opts: uPlot.Options, data: uPlot.AlignedData, target?: unknown) {
    this.opts = opts
    this.data = data
    this.target = target
    uPlotInstances.push(this)
    // uPlot's own `mouseleave` listener on `over`, which hides the cursor.
    // Registered here, at construction, as the real one is, so it runs
    // ahead of any listener `StreamPanel.tsx` adds to the same element.
    // Recorded with an undefined `fireHook`, the one call a caller never
    // makes.
    this.over.addEventListener('mouseleave', () => {
      this.setCursorCalls.push({ left: -10, top: -10, fireHook: undefined })
    })
    // Fires `ready` synchronously when constructed already "ready",
    // mirroring what a real chart's own first commit does moments after
    // construction - `StreamPanel.tsx`'s `placeCursor` relies on exactly
    // this hook to place a moment already active on a freshly built chart.
    // `Options['hooks']` types each hook as an array *or* a bare function
    // (`Hooks.ArraysOrFuncs`), so both are normalised.
    if (this.status === 1) {
      const readyHooks = opts.hooks?.ready
      const readyList = Array.isArray(readyHooks) ? readyHooks : readyHooks === undefined ? [] : [readyHooks]
      for (const fn of readyList) fn?.(this as unknown as uPlot)
    }
  }
}

/** The most recently constructed `MockUPlot`; throws when none was. */
export function lastInstance(): MockUPlot {
  const instance = uPlotInstances.at(-1)
  if (instance === undefined) throw new Error('uPlot was never constructed')
  return instance
}

/**
 * An `/api/trends` row for a run on `date` at 07:00 UTC, an hour east,
 * with every reference value null but those `overrides` set, so a test
 * states only the series it reads.
 */
export function bareTrendPoint(date: string, overrides: Partial<TrendPoint> = {}): TrendPoint {
  return {
    activity_id: date,
    start_time_utc: `${date}T07:00:00Z`,
    utc_offset_s: 3600,
    effort_tag: 'easy',
    hr_at_slow_bpm: null,
    hr_at_median_bpm: null,
    hr_at_fast_bpm: null,
    cadence_at_slow_spm: null,
    cadence_at_median_spm: null,
    cadence_at_fast_spm: null,
    hr_at_slow_smoothed_bpm: null,
    hr_at_median_smoothed_bpm: null,
    hr_at_fast_smoothed_bpm: null,
    cadence_at_slow_smoothed_spm: null,
    cadence_at_median_smoothed_spm: null,
    cadence_at_fast_smoothed_spm: null,
    hr_slope_shrunk_bpm_per_mps: null,
    hr_slope_weight: null,
    cadence_slope_shrunk_spm_per_mps: null,
    cadence_slope_weight: null,
    decoupling_pct: null,
    is_aerobic_long_run: false,
    decoupling_left_out: null,
    decoupling_smoothed_pct: null,
    fit_seconds: 1800,
    ...overrides,
  }
}

/** An `/api/trends` body over `items`, the median reference pace `medianMps`, the others and the slopes null. */
export function trendsResult(items: TrendPoint[], medianMps: number | null = null): Trends {
  return {
    references: { slow_mps: null, median_mps: medianMps, fast_mps: null },
    hr_slope_shared_bpm_per_mps: null,
    cadence_slope_shared_spm_per_mps: null,
    items,
  }
}

/** A run whose watch found the pulse at 15:00: 33 bpm in 8 seconds at an even pace and cadence. */
export function misreadingFixture(overrides: Partial<HrMisreading> = {}): HrMisreading {
  return {
    end_t_s: 909,
    step_t_s: 900,
    rise_s: 10,
    hr_before_bpm: 125,
    hr_after_bpm: 158,
    speed_before_mps: 3.0,
    speed_after_mps: 3.02,
    cadence_before_spm: 170,
    cadence_after_spm: 171,
    trimp: 100,
    trimp_estimated: 24,
    ...overrides,
  }
}

export type RaceDay = components['schemas']['RaceDay']

/** The race-day object at 5 km, off a 3 km run, with too few past races for a range. */
export function raceDayFixture(
  timeS: number,
  overrides: Partial<RaceDay> = {},
  time: Partial<RaceDay['times'][number]> = {},
): RaceDay {
  return {
    run: {
      activity_id: 'best-run',
      start_time_utc: '2026-08-19T16:00:00Z',
      utc_offset_s: 7200,
      distance_m: 3000,
      elapsed_time_s: 860,
      is_uncorrected_track: false,
    },
    max_distance_m: 10_000,
    races: 2,
    races_needed: 10,
    times: [{ distance_m: 5000, predicted_time_s: timeS, low_s: null, high_s: null, from_best_run: true, ...time }],
    ...overrides,
  }
}
