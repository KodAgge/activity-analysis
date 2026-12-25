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
import { PlanFitness } from '../charts/PlanFitness'
import type { ChartStatus } from '../charts/chartStatus'
import { PlanTrajectory } from '../charts/PlanTrajectory'
import { MAX_HISTORY_DISTANCE_M, MIN_PREDICTION_DISTANCE_M } from '../charts/progressionMath'
import {
  goalPaceS,
  weeklyMix,
} from '../charts/planShapeMath'
import { AerobicFitness } from '../components/plan/AerobicFitness'
import { vo2maxForecast } from '../components/plan/aerobicFitnessMath'
import { AllPlans } from '../components/plan/AllPlans'
import type { CeilingPaceSource } from '../components/plan/ceilingPace'
import { KeySessions } from '../components/plan/KeySessions'
import { LeadIn } from '../components/plan/LeadIn'
import { NextSession } from '../components/plan/NextSession'
import { TrainingDone } from '../components/plan/TrainingDone'
import type { TrainingDoneChoice } from '../components/plan/TrainingDone'
import { Card, CardStack, CardSurface } from '../components/Card'
import { GoalLine, PlanHead } from '../components/plan/GoalLine'
import { OnTrack } from '../components/plan/OnTrack'
import { PlanCalendar } from '../components/plan/PlanCalendar'
import { PlanEfforts } from '../components/plan/PlanEfforts'
import { RuleReasons } from '../components/plan/RuleReasons'
import { ProposalPanel } from '../components/plan/ProposalPanel'
import { PlanTabs } from '../components/plan/PlanTabs'
import { ThePlan } from '../components/plan/ThePlan'
import { trendStanding } from '../components/plan/trendStanding'
import { ThisWeek } from '../components/plan/ThisWeek'
import { thisWeek } from '../components/plan/thisWeekMath'
import type { PlanTabsPlacement } from '../components/plan/PlanTabs'
import { ALL_PLAN_TABS } from '../components/plan/planTabNames'
import type { PlanTabName } from '../components/plan/planTabNames'
import { PlannerPanel } from '../planner/PlannerPanel'
import { usePlanner } from '../planner/plannerContext'
import type { Planner } from '../planner/plannerContext'
import { RaceDayNote } from '../components/RaceDayNote'
import { Status } from '../components/Status'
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
import type { ActivitySummary, PlanSummary, PredictionHistoryPoint } from '../components/plan/planMath'
import {
  fitnessFirstDay,
  fitnessSeries,
  newestLoadDay,
  planMoment,
  plannedLoadNote,
  unweighedText,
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
  raceDayState,
  trendWords,
  weekSessionMarks,
} from '../components/plan/planProgressMath'
import {
  calendarDayOfDate,
  calendarDayOfLocalDate,
  raceDistanceLabel,
} from '../format'
import { DESKTOP_BESIDE_CHAT_QUERY, DESKTOP_LAYOUT_QUERY, useMediaQuery } from './useMediaQuery'
import styles from './Plan.module.css'

type LoadDay = components['schemas']['LoadDay']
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
 * A plan is proposed and revised by Claude: through `activity-analysis
 * plan` and the `/training-plan` skill in Claude Code, or in the app's own
 * chat, `PlannerPanel`, where the server runs it (`serve --planner`). There
 * the proposal carries Accept and Reject buttons; everywhere else, the
 * plan snapshot included, the page names the command that decides.
 * Without the planner, the one thing the page writes is how hard each run
 * felt, which the next revision reads: the runs since the last revision on
 * their own card (`PlanEfforts`), and a done session's runs in its dialog.
 *
 * The page is four tabs, asked for by the maintainer on 2026-12-18 because
 * the one long page had become hard to read on a phone (`PlanTabs`, the
 * tab in `?tab=`). Over the tabs, on every one: the goal line, which in the
 * app carries the button that opens the planning chat; the notice pointing
 * at a pending version when another is shown, and the proposal panel when
 * the shown version is the pending one. Then the tabs, Summary in the
 * "Today first" layout and Progression as the four questions, both picked
 * by the maintainer from drawn layouts on 2026-12-23, and Schedule in the
 * order the long page had its cards:
 *
 * - Summary: the next session; the runs to rate since the last revision;
 *   this week; whether the target is in reach; the plan with its phases and
 *   the menu that saves or prints it. On a desktop the last two stand in a
 *   column of their own beside the others, with the runs to rate last in
 *   it, so the card moves nothing when it arrives. Then the next week's
 *   sessions in the week PDF only.
 * - Progression, each card titled by the question it answers: the trajectory; aerobic
 *   fitness beside fitness and fatigue; the training done, whose switches
 *   pick what is measured; the eight weeks before the plan, folded.
 * - Schedule: the calendar, this week and the next open; every session's
 *   detail in the long PDF only; the key sessions, each with its pace, its
 *   target and what was run.
 * - All plans, in the app only: every goal's versions (`AllPlans`).
 *
 * A card with nothing to show once its data is in is not drawn.
 *
 * The two cards that read well at half width stand side by side where
 * the column is wide enough for two; the rest take the full width.
 */
