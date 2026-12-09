import type { components } from '../../api/schema'
import { interleaves, stepSpeed } from '../../charts/sessionProfileMath'
import { sessionDistance } from './planDistance'
import type { ActivitySummary, Session } from './planMath'

type Step = components['schemas']['Step']
export type Lap = components['schemas']['Lap']

/**
 * How far a lap may be from the length its step plans, as a fraction, and
 * still be that step: within 20% of its distance, or of its duration for a
 * step written as one.
 *
 * Measured on the session that asked for this view, six 800 m reps with
 * 400 m recoveries on a track, lapped by hand: the watch measured the reps
 * 1% to 5% long and the recoveries 3% short to 15% long, since GPS reads a
 * track's bends long and a jog back to the line runs a little over. 20%
 * holds them all and still tells an 800 m rep from a 1 km auto-lap.
 */
export const LAP_TOLERANCE = 0.2

/**
 * How far a recovery lap may be from its step's length, as a fraction:
 * within 50%, half to one and a half times what the plan writes.
 *
 * A recovery's length is often the runner's own call where a rep's is not:
 * five 1 km reps planned with 2:30 between were run with 2:00 between,
 * 20% short, and one lap 0.1 s past `LAP_TOLERANCE` called the whole run
 * unlined. The reps still hold to `LAP_TOLERANCE` and fix the alignment, and
 * a loose recovery that lets the reps sit on other laps makes the run
 * ambiguous rather than lined up wrong.
 */
export const RECOVERY_TOLERANCE = 0.5

/**
 * The lap triggers a watch's auto-lap writes, by distance or by time. A rep
 * longer than the auto-lap is split by it: a 1600 m rep under a 1 km
 * auto-lap is recorded as the kilometre and the 0.6 km to the lap pressed
 * at its end. A lap ended by any other trigger, a press or the session's
 * end, closes the stretch it is in.
 */
const AUTO_LAP_TRIGGERS: ReadonlySet<string> = new Set(['distance', 'time'])

/**
 * The longest planned distance a rep is held to one lap at, in metres: a
 * watch's 1 km auto-lap splits only a rep longer than this, so only such a
 * rep spans laps: through the first one the auto-lap did not end, or the
 * auto-lap that brings the span to `AUTO_LAP_REACH` of the planned length,
 * whichever comes first. A rep planned by duration is held to the distance
 * its duration covers at the speed the plan draws it at (`stepSpeed`), so a
 * 20 min threshold spans laps and a 3 min recovery does not. A rep of 1 km
 * or less takes one lap.
 */
const AUTO_LAP_M = 1000

/**
 * How much of a rep's planned length its auto-lapped kilometres must add up
 * to for the auto-lap to end it, as a fraction, in the unit the rep is
 * planned in: a 2 km rep with nothing pressed at its end is its two
 * kilometres, not those and the recovery pressed after them, and a 20 min
 * rep is the auto-laps that make up its 20 minutes. 1% under allows an
 * auto-lap recorded a hair short of 1000 m.
 */
const AUTO_LAP_REACH = 0.99

/**
 * The longest final lap, in seconds, that is the stop of the watch rather
 * than running: a lap ended by `session_end` this short joins the step
 * before it when the run lines up no other way. Stopping the watch a few
 * seconds after the last auto-lap writes such a lap, and a plan with no
 * cool-down has no step to take it.
 */
const SESSION_END_TAIL_S = 60

/**
 * More alignments than this and the search stops and calls the run
 * ambiguous: only a run of many laps against a plan with little to fix
 * them gets near it, and such a run does not line up in one way anyway.
 */
const MAX_ALIGNMENTS = 2000

