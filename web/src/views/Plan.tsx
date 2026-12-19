import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useRouter, useSearch } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ALL_SPORTS } from '../api/activitySearch'
import { describeApiError, isNotFoundError } from '../api/errors'
import type { components } from '../api/schema'
import type { PlanSearch } from '../api/planSearch'
import { queries } from '../api/queries'
import { Absent } from '../components/Absent'
import chartCard from '../charts/PlanChartCard.module.css'
import { PlanAccumulated } from '../charts/PlanAccumulated'
import { PlanFitness } from '../charts/PlanFitness'
import { PlanIntensity } from '../charts/PlanIntensity'
import { PlanLeadIn } from '../charts/PlanLeadIn'
import { PlanLoad } from '../charts/PlanLoad'
import { PlanOutlook } from '../charts/PlanOutlook'
import { PlanPaces } from '../charts/PlanPaces'
import { PlanTrajectory } from '../charts/PlanTrajectory'
import { PlanVolume } from '../charts/PlanVolume'
import { PlanZoneMix } from '../charts/PlanZoneMix'
import { MAX_HISTORY_DISTANCE_M, MIN_PREDICTION_DISTANCE_M } from '../charts/progressionMath'
import {
  LEAD_IN_WEEKS,
  easyBand,
  goalPaceS,
  leadInSpan,
  leadInWeeks,
  paceMarks,
  planDays,
  weeklyMix,
} from '../charts/planShapeMath'
import { AerobicFitness } from '../components/plan/AerobicFitness'
import { AllPlans } from '../components/plan/AllPlans'
import { NextSession } from '../components/plan/NextSession'
import { PlanCard, PlanGrid, PlanSurface } from '../components/plan/PlanCard'
import { PlanAssessment } from '../components/plan/PlanAssessment'
import { PlanCalendar } from '../components/plan/PlanCalendar'
import { PlanCheckpoints } from '../components/plan/PlanCheckpoints'
import { PlanEfforts } from '../components/plan/PlanEfforts'
import { PlanGlance } from '../components/plan/PlanGlance'
import { PlanHeader } from '../components/plan/PlanHeader'
import { PlanQuality } from '../components/plan/PlanQuality'
import { ProposalPanel } from '../components/plan/ProposalPanel'
import { PlanTabs } from '../components/plan/PlanTabs'
import type { PlanTabsPlacement } from '../components/plan/PlanTabs'
import { ALL_PLAN_TABS, PLAN_TAB_LABEL } from '../components/plan/planTabNames'
import type { PlanTabName } from '../components/plan/planTabNames'
import { SessionAppendix, SessionDialog, WeekAppendix } from '../components/plan/SessionDetail'
import type { SessionOrigin } from '../components/plan/SessionDetail'
import {
  RUNS_LOADING,
  archivedByAccepting,
  changedSessionIds,
  checkpointSessions,
  currentAndPending,
  daysToRace,
  displayedGoal,
  expectedLine,
  isoDateOfDay,
  latestBestEffortsBand,
  latestBestEffortsS,
  measuredFrom,
  nextSession,
  sessionStates,
  nextWeek,
  splitRuns,
  outcomeBySession,
  planSpan,
  runsByLocalDay,
  sessionEntries,
  sessionEntry,
  shownVersion,
  weeklyDistance,
} from '../components/plan/planMath'
import type { ActivitySummary, PlanSummary, PlanVersion, PredictionHistoryPoint } from '../components/plan/planMath'
import {
  currentWeekStart,
  fitnessFirstDay,
  fitnessSeries,
  latestLoad,
  outlookSeries,
  plannedLoadNote,
  weeklyLoad,
  weekLoad,
  weeklyZoneMix,
} from '../components/plan/planLoadMath'
import type { RunLoad } from '../components/plan/planLoadMath'
import {
  accumulatedDistance,
  accumulatedLoad,
  bestEffortsRate,
  expectedRate,
  planGap,
  raceDayState,
  sessionCounts,
  weekSessionMarks,
} from '../components/plan/planProgressMath'
import type { AgainstPlan, PlanProgress } from '../components/plan/PlanHeader'
import {
  calendarDayOfDate,
  calendarDayOfLocalDate,
  dayMonthLabel,
  goalTitle,
  raceDistanceLabel,
} from '../format'
import styles from './Plan.module.css'

