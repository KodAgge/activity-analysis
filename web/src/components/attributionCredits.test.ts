import { describe, expect, it } from 'vitest'
import { attributionCredits } from './attributionCredits'

describe('attributionCredits', () => {
  it('reads the links out of the attribution the API serves', () => {
    const html =
      '<a href="https://protomaps.com" target="_blank">Protomaps</a> ' +
      '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap</a>'
    expect(attributionCredits(html)).toEqual([
      { href: 'https://protomaps.com', text: 'Protomaps' },
      { href: 'https://www.openstreetmap.org/copyright', text: '\u00a9 OpenStreetMap' },
    ])
  })

  it('drops anything that is not a plain https link', () => {
    expect(attributionCredits('<a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>text')).toEqual([])
  })
})
