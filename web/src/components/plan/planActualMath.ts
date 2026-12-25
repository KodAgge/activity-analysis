import type { components } from '../../api/schema'
import { interleaves } from '../../charts/sessionProfileMath'
import { sessionDistance } from './planDistance'
import type { ActivitySummary, Session } from './planMath'

type Step = components['schemas']['Step']
export type Lap = components['schemas']['Lap']

/**
 * How far a lap may be from the length its step plans, as a fraction, and
 * still be that step: within 20% of its distance, or of its duration for a
 * step written as one. A rep the watch split into several laps is held to
 * the tighter `MULTI_LAP_TOLERANCE` instead.
 *
 * Measured on the session that asked for this view, six 800 m reps with
 * 400 m recoveries on a track, lapped by hand: the watch measured the reps
 * 1% to 5% long and the recoveries 3% short to 15% long, since GPS reads a
 * track's bends long and a jog back to the line runs a little over. 20%
 * holds them all and still tells an 800 m rep from a 1 km auto-lap.
 */
export const LAP_TOLERANCE = 0.2

/**
 * How far a rep the watch split into several laps may be from its step's
 * length, as a fraction: within 10%, against a lone lap's `LAP_TOLERANCE`.
 * A recovery, in one lap or several, is held to `RECOVERY_TOLERANCE`
 * instead.
 *
 * Such a rep's laps are the watch's own auto-laps, whose distance is exact,
 * or a duration the watch times exactly, so the margin a hand-lapped track
 * rep needs is not needed. At 20% a 2 km rep whose end press was forgotten
 * until after a 300 m jog still fits, and the jog is read as the rep run
 * slow; at 10% it does not fit.
 */
export const MULTI_LAP_TOLERANCE = 0.1

/** Lap triggers the watch sets itself: an auto-lap by distance, time or position. */
const AUTO_TRIGGERS: ReadonlySet<string> = new Set([
  'distance',
  'time',
  'position_start',
  'position_lap',
  'position_waypoint',
  'position_marked',
])

/** Lap triggers the runner sets: a press of the lap button, or the end of the recording. */
const PRESS_TRIGGERS: ReadonlySet<string> = new Set(['manual', 'session_end'])

function triggered(set: ReadonlySet<string>, lap: Lap | undefined): boolean {
  return lap?.trigger != null && set.has(lap.trigger)
}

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
 * How much of a rep's planned length a lone lap the auto-lap ended must
 * reach to be the whole rep, as a fraction: short of it the watch split
 * the rep, as a 1 km auto-lap splits a 1200 m rep into the kilometre and
 * the 0.2 km pressed at its end, although the kilometre alone is within
 * `LAP_TOLERANCE`. 1% under allows an auto-lap recorded a hair short of
 * 1000 m, so a 1 km rep stays on its auto-lap.
 */
const AUTO_LAP_REACH = 0.99

/**
 * The longest final lap, in seconds, that is the stop of the watch rather
 * than running: a lap ended by `session_end` this short joins the step
 * before it when the run lines up no other way, and a longer one never
 * ends a rep the watch split into several laps. Stopping the watch a few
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
 * - `lap`: one lap, within `LAP_TOLERANCE` of the step's length; or
 *   several laps the watch split the rep into, within
 *   `MULTI_LAP_TOLERANCE` (`alignLaps` says when). A recovery, in one lap
 *   or several, is held to `RECOVERY_TOLERANCE` instead.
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
  | { lined: false; reason: 'no-laps' | 'nothing-to-line-up' | 'no-fit' | 'unmarked-change' | 'ambiguous' }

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
 * Whether laps add up to the length a `lap` slot's step plans: within
 * `RECOVERY_TOLERANCE` for a recovery, else `tolerance`.
 */
function fits(step: Step, laps: Lap[], tolerance: number): boolean {
  const pair = plannedAndActual(step, laps)
  if (pair === null) return false
  const allowed = step.role === 'recovery' ? RECOVERY_TOLERANCE : tolerance
  return Math.abs(pair.actual - pair.planned) <= allowed * pair.planned
}

/**
 * The distance a slot plans when it takes laps, for adding up how far into
 * the session a step change falls; null where it plans none: a step written
 * as a duration, or strides, whose walks are not planned.
 */