type LoadWeek = components['schemas']['LoadWeek']

export interface PlanProps {
  /**
   * Whether the page offers its last tab, every goal's versions. The
   * snapshot holds one goal and passes false, so `?tab=plans` there opens
   * Summary and no other goal is asked for.
   */
  allPlans?: boolean
  /**
   * Where the tab bar stays while the page scrolls: the top in the app,
   * whose own tab bar is at the bottom, and the screen's bottom in the
   * snapshot, which has none.
   */
  tabsAt?: PlanTabsPlacement
  /**
   * The day the page treats as today: the countdown, the data's age and
   * the next session all hang off it. Defaults to the browser's own clock
   * at render; a test passes a fixed day so it does not depend on when it
   * runs.
   */
  today?: Date
}

/**
 * The training plan Claude wrote toward a race, as the athlete reads it.
 *
 * `/plan` opens on `displayedGoal` - the active goal first, then a goal
 * with a proposal awaiting a decision, then the newest - and
 * `/plan/$goalId` on one goal. Of that goal it shows `shownVersion`: the
 * version `?version=N` names, else the pending one, else the accepted one.
 *
 * A plan is proposed, accepted and revised through `activity-analysis plan`
 * and the `/training-plan` skill, and every place the page asks for a
 * decision names the command. The one thing the page writes is how hard
 * each run felt, which the next revision reads: the runs since the last
 * revision on their own card (`PlanEfforts`), and a done session's runs in
 * its dialog.
 *
 * The page is four tabs, asked for by the maintainer on 2026-12-18 because
 * the one long page had become hard to read on a phone (`PlanTabs`, the
 * tab in `?tab=`). Over the tabs, on every one: the notice pointing at a
 * pending version when another is shown, and the proposal panel when the
 * shown version is the pending one. Then, Summary and Schedule in the
 * order the long page had their cards, Progression in the order the
 * maintainer picked on 2026-12-18:
 *
 * - Summary: on a phone, the glance card (`PlanGlance`); the header with
 *   the phase strip and the estimate; the next week's sessions in the week
 *   PDF only; the runs to rate since the last revision; the next session;
 *   the assessment; the distance or load accumulated; fitness and fatigue.
 * - Progression: the trajectory; the VO2max outlook and the aerobic
 *   fitness card; weekly distance and the weekly load; the heart-rate mix
 *   and the intensity mix; the eight weeks before the plan.
 * - Schedule: the calendar; every session's detail in the long PDF only;
 *   the target paces; the checkpoints; the quality reps.
 * - All plans, in the app only: every goal's versions (`AllPlans`).
 *
 * Six of the chart cards stand in pairs, side by side where the column is
 * wide enough for two (`CHART_PAIR_MIN`); the rest take the full width.
 */
export function Plan({ today = new Date(), allPlans = true, tabsAt = 'top' }: PlanProps) {
  const { goalId } = useParams({ strict: false })
  const search: PlanSearch = useSearch({ strict: false })
  const plansQuery = useQuery(queries.plans())

  if (plansQuery.isPending) return <p>Loading the plan…</p>
  if (plansQuery.isError) {
    return <p role="alert">Could not load the plans: {describeApiError(plansQuery.error)}</p>
  }

  const plans = plansQuery.data.items
  const id = goalId ?? displayedGoal(plans)?.goal_id
  if (id === undefined) return <NoPlan />
  const tabs = allPlans ? ALL_PLAN_TABS : ALL_PLAN_TABS.filter((t) => t !== 'plans')
  const tab: PlanTabName = search.tab !== undefined && tabs.includes(search.tab) ? search.tab : 'summary'
  return (
    <GoalPlan
      goalId={id}
      plans={plans}
      requested={search.version}
      openSession={search.session}
      tab={tab}
      tabs={tabs}
      tabsAt={tabsAt}
      today={today}
    />
  )
}