/**
 * One planned stretch the laps are lined up against: one rep of a step,
 * or a whole step for a warm-up, a cool-down or a set of strides.
 *
 * - `lap`: one lap within `LAP_TOLERANCE` of the step's length, or
 *   `RECOVERY_TOLERANCE` for a recovery. A step planned longer than
 *   `AUTO_LAP_M` instead takes its first lap and every lap after it
 *   through the first one not ended by the auto-lap (`AUTO_LAP_TRIGGERS`)
 *   or the auto-lap that brings them to `AUTO_LAP_REACH` of its distance,
 *   together within the same tolerance, and no other span.
 *   Every rep of a work or recovery step: the stretches a runner laps.
 * - `block`: one lap or more, of any length. A warm-up, a cool-down or any
 *   other step, which an auto-lap splits into kilometres.
 * - `optional`: no lap or more, of any length. Strides, whose pickups
 *   and walks a runner rarely laps one by one.
 * - `maybeLap`: no lap, or the laps a `lap` slot takes. The last
 *   recovery of a set, which the profile drops since the next step
 *   follows, and which a runner may run into the cool-down without a lap.
 */
interface Slot {
  stepIndex: number
  rep: number
  repeats: number
  role: Step['role']
  kind: 'lap' | 'block' | 'optional' | 'maybeLap'
}

/** A planned stretch with the laps lined up against it, in recorded order. */
export interface StepActual {
  /** The step it runs, an index into `session.steps`. */
  stepIndex: number
  role: Step['role']
  /** 1-based rep of its step, and the step's repeats; 1 of 1 for a step taken whole. */
  rep: number
  repeats: number
  /** The step is taken whole, all its repeats in these laps: strides, whose pickups are not lapped one by one. */
  whole: boolean
  laps: Lap[]
}

export type Alignment =
  | { lined: true; steps: StepActual[] }
  | { lined: false; reason: 'no-laps' | 'nothing-to-line-up' | 'no-fit' | 'ambiguous' }

/**
 * The session's steps as the slots laps are lined up against, in order.
 * A work step alternates with the recovery after it as the workout profile
 * draws it (`interleaves`), the recovery after the last rep optional when
 * the plan writes it; any other step's reps each take a lap when it is a
 * work or recovery step, and the step takes a block of laps otherwise.
 */
function slotsOf(session: Session): Slot[] {
  const slots: Slot[] = []
  const steps = session.steps
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    if (step === undefined) continue
    const next = steps[i + 1]
    if (next !== undefined && interleaves(step, next)) {
      for (let rep = 1; rep <= step.repeat; rep++) {
        slots.push({ stepIndex: i, rep, repeats: step.repeat, role: step.role, kind: 'lap' })
        if (rep <= next.repeat) {
          const last = rep === step.repeat
          slots.push({ stepIndex: i + 1, rep, repeats: next.repeat, role: next.role, kind: last ? 'maybeLap' : 'lap' })
        }
      }
      i++
    } else if (step.role === 'strides') {
      slots.push({ stepIndex: i, rep: 1, repeats: 1, role: step.role, kind: 'optional' })
    } else if (step.role === 'work' || step.role === 'recovery') {
      for (let rep = 1; rep <= step.repeat; rep++) {
        slots.push({ stepIndex: i, rep, repeats: step.repeat, role: step.role, kind: 'lap' })
      }
    } else {
      slots.push({ stepIndex: i, rep: 1, repeats: 1, role: step.role, kind: 'block' })
    }
  }
  return slots
}

/** The length a step plans for one rep, and the lap's own figure to hold it against. */
function plannedAndActual(step: Step, laps: Lap[]): { planned: number; actual: number } | null {
  const sum = (pick: (l: Lap) => number | null): number | null => {
    let total = 0
    for (const l of laps) {
      const v = pick(l)
      if (v === null || !Number.isFinite(v)) return null
      total += v
    }
    return total
  }
  if (step.distance_m != null) {
    const actual = sum((l) => l.distance_m)
    return actual === null ? null : { planned: step.distance_m, actual }
  }
  if (step.duration_s != null) {
    const actual = sum((l) => l.elapsed_time_s)
    return actual === null ? null : { planned: step.duration_s, actual }
  }
  return null
}

/**
 * Whether laps together are the length a `lap` slot's step plans: within
 * `RECOVERY_TOLERANCE` for a recovery, `LAP_TOLERANCE` for any other step.
 */
function fits(step: Step, laps: Lap[]): boolean {
  const pair = plannedAndActual(step, laps)
  if (pair === null) return false
  const tolerance = step.role === 'recovery' ? RECOVERY_TOLERANCE : LAP_TOLERANCE
  return Math.abs(pair.actual - pair.planned) <= tolerance * pair.planned
}