export function Plan({ today = new Date(), allPlans = true, tabsAt = 'top' }: PlanProps) {
  const { goalId } = useParams({ strict: false })
  const search: PlanSearch = useSearch({ strict: false })
  const plansQuery = useQuery(queries.plans())
  const planner = usePlanner()

  const chat = planner === null ? null : <PlanWithClaude planner={planner} />
  if (plansQuery.isPending) return <PlanState><Status>Loading the plan…</Status></PlanState>
  if (plansQuery.isError) {
    return <PlanState><Status failed>Could not load the plans: {describeApiError(plansQuery.error)}</Status></PlanState>
  }

  const plans = plansQuery.data.items
  const id = goalId ?? displayedGoal(plans)?.goal_id
  const tabs = allPlans ? ALL_PLAN_TABS : ALL_PLAN_TABS.filter((t) => t !== 'plans')
  const tab: PlanTabName = search.tab !== undefined && tabs.includes(search.tab) ? search.tab : 'summary'
  const page =
    id === undefined ? (
      <NoPlan chat={chat} />
    ) : (
      <GoalPlan
        goalId={id}
        plans={plans}
        requested={search.version}
        openSession={search.session}
        openWeek={search.week}
        tab={tab}
        tabs={tabs}
        tabsAt={tabsAt}
        today={today}
        chat={chat}
      />
    )
  return (
    <>
      {page}
      {planner?.open === true && <PlannerPanel planner={planner} />}
    </>
  )
}

/**
 * The button that opens the planning chat, at the goal line's far end, over
 * the tabs so that every one offers it. Drawn
 * only in the app, not in the snapshot; the panel itself says what is
 * missing when this server does not run the planner or has no key.
 */
function PlanWithClaude({ planner }: { planner: Planner }) {
  return (
    <button
      type="button"
      className={styles.chatButton}
      aria-expanded={planner.open}
      onClick={() => planner.setOpen(!planner.open)}
    >
      Plan with Claude
    </button>
  )
}

interface GoalPlanProps {
  goalId: string
  plans: PlanSummary[]
  requested: number | undefined
  /** `?session=`: the session whose detail is open, if the shown version has it. */
  openSession: string | undefined
  /** `?week=`: the Monday of the calendar week opened last. */
  openWeek: string | undefined
  /** `?tab=`: the tab on screen, Summary when absent or not offered. */
  tab: PlanTabName
  /** The tabs offered, every one but in the snapshot. */
  tabs: readonly PlanTabName[]
  /** Where the tab bar is pinned. */
  tabsAt: PlanTabsPlacement
  today: Date
  /** The planning chat's button, or null where the page offers no chat. */
  chat: ReactNode
}

/** Stands in for the runs while they load or when there is no span to ask for. */
const NO_RUNS: ActivitySummary[] = []

/**
 * The weekly distance chart's note when the runs failed to load: the
 * calendar above states the server's reason, so this says only what the
 * chart leaves out.
 */
const RUNS_FAILED = 'The runs could not be loaded, so only the plan is drawn.'

/** This week's note when the runs failed to load: which sessions were run is then unknown. */
const THIS_WEEK_RUNS_FAILED = 'The runs could not be loaded, so only the plan is shown.'

