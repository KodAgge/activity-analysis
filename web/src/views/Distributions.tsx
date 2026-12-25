import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useState, type ReactNode } from 'react'
import {
  applySearchChange,
  groupsFor,
  validateDistributionSearch,
  yearsIn,
  type Compare,
  type Days,
  type DistributionSearch,
} from '../api/distributionSearch'
import { describeApiError } from '../api/errors'
import { todayLocalDate } from '../api/period'
import { queries } from '../api/queries'
import { VARIABLES, variableById, type DistributionRun, type VariableId } from '../charts/distributionVariables'
import { Histogram, type HistogramSeries } from '../charts/Histogram'
import {
  barFormatter,
  bucketListTitle,
  bucketRowParts,
  bucketRuns,
  bucketsFor,
  groupCaption,
  groupSeries,
  measureNoun,
  variableCaption,
  type BarMeasure,
} from '../charts/histogramMath'
import { Absent } from '../components/Absent'
import { Card, CardStack, CardStackHead, CardSurface } from '../components/Card'
import { Checkbox } from '../components/Checkbox'
import { SelectField } from '../components/Field'
import { PeriodPicker } from '../components/PeriodPicker'
import { Row, RowList } from '../components/RowList'
import { Segmented } from '../components/Segmented'
import { Status } from '../components/Status'
import { formatLocalShort } from '../format'
import styles from './Distributions.module.css'

/** One identity for "no runs yet", so the memos below do not rerun while the query is pending. */
const NO_RUNS: DistributionRun[] = []

const COMPARE_OPTIONS: readonly { value: Compare; label: string }[] = [
  { value: 'none', label: 'Nothing' },
  { value: 'periods', label: 'Two periods' },
  { value: 'days', label: 'Weekdays and weekends' },
  { value: 'surface', label: 'Road, track and treadmill' },
  { value: 'years', label: 'Each year' },
]

const MEASURE_OPTIONS: readonly { value: BarMeasure; label: string }[] = [
  { value: 'runs', label: 'Runs' },
  { value: 'distance', label: 'Kilometres' },
  { value: 'time', label: 'Hours' },
]