/**
 * How far a warm-up's, a cool-down's or another block's laps are from its
 * step's planned length, as a fraction; 0 for a step with no length or no
 * laps. The tie-break between
 * alignments that place the reps alike: a 2.5 km warm-up takes the laps
 * that add up to 2.5 km, and the rest before the reps are the strides.
 */
function blockCost(step: Step, laps: Lap[]): number {
  if (laps.length === 0) return 0
  const pair = plannedAndActual(step, laps)
  if (pair === null || pair.planned <= 0) return 0
  return Math.abs(pair.actual - pair.planned) / pair.planned
}

/**
 * Lines a run's laps up against a session's steps, or says why it cannot.
 *
 * Every lap belongs to one slot, in order: each rep of a work or recovery
 * step one lap of its length, or, for a step longer than `AUTO_LAP_M`,
 * the laps the auto-lap split it into, through the lap pressed at its end
 * or the auto-lap that completes its distance, a warm-up, a cool-down and
 * any other step one lap or more, strides and a set's last recovery none or
 * more (`Slot`). The run lines up when the laps fit, and every way they fit
 * puts the work and recovery reps on the same laps, each on as many: the
 * blocks may then split in more than one way, and the split whose blocks
 * come nearest their planned lengths is taken. A run whose reps could sit
 * on different laps, a lone 1 km rep in a run auto-lapped every kilometre,
 * is ambiguous, and saying so beats guessing which lap was the rep.
 *
 * A session with no work or recovery rep to fix the laps lines nothing up,
 * since its blocks could split anywhere.
 */
export function alignLaps(session: Session, laps: readonly Lap[]): Alignment {
  if (laps.length === 0) return { lined: false, reason: 'no-laps' }
  const ordered = [...laps].sort((a, b) => a.lap_index - b.lap_index)
  const slots = slotsOf(session)
  if (!slots.some((s) => s.kind === 'lap')) return { lined: false, reason: 'nothing-to-line-up' }

  // Every alignment as the lap count each slot takes, by depth-first search.
  // Slots after `si` must still find room: each `lap` and `block` slot left
  // needs a lap of its own.
  const needAfter: number[] = new Array<number>(slots.length + 1).fill(0)
  for (let si = slots.length - 1; si >= 0; si--) {
    const kind = slots[si]?.kind
    needAfter[si] = (needAfter[si + 1] ?? 0) + (kind === 'optional' || kind === 'maybeLap' ? 0 : 1)
  }
  // How many laps a `lap` slot's step takes from `li`: one, or for a step
  // longer than the auto-lap, the laps from `li` through the first one the
  // auto-lap did not end, or the auto-lap that brings them to
  // `AUTO_LAP_REACH` of the step's planned distance or duration.
  const lapsFor = (step: Step, li: number): number => {
    const byDistance = step.distance_m != null
    const planned = byDistance ? step.distance_m : step.duration_s
    if (planned == null) return 1
    const metres = byDistance ? planned : planned * stepSpeed(session, step, null)
    if (metres <= AUTO_LAP_M) return 1
    const length = (lap: Lap | undefined): number => (byDistance ? lap?.distance_m : lap?.elapsed_time_s) ?? 0
    let n = 1
    let covered = length(ordered[li])
    while (AUTO_LAP_TRIGGERS.has(ordered[li + n - 1]?.trigger ?? '') && covered < AUTO_LAP_REACH * planned) {
      covered += length(ordered[li + n])
      n++
    }
    return n
  }
  const found: number[][] = []
  let overflow = false
  const counts: number[] = []
  const search = (si: number, li: number): void => {
    if (overflow) return
    if (si === slots.length) {
      if (li === ordered.length) {
        found.push([...counts])
        if (found.length > MAX_ALIGNMENTS) overflow = true
      }
      return
    }
    const slot = slots[si]
    const step = slot === undefined ? undefined : session.steps[slot.stepIndex]
    if (slot === undefined || step === undefined) return
    const room = ordered.length - li - (needAfter[si + 1] ?? 0)
    if (slot.kind === 'lap' || slot.kind === 'maybeLap') {
      if (slot.kind === 'maybeLap') {
        counts.push(0)
        search(si + 1, li)
        counts.pop()
      }
      const n = lapsFor(step, li)
      if (n > room || !fits(step, ordered.slice(li, li + n))) return
      counts.push(n)
      search(si + 1, li + n)
      counts.pop()
      return
    }
    const least = slot.kind === 'block' ? 1 : 0
    for (let n = least; n <= room; n++) {
      counts.push(n)
      search(si + 1, li + n)
      counts.pop()
    }
  }
  search(0, 0)
  if (overflow) return { lined: false, reason: 'ambiguous' }
  if (found.length === 0) return withStopLap(session, ordered)

  const startsOf = (c: number[]): number[] => {
    const starts: number[] = []
    let at = 0
    for (const n of c) {
      starts.push(at)
      at += n
    }
    return starts
  }
  const repKey = (c: number[]): string => {
    const starts = startsOf(c)
    return slots
      .map((s, i) => (s.kind === 'lap' ? `${String(starts[i])}+${String(c[i])}` : ''))
      .filter((k) => k !== '')
      .join(',')
  }
  const first = found[0]
  if (first === undefined || found.some((c) => repKey(c) !== repKey(first))) {
    return { lined: false, reason: 'ambiguous' }
  }

  const stepsOf = (c: number[]): StepActual[] => {
    const starts = startsOf(c)
    return slots.flatMap((s, i) => {
      const n = c[i] ?? 0
      const start = starts[i] ?? 0
      if (n === 0) return []
      return [
        {
          stepIndex: s.stepIndex,
          role: s.role,
          rep: s.rep,
          repeats: s.repeats,
          whole: s.role === 'strides',
          laps: ordered.slice(start, start + n),
        },
      ]
    })
  }
  const cost = (c: number[]): number => {
    const starts = startsOf(c)
    return slots.reduce((sum, s, i) => {
      // Only a block has a length to come near: a lap slot's is already
      // held to it, and strides' planned seconds are the pickups alone.
      if (s.kind !== 'block') return sum
      const step = session.steps[s.stepIndex]
      const start = starts[i] ?? 0
      return step === undefined ? sum : sum + blockCost(step, ordered.slice(start, start + (c[i] ?? 0)))
    }, 0)
  }
  let best = first
  for (const c of found) if (cost(c) < cost(best)) best = c
  return { lined: true, steps: stepsOf(best) }
}