interface GoalPlanProps {
  goalId: string
  plans: PlanSummary[]
  requested: number | undefined
  /** `?session=`: the session whose detail is open, if the shown version has it. */
  openSession: string | undefined
  /** `?tab=`: the tab on screen, Summary when absent or not offered. */
  tab: PlanTabName
  /** The tabs offered, every one but in the snapshot. */
  tabs: readonly PlanTabName[]
  /** Where the tab bar is pinned. */
  tabsAt: PlanTabsPlacement
  today: Date
}

/**
 * The narrowest a chart card may be beside another: two to a row across a
 * desktop's content column, and one on a phone, whose column is narrower.
 * Six of the Progression tab's cards stand in three pairs, each pair two
 * views of one question: the VO2max outlook and aerobic fitness, distance
 * and load, the heart-rate mix and the intensity mix.
 */
const CHART_PAIR_MIN = '26rem'

/** Stands in for the runs while they load or when there is no span to ask for. */
const NO_RUNS: ActivitySummary[] = []

/**
 * The weekly distance chart's note when the runs failed to load: the
 * calendar above states the server's reason, so this says only what the
 * chart leaves out.
 */
const RUNS_FAILED = 'The runs could not be loaded, so only the plan is drawn.'

/** Stands in for the runs' load while it loads or when there is no span to ask for. */
const NO_LOADS: RunLoad[] = []
/** Stands in for the prediction history while it loads, or for a goal under a kilometre. */
const NO_HISTORY: PredictionHistoryPoint[] = []
const NO_LOAD_WEEKS: LoadWeek[] = []

/**
 * The trajectory's and the outlook's note while the prediction history is
 * not drawn. A goal under a kilometre never asks for it, and its disabled
 * query stays pending for good, so pending alone is not loading.
 */
function historyNote(history: { isPending: boolean; isError: boolean; error: unknown }, enabled: boolean): string | null {
  if (enabled && history.isError) return `The measured predictions could not be loaded: ${describeApiError(history.error)}.`
  if (enabled && history.isPending) return 'Loading the measured predictions.'
  return null
}

/** The fitness chart's note while its measured weeks are not drawn. */
function fitnessNote(load: { isPending: boolean; isError: boolean }, hasSpan: boolean): string | null {
  if (hasSpan && load.isPending) return 'Loading the measured fitness and fatigue.'
  if (load.isError) return 'The measured fitness and fatigue could not be loaded, so only the expected is drawn.'
  return null
}

/**
 * Why the load and heart-rate mix charts draw no run bars, or null when
 * they can: the runs' load is on its way or failed. A run's TRIMP and zone
 * time are stored with it, so the threshold request holds nothing back.
 */
function loadNote(load: { isPending: boolean; isError: boolean }, hasSpan: boolean): string | null {
  if (hasSpan && load.isPending) return 'Loading the heart rate of the runs done on these days.'
  if (load.isError) return "The runs' heart rate could not be loaded, so only the plan is drawn."
  return null
}

/**
 * The heart-rate mix's note: the load's, or, when the store answers that
 * it has no threshold estimate, that no run has zones. A run's TRIMP needs
 * no threshold, so the weekly load draws its runs regardless.
 */
function zoneMixNote(loadNoteText: string | null, threshold: { data?: { current: unknown } }): string | null {
  if (loadNoteText !== null) return loadNoteText
  if (threshold.data?.current === null) return 'No threshold estimate yet.'
  return null
}

