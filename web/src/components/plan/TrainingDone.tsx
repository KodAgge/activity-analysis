import type { ReactNode } from 'react'
import type { PlanMeasure, PlanSearch } from '../../api/planSearch'
import type { ChartStatus } from '../../charts/chartStatus'
import { LOAD_ASSUMPTION, PlanAccumulated } from '../../charts/PlanAccumulated'
import { PlanIntensity } from '../../charts/PlanIntensity'
import type { PlanIntensityProps } from '../../charts/PlanIntensity'
import { PlanLoad } from '../../charts/PlanLoad'
import type { PlanLoadProps } from '../../charts/PlanLoad'
import { PlanVolume } from '../../charts/PlanVolume'
import type { PlanVolumeProps } from '../../charts/PlanVolume'
import { PlanZoneMix } from '../../charts/PlanZoneMix'
import type { PlanZoneMixProps } from '../../charts/PlanZoneMix'
import { Card } from '../Card'
import { Segmented } from '../Segmented'
import type { Accumulated } from './planProgressMath'
import type { PlanMoment } from './planLoadMath'
import styles from './TrainingDone.module.css'

type Measure = 'distance' | PlanMeasure
type View = 'week' | 'added'

const MEASURES = [
  { value: 'distance', label: 'Distance' },
  { value: 'load', label: 'Load' },
  { value: 'zones', label: 'Zones' },
  { value: 'kind', label: 'Kind' },
] as const satisfies readonly { value: Measure; label: string }[]

const VIEWS = [
  { value: 'week', label: 'Per week' },
  { value: 'added', label: 'Added up' },
] as const satisfies readonly { value: View; label: string }[]

/** What the card's switches keep in the URL (`api/planSearch.ts`): absent is distance, and absent is per week. */
export type TrainingDoneChoice = Pick<PlanSearch, 'training' | 'view'>

export interface TrainingDoneProps {
  /** The question the card answers, its title. */
  question: string
  choice: TrainingDoneChoice
  onChoose: (choice: TrainingDoneChoice) => void
  /** Where today falls in the plan. */
  moment: PlanMoment
  todayDay: number
  /** `planMath.weeklyDistance`, `planLoadMath.weeklyLoad` and `weeklyZoneMix`, and `planShapeMath.weeklyMix`. */
  distanceWeeks: PlanVolumeProps['weeks']
  loadWeeks: PlanLoadProps['weeks']
  zoneWeeks: PlanZoneMixProps['weeks']
  kindWeeks: PlanIntensityProps['weeks']
  /** `planProgressMath.accumulatedDistance` and `accumulatedLoad`. */
  distance: Accumulated
  load: Accumulated
  /** Why weeks lack planned load, `planLoadMath.plannedLoadNote`. */
  plannedLoadNote: string | null
  /** Why what was run is not drawn, for the distances, the TRIMP and the zone minutes. */
  distanceNote: ChartStatus | null
  loadNote: ChartStatus | null
  zonesNote: ChartStatus | null
}

/**
 * The work done against the plan, one card for what were five: a switch
 * picks what is measured, distance, load, heart-rate zones or the kind of
 * running, and for the two that add up a second one picks each week on its
 * own or the plan added up day by day.
 *
 * Both switches keep their choice in the page's URL, as the app's others
 * do. **Every view is rendered and CSS hides the ones not chosen**, so on
 * paper they all print, one under the next under names of their own.
 */
export function TrainingDone(props: TrainingDoneProps) {
  const { question, choice, onChoose, moment, todayDay, distanceNote, loadNote, zonesNote } = props
  const measure: Measure = choice.training ?? 'distance'
  const addsUp = measure === 'distance' || measure === 'load'
  const view: View = addsUp ? (choice.view ?? 'week') : 'week'
  const views: { measure: Measure; view: View; title: string; chart: ReactNode }[] = [
    {
      measure: 'distance',
      view: 'week',
      title: 'Distance per week',
      chart: <PlanVolume weeks={props.distanceWeeks} runsNote={distanceNote} moment={moment} />,
    },
    {
      measure: 'distance',
      view: 'added',
      title: 'Distance added up',
      chart: <PlanAccumulated unit="distance" series={props.distance} todayDay={todayDay} runsNote={distanceNote} />,
    },
    {
      measure: 'load',
      view: 'week',
      title: 'Load per week',
      chart: <PlanLoad weeks={props.loadWeeks} plannedNote={props.plannedLoadNote} runsNote={loadNote} moment={moment} />,
    },
    {
      measure: 'load',
      view: 'added',
      title: 'Load added up',
      chart: <PlanAccumulated unit="load" series={props.load} todayDay={todayDay} runsNote={loadNote} />,
    },
    {
      measure: 'zones',
      view: 'week',
      title: 'Heart-rate zones per week',
      chart: <PlanZoneMix weeks={props.zoneWeeks} runsNote={zonesNote} moment={moment} />,
    },
    {
      measure: 'kind',
      view: 'week',
      title: 'Kind of running per week',
      chart: <PlanIntensity weeks={props.kindWeeks} moment={moment} />,
    },
  ]
  return (
    <Card
      title={question}
      note="Training done"
      about={
        <>
          <p>
            Load is TRIMP. Planned TRIMP is the plan's minutes in each zone times your recent TRIMP per minute in that zone.
            Where the watch read heart rate too low at a run's start, its TRIMP there is estimated.
          </p>
          <p>
            The plan plans running, so only your runs count against it, in load, distance and zones. Other cardio is
            drawn on its own and is in none of the figures: tennis and the other racket sports, cycling, rowing, swimming,
            cross-country skiing, HIIT, the cardio machines and Garmin's Cardio mode. The gym, walks, hikes, golf, alpine
            skiing and climbing add no load, and neither does any sport not named here.
          </p>
          <p>{LOAD_ASSUMPTION}</p>
          <p>
            By kind, quality is the work of the quality sessions, and race or trial the work of the trials and the race; the
            rest of those sessions is easy running.
          </p>
        </>
      }
    >
      <div className={styles.switches}>
        <Segmented
          legend="Measure"
          legendHidden
          options={MEASURES}
          value={measure}
          onChange={(next) =>
            onChoose({
              ...(next === 'distance' ? {} : { training: next }),
              // Kept between distance and load; the other two have no such view.
              ...(view === 'added' && (next === 'distance' || next === 'load') ? { view } : {}),
            })
          }
        />
        {addsUp && (
          <Segmented
            legend="Show"
            legendHidden
            options={VIEWS}
            value={view}
            onChange={(next) =>
              onChoose({
                ...(measure === 'distance' ? {} : { training: measure }),
                ...(next === 'added' ? { view: next } : {}),
              })
            }
          />
        )}
      </div>
      <div className={styles.views}>
        {views.map((v) => (
          <div
            key={v.title}
            className={styles.view}
            data-view={`${v.measure}-${v.view}`}
            data-chosen={v.measure === measure && v.view === view}
          >
            <h4 className={styles.name}>{v.title}</h4>
            {v.chart}
          </div>
        ))}
      </div>
    </Card>
  )
}
