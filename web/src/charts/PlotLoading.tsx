import type { ChartStatus } from './chartStatus'
import styles from './PlotLoading.module.css'

/**
 * What a chart is still waiting for, over the left of its plot. It takes
 * no height, so nothing under the chart moves when the answer arrives and
 * it goes. The plot's own box must be its containing block.
 */
export function PlotLoading({ statuses }: { statuses: readonly (ChartStatus | null)[] }) {
  const texts = statuses.flatMap((s) => (s?.loading === true ? [s.text] : []))
  if (texts.length === 0) return null
  return (
    <p className={styles.loading} role="status">
      {texts.join(' ')}
    </p>
  )
}