function GoalPlan({ goalId, plans, requested, openSession, tab, tabs, tabsAt, today }: GoalPlanProps) {
  const detailQuery = useQuery(queries.plan(goalId))
  const sessionUrl = useSessionUrl()
  const entry = detailQuery.data === undefined ? null : shownVersion(detailQuery.data, requested)
  const span = entry === null ? null : planSpan(entry.plan)
  // Every activity in the plan's span, of every sport, paged through, since
  // a long plan can hold more than the endpoint's one page. Asked for here
  // rather than in the calendar because the weekly distance chart reads the
  // same runs. Only the runs count toward the plan; the calendar draws the
  // other sports small beside them (`splitRuns`).
  const runsQuery = useQuery({
    ...queries.everyActivity({ sport: ALL_SPORTS, from: span?.from, to: span?.to }),
    enabled: span !== null,
  })
  // The runs' load, zone time and heart rate over the same span, whose
  // `to` is inclusive where `/api/activities`' is not, reaching back to the
  // fitness chart's first day for its weeks before the plan. The charts
  // that file runs by plan week leave the earlier runs out. Without decay:
  // the fitness chart sets measured weeks against the expected ones, and a
  // day after the last loaded run is not measured.
  const loadQuery = useQuery({
    ...queries.trainingLoad({
      from: entry === null || span === null ? undefined : isoDateOfDay(fitnessFirstDay(entry.plan)),
      to: span === null ? undefined : isoDateOfDay(calendarDayOfDate(span.to) - 1),
      decay: false,
    }),
    enabled: span !== null,
  })
  const thresholdQuery = useQuery(queries.threshold())
  const fitnessQuery = useQuery(queries.fitness())
  // The predicted time at the goal distance after each run, which the
  // header, the trajectory and the VO2max outlook read. The API predicts
  // nothing under a kilometre and draws no history past 100 km, so a goal
  // outside those asks for none.
  const goalDistanceM = entry?.plan.goal.distance_m ?? 0
  const historyEnabled = goalDistanceM >= MIN_PREDICTION_DISTANCE_M && goalDistanceM <= MAX_HISTORY_DISTANCE_M
  const historyQuery = useQuery({ ...queries.predictionHistory(goalDistanceM), enabled: historyEnabled })

  if (detailQuery.isPending) return <p>Loading the plan…</p>
  if (detailQuery.isError) {
    if (isNotFoundError(detailQuery.error)) return <UnknownGoal reason={describeApiError(detailQuery.error)} />
    return <p role="alert">Could not load this plan: {describeApiError(detailQuery.error)}</p>
  }

  const detail = detailQuery.data
  if (entry === null) return <NoPlan />
  const plan = entry.plan
  const { accepted } = currentAndPending(detail)
  // Only a shown proposal marks its changes: on an older version the marks
  // would describe a plan the page is not drawing.
  const changed = entry.status === 'proposed' ? changedSessionIds(accepted, plan) : new Set<string>()
  const { runs, others: otherSports } = splitRuns(runsQuery.data ?? NO_RUNS)
  const runsByDay = runsByLocalDay(runs)
  // A plan with no weeks asks for no runs, and its disabled query stays
  // pending for good, so pending alone is not loading.
  const runsLoading = span !== null && runsQuery.isPending
  const runsNote = runsLoading ? RUNS_LOADING : runsQuery.isError ? RUNS_FAILED : null
  const pendingNumber = detail.versions.find((v) => v.status === 'proposed')?.number
  const outcomes = outcomeBySession(plan)
  // Run or missed only once the runs are known; until then every session
  // without Claude's verdict is still to come.
  const states = sessionStates(plan, runsQuery.isSuccess ? runsByDay : null, today)
  const next = nextSession(plan, today, states)
  const nextEntry = next === null ? null : sessionEntry(plan, next.id)
  // An id the shown version has no session for opens nothing.
  const opened = sessionEntry(plan, openSession)
  const days = planDays(plan)
  const week = nextWeek(plan, today)
  const runLoads = loadQuery.data?.runs ?? NO_LOADS
  const runLoadsNote = loadNote(loadQuery, span !== null)
  const runZonesNote = zoneMixNote(runLoadsNote, thresholdQuery)
  // The zones a heart rate target is labelled with: the version's own, as
  // it was written, else the current estimate's for a version without.
  const zoneBoundaries = plan.provenance.zone_boundaries_bpm ?? thresholdQuery.data?.current?.boundaries_bpm ?? null
  const hr = { zoneBoundaries, runLoads }
  const history = historyQuery.data?.points ?? NO_HISTORY
  // Known once the query has answered, or at once for a goal it is never
  // asked for; until then the expected line does not start on a guess.
  const historyKnown = !historyEnabled || historyQuery.isSuccess
  const measuredNoteText = historyNote(historyQuery, historyEnabled)
  const measuredStart = measuredFrom(plan)
  const expected = expectedLine(entry, historyKnown ? history : null)
  const todayDay = calendarDayOfLocalDate(today)
  const runsKnown = runsQuery.isSuccess
  const distanceSoFar = accumulatedDistance(plan, runsKnown ? runsByDay : null, todayDay)
  const loadSoFar = accumulatedLoad(plan, loadQuery.isSuccess ? runLoads : null, todayDay)
  // The sessions and kilometres once the runs are in and the plan has begun.
  const progress: PlanProgress | null =
    distanceSoFar === null || distanceSoFar.runSoFar === null || todayDay < distanceSoFar.firstDay
      ? null
      : {
          counts: sessionCounts(plan, states),
          runM: distanceSoFar.runSoFar,
          plannedByTodayM: distanceSoFar.plannedByToday,
          weekMarks: weekSessionMarks(plan, states),
        }
  const gap = planGap(expected, history)
  // The race's result, from the shown version or else the goal's accepted
  // one, so a closed goal states it on any of its versions.
  const result = plan.result ?? accepted?.result ?? null
  const against: AgainstPlan | null =
    gap === null ? null : { gap, planRate: expectedRate(expected, gap.day), measuredRate: bestEffortsRate(history) }
  const outlook = outlookSeries(plan, history, measuredStart)
  const fitness = fitnessSeries(plan, loadQuery.data?.weeks ?? NO_LOAD_WEEKS)
  const loadNow = latestLoad(loadQuery.data?.weeks ?? NO_LOAD_WEEKS, loadQuery.data?.measured_through ?? null)
  const deviceNote = fitnessQuery.isPending
    ? "Loading Garmin's own VO2max."
    : fitnessQuery.isError
      ? `Garmin's own VO2max could not be loaded: ${describeApiError(fitnessQuery.error)}.`
      : null

  const goal = goalTitle(plan.goal.distance_m, plan.goal.target_time_s)
  const sessionDialog = opened !== null && (
    <SessionDialog
      entry={opened}
      outcome={outcomes.get(opened.session.id) ?? null}
      state={states.get(opened.session.id) ?? null}
      runsByDay={runsByDay}
      today={today}
      {...hr}
      onClose={sessionUrl.close}
      returnFocus={sessionUrl.origin}
    />
  )

  return (
    <div className={tabsAt === 'bottom' ? `${styles.plan} ${styles.tabsBelow}` : styles.plan}>
      {pendingNumber !== undefined && pendingNumber !== entry.number && (
        <PlanSurface className={styles.pendingNotice}>
          <span className={styles.pendingTag}>Proposed</span>
          <Link to="/plan/$goalId" params={{ goalId }} className={styles.link}>
            Version {pendingNumber} is proposed and waiting for your decision.
          </Link>
        </PlanSurface>
      )}
      {entry.status === 'proposed' && (
        <ProposalPanel entry={entry} goalId={goalId} archives={archivedByAccepting(plans, goalId)} />
      )}
      <PlanTabs current={tab} tabs={tabs} placement={tabsAt} />
      <TabPanel tab="summary" current={tab} goal={goal}>
        <PlanGlance
          gap={gap}
          progress={progress}
          raceDay={raceDayState(detail.status, result, daysToRace(plan.goal.race_date, today))}
        />
        <PlanHeader
          entry={entry}
          goalStatus={detail.status}
          result={result}
          week={week}
          today={today}
          predictedTodayS={latestBestEffortsS(history)}
          predictedTodayBand={latestBestEffortsBand(history)}
          zoneBoundaries={zoneBoundaries}
          progress={progress}
          against={against}
        />
        {week !== null && (
          <WeekAppendix
            entry={week}
            outcomes={outcomes}
            runsByDay={runsByDay}
            today={today}
            load={{
              figures: weekLoad(plan, week.week),
              fitness,
              weekFromDay: calendarDayOfDate(week.week.start_date),
              weekToDay: Math.min(calendarDayOfDate(week.week.start_date) + 7, fitness.raceDay),
              planStartDay: span === null ? fitness.raceDay : calendarDayOfDate(span.from),
              measuredNote: fitnessNote(loadQuery, span !== null),
            }}
            {...hr}
          />
        )}
        <PlanEfforts detail={detail} version={plan} today={today} />
        <NextSession
          entry={nextEntry}
          outcome={next === null ? null : (outcomes.get(next.id) ?? null)}
          runsByDay={runsByDay}
          today={today}
          {...hr}
        />
        <PlanAssessment assessment={plan.assessment} />
        {distanceSoFar !== null && loadSoFar !== null && (
          <PlanAccumulated
            distance={distanceSoFar}
            load={loadSoFar}
            todayDay={todayDay}
            distanceNote={runsNote}
            loadNote={runLoadsNote}
          />
        )}
        {/* Full width: a timeline from six weeks before the plan to the race,
            whose weekly means need the room more than a pair would. */}
        <PlanCard
          className={chartCard.card}
          title="Fitness and fatigue"
          note="Weekly means of fitness (CTL), fatigue (ATL) and form, their difference, measured and as the plan's TRIMP is expected to move them."
          about="The first three figures are the latest whole week measured, per day."
        >
          <PlanFitness
            expected={fitness.expected}
            measured={fitness.measured}
            start={fitness.start}
            raceMorning={fitness.raceMorning}
            bridgedFrom={fitness.bridgedFrom}
            planStartDay={span === null ? fitness.raceDay : calendarDayOfDate(span.from)}
            firstDay={fitness.firstDay}
            raceDay={fitness.raceDay}
            measuredNote={fitnessNote(loadQuery, span !== null)}
            latest={loadNow}
          />
        </PlanCard>
      </TabPanel>
      <TabPanel tab="progression" current={tab} goal={goal}>
        {/* Full width, as fitness and fatigue: a timeline to the race. */}
        <PlanCard
          className={chartCard.card}
          title="Trajectory"
          note={`Predicted ${raceDistanceLabel(plan.goal.distance_m)} time this version expects, dashed, against the one measured from best efforts and from ordinary runs, toward the target.`}
          about="The shaded band is where the best run of the next four weeks fell on two days in three, over the weeks that held a race-like effort, so a move inside it is not yet progress."
        >
          <PlanTrajectory
            expected={expected}
            history={history}
            targetS={plan.goal.target_time_s}
            raceDate={plan.goal.race_date}
            measuredFrom={measuredStart}
            checkpoints={checkpointSessions(plan)}
            measuredNote={measuredNoteText}
            gap={gap}
          />
        </PlanCard>
        <PlanGrid min={CHART_PAIR_MIN}>
          <PlanCard
            className={chartCard.card}
            title="VO2max outlook"
            note="Expected by Claude per week, against what was measured."
            about="VDOT is the race-time equivalent; Garmin's is the watch's own."
          >
            <PlanOutlook
              expected={outlook.expected}
              measured={outlook.measured}
              targetVdot={outlook.targetVdot}
              garmin={fitnessQuery.data?.device.map((d) => ({ date: d.calendar_date, vo2max: d.vo2max })) ?? []}
              startDate={span?.from ?? plan.goal.race_date}
              raceDate={plan.goal.race_date}
              deviceNote={deviceNote}
              measuredNote={measuredNoteText}
            />
          </PlanCard>
          <AerobicFitness
            today={today}
            chartDays={{ firstDay: calendarDayOfDate(measuredStart), lastDay: calendarDayOfDate(plan.goal.race_date) }}
          />
        </PlanGrid>
        <PlanGrid min={CHART_PAIR_MIN}>
          <PlanCard
            className={chartCard.card}
            title="Weekly distance"
            note="Planned against run, per week of the plan."
          >
            <PlanVolume weeks={weeklyDistance(plan, runsByDay, today)} runsNote={runsNote} />
          </PlanCard>
          <PlanCard
            className={chartCard.card}
            title="Weekly load"
            note="Planned against the TRIMP of runs and HIIT sessions."
            about="Planned TRIMP is the plan's minutes in each zone times your recent TRIMP per minute in that zone."
          >
            <PlanLoad
              weeks={weeklyLoad(plan, runLoads, today)}
              plannedNote={plannedLoadNote(plan)}
              runsNote={runLoadsNote}
              thisWeekStart={currentWeekStart(plan, today)}
            />
          </PlanCard>
        </PlanGrid>
        <PlanGrid min={CHART_PAIR_MIN}>
          <PlanCard
            className={chartCard.card}
            title="Heart-rate mix"
            note="Minutes in zones 1-2, 3 and 4-5, planned against run."
          >
            <PlanZoneMix weeks={weeklyZoneMix(plan, runLoads, today)} runsNote={runZonesNote} />
          </PlanCard>
          <PlanCard
            className={chartCard.card}
            title="Weekly intensity mix"
            note="Planned distance per week: easy running, the work of the quality sessions, and the work of the trials and the race."
          >
            <PlanIntensity weeks={weeklyMix(plan)} />
          </PlanCard>
        </PlanGrid>
        <LeadIn plan={plan} today={today} />
      </TabPanel>
      <TabPanel tab="schedule" current={tab} goal={goal}>
        <PlanCalendar
          version={plan}
          runsByDay={runsByDay}
          othersByDay={runsByLocalDay(otherSports)}
          changed={changed}
          today={today}
          runsError={runsQuery.isError ? describeApiError(runsQuery.error) : null}
          runsLoading={runsLoading}
          onOpenSession={sessionUrl.open}
        />
        <SessionAppendix
          entries={sessionEntries(plan)}
          outcomes={outcomes}
          runsByDay={runsByDay}
          today={today}
          {...hr}
        />
        <PlanCard
          className={chartCard.card}
          title="Target paces"
          aside={
            <span className={chartCard.span}>
              {dayMonthLabel(days[0])} - {dayMonthLabel(calendarDayOfDate(plan.goal.race_date))}
            </span>
          }
          note="The pace range of each quality, trial and race session's work, faster up, against the goal pace."
        >
          <PlanPaces
            marks={paceMarks(plan)}
            span={days}
            goalPaceS={goalPaceS(plan.goal)}
            easy={easyBand(plan)}
            raceDate={plan.goal.race_date}
          />
        </PlanCard>
        <PlanCheckpoints
          version={plan}
          states={states}
          result={result}
          todayDay={todayDay}
        />
        <PlanQuality
          version={plan}
          states={states}
          runs={runs}
          runsNote={runsNote}
          onOpenSession={sessionUrl.open}
        />
      </TabPanel>
      {tabs.includes('plans') && (
        <TabPanel tab="plans" current={tab} goal={goal}>
          <AllPlans plans={plans} shownGoalId={goalId} shownNumber={entry.number} today={today} />
        </TabPanel>
      )}
      {sessionDialog}
    </div>
  )
}