/** Stands in for the runs' load while it loads or when there is no span to ask for. */
const NO_LOADS: RunLoad[] = []
/** Stands in for the prediction history while it loads, or for a goal under a kilometre. */
const NO_HISTORY: PredictionHistoryPoint[] = []
const NO_LOAD_WEEKS: LoadWeek[] = []
const NO_LOAD_DAYS: LoadDay[] = []

/**
 * The trajectory's note while the prediction history is
 * not drawn. A goal under a kilometre never asks for it, and its disabled
 * query stays pending for good, so pending alone is not loading.
 */
function historyNote(history: { isPending: boolean; isError: boolean; error: unknown }, enabled: boolean): ChartStatus | null {
  if (enabled && history.isError) {
    return { text: `The measured predictions could not be loaded: ${describeApiError(history.error)}.`, loading: false }
  }
  if (enabled && history.isPending) return { text: 'Loading the measured predictions.', loading: true }
  return null
}

/** The fitness chart's note while its measured weeks are not drawn. */
function fitnessNote(load: { isPending: boolean; isError: boolean }, hasSpan: boolean): ChartStatus | null {
  if (hasSpan && load.isPending) return { text: 'Loading the measured fitness and fatigue.', loading: true }
  if (load.isError) {
    return { text: 'The measured fitness and fatigue could not be loaded, so only the expected is drawn.', loading: false }
  }
  return null
}

/**
 * Why the load and heart-rate mix charts draw no run bars, or null when
 * they can: the runs' load is on its way or failed. A run's TRIMP and zone
 * time are stored with it, so the threshold request holds nothing back.
 */
function loadNote(load: { isPending: boolean; isError: boolean }, hasSpan: boolean): ChartStatus | null {
  if (hasSpan && load.isPending) return { text: 'Loading the heart rate of the runs done on these days.', loading: true }
  if (load.isError) return { text: "The runs' heart rate could not be loaded, so only the plan is drawn.", loading: false }
  return null
}

/**
 * The heart-rate mix's note: the load's, or, when the store answers that
 * it has no threshold estimate, that no run has zones. A run's TRIMP needs
 * no threshold, so the weekly load draws its runs regardless.
 */
function zoneMixNote(runLoads: ChartStatus | null, threshold: { data?: { current: unknown } }): ChartStatus | null {
  if (runLoads !== null) return runLoads
  if (threshold.data?.current === null) return { text: 'No threshold estimate yet.', loading: false }
  return null
}

/** `note`, or what keeps every run so far out of the chart (`planLoadMath.unweighedText`). */
function orUnweighed(note: ChartStatus | null, unweighed: string | null): ChartStatus | null {
  return note ?? (unweighed === null ? null : { text: unweighed, loading: false })
}

