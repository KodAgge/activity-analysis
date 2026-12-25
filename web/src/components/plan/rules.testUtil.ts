import rules from '../../../../src/activity_analysis/plan/rules.json'
import type { RuleRegistry } from './planRules'

/**
 * `GET /api/plans/rules`' answer: the package's own `rules.json` with each
 * `{name}` in a text filled in, as `plan/rules.py` serves it, so a rule
 * renamed or dropped there fails the tests of the page written around it.
 */
export function rulesResponse(): RuleRegistry {
  const registry = structuredClone(rules) as unknown as RuleRegistry
  for (const rule of registry.rules) {
    const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(rule.values[name]))
    rule.text = fill(rule.text)
    if (rule.limits !== null) rule.limits = fill(rule.limits)
  }
  return registry
}