/**
 * One tab's cards: on screen only the current tab's, the others `hidden`,
 * and on paper every one, one after the next, so a PDF holds what the page
 * held before it had tabs (`Plan.module.css`). Every tab stays mounted, so
 * its queries are made once and a switch draws at once.
 *
 * Summary opens with the header's `<h1>`; every other tab names the goal
 * and itself in an `<h1>` for a screen reader alone, so each tab, a page
 * of its own in the URL, has a title in its outline.
 */
function TabPanel({
  tab,
  current,
  goal,
  children,
}: {
  tab: PlanTabName
  current: PlanTabName
  goal: string
  children: ReactNode
}) {
  return (
    <div className={styles.panel} data-plan-panel={tab} hidden={tab !== current}>
      {tab !== 'summary' && (
        <h1 className={styles.srOnly}>
          {goal}: {PLAN_TAB_LABEL[tab]}
        </h1>
      )}
      {children}
    </div>
  )
}

/**
 * Opening and closing a session's detail through `?session=`, the rest of
 * the search kept. Opening pushes an entry, so the browser's back button
 * closes the detail; closing one opened here goes back to the entry it
 * was opened from rather than pushing another, so back does not then
 * reopen it. One opened from a shared link has no entry of the page's to
 * go back to, so closing it replaces the URL with one without the param.
 * `origin` is where the last session opened here was opened from, which
 * the dialog gives focus back to; a shared link's is the calendar.
 */