/**
 * The alignment of a run no lap count fits, when its final lap is the stop
 * of the watch (`SESSION_END_TAIL_S`): the run without that lap, lined up,
 * with the lap joined to the last step's laps. Otherwise no fit.
 */
function withStopLap(session: Session, ordered: Lap[]): Alignment {
  const stop = ordered.at(-1)
  const isStop =
    ordered.length > 1 &&
    stop?.trigger === 'session_end' &&
    stop.elapsed_time_s != null &&
    stop.elapsed_time_s <= SESSION_END_TAIL_S
  if (stop === undefined || !isStop) return { lined: false, reason: 'no-fit' }
  const before = alignLaps(session, ordered.slice(0, -1))
  if (!before.lined) return before.reason === 'ambiguous' ? before : { lined: false, reason: 'no-fit' }
  const last = before.steps.at(-1)
  if (last === undefined) return { lined: false, reason: 'no-fit' }
  return { lined: true, steps: [...before.steps.slice(0, -1), { ...last, laps: [...last.laps, stop] }] }
}

/** A step's pace against its range: inside it, faster than its fast end, or slower than its slow end. */
export type PaceVerdict = 'in' | 'fast' | 'slow'

/** A step's peak heart rate against its range or ceiling. */
export type HeartRateVerdict = 'in' | 'above' | 'below'

/** What a stretch of laps ran, and how it held to its step's targets. */
export interface StepJudgement {
  /** The laps' summed distance as the watch measured it, and their summed time. */
  distanceM: number | null
  elapsedS: number | null
  speedMps: number | null
  /** The highest lap maximum: the heart rate the stretch reached. */
  peakHr: number | null
  /**
   * The pace against the step's speed range, with how far outside it in
   * whole seconds per kilometre, 0 inside. Null for a step with no range,
   * or laps with no distance or time.
   */
  pace: { verdict: PaceVerdict; gapS: number } | null
  /**
   * The peak against the step's heart rate range, with the edge it is held
   * to: the one passed, else the top. Null for a step with no heart rate,
   * or laps with none.
   */
  hr: { verdict: HeartRateVerdict; edgeBpm: number } | null
}

