import { layers, namedFlavor } from '@protomaps/basemaps'
import type { StyleSpecification } from 'maplibre-gl'
import type { Theme } from '../theme/theme'

/** What the reader picks on a map: the coloured one, `light` in storage since before there were two themes, or grey. */
export type MapFlavour = 'light' | 'grayscale'

/** The Protomaps flavour drawn for it, which the theme has a say in. */
export type BasemapFlavour = 'light' | 'grayscale' | 'dark' | 'black'

const FLAVOURS: Readonly<Record<Theme, Record<MapFlavour, BasemapFlavour>>> = {
  light: { light: 'light', grayscale: 'grayscale' },
  dark: { light: 'dark', grayscale: 'black' },
}

export function basemapFlavour(choice: MapFlavour, theme: Theme): BasemapFlavour {
  return FLAVOURS[theme][choice]
}

/** The two choices as the map's switch names them: the coloured map is named after what it looks like. */
export function flavourOptions(theme: Theme): { value: MapFlavour; label: string }[] {
  return [
    { value: 'light', label: theme === 'dark' ? 'Dark' : 'Light' },
    { value: 'grayscale', label: 'Grey' },
  ]
}

/**
 * The sprite sheet a flavour's icons are drawn from. A store whose assets
 * `tiles` fetched before the dark theme has none for the dark flavours, and
 * a style naming a missing sheet fails as a whole, so those draw the light
 * sheet's icons until `tiles` is run again.
 */
function spriteUrl(flavour: BasemapFlavour, sprites: readonly string[], origin: string): string {
  const sheet = (flavour === 'dark' || flavour === 'black') && !sprites.includes(flavour) ? 'light' : flavour
  return `${origin}/api/basemap/assets/sprites/v4/${sheet}`
}

/**
 * The MapLibre style for one area in one flavour.
 *
 * Every URL is on the app's own origin: the archive through the `pmtiles`
 * protocol, which reads it by byte range from the API, and the glyphs and
 * sprite from the assets the `tiles` command fetched. MapLibre needs them
 * absolute, so `origin` is `window.location.origin` at the call site.
 * Labels are English, falling back to the local name where OpenStreetMap
 * has no English one.
 */
export function buildStyle(
  areaId: string,
  flavour: BasemapFlavour,
  origin: string,
  attribution: string,
  sprites: readonly string[],
): StyleSpecification {
  return {
    version: 8,
    glyphs: `${origin}/api/basemap/assets/fonts/{fontstack}/{range}.pbf`,
    sprite: spriteUrl(flavour, sprites, origin),
    sources: {
      protomaps: {
        type: 'vector',
        url: `pmtiles://${origin}/api/basemap/areas/${areaId}.pmtiles`,
        attribution,
      },
    },
    layers: layers('protomaps', namedFlavor(flavour), { lang: 'en' }),
  }
}

/**
 * The flavour's colours where the ground is tinted. Protomaps' dark
 * flavours name districts and streets in a grey meant for black ground,
 * which the territory's tint leaves at 1.2:1; these stand on both.
 */
function coloursOnTint(flavour: BasemapFlavour): ReturnType<typeof namedFlavor> {
  const colours = namedFlavor(flavour)
  if (flavour !== 'dark' && flavour !== 'black') return colours
  const name = '#b3b3b3'
  return { ...colours, city_label: name, subplace_label: name, roads_label_major: name, roads_label_minor: name }
}

/**
 * One MapLibre style over several areas at once, for a map that is not
 * fitted to one route: the territory map frames a region, and a region's
 * box can span two fetched areas (the real store's largest does, its east
 * and west halves) or none at all on a store that has never run `tiles`.
 *
 * Each area is its own `pmtiles` source, and Protomaps' layer list is
 * repeated per source, interleaved layer by layer - every area's `earth`,
 * then every area's `landcover`, and so on up to the labels - so one
 * area's fills never paint over another's roads or names where their low
 * zoom tiles overlap. Each repeat's id is suffixed with its area; the
 * background is drawn once. A label both archives carry collides with
 * itself and MapLibre places it once.
 *
 * `background`, `--panel`'s colour at the call site, is the style's
 * background either way: past the fetched areas, and on its own when there
 * are none, where the territory still draws, on plain ground rather than
 * on nothing.
 */
export function buildAreasStyle(
  areaIds: readonly string[],
  flavour: BasemapFlavour,
  origin: string,
  attribution: string,
  background: string,
  sprites: readonly string[],
): StyleSpecification {
  const glyphs = `${origin}/api/basemap/assets/fonts/{fontstack}/{range}.pbf`
  if (areaIds.length === 0) {
    return {
      version: 8,
      glyphs,
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': background } }],
    }
  }
  const sources: StyleSpecification['sources'] = {}
  const colours = coloursOnTint(flavour)
  const perArea = areaIds.map((id) => {
    const sourceId = `protomaps-${id}`
    sources[sourceId] = {
      type: 'vector',
      url: `pmtiles://${origin}/api/basemap/areas/${id}.pmtiles`,
      attribution,
    }
    return layers(sourceId, colours, { lang: 'en' })
  })
  const first = perArea[0] ?? []
  const interleaved: StyleSpecification['layers'] = []
  first.forEach((layer, index) => {
    if (layer.type === 'background') {
      // Protomaps' own background is a mid grey, which is what shows
      // wherever the map is panned past every fetched area; `--panel`
      // there reads as plain ground rather than as a block of missing map.
      interleaved.push({ ...layer, paint: { ...layer.paint, 'background-color': background } })
      return
    }
    areaIds.forEach((id, k) => {
      const own = perArea[k]?.[index]
      if (own !== undefined) interleaved.push({ ...own, id: `${own.id}--${id}` })
    })
  })
  return {
    version: 8,
    glyphs,
    sprite: spriteUrl(flavour, sprites, origin),
    sources,
    layers: interleaved,
  }
}

/**
 * The style an activity row's thumbnail is rendered in: `buildStyle`'s, with
 * every symbol layer dropped, and with them the glyphs and the sprite.
 *
 * At 60 px a label is either unreadable or covers the route, and a row is
 * told apart by the shape of the run and the streets and water around it.
 * Dropping the symbols also drops the font and sprite requests, so a
 * thumbnail needs nothing from the server but the archive's tiles.
 */
export function buildThumbnailStyle(
  areaId: string,
  flavour: BasemapFlavour,
  origin: string,
  attribution: string,
): StyleSpecification {
  const full = buildStyle(areaId, flavour, origin, attribution, [])
  return {
    version: full.version,
    sources: full.sources,
    layers: full.layers.filter((layer) => layer.type !== 'symbol'),
  }
}
