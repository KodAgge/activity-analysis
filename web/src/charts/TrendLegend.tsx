import styles from './TrendChart.module.css'
import { BAND_TINT_ALPHA, LINE_WIDTH_PX, envelopePairs, seriesColorVar } from './trendSeriesStyle'
import type { TrendSeries } from './trendChartMath'

export interface TrendLegendProps {
  series: readonly TrendSeries[]
  /** The chart's name; the key is `<ariaLabel> legend`. */
  ariaLabel: string
  /** `TrendChart`'s `referenceLine`, when it is drawn, keyed last. */
  referenceLine?: { value: number; label: string }
}

/**
 * The key of a trend chart, or one key for two charts of the same series,
 * such as heart rate and cadence at the same paces. HTML outside the chart's
 * box, for the reason `UPlot.tsx` gives; every swatch is drawn from the
 * constants the canvas strokes with.
 */
export function TrendLegend({ series, ariaLabel, referenceLine }: TrendLegendProps) {
  const envelopes = envelopePairs(series)
  return (
    <ul className={styles.legend} aria-label={`${ariaLabel} legend`}>
      {series.map((s, i) => {
        const colour = `var(${seriesColorVar(s, i)})`
        const pair = s.edge === true ? envelopes.find((e) => e.hi === i + 1 || e.lo === i + 1) : undefined
        const band = pair?.band
        if (pair !== undefined && band !== undefined) {
          // A named band is keyed once, where its first edge stands.
          if (pair.lo !== i + 1) return null
          return (
            <li key={band.label} className={styles.legendItem}>
              <span
                aria-hidden="true"
                className={styles.swatchBand}
                style={
                  band.colorVar === undefined
                    ? undefined
                    : { background: `var(${band.colorVar})`, opacity: BAND_TINT_ALPHA }
                }
              />
              {band.label}
            </li>
          )
        }
        return (
          <li key={s.label} className={styles.legendItem}>
            {s.scatter === true ? (
              <span aria-hidden="true" className={styles.swatchScatter} style={{ background: colour }} />
            ) : s.edge === true ? (
              /* A boundary of the band, so its swatch is the band rather
                 than a line: this series is not stroked at all. */
              <span aria-hidden="true" className={styles.swatchBand} />
            ) : (
              <span
                aria-hidden="true"
                className={styles.swatch}
                style={{ borderTopColor: colour, borderTopWidth: `${String(LINE_WIDTH_PX)}px` }}
              />
            )}
            {s.keyLabel ?? s.label}
          </li>
        )
      })}
      {referenceLine !== undefined && (
        // The swatch is the dim ink and dashed, so it reads as the line it
        // stands for rather than as another series.
        <li key={referenceLine.label} className={styles.legendItem}>
          <span aria-hidden="true" className={styles.swatchReference} />
          {referenceLine.label}
        </li>
      )}
    </ul>
  )
}