function GoalPlan({
  goalId,
  plans,
  requested,
  openSession,
  openWeek,
  tab,
  tabs,
  tabsAt,
  today,
  chat,
}: GoalPlanProps) {
  const detailQuery = useQuery(queries.plan(goalId))
  const sessionUrl = useSessionUrl()
  const toggleWeek = useToggleWeek()
  const training = useTrainingUrl()
  const planner = usePlanner()
  // Where Summary has its two columns, `Plan.module.css`'s `.columns`.
  const twoColumns = useMediaQuery(planner?.open === true ? DESKTOP_BESIDE_CHAT_QUERY : DESKTOP_LAYOUT_QUERY)
  const entry = detailQuery.data === undefined ? null : shownVersion(detailQuery.data, requested)
  const span = entry === null ? null : planSpan(entry.plan)
  // Every activity in the plan's span, of every sport, paged through, since
  // a long plan can hold more than the endpoint's one page. Asked for here
  // rather than in the calendar because the training done card reads the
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
  // day after the last loaded session is not measured.
  const loadQuery = useQuery({
    ...queries.trainingLoad({
      from: entry === null || span === null ? undefined : isoDateOfDay(fitnessFirstDay(entry.plan)),
      to: span === null ? undefined : isoDateOfDay(calendarDayOfDate(span.to) - 1),
      decay: false,
    }),
    enabled: span !== null,
  })
  const thresholdQuery = useQuery(queries.threshold())
  const ceilingPacesQuery = useQuery(queries.ceilingPaces())
  // The predicted time at the goal distance after each run, which "Am I on
  // track?" and the trajectory read. The API predicts
  // nothing under a kilometre and draws no history past 100 km, so a goal
  // outside those asks for none.
  const goalDistanceM = entry?.plan.goal.distance_m ?? 0
  const historyEnabled = goalDistanceM >= MIN_PREDICTION_DISTANCE_M && goalDistanceM <= MAX_HISTORY_DISTANCE_M
  const historyQuery = useQuery({ ...queries.predictionHistory(goalDistanceM), enabled: historyEnabled })

  if (detailQuery.isPending) return <PlanState chat={chat}><Status>Loading the plan…</Status></PlanState>
  if (detailQuery.isError) {
    if (isNotFoundError(detailQuery.error)) {
      return <UnknownGoal reason={describeApiError(detailQuery.error)} chat={chat} />
    }
    return <PlanState chat={chat}><Status failed>Could not load this plan: {describeApiError(detailQuery.error)}</Status></PlanState>
  }

  const detail = detailQuery.data
  if (entry === null) return <NoPlan chat={chat} />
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
  const runsNote: ChartStatus | null = runsLoading
    ? { text: RUNS_LOADING, loading: true }
    : runsQuery.isError
      ? { text: RUNS_FAILED, loading: false }
      : null
  const pendingNumber = detail.versions.find((v) => v.status === 'proposed')?.number
  const outcomes = outcomeBySession(plan)
  // Run or missed only once the runs are known; until then every session
  // without Claude's verdict is still to come.
  const states = sessionStates(plan, runsQuery.isSuccess ? runsByDay : null, today)
  const next = nextSession(plan, today, states)
  const nextEntry = next === null ? null : sessionEntry(plan, next.id)
  const efforts = <PlanEfforts detail={detail} version={plan} today={today} />
  // An id the shown version has no session for opens nothing.
  const opened = sessionEntry(plan, openSession)
  const week = nextWeek(plan, today)
  const runLoads = loadQuery.data?.runs ?? NO_LOADS
  const todayDay = calendarDayOfLocalDate(today)
  const loadsStatus = loadNote(loadQuery, span !== null)
  const runLoadsNote = orUnweighed(loadsStatus, unweighedText(plan, runLoads, todayDay, 'load'))
  const runZonesNote = orUnweighed(zoneMixNote(loadsStatus, thresholdQuery), unweighedText(plan, runLoads, todayDay, 'zones'))
  // The zones a heart rate target is labelled with: the version's own, as
  // it was written, else the current estimate's for a version without.
  const zoneBoundaries = plan.provenance.zone_boundaries_bpm ?? thresholdQuery.data?.current?.boundaries_bpm ?? null
  const ceilingPaces: CeilingPaceSource = ceilingPacesQuery.data ?? (ceilingPacesQuery.isError ? 'failed' : 'loading')
  const hr = { zoneBoundaries, runLoads, ceilingPaces }
  const history = historyQuery.data?.points ?? NO_HISTORY
  // Known once the query has answered, or at once for a goal it is never
  // asked for; until then the expected line does not start on a guess.
  const historyKnown = !historyEnabled || historyQuery.isSuccess
  const measuredStatus = historyNote(historyQuery, historyEnabled)
  const measuredStart = measuredFrom(plan)
  const expected = expectedLine(entry, historyKnown ? history : null)
  const runsKnown = runsQuery.isSuccess
  const distanceSoFar = accumulatedDistance(plan, runsKnown ? runsByDay : null, todayDay)
  const loadSoFar = accumulatedLoad(plan, loadQuery.isSuccess ? runLoads : null, todayDay)
  // Until the runs are in the strip draws its weeks whole, and one not yet
  // begun has no session to mark.
  const planBegun = span !== null && todayDay >= calendarDayOfDate(span.from)
  const weekMarks = runsKnown && planBegun ? weekSessionMarks(plan, states) : null
  // The race's result, from the shown version or else the goal's accepted
  // one, so a closed goal states it on any of its versions.
  const result = plan.result ?? accepted?.result ?? null
  const raceDay = raceDayState(detail.status, result, daysToRace(plan.goal.race_date, today))
  const standing = historyEnabled
    ? trendStanding(expected, historyQuery.isSuccess ? history : null, plan.goal, todayDay, raceDay)
    : null
  const predictedToday = historyQuery.data?.race_day ?? null
  // The plan's rate is read from the newest run's day, or from the line's
  // first without a run on it, and neither rate once the
  // race has passed.
  const rateDay = standing?.gap?.day ?? (expected[0] === undefined ? null : calendarDayOfDate(expected[0].date))
  const trend =
    todayDay > calendarDayOfDate(plan.goal.race_date)
      ? ''
      : trendWords(rateDay === null ? null : expectedRate(expected, rateDay), bestEffortsRate(history))
  const fitness = fitnessSeries(plan, loadQuery.data?.weeks ?? NO_LOAD_WEEKS)
  const fitnessStatus = fitnessNote(loadQuery, span !== null)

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
    <CardStack className={tabsAt === 'bottom' ? `${styles.plan} ${styles.tabsBelow}` : styles.plan}>
      <GoalLine version={plan} raceDay={raceDay} tab={tab} today={today} action={chat} />
      {pendingNumber !== undefined && pendingNumber !== entry.number && (
        <CardSurface className={styles.pendingNotice}>
          <span className={styles.pendingTag}>Proposed</span>
          <Link to="/plan/$goalId" params={{ goalId }} className={styles.link}>
            Version {pendingNumber} is proposed and waiting for your decision.
          </Link>
        </CardSurface>
      )}
      {entry.status === 'proposed' && (
        <div className={styles.proposal}>
          <ProposalPanel
            entry={entry}
            goalId={goalId}
            archives={archivedByAccepting(plans, goalId)}
            decide={planner?.offer?.mounted === true ? (verb) => planner.decide(goalId, verb, entry.number) : undefined}
          />
        </div>
      )}
      <PlanTabs current={tab} tabs={tabs} placement={tabsAt} />
      <TabPanel tab="summary" current={tab}>
        <div className={styles.columns} data-plan-week="">
          <div className={styles.column}>
            {/* Moves on to another session, of another height, when the runs show today's is done. */}
            <NextSession entry={nextEntry} today={today} zoneBoundaries={zoneBoundaries} ceilingPaces={ceilingPaces} />
            {/* On a phone it moves the week down when it arrives. */}
            {!twoColumns && efforts}
            <ThisWeek
              version={plan}
              week={thisWeek(plan, runsKnown ? runsByDay : null, states, today)}
              nextId={next?.id ?? null}
              todayDay={todayDay}
              runsNote={runsNote?.loading === false ? THIS_WEEK_RUNS_FAILED : null}
              onOpenSession={(id) => sessionUrl.open(id, 'week')}
            />
          </div>
          <div className={styles.column} data-plan-week="">
            <OnTrack
              version={plan}
              standing={standing}
              standingNote={measuredStatus}
              raceDay={raceDay}
              today={today}
            />
            <ThePlan entry={entry} week={week} states={states} today={today} zoneBoundaries={zoneBoundaries} ceilingPaces={ceilingPaces} weekMarks={weekMarks} />
            {twoColumns && efforts}
          </div>
        </div>
        {week !== null && (
          <WeekAppendix
            entry={week}
            outcomes={outcomes}
            states={states}
            runsByDay={runsByDay}
            today={today}
            load={{
              figures: weekLoad(plan, week.week),
              fitness,
              weekFromDay: calendarDayOfDate(week.week.start_date),
              weekToDay: Math.min(calendarDayOfDate(week.week.start_date) + 7, fitness.raceDay),
              planStartDay: span === null ? fitness.raceDay : calendarDayOfDate(span.from),
              measuredNote: fitnessStatus,
            }}
            {...hr}
          />
        )}
      </TabPanel>
      <TabPanel tab="progression" current={tab}>
        <Card
          className={chartCard.card}
          title="Am I getting faster?"
          note="Trajectory"
          about={
            <>
              <p>
                The trend averages your best runs over 42 days. Against plan sets it beside the plan's trend on the day of
                your newest run; still to gain is what is left from it to the target. So you can be ahead of plan with
                time still to gain.
              </p>
              <p>
                {`Three forecasts say what you could run ${raceDistanceLabel(plan.goal.distance_m)} in. Could race today goes by your best recent run. Claude's estimate is for the day this version was written. The plan's race time starts at that estimate and adds a typical gain up to race day.`}
              </p>
              {predictedToday !== null && <RaceDayNote raceDay={predictedToday} distanceM={plan.goal.distance_m} />}
              {trend !== '' && <p>{trend}</p>}
              <p>
                The gain in the plan's race time is the typical one in the studies below, and its shading covers most of
                the runners in them, from no gain up. It is not a forecast from your own training. A race nearer than the shortest block studied gets a
                share of the gain, and one further off gets no more.
              </p>
              <RuleReasons ids={['improvement']} limits />
              <p>
                The trend moves a few weeks after your fitness does, and stays level once it has caught up with the
                runs behind it. The shading around it is where the best run of the next four weeks fell on two days in
                three, over the weeks that held a race-like effort, so a move inside it is not yet progress.
              </p>
            </>
          }
        >
          <PlanTrajectory
            raceTime={entry.expected_race_time}
            expected={expected}
            history={history}
            targetS={plan.goal.target_time_s}
            raceDate={plan.goal.race_date}
            measuredFrom={measuredStart}
            checkpoints={checkpointSessions(plan)}
            measuredNote={measuredStatus}
            predictedToday={predictedToday}
            standing={standing}
          />
        </Card>
        <div className={styles.pair}>
          <AerobicFitness
            question="Is the base growing?"
            today={today}
            firstDay={fitness.firstDay}
            raceDay={fitness.raceDay}
            forecast={vo2maxForecast(plan)}
          />
          {(fitness.expected.length > 0 || fitness.measured.length > 0 || fitnessStatus !== null) && (
            <Card
              className={chartCard.card}
              title="Am I fresh enough?"
              note="Fitness and fatigue"
              about={
                <>
                  <p>
                    Weekly means of fitness (CTL), fatigue (ATL) and form, their difference, measured and as the plan's
                    TRIMP is expected to move them. The three figures are the values at the end of the day of your newest
                    run or other cardio; the lines are weekly means.
                  </p>
                  <p>
                    Measured counts your runs and your other cardio, such as tennis or cycling. Expected counts only the
                    runs the plan holds, so other cardio lifts measured fitness and fatigue above it. So does a plan made
                    before other cardio counted, which starts from a lower fitness.
                  </p>
                </>
              }
            >
              <PlanFitness
                expected={fitness.expected}
                measured={fitness.measured}
                raceMorning={fitness.raceMorning}
                bridgedFrom={fitness.bridgedFrom}
                planStartDay={span === null ? fitness.raceDay : calendarDayOfDate(span.from)}
                firstDay={fitness.firstDay}
                raceDay={fitness.raceDay}
                measuredNote={fitnessStatus}
                latest={newestLoadDay(loadQuery.data?.days ?? NO_LOAD_DAYS, fitness.raceDay)}
              />
            </Card>
          )}
        </div>
        {distanceSoFar !== null && loadSoFar !== null && (
          <TrainingDone
            question="Am I doing the work?"
            choice={training.choice}
            onChoose={training.choose}
            moment={planMoment(plan, today)}
            todayDay={todayDay}
            distanceWeeks={weeklyDistance(plan, runsByDay, today)}
            loadWeeks={weeklyLoad(plan, loadQuery.isSuccess ? runLoads : null, today)}
            zoneWeeks={weeklyZoneMix(plan, runLoads, today)}
            kindWeeks={weeklyMix(plan)}
            distance={distanceSoFar}
            load={loadSoFar}
            plannedLoadNote={plannedLoadNote(plan)}
            distanceNote={runsNote}
            loadNote={runLoadsNote}
            zonesNote={runZonesNote}
          />
        )}
        <LeadIn plan={plan} today={today} />
      </TabPanel>
      <TabPanel tab="schedule" current={tab}>
        <PlanCalendar
          version={plan}
          runsByDay={runsByDay}
          othersByDay={runsByLocalDay(otherSports)}
          changed={changed}
          today={today}
          runsError={runsQuery.isError ? describeApiError(runsQuery.error) : null}
          runsLoading={runsLoading}
          openWeek={openWeek}
          // One opened from a card leaves the calendar as it is.
          openSession={sessionUrl.origin === 'calendar' ? openSession : undefined}
          onToggleWeek={toggleWeek}
          onOpenSession={sessionUrl.open}
        />
        <SessionAppendix
          entries={sessionEntries(plan)}
          outcomes={outcomes}
          states={states}
          runsByDay={runsByDay}
          today={today}
          {...hr}
        />
        <KeySessions
          version={plan}
          states={states}
          runs={runs}
          runsStatus={runsQuery.isError ? 'failed' : runsLoading ? 'loading' : 'known'}
          result={result}
          goalPaceS={goalPaceS(plan.goal)}
          todayDay={todayDay}
          onOpenSession={(id) => sessionUrl.open(id, 'key')}
        />
      </TabPanel>
      {tabs.includes('plans') && (
        <TabPanel tab="plans" current={tab}>
          <AllPlans plans={plans} shownGoalId={goalId} shownNumber={entry.number} today={today} />
        </TabPanel>
      )}
      {sessionDialog}
    </CardStack>
  )
}

