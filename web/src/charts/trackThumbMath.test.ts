import { describe, expect, it } from 'vitest'
import { MIN_FRAME_M, THUMB_PAD_FRACTION, thumbFrame, thumbPath } from './trackThumbMath'

/** A track as the API serves it, from `[lat, lon]` pairs. */
function track(points: [number, number][]) {
  return { lat_deg: points.map((p) => p[0]), lon_deg: points.map((p) => p[1]) }
}

const SIZE = 60

/** Metres per degree of latitude, near enough for a test's own arithmetic. */
const M_PER_DEG_LAT = 111_195

describe('thumbFrame', () => {
  it('fits the track inside the padding on the axis that binds and centres it', () => {
    // About 2 km east-west and 1 km north-south.
    const t = track([
      [57.78, 14.14],
      [57.789, 14.17],
      [57.78, 14.17],
    ])
    const frame = thumbFrame(t, SIZE, SIZE)
    expect(frame).not.toBeNull()
    if (frame === null) return
    const xs = t.lat_deg.map((lat, i) => frame.project(lat, t.lon_deg[i] ?? 0)[0])
    const ys = t.lat_deg.map((lat, i) => frame.project(lat, t.lon_deg[i] ?? 0)[1])
    const pad = SIZE * THUMB_PAD_FRACTION
    // Wider than tall, so the width binds: the track runs pad to pad.
    expect(Math.min(...xs)).toBeCloseTo(pad, 6)
    expect(Math.max(...xs)).toBeCloseTo(SIZE - pad, 6)
    // And the height is centred inside whatever room that leaves.
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(SIZE / 2, 6)
    expect(Math.min(...ys)).toBeGreaterThan(pad)
  })

  it('draws north up, as the map under it does', () => {
    const frame = thumbFrame(
      track([
        [57.78, 14.16],
        [57.79, 14.16],
      ]),
      SIZE,
      SIZE,
    )
    if (frame === null) throw new Error('no frame')
    expect(frame.project(57.79, 14.16)[1]).toBeLessThan(frame.project(57.78, 14.16)[1])
  })

  it('agrees with MapLibre: the centre projects to the middle and the zoom is 512 px per world at zoom 0', () => {
    const t = track([
      [0, 0],
      [0, 1],
    ])
    const frame = thumbFrame(t, SIZE, SIZE)
    if (frame === null) throw new Error('no frame')
    expect(frame.centerLon).toBeCloseTo(0.5, 9)
    expect(frame.centerLat).toBeCloseTo(0, 9)
    // One degree of longitude is 1/360 of the world, fitted into the padded width.
    const expectedScale = (SIZE * (1 - 2 * THUMB_PAD_FRACTION)) / (1 / 360)
    expect(2 ** frame.zoom * 512).toBeCloseTo(expectedScale, 6)
    expect(frame.project(0, 0.5)).toEqual([SIZE / 2, SIZE / 2])
  })

  it('frames at least MIN_FRAME_M of ground around a very short track', () => {
    // A 20 m shuffle: fitted to the square it would sit near zoom 18.
    const t = track([
      [57.78, 14.16],
      [57.78 + 20 / M_PER_DEG_LAT, 14.16],
    ])
    const frame = thumbFrame(t, SIZE, SIZE)
    if (frame === null) throw new Error('no frame')
    const [, y0] = frame.project(57.78, 14.16)
    const [, y1] = frame.project(57.78 + MIN_FRAME_M / M_PER_DEG_LAT, 14.16)
    // MIN_FRAME_M spans the padded square, give or take the sphere.
    expect(Math.abs(y1 - y0)).toBeCloseTo(SIZE * (1 - 2 * THUMB_PAD_FRACTION), 0)
    expect(frame.zoom).toBeLessThan(15)
  })

  it('frames an out-and-back along a meridian, whose box has no width, at a finite zoom', () => {
    const t = track([
      [57.78, 14.16],
      [57.8, 14.16],
      [57.78, 14.16],
    ])
    const frame = thumbFrame(t, SIZE, SIZE)
    if (frame === null) throw new Error('no frame')
    expect(Number.isFinite(frame.zoom)).toBe(true)
    const [x0, y0] = frame.project(57.78, 14.16)
    const [x1, y1] = frame.project(57.8, 14.16)
    expect(x0).toBeCloseTo(SIZE / 2, 6)
    expect(x1).toBeCloseTo(SIZE / 2, 6)
    expect(y0 - y1).toBeCloseTo(SIZE * (1 - 2 * THUMB_PAD_FRACTION), 6)
  })

  it('has no frame for a track with no position, or for a box with no size', () => {
    expect(thumbFrame({ lat_deg: [], lon_deg: [] }, SIZE, SIZE)).toBeNull()
    expect(thumbFrame(track([[57.78, 14.16]]), 0, SIZE)).toBeNull()
  })
})

describe('thumbPath', () => {
  it('moves to the first point and draws a line through the rest, in frame pixels', () => {
    const t = track([
      [0, 0],
      [0, 1],
    ])
    const frame = thumbFrame(t, SIZE, SIZE)
    if (frame === null) throw new Error('no frame')
    const pad = SIZE * THUMB_PAD_FRACTION
    expect(thumbPath(t, frame)).toBe(`M${pad.toFixed(1)} 30.0L${(SIZE - pad).toFixed(1)} 30.0`)
  })
})
