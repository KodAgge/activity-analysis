import { useQuery } from '@tanstack/react-query'
import { Fragment } from 'react'
import { describeApiError } from '../../api/errors'
import { queries } from '../../api/queries'
import { findRule, gradeLabel, ruleTitle, sourceName, sourcesOf } from './planRules'
import type { Rule, RuleException, RuleRegistry, RuleSource } from './planRules'
import styles from './RuleReasons.module.css'

/** A source as a link to it, opened beside the app. */
export function SourceLink({ source }: { source: RuleSource }) {
  return (
    <a href={source.url} target="_blank" rel="noreferrer" className={styles.source}>
      {sourceName(source)}
    </a>
  )
}

/**
 * The training rules behind a part of the plan, one item each: what the
 * rule says, its grade in everyday words and its sources as links. A plan
 * names rules by id alone, so the words come from `GET /api/plans/rules`.
 *
 * `limits` adds what the evidence does not show, and `distances` each
 * title's race distance, for a list that covers several. A rule the app has
 * since dropped is counted, since its words are gone with it.
 */
export function RuleReasons({
  ids,
  limits = false,
  distances = false,
}: {
  ids: readonly string[]
  limits?: boolean
  distances?: boolean
}) {
  const query = useQuery(queries.planRules())
  if (query.isPending) return <p>Loading the training rules…</p>
  if (query.isError) return <p role="alert">Could not load the training rules: {describeApiError(query.error)}</p>
  const registry = query.data
  const rules = ids.flatMap((id) => findRule(registry, id) ?? [])
  const dropped = ids.length - rules.length
  return (
    <>
      {rules.length > 0 && (
        <ul className={styles.rules}>
          {rules.map((rule) => (
            <li key={rule.id}>
              <strong>{distances ? ruleTitle(rule) : rule.title}.</strong> {rule.text}
              {limits && rule.limits !== null && <> {rule.limits}</>}
              <RuleSupport registry={registry} rule={rule} />
            </li>
          ))}
        </ul>
      )}
      {dropped > 0 && (
        <p>
          {dropped === 1 ? 'One rule' : `${String(dropped)} rules`} this plan was written by{' '}
          {dropped === 1 ? 'is' : 'are'} no longer used.
        </p>
      )}
    </>
  )
}

/** `Good support · Frandsen et al. 2025`: a rule's grade, then its sources. */
function RuleSupport({ registry, rule }: { registry: RuleRegistry; rule: Rule }) {
  return (
    <span className={styles.support}>
      {gradeLabel(rule.grade)}
      {sourcesOf(registry, rule).map((source, i) => (
        <Fragment key={source.id}>
          {i === 0 ? ' · ' : ', '}
          <SourceLink source={source} />
        </Fragment>
      ))}
    </span>
  )
}

/**
 * Every rule the plan breaks on purpose here, in the open: which rule, and
 * the reason Claude wrote. It is a caveat about the figures beside it, so
 * it is never folded, and it shows while the rules' own words load or fail.
 */
export function RuleExceptions({ exceptions }: { exceptions: readonly RuleException[] }) {
  const query = useQuery({ ...queries.planRules(), enabled: exceptions.length > 0 })
  if (exceptions.length === 0) return null
  return (
    <ul className={styles.exceptions}>
      {exceptions.map((e, i) => {
        const rule = query.data === undefined ? undefined : findRule(query.data, e.rule)
        return (
          <li key={i}>
            <strong>{rule === undefined ? 'Exception to a training rule' : `Exception to “${rule.title}”`}:</strong>{' '}
            {e.reason}
          </li>
        )
      })}
    </ul>
  )
}
