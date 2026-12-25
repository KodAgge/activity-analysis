import type { components } from '../../api/schema'
import type { PlanVersion, Session } from './planMath'

export type RuleRegistry = components['schemas']['RuleRegistry']
export type Rule = components['schemas']['Rule']
export type RuleSource = components['schemas']['Source']
export type RuleException = components['schemas']['RuleException']
export type Grade = Rule['grade']
export type RaceDistance = Rule['distances'][number]

/** The four distances the rules are written for, in order, as the page names them. */
export const RACE_DISTANCES: readonly { key: RaceDistance; name: string }[] = [
  { key: '5k', name: '5 km' },
  { key: '10k', name: '10 km' },
  { key: 'half', name: 'Half marathon' },
  { key: 'marathon', name: 'Marathon' },
]

/** The registry's grades in everyday words, best supported first, and what each means. */
export const GRADES: readonly { grade: Grade; label: string; meaning: string }[] = [
  { grade: 'strong', label: 'Well tested', meaning: 'many studies agree.' },
  { grade: 'moderate', label: 'Good support', meaning: 'solid studies point the same way.' },
  { grade: 'weak', label: 'Some support', meaning: 'few or small studies.' },
  { grade: 'conflicting', label: 'Studies disagree', meaning: 'good studies give different answers.' },
  { grade: 'expert-practice', label: 'Coaching habit', meaning: 'experienced coaches do it, and we found no good test of it.' },
  { grade: 'judgement', label: 'Our own judgement', meaning: 'we made the choice, because no study settles it.' },
]

export function gradeLabel(grade: Grade): string {
  return GRADES.find((g) => g.grade === grade)?.label ?? grade
}

/** How much of a source was read when the rules were written. */
export const READ_LABEL: Readonly<Record<RuleSource['read'], string>> = {
  full: 'Read in full',
  parts: 'Read in part',
  abstract: 'Read as a summary only',
  listing: 'Only its listing was read',
}

/** `Frandsen et al. 2025`, or the name alone for coaching material, which has no year. */
export function sourceName(source: RuleSource): string {
  return source.year === null ? source.authors : `${source.authors} ${String(source.year)}`
}

export function findRule(registry: RuleRegistry, id: string): Rule | undefined {
  return registry.rules.find((r) => r.id === id)
}

/**
 * A rule the page is written around. The registry ships with the server
 * that serves this build, so a missing one is a renamed rule, which
 * `PlanMethod.test.tsx` catches by drawing the page from `rules.json`.
 */
export function ruleOf(registry: RuleRegistry, id: string): Rule {
  const rule = findRule(registry, id)
  if (rule === undefined) throw new Error(`no training rule ${id}`)
  return rule
}

export function coversEveryDistance(rule: Rule): boolean {
  return rule.distances.length === RACE_DISTANCES.length
}

/** `Longest run, half marathon`: a rule's title, with its distance unless it covers every one. */
export function ruleTitle(rule: Rule): string {
  if (coversEveryDistance(rule)) return rule.title
  const names = RACE_DISTANCES.filter(({ key }) => rule.distances.includes(key)).map(({ name }) => name.toLowerCase())
  return `${rule.title}, ${names.join(' and ')}`
}

/** One of a rule's numbers, by the name it has in the registry. */
export function ruleValue(registry: RuleRegistry, id: string, name: string): number {
  const value = ruleOf(registry, id).values[name]
  if (value === undefined) throw new Error(`training rule ${id} has no ${name}`)
  return value
}

/** A rule's sources of one kind, in the order the rule names them. */
export function sourcesOf(registry: RuleRegistry, rule: Rule, kind?: RuleSource['kind']): RuleSource[] {
  return rule.sources.flatMap((id) => registry.sources.filter((s) => s.id === id && (kind === undefined || s.kind === kind)))
}

/** The exceptions of one week, by its Monday, or with null those of the plan as a whole. */
export function exceptionsFor(version: PlanVersion, weekStart: string | null): RuleException[] {
  return (version.rule_exceptions ?? []).filter((e) => (e.week_start ?? null) === weekStart)
}

/** A week's exceptions to the rules one of its sessions follows, which that session shows too. */
export function sessionExceptions(session: Session, week: RuleException[]): RuleException[] {
  return week.filter((e) => (session.rules ?? []).includes(e.rule))
}

/** The rules a control explains: those named, then any the exceptions break that are not among them. */
export function explainedRules(ids: readonly string[] | undefined, exceptions: readonly RuleException[]): string[] {
  return [...new Set([...(ids ?? []), ...exceptions.map((e) => e.rule)])]
}