const DAYS_OPTIONS: readonly { value: Days; label: string }[] = [
  { value: 'all', label: 'All days' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
]

/**
 * One variable at a time, bucketed into a histogram over every run: how
 * far, how fast, when, and how that compares across two periods, weekdays
 * and weekends, road, track and treadmill, or calendar years.
 * `docs/reference/frontend.md`, "Distributions", describes the view.
 *
 * The whole state is the URL's, read loosely and re-validated here because
 * the router merges the validated search back over the raw one. Every control navigates with
 * `replace` through `applySearchChange`, which holds the two rules the
 * validator cannot apply because they depend on the previous search:
 * changing the variable clears the bucket, and comparing two periods from
 * all time starts from the last 12 months.
 *
 * The component is a composition. Groups come from `groupsFor`, buckets
 * from `bucketsFor` over every served run so that no filter moves the
 * axis, and each group's bars, median and caption from `histogramMath`.
 * The buckets, the series and the bar formatter are memoised, because
 * `Histogram` rebuilds its uPlot instance whenever one of them changes
 * identity. Selecting a bucket changes none of them: `Histogram` repaints
 * the same instance for a new `selectedKey`.
 */
export function Distributions() {
  const rawSearch = useSearch({ strict: false })
  const navigate = useNavigate()
  const search = validateDistributionSearch(rawSearch as Record<string, unknown>)
  const [today] = useState(todayLocalDate)
  const query = useQuery(queries.distributions())

  const runs = query.data?.runs ?? NO_RUNS
  const referenceMps = query.data?.references.median_mps ?? null
  const variable = variableById(search.variable)
  const measure = search.measure ?? 'runs'
  const compare = search.compare ?? 'none'
  const comparing = compare !== 'none'
  const variableLabel = variable.label(referenceMps)

  const buckets = useMemo(() => bucketsFor(variable, runs), [variable, runs])

  const { period, from, to, days, treadmill, vs, vs_from: vsFrom, vs_to: vsTo } = search
  const groups = useMemo(
    () =>
      groupsFor(
        { variable: search.variable, period, from, to, days, treadmill, compare, vs, vs_from: vsFrom, vs_to: vsTo },
        runs,
        today,
      ),
    [search.variable, period, from, to, days, treadmill, compare, vs, vsFrom, vsTo, runs, today],
  )

  const drawn = useMemo(
    () => groups.map((group) => ({ group, ...groupSeries(variable, buckets, group.runs, measure, comparing) })),
    [groups, variable, buckets, measure, comparing],
  )
  const chartSeries = useMemo<HistogramSeries[]>(
    () =>
      drawn.map((d) => ({ label: d.group.label, values: d.values, medianAt: d.medianAt, n: d.tally.counted })),
    [drawn],
  )
  const overlay = useMemo(() => asOverlay(chartSeries), [chartSeries])
  const perGroup = useMemo(() => chartSeries.map((s): [HistogramSeries] => [s]), [chartSeries])
  const yMax = useMemo(() => Math.max(0, ...chartSeries.flatMap((s) => s.values)), [chartSeries])
  const formatValue = barFormatter(measure, comparing)

  const selectedBucket = buckets.find((bucket) => bucket.key === search.bucket)
  const selectedKey = selectedBucket?.key ?? null

  function update(change: Partial<DistributionSearch>): void {
    // `to: '.'` is this route wherever it is mounted. The change is applied to the router's
    // search, not this render's: leaving a date field for another control
    // can navigate twice before the view renders again.
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => applySearchChange(validateDistributionSearch(prev), change, today),
      replace: true,
      resetScroll: false,
    })
  }

  function onSelect(key: string): void {
    // Choosing the selected bucket again clears it, which is the one way
    // back to no selection from the chart itself.
    update({ bucket: key === selectedKey ? undefined : key })
  }

  const controls = (
    <CardSurface>
      <div className={styles.controls}>
        <SelectField
          label="Variable"
          value={variable.id}
          onChange={(event) => update({ variable: event.target.value as VariableId })}
        >
          {VARIABLES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label(referenceMps)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Compare"
          value={compare}
          onChange={(event) => update({ compare: event.target.value as Compare })}
        >
          {COMPARE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        <PeriodPicker
          className={styles.period}
          label="Period"
          period={period ?? 'all'}
          bounds={{ from, to }}
          years={yearsIn(runs)}
          onPeriod={(next) => update({ period: next })}
          onBounds={(next) => update({ from: next.from, to: next.to })}
        />
        {compare === 'periods' && (
          <PeriodPicker
            className={styles.period}
            label="Against"
            period={vs ?? 'previous_12_months'}
            bounds={{ from: vsFrom, to: vsTo }}
            years={yearsIn(runs)}
            onPeriod={(next) => update({ vs: next })}
            onBounds={(next) => update({ vs_from: next.from, vs_to: next.to })}
          />
        )}
        <Checkbox
          label="Include treadmill runs"
          checked={treadmill !== 'exclude'}
          disabled={compare === 'surface'}
          onChange={(checked) => update({ treadmill: checked ? 'include' : 'exclude' })}
        />
        <Segmented
          legend="Bars"
          options={MEASURE_OPTIONS}
          value={measure}
          onChange={(next) => update({ measure: next })}
        />
        {/* Disabled while it is what the comparison splits on, with its
            URL value kept, so ending the comparison restores it. */}
        <Segmented
          legend="Days"
          options={DAYS_OPTIONS}
          value={days ?? 'all'}
          onChange={(next) => update({ days: next })}
          disabled={compare === 'days'}
        />
      </div>
    </CardSurface>
  )

  // Before there are runs to draw there is nothing to control either: the
  // title, and the state's own line under it.
  const statePage = (state: ReactNode) => (
    <CardStack>
      <CardStackHead>
        <h1>Distributions</h1>
        {state}
      </CardStackHead>
    </CardStack>
  )

  if (query.isPending) return statePage(<Status>Loading the runs…</Status>)

  if (query.isError) {
    return statePage(
      <Status failed>
        Could not load the runs: {describeApiError(query.error)}
      </Status>,
    )
  }

  if (runs.length === 0) {
    return statePage(<Absent reason="No runs are stored yet, so there is nothing to bucket." />)
  }

  const noValues = drawn.every((d) => d.tally.counted === 0)
  const medianText = (median: number | null) => (median === null ? null : variable.formatValue(median))
  // More than two groups are small multiples, since one chart overlays two
  // at most.
  const asMultiples = compare === 'years' || compare === 'surface'
  // Small multiples carry each group's count on their own head; the caption
  // carries them only when there are no charts to head.
  const groupParts =
    asMultiples && !noValues
      ? []
      : drawn.map((d) => `${groupCaption(compare === 'none' ? null : d.group.label, d.tally, medianText(d.median))}.`)
  const caption = [variableCaption(variable, measure, comparing), ...groupParts].join(' ')
  const barNoun = comparing ? `share of ${measureNoun(measure)}` : measureNoun(measure)

  const chart = (() => {
    if (noValues) {
      const anyRuns = drawn.some((d) => d.group.runs.length > 0)
      return (
        <Absent
          label={variableLabel}
          reason={anyRuns ? 'None of these runs has a value for this variable.' : 'No runs fall in this selection.'}
        />
      )
    }
    if (asMultiples) {
      return (
        <div className={styles.multiples}>
          {drawn.map((d, i) =>
            d.group.runs.length === 0 ? (
              <p key={d.group.key} className={styles.multipleHead}>
                {d.group.label}: no runs
              </p>
            ) : (
              <div key={d.group.key} className={styles.multiple}>
                <p className={styles.multipleHead}>{groupCaption(d.group.label, d.tally, medianText(d.median))}</p>
                <Histogram
                  buckets={buckets}
                  series={perGroup[i] ?? [{ label: d.group.label, values: [], medianAt: null, n: 0 }]}
                  formatValue={formatValue}
                  selectedKey={selectedKey}
                  onSelect={onSelect}
                  label={`${variableLabel}, ${d.group.label}`}
                  compact
                  yMax={yMax}
                />
              </div>
            ),
          )}
        </div>
      )
    }
    if (overlay === null) return null
    return (
      <Histogram
        buckets={buckets}
        series={overlay}
        formatValue={formatValue}
        selectedKey={selectedKey}
        onSelect={onSelect}
        label={`${variableLabel}, ${barNoun} per bucket`}
        wholeNumbers={measure === 'runs' && !comparing}
      />
    )
  })()

  const caveatTarget = variable.caveatTarget
  const showCaveat = !noValues && (compare === 'periods' || compare === 'years') && caveatTarget !== undefined

  return (
    <CardStack>
      <CardStackHead>
        <h1>Distributions</h1>
      </CardStackHead>
      {controls}
      <Card
        title={variableLabel}
        note={caption}
        about={
          compare === 'surface' && (
            <>
              <p>
                A track run is one whose GPS trace covers at least 400 m of a 400 m track that some run has circled. Its
                distance is the watch&apos;s own, which usually reads a little long on a track, so its pace reads a
                little fast.
              </p>
              <p>Road is every other outdoor run, trails included, and so is an outdoor run with no GPS.</p>
            </>
          )
        }
        aboutName="How the surfaces are told apart"
      >
        {chart}
        {showCaveat && (
          <p className={styles.caveat}>
            Part of a shift in {variableLabel.toLowerCase()} between {compare === 'years' ? 'years' : 'periods'} can
            come from pace.{' '}
            <Link to="." search={applySearchChange(search, { variable: caveatTarget }, today)} replace resetScroll={false}>
              {variableById(caveatTarget).label(referenceMps)}
            </Link>{' '}
            holds the pace fixed.
          </p>
        )}
      </Card>
      {selectedBucket !== undefined && !noValues && (
        <div className={styles.lists}>
          {drawn.map((d) => {
            const inBucket = bucketRuns(variable, buckets, selectedBucket.key, d.group.runs)
            return (
              <CardSurface key={d.group.key} className={styles.list}>
                <RowList title={bucketListTitle(variable, selectedBucket, d.group.label)}>
                  {inBucket.length === 0 ? (
                    <Row label="No runs in this bucket" value="" />
                  ) : (
                    inBucket.map((run) => {
                      const { value, meta } = bucketRowParts(variable, run)
                      return (
                        <Row
                          key={run.activity_id}
                          label={formatLocalShort(run.start_time_utc, run.utc_offset_s)}
                          value={value}
                          meta={meta}
                          link={{ to: '/activities/$activityId', params: { activityId: run.activity_id } }}
                        />
                      )
                    })
                  )}
                </RowList>
              </CardSurface>
            )
          })}
        </div>
      )}
    </CardStack>
  )
}

/** The one or two series `Histogram` draws as bars and an outline, or null for none. */
function asOverlay(series: readonly HistogramSeries[]): [HistogramSeries] | [HistogramSeries, HistogramSeries] | null {
  const [first, second] = series
  if (first === undefined) return null
  return second === undefined ? [first] : [first, second]
}

