import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { periodRange, todayLocalDate } from '../api/period'
import { queries } from '../api/queries'
import {
  DEFAULT_TRENDS_PERIOD,
  applyTrendsSearchChange,
  validateTrendsSearch,
  type TrendsSearch,
} from '../api/trendsSearch'
import { CardStack, CardStackHead } from '../components/Card'
import { PeriodPicker } from '../components/PeriodPicker'
import { FitnessTab } from '../components/trends/FitnessTab'
import { LoadTab } from '../components/trends/LoadTab'
import { RacePredictionsCard } from '../components/trends/RacePredictionsCard'
import { ScorecardCard } from '../components/trends/ScorecardCard'
import { TrendsTabs } from '../components/trends/TrendsTabs'
import { fitnessTime } from '../components/trends/fitnessTime'
import { TRENDS_TAB_LABEL, type TrendsTabName } from '../components/trends/trendsTabNames'
import { dayWindow } from '../components/trends/trendsWindow'
import { dateOfCalendarDay, localCalendarDay } from '../format'
import styles from './Trends.module.css'

/**
 * The Trends page: three tabs, one question each, over one period.
 *
 * Fitness, whether the athlete is getting fitter: heart rate and cadence at
 * the same pace first, then VO2max beside the published populations, then
 * aerobic decoupling. Race times, how fast a race would go today, and how
 * past predictions did. Load, how much training and of what kind. The
 * maintainer chose the tabs and the order on 2026-12-23, which replaces the
 * one long page of 2026-09-12 that opened with VO2max.
 *
 * A tab is mounted only while it is on screen, so it asks for its own data
 * then, and no canvas is built in a hidden box with no width.
 *
 * **Every chart draws the period; every headline is the latest stored
 * value.** The period is a viewport: a trailing mean inside it is still the
 * stored mean over the whole history. The training load alone is asked for
 * by period, and its figures are the last loaded day's inside it.
 *
 * What a reader chose on a tab, the efforts drawn as dots and the distance
 * charted, is held here, so it survives a look at another tab.
 */
export function Trends() {
  const rawSearch = useSearch({ strict: false })
  const navigate = useNavigate()
  const search = validateTrendsSearch(rawSearch as Record<string, unknown>)
  const period = search.period ?? DEFAULT_TRENDS_PERIOD
  const tab: TrendsTabName = search.tab ?? 'fitness'
  const allTime = period === 'all'
  const [today] = useState(todayLocalDate)
  const dateRange = useMemo(
    () => periodRange(period, search.from, search.to, today),
    [period, search.from, search.to, today],
  )
  const window = useMemo(() => dayWindow(dateRange), [dateRange])
  // Asked for on every tab: the picker lists the years they hold.
  const trendsQuery = useQuery(queries.trends())
  const fitnessQuery = useQuery(queries.fitness())
  // Every tag present is shown until the reader unticks it. The set is
  // kept as the *hidden* keys so a tag that appears later is shown by
  // default rather than needing to be known here in advance.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [distanceKey, setDistanceKey] = useState<string | null>(null)

  // Over every run, not the period's: the join must not lose an offset.
  const offsets = useMemo(
    () => new Map((trendsQuery.data?.items ?? []).map((point) => [point.activity_id, point.utc_offset_s])),
    [trendsQuery.data],
  )
  // The years the picker offers, from every run either payload dates.
  const years = useMemo(() => {
    const days = [
      ...(trendsQuery.data?.items ?? []).map((point) => localCalendarDay(point.start_time_utc, point.utc_offset_s)),
      ...(fitnessQuery.data?.items ?? []).map((point) => fitnessTime(point, offsets)),
    ]
    return [...new Set(days.map((day) => dateOfCalendarDay(day).getUTCFullYear()))].sort((a, b) => a - b)
  }, [trendsQuery.data, fitnessQuery.data, offsets])

  function updateSearch(change: TrendsSearch): void {
    // `replace`, as `/distributions` does: a period is a view setting, and
    // stepping through five of them should not take five presses of Back.
    // The router's own search, for the reason `/distributions` gives.
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => applyTrendsSearchChange(validateTrendsSearch(prev), change, today),
      hash: true,
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
    })
  }

  function toggle(key: string) {
    setHidden((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <CardStack className={styles.trends}>
      <CardStackHead>
        <div className={styles.head}>
          <h1>
            Trends
            {tab !== 'fitness' && <span className={styles.srOnly}>, {TRENDS_TAB_LABEL[tab]}</span>}
          </h1>
          <PeriodPicker
            label="Period"
            period={period}
            bounds={{ from: search.from, to: search.to }}
            years={years}
            onPeriod={(next) => updateSearch({ period: next })}
            onBounds={(next) => updateSearch({ from: next.from, to: next.to })}
          />
        </div>
      </CardStackHead>
      <TrendsTabs current={tab} />
      {tab === 'fitness' && (
        <FitnessTab
          trends={trendsQuery}
          fitness={fitnessQuery}
          offsets={offsets}
          window={window}
          hidden={hidden}
          onToggle={toggle}
        />
      )}
      {tab === 'race-times' && (
        <>
          <RacePredictionsCard
            window={window}
            allTime={allTime}
            distanceKey={distanceKey}
            onDistance={setDistanceKey}
          />
          <ScorecardCard />
        </>
      )}
      {tab === 'load' && <LoadTab dateRange={dateRange} allTime={allTime} today={today} />}
    </CardStack>
  )
}
