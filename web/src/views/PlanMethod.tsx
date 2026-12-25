import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { describeApiError } from '../api/errors'
import { queries } from '../api/queries'
import { BackControl } from '../components/BackControl'
import { Card, CardGrid, CardStack, CardStackHead, CardSurface } from '../components/Card'
import { Segmented } from '../components/Segmented'
import { Status } from '../components/Status'
import {
  GRADES,
  RACE_DISTANCES,
  READ_LABEL,
  coversEveryDistance,
  gradeLabel,
  ruleOf,
  ruleTitle,
  ruleValue,
  sourcesOf,
} from '../components/plan/planRules'
import type { RaceDistance, Rule, RuleRegistry, RuleSource } from '../components/plan/planRules'
import { RuleReasons, SourceLink } from '../components/plan/RuleReasons'
import { raceDistanceLabel } from '../format'
import styles from './PlanMethod.module.css'
import { DESKTOP_OR_PRINT_QUERY, useMediaQuery } from './useMediaQuery'

/**
 * How a training plan is made, for a runner who has read no research: what
 * every plan does, how its sessions are chosen, what differs per distance,
 * what the verdict means and what the plan cannot know. Each session topic
 * and the verdict's limits open from a row, and the labels and the sources
 * from a disclosure, the sources folded again by subject.
 *
 * Every number, grade and source is read from `GET /api/plans/rules`, the
 * registry the plans are checked against, so the page cannot disagree with
 * the checks. The sentences around them are written here: a rule whose
 * meaning changes needs its sentence read again.
 *
 * The plan snapshot holds this page too (`snapshot/snapshotRouter.tsx`).
 */
export function PlanMethod() {
  const query = useQuery(queries.planRules())
  // Asked for beside the rules, and never waited for: until it answers, and
  // when it fails, the distances open as they do without a plan.
  const plans = useQuery(queries.plans())
  const active = plans.data?.items.find((plan) => plan.status === 'active')
  return (
    <CardStack className={styles.page}>
      <CardStackHead>
        <div className={styles.head}>
          <BackControl floating={false} fallbackTo="/plan" fallbackLabel="Back to the plan" />
          <h1>How your plan is made</h1>
        </div>
      </CardStackHead>
      {query.isPending ? (
        <CardSurface>
          <Status>Loading the training rules…</Status>
        </CardSurface>
      ) : query.isError ? (
        <CardSurface>
          <Status failed>Could not load the training rules: {describeApiError(query.error)}</Status>
        </CardSurface>
      ) : (
        <Method registry={query.data} goalDistanceM={active?.distance_m ?? null} />
      )}
    </CardStack>
  )
}