function useSessionUrl(): {
  open: (id: string, origin?: SessionOrigin) => void
  close: () => void
  origin: SessionOrigin
} {
  const navigate = useNavigate()
  const router = useRouter()
  const openedHere = useRef(false)
  const [origin, setOrigin] = useState<SessionOrigin>('calendar')
  return {
    origin,
    open: (id, from = 'calendar') => {
      openedHere.current = true
      setOrigin(from)
      // `resetScroll: false`: the router scrolls to the top on every
      // navigation by default, which moved the calendar behind the dialog.
      void navigate({ to: '.', search: (prev: PlanSearch) => ({ ...prev, session: id }), resetScroll: false })
    },
    close: () => {
      if (openedHere.current) {
        openedHere.current = false
        router.history.back()
        return
      }
      void navigate({
        to: '.',
        search: ({ session: _closed, ...rest }: PlanSearch) => rest,
        replace: true,
        resetScroll: false,
      })
    },
  }
}

/** The lead-in chart's line while its runs are on their way. */
const LEAD_IN_LOADING = 'Loading the runs of the weeks before the plan.'

/**
 * The eight weeks before the plan's first week, from `/api/activities`
 * over that span: each run's `effort_tags` and `pr_distance_keys` ride on
 * the list, so the chart draws as soon as the one list arrives.
 *
 * Titled for the athlete's last eight weeks while the plan has not begun,
 * and as the weeks before the plan once it has, since they are no longer
 * the last eight.
 */