/**
 * One tab's cards: on screen only the current tab's, the others `hidden`,
 * and on paper every one, one after the next, so a PDF holds what the page
 * held before it had tabs (`Plan.module.css`). Every tab stays mounted, so
 * its queries are made once and a switch draws at once. The page's `<h1>`
 * is the goal line's, over the tabs, which names the tab on screen.
 */
function TabPanel({
  tab,
  current,
  children,
}: {
  tab: PlanTabName
  current: PlanTabName
  children: ReactNode
}) {
  return (
    <div className={styles.panel} data-plan-panel={tab} hidden={tab !== current}>
      {children}
    </div>
  )
}

/**
 * The Training done card's switches through `?training=` and `?view=`, the
 * rest of the search kept. A choice replaces the entry, as the app's other
 * switches do, so back leaves the page rather than stepping through them.
 */
function useTrainingUrl(): { choice: TrainingDoneChoice; choose: (choice: TrainingDoneChoice) => void } {
  const navigate = useNavigate()
  const { training, view }: PlanSearch = useSearch({ strict: false })
  return {
    choice: { ...(training === undefined ? {} : { training }), ...(view === undefined ? {} : { view }) },
    choose: (choice) => {
      void navigate({
        to: '.',
        search: ({ training: _training, view: _view, ...rest }: PlanSearch) => ({ ...rest, ...choice }),
        replace: true,
        resetScroll: false,
      })
    },
  }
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

/**
 * Keeps the calendar week opened last in `?week=`, and drops it as that
 * week is folded. Replaces the entry rather than pushing one, so back
 * leaves the page instead of folding weeks one by one.
 */
function useToggleWeek(): (startDate: string, open: boolean) => void {
  const navigate = useNavigate()
  return (startDate, open) => {
    void navigate({
      to: '.',
      search: ({ week, ...rest }: PlanSearch) =>
        open ? { ...rest, week: startDate } : week === undefined || week === startDate ? rest : { ...rest, week },
      replace: true,
      resetScroll: false,
    })
  }
}

/**
 * No goal at all: how a plan comes to exist. `chat` is the button of the
 * app's own chat, or null where it has none.
 */
function NoPlan({ chat }: { chat: ReactNode }) {
  return (
    <CardStack className={styles.plan}>
      <PlanHead title="Plan" action={chat} />
      <Absent
        label="No training plan yet."
        reason={
          chat !== null
            ? 'Ask for one with Plan with Claude above, or run /training-plan in Claude Code from a checkout of this repository.'
            : 'Plans are written by Claude Code from a checkout of this repository: run /training-plan there.'
        }
      />
    </CardStack>
  )
}

/**
 * A goal id no plan has, from a stale link. Stated with the server's own
 * words and a way back, as the route view states a retired route.
 */
function UnknownGoal({ reason, chat }: { reason: string; chat: ReactNode }) {
  return (
    <CardStack className={styles.plan}>
      <PlanHead title="No such plan" action={chat} />
      <p className={styles.dim}>The server answered: {reason}.</p>
      <p>
        <Link to="/plan" className={styles.link}>
          Back to the plan
        </Link>
      </p>
    </CardStack>
  )
}

/** The page before it has a plan to name: a title in place, and one line on a card. */
function PlanState({ chat, children }: { chat?: ReactNode; children: ReactNode }) {
  return (
    <CardStack>
      <PlanHead title="Plan" action={chat} />
      <CardSurface>{children}</CardSurface>
    </CardStack>
  )
}