function Method({ registry, goalDistanceM }: { registry: RuleRegistry; goalDistanceM: number | null }) {
  const n = (id: string, name: string) => ruleValue(registry, id, name)
  /** The grades of the rules named, each once, in everyday words. */
  const grade = (...ids: string[]) => (
    <span className={styles.grade}>
      {[...new Set(ids.map((id) => gradeLabel(ruleOf(registry, id).grade)))].join(' / ')}
    </span>
  )
  const perDistance = (topic: string) => RACE_DISTANCES.map(({ key }) => `${topic}-${key}`)
  return (
    <>
      <CardSurface className={styles.prose}>
        <p>
          Claude writes your plan from two things: a fixed set of training rules, and your own runs. Your runs decide
          where you start and how fast you should go. The rules decide how the plan grows from there.
        </p>
        <p>
          Some rules rest on studies. Others are coaching habits or our own judgement. We mark which is which. No study
          has tested this exact plan on you.
        </p>
      </CardSurface>

      <CardGrid min="26rem">
      <Card title="What every plan does">
        <ul className={styles.list}>
          <li>
            <strong>Most running is easy.</strong> At least {n('easy-share', 'plan_min_pct')}% of your time. Studies disagree
            on the exact mix.{' '}
            {grade('easy-share')}
          </li>
          <li>
            <strong>Your longest run grows in small steps.</strong> At most about {n('single-run', 'max_step_pct')}% past
            your longest in the last {n('single-run', 'window_days')} days. {grade('single-run')}
          </li>
          <li>
            <strong>Few hard days.</strong> At most {n('hard-sessions', 'max_on_three_runs')} a week on up to three runs,
            and {n('hard-sessions', 'max_on_more_runs')} on four or more. {grade('hard-sessions')}
          </li>
          <li>
            <strong>Lighter weeks.</strong> One comes after at most {n('recovery-week', 'max_building_weeks')} building
            weeks. {grade('recovery-week')}
          </li>
          <li>
            <strong>You run less before the race.</strong> {grade(...perDistance('taper'))}
          </li>
        </ul>
      </Card>

      <Card title="How your sessions are chosen">
        {sessionTopics(n, grade, perDistance).map(({ title, lead, text, example, more, rules }) => (
          <Fold key={title} title={<h3 className={styles.topic}>{title}</h3>} lead={lead}>
            <p>{text}</p>
            <p>Made-up example: {example}</p>
            {more}
            <div className={styles.reasons}>
              <RuleReasons ids={rules} limits distances />
            </div>
          </Fold>
        ))}
      </Card>
      </CardGrid>

      <Card title="By race distance">
        <ByDistance goalDistanceM={goalDistanceM} n={n} grade={grade} />
      </Card>

      <CardGrid min="26rem">
      <Card title="What the verdict means">
        <ul className={styles.list}>
          <li>
            <strong>Likely:</strong> your goal is no faster than the plan's trend on race day.
          </li>
          <li>
            <strong>Possible:</strong> it is faster, but your best runs have beaten your trend by that much before.
            Without enough history, we allow {n('verdict', 'no_band_pct')}%.
          </li>
          <li>
            <strong>Unlikely:</strong> it is faster than that.
          </li>
        </ul>
        <Fold title="Limits on the verdict">
          <p>
            More than {n('verdict', 'max_weeks_ahead')} weeks before the race, or without a recent hard effort near its
            distance, the verdict is never better than possible. {grade('verdict')}
          </p>
          <p>
            A marathon is harder to predict, so we add {n('distance-conversion', 'marathon_pct')}% to its time.{' '}
            {grade('distance-conversion')} Under {n('distance-conversion', 'low_volume_km')} km a week we add{' '}
            {n('distance-conversion', 'marathon_low_volume_pct')}%, a figure we chose.
          </p>
          <p>
            Regular runners often get about {n('improvement', 'typical_pct')}% faster in{' '}
            {n('improvement', 'study_weeks_min')} to {n('improvement', 'study_weeks_max')} weeks. Some gain more and some
            nothing. {grade('improvement')}
          </p>
        </Fold>
      </Card>

      <Card title="What the plan cannot know">
        <p className={styles.warning}>
          It cannot feel pain or tiredness. If something hurts, ease off and note it in your log, or ask a professional.
        </p>
        <div className={styles.folds}>
          <Fold title="What the labels mean">
            <dl className={styles.labels}>
              {GRADES.map(({ grade: key, label, meaning }) => (
                <div key={key}>
                  <dt>{label}:</dt> <dd>{meaning}</dd>
                </div>
              ))}
            </dl>
          </Fold>
          <Fold title="Sources">
            <Sources registry={registry} />
          </Fold>
        </div>
      </Card>
      </CardGrid>
    </>
  )
}

/**
 * A row that opens in place: a title, the one line worth reading closed, and
 * a chevron. Native, so it opens in the offline plan file too.
 */
function Fold({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children: ReactNode }) {
  return (
    <details className={styles.fold}>
      <summary className={styles.summary}>
        <span className={styles.foldName}>
          {title}
          {lead !== undefined && <span className={styles.lead}>{lead}</span>}
        </span>
      </summary>
      <div className={styles.body}>{children}</div>
    </details>
  )
}

interface PerDistance {
  /** The active plan's race, or null with none. */
  goalDistanceM: number | null
  n: (id: string, name: string) => number
  grade: (...ids: string[]) => ReactNode
}

/**
 * What differs between the four race distances: side by side in a table
 * where there is room and on paper, one distance at a time on a phone. The
 * phone opens on the active plan's distance when it is one of the four, else
 * on 5 km, until the reader picks one.
 */