function LeadIn({ plan, today }: { plan: PlanVersion; today: Date }) {
  const span = leadInSpan(plan)
  const runsQuery = useQuery({
    ...queries.everyActivity({ sport: 'running', from: span?.from, to: span?.to }),
    enabled: span !== null,
  })
  if (span === null) return null

  const note = runsQuery.isError
    ? `The runs before the plan could not be loaded: ${describeApiError(runsQuery.error)}.`
    : runsQuery.isPending
      ? LEAD_IN_LOADING
      : null
  const started = calendarDayOfLocalDate(today) >= span.startDay + LEAD_IN_WEEKS * 7
  return (
    <PlanCard
      className={chartCard.card}
      title={started ? `The ${String(LEAD_IN_WEEKS)} weeks before the plan` : `Your last ${String(LEAD_IN_WEEKS)} weeks`}
      note="Run distance per week before the plan's first week, by the effort the app tagged each run with."
    >
      <PlanLeadIn weeks={leadInWeeks(runsQuery.data ?? NO_RUNS, span.startDay)} note={note} />
    </PlanCard>
  )
}

/** No goal at all: how a plan comes to exist. */
function NoPlan() {
  return (
    <div className={styles.plan}>
      <h1>Plan</h1>
      <Absent
        label="No training plan yet."
        reason="Plans are written by Claude Code from a checkout of this repository: run /training-plan there."
      />
    </div>
  )
}

/**
 * A goal id no plan has, from a stale link. Stated with the server's own
 * words and a way back, as the route view states a retired route.
 */
function UnknownGoal({ reason }: { reason: string }) {
  return (
    <div className={styles.plan}>
      <h1>No such plan</h1>
      <p className={styles.dim}>The server answered: {reason}.</p>
      <p>
        <Link to="/plan" className={styles.link}>
          Back to the plan
        </Link>
      </p>
    </div>
  )
}