function slotDistance(slot: Slot, step: Step): number | null {
  if (slot.kind === 'optional' || step.distance_m == null) return null
  return slot.kind === 'block' ? step.distance_m * step.repeat : step.distance_m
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
 * step its laps, a warm-up, a cool-down and any other step one lap or more,
 * strides and a set's last recovery none or more (`Slot`).
 * A rep is one lap of its length, or several laps when the watch split it:
 * a rep longer than the auto-lap distance, a 20 minute threshold run
 * auto-lapped every kilometre, is recorded as several laps however
 * carefully it is lapped. Several laps make one rep when
 *
 * - every lap but the last was ended by the watch (`AUTO_TRIGGERS`),
 * - they add up to within `MULTI_LAP_TOLERANCE` of the rep's length, and
 * - both its ends are marked: the recording's start or end, a press of the
 *   lap button (`PRESS_TRIGGERS`), or an auto-lap where the step changes
 *   by the plan's distances: the steps before it add up to the laps before
 *   it, and the steps after it to the laps after it, each within
 *   `MULTI_LAP_TOLERANCE` of the rep's planned distance and under half
 *   that auto-lap, so the auto-lap either side of a long rep's change is
 *   never read as it. A 13 km easy run then 3 km steady, never lapped,
 *   changes on the thirteenth 1 km auto-lap. A step with no planned
 *   distance, strides or one written as a duration, leaves no auto-lap on
 *   either side of it a step change, since it could take any of them.
 * - Or, for a rep whose start is a press, the recording's start or the
 *   end of a rep before it that ended this way, its end is the auto-lap at
 *   its planned distance or duration from that start, by the same
 *   nearness: the press and the plan's length mark it, as when a runner
 *   presses at each rep's start after strides and lets the watch end it,
 *   or lets a 20 minute threshold run end on the auto-lap that completes
 *   its time. A press or other mark that also ends the
 *   rep within `MULTI_LAP_TOLERANCE` is taken instead, when the rest of
 *   the run lines up after it: a short jog pressed at its end is the
 *   recovery, not the rep's tail, when the next rep follows. When both
 *   ends line the run up, the end at the planned distance is taken if
 *   the recovery after the rep takes the laps up to the marked end, so
 *   the last rep of a set does not take its own pressed jog. A lone
 *   auto-lap at least `AUTO_LAP_REACH` of its rep, its end unmarked,
 *   is such an end at the planned distance, whatever its start.
 * - The last lap is not the recording's end when that lap lasts over
 *   `SESSION_END_TAIL_S`: it is a stretch of running after the rep, not
 *   the stop of the watch. A run whose step change falls off every mark
 *   may still end its last rep there, so it is `unmarked-change`.
 *
 * A lone lap the auto-lap ended short of `AUTO_LAP_REACH` of its rep is
 * the watch splitting the rep, not the rep, unless the plan changes step
 * there: a 1200 m rep is its auto-lapped kilometre and the 0.2 km pressed
 * after it, not the kilometre alone.
 *
 * A press starts a several-lap rep only when the slot before the rep took
 * the laps up to it; strides, which could have been run on either side of
 * a press, must also have begun at a press or at the auto-lap where the
 * steps before them plan it. A warm-up pressed at its end, strides and a
 * forgotten press at the rep's start leave the rep's start unknown, and
 * the run is `unmarked-change` rather than judged over the strides.
 *
 * Only marks the runner or the plan set bound a rep, never the laps' pace,
 * so a rep cannot be made to look on pace by choosing where it starts.
 *
 * The run lines up when the laps fit, and every way they fit puts the
 * work and recovery reps on the same laps: the blocks may then split in
 * more than one way, and the split whose blocks come nearest their
 * planned lengths is taken. A run whose reps could sit on different laps,
 * a lone 1 km rep in a run auto-lapped every kilometre, is ambiguous, and
 * saying so beats guessing which lap was the rep.
 *
 * A run that does not fit, but would were a step change it does not mark
 * allowed to bound a rep within `LAP_TOLERANCE`, is `unmarked-change`: the
 * steps were likely run, but no lap was pressed where one gave way to the
 * next, and it fell between auto-laps.
 *
 * A session with no work or recovery rep to fix the laps lines nothing up,
 * since its blocks could split anywhere. Neither does an easy or a long run
 * planned as one stretch when its laps do not add up to it: it has no reps,
 * so nothing the runner could have lapped.
 */
export function alignLaps(session: Session, laps: readonly Lap[]): Alignment {
  if (laps.length === 0) return { lined: false, reason: 'no-laps' }
  const ordered = [...laps].sort((a, b) => a.lap_index - b.lap_index)
  const slots = slotsOf(session)
  if (!slots.some((s) => s.kind === 'lap')) return { lined: false, reason: 'nothing-to-line-up' }
  const found = alignSlots(session, slots, ordered)
  // One stretch, with or without strides: an easy or a long run, which has no rep to lap.
  const oneStretch = slots.filter((s) => s.kind !== 'optional').length === 1
  return !found.lined && oneStretch ? { lined: false, reason: 'nothing-to-line-up' } : found
}

/** `alignLaps` for a session with a rep to fix the laps, given its slots and the laps in order. */
function alignSlots(session: Session, slots: Slot[], ordered: Lap[]): Alignment {

  // Every alignment as the lap count each slot takes, by depth-first search.
  // Slots after `si` must still find room: each `lap` and `block` slot left
  // needs a lap of its own.
  const needAfter: number[] = new Array<number>(slots.length + 1).fill(0)
  for (let si = slots.length - 1; si >= 0; si--) {
    const kind = slots[si]?.kind
    needAfter[si] = (needAfter[si + 1] ?? 0) + (kind === 'optional' || kind === 'maybeLap' ? 0 : 1)
  }
  // How far into the run each lap starts, null from a lap with no distance on.
  const ranBefore: (number | null)[] = [0]
  for (const lap of ordered) {
    const at = ranBefore[ranBefore.length - 1] ?? null
    ranBefore.push(at === null || lap.distance_m === null || !Number.isFinite(lap.distance_m) ? null : at + lap.distance_m)
  }

  const ranInAll = ranBefore[ordered.length] ?? null
  // How far the slots before each one, and from it on, plan to run, null
  // where one plans no distance. A set's last recovery counts even when it
  // takes no lap, since it is then run into the cool-down.
  const own = (si: number): number | null => {
    const slot = slots[si]
    const step = slot === undefined ? undefined : session.steps[slot.stepIndex]
    return slot === undefined || step === undefined ? null : slotDistance(slot, step)
  }
  const plannedTo: (number | null)[] = [0]
  for (let si = 0; si < slots.length; si++) {
    const before = plannedTo[si] ?? null
    const d = own(si)
    plannedTo.push(before === null || d === null ? null : before + d)
  }
  const plannedFrom: (number | null)[] = new Array<number | null>(slots.length + 1).fill(0)
  for (let si = slots.length - 1; si >= 0; si--) {
    const rest = plannedFrom[si + 1] ?? null
    const d = own(si)
    plannedFrom[si] = rest === null || d === null ? null : rest + d
  }

  // `relaxed` lets a multi-lap rep end where nothing marks a step change,
  // within `LAP_TOLERANCE`, and keeps only the alignments that need it: the
  // test for `unmarked-change`.
  const searchAll = (relaxed: boolean): { found: number[][]; overflow: boolean } => {
    const found: number[][] = []
    let overflow = false
    const counts: number[] = []
    // Whether the laps are `off` metres from where the plan puts a step
    // change at the start of lap `at`, near enough for the auto-lap ending
    // there to be it: within `MULTI_LAP_TOLERANCE` of the `planned`
    // distance it is held to and under half that auto-lap, so the auto-lap
    // either side of it never is, however long the rep.
    const onChange = (off: number, at: number, planned: number): boolean => {
      const lap = ordered[at - 1]
      if (!triggered(AUTO_TRIGGERS, lap) || lap?.distance_m == null) return false
      return Math.abs(off) <= MULTI_LAP_TOLERANCE * planned && Math.abs(off) < lap.distance_m / 2
    }
    // Whether a rep's end at the start of lap `at` is marked, the steps
    // before it planning `before` metres and those after it `after`.
    const marked = (at: number, before: number | null, after: number | null, step: Step): boolean => {
      if (at === 0 || at === ordered.length) return true
      if (triggered(PRESS_TRIGGERS, ordered[at - 1])) return true
      const ran = ranBefore[at] ?? null
      if (before === null || after === null || ran === null || ranInAll === null || step.distance_m == null) return false
      return onChange(ran - before, at, step.distance_m) && onChange(ranInAll - ran - after, at, step.distance_m)
    }
    // Whether the press ending lap `li - 1` starts the rep at slot `si`:
    // the slot before it took the laps up to the press, and strides, which
    // could have been run either side of a press, began at a mark of their
    // own, a press or the auto-lap where the steps before them plan it.
    const pressStarts = (si: number, li: number): boolean => {
      const n = counts[si - 1] ?? 0
      const prev = slots[si - 1]
      if (n === 0 || prev === undefined) return false
      if (prev.kind !== 'optional') return true
      const from = li - n
      if (from === 0 || triggered(PRESS_TRIGGERS, ordered[from - 1])) return true
      const ran = ranBefore[from] ?? null
      const before = plannedTo[si - 1] ?? null
      return ran !== null && before !== null && onChange(ran - before, from, before)
    }
    // `lengthStart`: the slot before ended a rep on its planned length
    // (`endsOnLength`), which marks where this one starts.
    const search = (si: number, li: number, unmarked: boolean, lengthStart: boolean): void => {
      if (overflow) return
      if (si === slots.length) {
        if (li === ordered.length && (unmarked || !relaxed)) {
          found.push([...counts])
          if (found.length > MAX_ALIGNMENTS) overflow = true
        }
        return
      }
      const slot = slots[si]
      const step = slot === undefined ? undefined : session.steps[slot.stepIndex]
      if (slot === undefined || step === undefined) return
      const room = ordered.length - li - (needAfter[si + 1] ?? 0)
      const take = (n: number, unmarkedNow: boolean, onLength = false): void => {
        counts.push(n)
        search(si + 1, li + n, unmarkedNow, onLength)
        counts.pop()
      }
      if (slot.kind === 'lap' || slot.kind === 'maybeLap') {
        if (slot.kind === 'maybeLap') take(0, unmarked, lengthStart)
        if (room < 1) return
        const lap = ordered[li]
        // A lone auto-lap at the rep's planned length whose end nothing
        // else marks, which a marked end further on may outrank.
        let loneOnLength = false
        if (lap !== undefined && fits(step, [lap], LAP_TOLERANCE)) {
          // An auto-lap short of the rep's planned length is the watch
          // splitting it, not its end, unless the plan changes step there.
          const pair = plannedAndActual(step, [lap])
          const onAutoLap =
            triggered(AUTO_TRIGGERS, lap) &&
            !marked(li + 1, plannedTo[si + 1] ?? null, plannedFrom[si + 1] ?? null, step)
          const split = onAutoLap && pair !== null && pair.actual < AUTO_LAP_REACH * pair.planned
          if (split) {
            if (relaxed) take(1, true)
          } else if (onAutoLap) loneOnLength = true
          else take(1, unmarked)
        }
        // A rep the watch split into several laps.
        const pressed = triggered(PRESS_TRIGGERS, ordered[li - 1])
        const startMarked = pressed
          ? pressStarts(si, li)
          : lengthStart || marked(li, plannedTo[si] ?? null, plannedFrom[si] ?? null, step)
        const ends: { k: number; marked: boolean }[] = []
        for (let k = 2; k <= room && (startMarked || relaxed); k++) {
          if (!triggered(AUTO_TRIGGERS, ordered[li + k - 2])) break
          const taken = ordered.slice(li, li + k)
          const last = taken.at(-1)
          if (!relaxed && last?.trigger === 'session_end' && !isStopLap(last)) continue
          if (!fits(step, taken, relaxed ? LAP_TOLERANCE : MULTI_LAP_TOLERANCE)) continue
          ends.push({ k, marked: marked(li + k, plannedTo[si + 1] ?? null, plannedFrom[si + 1] ?? null, step) })
        }
        // A rep pressed at its start may end on the auto-lap at its planned
        // distance, unless a mark further on also ends it and the rest of
        // the run lines up after that mark.
        const pressedStart = li === 0 || (pressed && startMarked) || lengthStart
        const endsOnLength = (k: number): boolean => {
          const taken = ordered.slice(li, li + k)
          const last = taken.at(-1)
          const pair = plannedAndActual(step, taken)
          if (!pressedStart || pair === null || last === undefined || !triggered(AUTO_TRIGGERS, last)) return false
          const lastLength = step.distance_m != null ? last.distance_m : last.elapsed_time_s
          const off = Math.abs(pair.actual - pair.planned)
          return lastLength != null && off <= MULTI_LAP_TOLERANCE * pair.planned && off < lastLength / 2
        }
        const foundBefore = found.length
        // The marked ends that complete an alignment.
        const markedEnds = new Set<number>()
        for (const { k, marked: endMarked } of ends) {
          if (!endMarked) continue
          const before = found.length
          take(k, unmarked || !startMarked)
          if (found.length > before) markedEnds.add(k)
        }
        const onLength = markedEnds.size === 0
        // Alignments that end the rep on its length and give the laps up to
        // a completing marked end to the recovery after it.
        const recoveryTakes: number[][] = []
        const next = slots[si + 1]
        const recoveryNext = next?.role === 'recovery' && (next.kind === 'lap' || next.kind === 'maybeLap')
        const unmarkedEnds = ends
          .filter((e) => !e.marked)
          .map(({ k }) => ({ k, lengthEnd: endsOnLength(k), started: startMarked }))
        if (loneOnLength) unmarkedEnds.unshift({ k: 1, lengthEnd: true, started: true })
        for (const { k, lengthEnd, started } of unmarkedEnds) {
          const bound = lengthEnd && (onLength || (recoveryNext && !relaxed))
          if (!bound && !relaxed) continue
          const before = found.length
          take(k, unmarked || !started || !bound, bound && k > 1)
          if (onLength || !bound) continue
          for (const c of found.splice(before)) {
            const jog = c[si + 1] ?? 0
            if (jog > 0 && markedEnds.has(k + jog)) recoveryTakes.push(c)
          }
        }
        if (recoveryTakes.length > 0) found.splice(foundBefore, found.length - foundBefore, ...recoveryTakes)
        return
      }
      const least = slot.kind === 'block' ? 1 : 0
      for (let n = least; n <= room; n++) take(n, unmarked)
    }
    search(0, 0, false, false)
    return { found, overflow }
  }

  const { found, overflow } = searchAll(false)
  if (overflow) return { lined: false, reason: 'ambiguous' }
  if (found.length === 0) {
    const stopped = withStopLap(session, ordered)
    if (stopped.lined || stopped.reason === 'ambiguous') return stopped
    const loose = searchAll(true)
    return { lined: false, reason: loose.found.length > 0 ? 'unmarked-change' : 'no-fit' }
  }

  const startsOf = (c: number[]): number[] => {
    const starts: number[] = []
    let at = 0
    for (const n of c) {
      starts.push(at)
      at += n
    }
    return starts
  }
  // Where each rep starts and how many laps it takes: two alignments could
  // start a rep on one lap and end it on different ones.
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

/** Whether a lap is the stop of the watch: ended by `session_end` within `SESSION_END_TAIL_S`. */
function isStopLap(lap: Lap): boolean {
  return lap.trigger === 'session_end' && lap.elapsed_time_s != null && lap.elapsed_time_s <= SESSION_END_TAIL_S
}

/**
 * The alignment of a run no lap count fits, when its final lap is the stop
 * of the watch (`SESSION_END_TAIL_S`): the run without that lap, lined up,
 * with the lap joined to the last step's laps. Otherwise no fit.
 */
function withStopLap(session: Session, ordered: Lap[]): Alignment {
  const stop = ordered.at(-1)
  if (stop === undefined || ordered.length < 2 || !isStopLap(stop)) return { lined: false, reason: 'no-fit' }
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
  /** The laps' summed distance as the watch measured it, and their summed elapsed time, since a rest is planned by the clock. */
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
 * The pace is the laps' measured distance over their moving time, both
 * without the stopped seconds, as the activity page gives it: the watch's
 * distance, which on a track's outer lanes is the distance run, 846 m for
 * 800 m in lane 4, where the planned distance would read every rep slow.
 * A corrected run's laps carry the corrected distance instead.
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
  const movingS = total(laps, (l) => l.moving_time_s ?? l.elapsed_time_s)
  const movingM = total(laps, (l) => l.moving_distance_m ?? l.distance_m)
  const speedMps = movingM !== null && movingS !== null && movingS > 0 && movingM > 0 ? movingM / movingS : null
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

/**
 * The runs a session is compared with, as one: summed distance and time, their
 * pace, and heart rate. The time is `session_time_s`, which counts a rest stood
 * with the watch recording, as the planned time and the pace it implies do.
 */
export interface SessionTotals {
  distanceM: number | null
  timeS: number | null
  speedMps: number | null
  /** The mean over that time, each run's weighted by its own. */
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
  const timeS = sum((r) => r.session_time_s)
  const speedMps = distanceM !== null && timeS !== null && timeS > 0 ? distanceM / timeS : null
  const weighted = sum((r) => (r.avg_hr_bpm === null || r.session_time_s === null ? null : r.avg_hr_bpm * r.session_time_s))
  const avgHr = weighted !== null && timeS !== null && timeS > 0 ? weighted / timeS : null
  const peaks = runs.map((r) => r.max_hr_bpm).filter((v): v is number => v !== null && Number.isFinite(v))
  return { distanceM, timeS, speedMps, avgHr, peakHr: peaks.length === 0 ? null : Math.max(...peaks) }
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