function total(laps: readonly Lap[], pick: (l: Lap) => number | null): number | null {
  let sum = 0
  for (const l of laps) {
    const v = pick(l)
    if (v === null || !Number.isFinite(v)) return null
    sum += v
  }
  return laps.length === 0 ? null : sum
}

/** A pace as the page prints it, whole seconds per kilometre, so a verdict never contradicts the figures beside it. */
function shownPaceS(speedMps: number): number {
  return Math.round(1000 / speedMps)
}

/** Python's and `format.heartRateRange`'s rounding of a bound, so the edge judged is the edge printed. */
function shownBpm(bpm: number): number {
  const floor = Math.floor(bpm)
  const diff = bpm - floor
  if (diff !== 0.5) return Math.round(bpm)
  return floor % 2 === 0 ? floor : floor + 1
}

/**
 * How a stretch of laps held to its step.
 *
 * The pace is the laps' measured distance over their time: the watch's
 * distance, which on a track's outer lanes is the distance run, 846 m for
 * 800 m in lane 4, where the planned distance would read every rep slow.
 * It is held to the step's range as both are printed, in whole seconds per
 * kilometre, so `4:20` is never slow against `4:15-4:20`.
 *
 * The heart rate is the stretch's peak, the highest lap maximum, since a
 * plan writes heart rate as a level the reps reach and a ceiling not to
 * pass, and it lags a minute behind a rep of three: a rep's average reads
 * low against a range its end reaches. Held to the range's bounds as
 * printed, in whole beats.
 */
export function judgeStep(step: Step, laps: readonly Lap[]): StepJudgement {
  const distanceM = total(laps, (l) => l.distance_m)
  const elapsedS = total(laps, (l) => l.elapsed_time_s)
  const speedMps = distanceM !== null && elapsedS !== null && elapsedS > 0 && distanceM > 0 ? distanceM / elapsedS : null
  const peaks = laps.map((l) => l.max_hr_bpm).filter((v): v is number => v !== null && Number.isFinite(v))
  const peakHr = peaks.length === 0 ? null : Math.max(...peaks)

  let pace: StepJudgement['pace'] = null
  const range = step.speed ?? null
  if (range !== null && speedMps !== null) {
    const ran = shownPaceS(speedMps)
    const fastEnd = shownPaceS(range.high_mps)
    const slowEnd = shownPaceS(range.low_mps)
    if (ran < fastEnd) pace = { verdict: 'fast', gapS: fastEnd - ran }
    else if (ran > slowEnd) pace = { verdict: 'slow', gapS: ran - slowEnd }
    else pace = { verdict: 'in', gapS: 0 }
  }

  let hr: StepJudgement['hr'] = null
  const target = step.heart_rate ?? null
  if (target !== null && peakHr !== null) {
    const peak = Math.round(peakHr)
    const high = shownBpm(target.high_bpm)
    const low = target.low_bpm == null ? null : shownBpm(target.low_bpm)
    if (peak > high) hr = { verdict: 'above', edgeBpm: high }
    else if (low !== null && peak < low) hr = { verdict: 'below', edgeBpm: low }
    else hr = { verdict: 'in', edgeBpm: high }
  }
  return { distanceM, elapsedS, speedMps, peakHr, pace, hr }
}

/** The runs a session is compared with, as one: summed distance and moving time, their pace, and heart rate. */
export interface SessionTotals {
  distanceM: number | null
  movingS: number | null
  speedMps: number | null
  /** The mean over the moving time, each run's weighted by its own. */
  avgHr: number | null
  peakHr: number | null
}