function ByDistance({ goalDistanceM, n, grade }: PerDistance) {
  const [picked, setPicked] = useState<RaceDistance | null>(null)
  const planned = RACE_DISTANCES.find(({ name }) => goalDistanceM !== null && name === raceDistanceLabel(goalDistanceM))
  const chosen = picked ?? planned?.key ?? '5k'
  const wide = useMediaQuery(DESKTOP_OR_PRINT_QUERY)
  const fact = ({ text, rule }: Fact) => (
    <>
      {text} {grade(rule)}
    </>
  )
  if (!wide) {
    return (
      <>
        <Segmented
          legend="Race distance"
          legendHidden
          className={styles.distances}
          options={RACE_DISTANCES.map(({ key, name }) => ({ value: key, label: key === 'half' ? 'Half' : name }))}
          value={chosen}
          onChange={setPicked}
        />
        <dl className={styles.facts}>
          {distanceFacts(chosen, n).map((f) => (
            <div key={f.term}>
              <dt>{f.term}</dt>
              <dd>{fact(f)}</dd>
            </div>
          ))}
        </dl>
      </>
    )
  }
  const columns = RACE_DISTANCES.map(({ key, name }) => ({ key, name, facts: distanceFacts(key, n) }))
  const terms = [...new Set(columns.flatMap(({ facts }) => facts.map((f) => f.term)))]
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <td />
          {columns.map(({ key, name }) => (
            <th key={key} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {terms.map((term) => (
          <tr key={term}>
            <th scope="row">{term}</th>
            {columns.map(({ key, facts }) => {
              const f = facts.find((candidate) => candidate.term === term)
              return <td key={key}>{f !== undefined && fact(f)}</td>
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

interface Topic {
  title: string
  /** The one line worth reading without opening the topic. */
  lead: string
  /** The rest of how it is chosen, with what Claude decides said in it. */
  text: ReactNode
  /** One line of a made-up runner's numbers. */
  example: string
  /** What a glance does not need, above the rules in the fold. */
  more?: ReactNode
  /** The rules the topic rests on, whose words and sources its fold gives. */
  rules: string[]
}

/** The made-up runner of the examples. */
const EXAMPLE = { weekKm: 30, longestKm: 10, runs: 4, thresholdBpm: 160 } as const

/** Kilometres to one decimal, without a trailing zero. */
const km = (value: number) => String(Math.round(value * 10) / 10)

/**
 * How a session's distance, heart rate, pace, repeats and strides come
 * about: one line in sight, the rest on a tap, as the maintainer chose on
 * 2026-12-23. It says no more than
 * `plan/coaching.md` and the checks do, and names what they leave open as
 * Claude's. The examples are worked out from the registry's limits wherever
 * a rule sets them.
 */
function sessionTopics(
  n: (id: string, name: string) => number,
  grade: (...ids: string[]) => ReactNode,
  perDistance: (topic: string) => string[],
): Topic[] {
  const rise = n('week-distance', 'max_rise_pct')
  const step = n('single-run', 'max_step_pct')
  const share = n('long-run-share', 'max_pct_on_four_runs')
  const week = EXAMPLE.weekKm * (1 + rise / 100)
  const byShare = (week * share) / 100
  const byStep = EXAMPLE.longestKm * (1 + step / 100)
  const long = Math.min(byShare, byStep)

  const edges = [1, 2, 3, 4].map((zone) => n('threshold-zones', `zone_${String(zone)}_max_pct`))
  const bpm = edges.map((pct) => String(Math.round((EXAMPLE.thresholdBpm * pct) / 100)))
  const between = (values: readonly (string | number)[], zone: number, unit: string) => {
    const [from, to] = [values[zone - 1], values[zone]]
    if (from === undefined) return `Under ${String(to)}${unit}`
    return to === undefined ? `${String(from)}${unit} and up` : `${String(from)} to ${String(to)}${unit}`
  }

  return [
    {
      title: 'Distances',
      lead: 'You start from what you run now.',
      text: (
        <>
          Weeks grow up to about {rise}%, the longest run {step}%.{' '}
          {grade('week-distance', 'single-run')} The lowest limit wins.
        </>
      ),
      example: `${km(EXAMPLE.weekKm)} km a week with a ${km(EXAMPLE.longestKm)} km long run becomes at most ${km(week)} and ${km(long)} km.`,
      more: (
        <>
          <p>
            In the example the long run could be {share}% of the week, {km(byShare)} km, or {step}% longer than before,{' '}
            {km(byStep)} km. The lower one decides. Claude shares the remaining{' '}
            {km(week - long)} km between the other {EXAMPLE.runs - 1} runs.
          </p>
          <p>
            Claude may go past a limit for a good reason, such as a race or a return from a break. The plan then shows the
            reason.
          </p>
        </>
      ),
      rules: ['week-distance', 'single-run', 'long-run-share', 'week-load', 'recovery-week'],
    },
    {
      title: 'Heart rate zones',
      lead: 'Easy runs stay in zones 1 and 2.',
      text: (
        <>
          Five zones come from your threshold: the heart rate you could hold for an hour, estimated from hard efforts.{' '}
          {grade('threshold-zones')}
        </>
      ),
      example: `threshold ${String(EXAMPLE.thresholdBpm)}, easy runs under ${String(bpm[1])}.`,
      more: (
        <>
          <table className={styles.zones}>
            <thead>
              <tr>
                <th scope="col">Zone</th>
                <th scope="col">Of threshold</th>
                <th scope="col">Example</th>
                <th scope="col">For</th>
              </tr>
            </thead>
            <tbody>
              {ZONE_USES.map((use, i) => (
                <tr key={use}>
                  <th scope="row">{i + 1}</th>
                  <td>{between(edges, i, '%')}</td>
                  <td>{between(bpm, i, '')}</td>
                  <td>{use}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Long runs stay in zones 1 and 2 too: slow down when you pass the ceiling, the top of zone 2. With too few hard efforts to estimate from, Claude asks what heart rate your easy runs stay under and uses that
            as the ceiling.
          </p>
        </>
      ),
      rules: ['threshold-zones'],
    },
    {
      title: 'Paces',
      lead: 'Hard sessions follow what you can race today, not your goal.',
      text: 'Easy runs follow heart rate.',
      example: 'racing 10 km in 50 minutes today means repeats at 5:00 per km, even if you want 45.',
      more: (
        <p>
          Claude judges what you could race today from your recent best efforts. We have no source for pacing from today’s
          fitness. It is our own choice, written into the rule on how hard work grows.
        </p>
      ),
      rules: ['progression-5k'],
    },
    {
      title: 'Intervals and tempo',
      lead: 'Work gets longer before it gets faster.',
      text: (
        <>
          Short races need fast repeats, long ones steadier blocks. {grade(...perDistance('main-session'))}{' '}
          Claude sets the count and the recovery.
        </>
      ),
      example: '5 × 3 minutes, later 6 × 3, then 5 × 4.',
      more: <p>How long the repeats and the whole hard part are, for each distance:</p>,
      rules: [
        ...RACE_DISTANCES.flatMap(({ key }) => [`main-session-${key}`, `second-session-${key}`, `progression-${key}`]),
        'rep-recovery',
      ],
    },
    {
      title: 'Strides',
      lead: `Quick, relaxed runs of ${String(n('strides', 'seconds_min'))} to ${String(n('strides', 'seconds_max'))} seconds.`,
      text: (
        <>
          About as fast as you could race for {n('strides', 'race_minutes')} minutes. {grade('strides')} Claude adds some to a warm-up or easy
          run.
        </>
      ),
      example: `6 km easy with ${String(n('strides', 'example_count'))} strides.`,
      more: (
        <p>
          You run them by feel, with no target pace or heart rate, and walk back after each. They do not count as a hard
          day.
        </p>
      ),
      rules: ['strides'],
    },
  ]
}

/** What each heart-rate zone is for, zone 1 first. */
const ZONE_USES = [
  'Most easy running',
  'Easy running, up to the ceiling',
  'Tempo: brisk but controlled',
  'Threshold: hard but even',
  'Repeats at 5 km pace or faster',
] as const

interface Fact {
  term: string
  text: ReactNode
  /** The rule the fact states, whose grade it carries. */
  rule: string
}

/** What the key session of each distance is, in the words of its `main-session` rule. */
const KEY_SESSION: Readonly<Record<RaceDistance, string>> = {
  '5k': 'Short, fast repeats at race pace.',
  '10k': 'Steady hard running, taking turns with repeats at race pace.',
  half: 'Longer blocks of steady hard running.',
  marathon: 'One session of steady hard running a week.',
}

/** A distance's plan in four or five facts, its numbers from the registry. */
function distanceFacts(key: RaceDistance, n: (id: string, name: string) => number): Fact[] {
  const range = (topic: string, unit: string) => {
    const id = `${topic}-${key}`
    return [n(id, `${unit}_min`), n(id, `${unit}_max`)] as const
  }
  const [weeksMin, weeksMax] = range('length', 'weeks')
  const [daysMin, daysMax] = range('taper', 'days')
  const facts: Fact[] = [
    { term: 'Length', text: `${String(weeksMin)} to ${String(weeksMax)} weeks${key === 'marathon' ? ', once you already run regularly' : ''}.`, rule: `length-${key}` },
    { term: 'Key session', text: KEY_SESSION[key], rule: `main-session-${key}` },
    { term: 'Longest run', text: longestRun(), rule: `long-run-${key}` },
    {
      term: 'Before the race',
      text: `Easier for the last ${String(daysMin)} to ${String(daysMax)} days.`,
      rule: `taper-${key}`,
    },
  ]
  if (key === 'marathon') {
    facts.push({
      term: 'Eating',
      text: `Practised on runs over ${String(n('fuelling-marathon', 'run_hours'))} hours.`,
      rule: 'fuelling-marathon',
    })
  }
  return facts

  function longestRun(): string {
    if (key === '5k' || key === '10k') {
      const [min, max] = range('long-run', 'minutes')
      return `${String(min)} to ${String(max)} minutes.`
    }
    const [min, max] = range('long-run', 'km')
    const km = `${String(min)} to ${String(max)} km`
    if (key === 'half') return `${km}.`
    const minutes = n('long-run-marathon', 'minutes_max')
    return `${km}, or ${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min if that comes first.`
  }
}

/** The rules `What the verdict means` is written around, since the registry does not mark them. */
const VERDICT_RULES: readonly string[] = ['verdict', 'distance-conversion', 'improvement']

interface SourcedRule {
  rule: Rule
  sources: RuleSource[]
}

/**
 * Every rule with what it rests on, folded by subject: the studies behind
 * every plan, each distance and the verdict, then coaching material, then
 * the rules no source was found for. A rule with both kinds stands under
 * each, with that kind's sources.
 */
function Sources({ registry }: { registry: RuleRegistry }) {
  const withKind = (kind: RuleSource['kind']): SourcedRule[] =>
    registry.rules
      .map((rule) => ({ rule, sources: sourcesOf(registry, rule, kind) }))
      .filter(({ sources }) => sources.length > 0)
  const studies = withKind('study')
  const verdict = studies.filter(({ rule }) => VERDICT_RULES.includes(rule.id))
  const others = studies.filter(({ rule }) => !VERDICT_RULES.includes(rule.id))
  const subjects = [
    { name: 'Studies for every plan', rules: others.filter(({ rule }) => coversEveryDistance(rule)) },
    ...RACE_DISTANCES.map(({ key, name }) => ({
      name: `Studies for ${name.toLowerCase()} plans`,
      rules: others.filter(({ rule }) => !coversEveryDistance(rule) && rule.distances.includes(key)),
    })),
    { name: 'Studies for the verdict', rules: verdict },
    { name: 'Coaching practice', rules: withKind('coaching') },
    {
      name: 'No source found',
      rules: registry.rules.filter((r) => r.sources.length === 0).map((rule) => ({ rule, sources: [] })),
    },
  ]
  return (
    <div className={styles.sources}>
      {subjects
        .filter(({ rules }) => rules.length > 0)
        .map(({ name, rules }) => (
          <Fold key={name} title={name}>
            <SourcedRules rules={rules} />
          </Fold>
        ))}
    </div>
  )
}

function SourcedRules({ rules }: { rules: readonly SourcedRule[] }) {
  return (
    <ul className={styles.sourceRules}>
      {rules.map(({ rule, sources }) => (
        <li key={rule.id}>
          <p>
            <strong>{ruleTitle(rule)}.</strong> {rule.text} <span className={styles.grade}>{gradeLabel(rule.grade)}</span>
          </p>
          {rule.limits !== null && <p>{rule.limits}</p>}
          {sources.length > 0 && (
            <ul className={styles.citations}>
              {sources.map((source) => (
                <li key={source.id}>
                  <SourceLink source={source} />. {source.studied !== null && <>{source.studied}. </>}
                  {READ_LABEL[source.read]}.{source.note !== null && <> {source.note}</>}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  )
}
