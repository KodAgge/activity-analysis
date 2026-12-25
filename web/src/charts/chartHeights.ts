/**
 * The four heights a chart is drawn at, in CSS pixels: the `--chart-*`
 * tokens in `theme/tokens.css` at the 16px root, which a chart that sizes
 * its own canvas or `viewBox` needs as numbers. `tests/chartDetails.spec.ts`
 * holds the two to each other.
 */
export const CHART_HEIGHT_PX = {
  /** A compact chart under another. */
  small: 112,
  /** A weekly or distribution chart. */
  normal: 176,
  /** A trend over years, or a chart of two panels. */
  tall: 224,
  /** The chart a screen is opened for, or one with a second band. */
  hero: 320,
} as const