export function sessionTotals(runs: readonly ActivitySummary[]): SessionTotals {
  const sum = (pick: (r: ActivitySummary) => number | null): number | null => {
    let s = 0
    for (const r of runs) {
      const v = pick(r)
      if (v === null || !Number.isFinite(v)) return null
      s += v
    }
    return runs.length === 0 ? null : s
  }
  const distanceM = sum((r) => r.distance_m)
  const movingS = sum((r) => r.moving_time_s)
  const speedMps = distanceM !== null && movingS !== null && movingS > 0 ? distanceM / movingS : null
  const weighted = sum((r) => (r.avg_hr_bpm === null || r.moving_time_s === null ? null : r.avg_hr_bpm * r.moving_time_s))
  const avgHr = weighted !== null && movingS !== null && movingS > 0 ? weighted / movingS : null
  const peaks = runs.map((r) => r.max_hr_bpm).filter((v): v is number => v !== null && Number.isFinite(v))
  return { distanceM, movingS, speedMps, avgHr, peakHr: peaks.length === 0 ? null : Math.max(...peaks) }
}

/**
 * The speed a session's planned distance, `sessionDistance`, and time
 * imply, its planned average pace; null unless it plans both.
 */
export function plannedSpeed(session: Session): number | null {
  const d = sessionDistance(session)
  const t = session.planned_duration_s ?? null
  return d !== null && t !== null && d > 0 && t > 0 ? d / t : null
}

/** How many reps there are, and how many of them held their pace and their heart rate. */
export interface RepCounts {
  reps: number
  /** Reps with a pace range, and of those, each verdict, with the gaps of the ones outside. */
  paced: number
  onPace: number
  slow: number[]
  fast: number[]
  /** Reps with a heart rate target, and of those, the ones whose peak met it. */
  hrJudged: number
  hrIn: number
}

/** The work reps of a lined-up run, counted by their verdicts: the card's headline. */
export function repCounts(session: Session, steps: readonly StepActual[]): RepCounts {
  const counts: RepCounts = { reps: 0, paced: 0, onPace: 0, slow: [], fast: [], hrJudged: 0, hrIn: 0 }
  for (const s of steps) {
    const step = session.steps[s.stepIndex]
    if (s.role !== 'work' || step === undefined) continue
    counts.reps++
    const j = judgeStep(step, s.laps)
    if (j.pace !== null) {
      counts.paced++
      if (j.pace.verdict === 'in') counts.onPace++
      else counts[j.pace.verdict].push(j.pace.gapS)
    }
    if (j.hr !== null) {
      counts.hrJudged++
      if (j.hr.verdict === 'in') counts.hrIn++
    }
  }
  return counts
}

function gapRange(gaps: number[]): string {
  const lo = Math.min(...gaps)
  const hi = Math.max(...gaps)
  return lo === hi ? `${String(lo)} s/km` : `${String(lo)}-${String(hi)} s/km`
}

/**
 * The card's headline in words, from `repCounts`: `Reps: 4 of 6 on pace, 2
 * slow by 1-2 s/km`, and `Heart rate in range in 5 of 6 reps.` under it.
 * Null where there is nothing to count.
 */
export function repsHeadline(counts: RepCounts): { pace: string | null; hr: string | null } {
  let pace: string | null = null
  if (counts.paced > 0) {
    const parts = [`Reps: ${String(counts.onPace)} of ${String(counts.paced)} on pace`]
    if (counts.slow.length > 0) parts.push(`${String(counts.slow.length)} slow by ${gapRange(counts.slow)}`)
    if (counts.fast.length > 0) parts.push(`${String(counts.fast.length)} fast by ${gapRange(counts.fast)}`)
    pace = parts.join(', ')
  }
  const hr =
    counts.hrJudged > 0
      ? `Heart rate in range in ${String(counts.hrIn)} of ${String(counts.hrJudged)} ${counts.hrJudged === 1 ? 'rep' : 'reps'}.`
      : null
  return { pace, hr }
}

/**
 * The run whose laps to line up against the session: the one compared run,
 * when the session has a work or recovery step to fix laps to. Null with
 * several runs, which are compared as a whole, or a session with no rep,
 * whose blocks could split anywhere. `snapshot.py`'s `laps_requests`
 * mirrors it, since the phone's page holds only the laps this asks for.
 */
export function lapsRunId(session: Session, runs: readonly ActivitySummary[]): string | null {
  if (runs.length !== 1) return null
  if (!session.steps.some((s) => s.role === 'work' || s.role === 'recovery')) return null
  return runs[0]?.activity_id ?? null
}
