export interface Credit {
  href: string
  text: string
}

/**
 * The links in the attribution HTML `GET /api/basemap` serves, as data.
 *
 * Parsed rather than injected: the string is the server's own constant, but
 * reading out its anchors and drawing them as ordinary links keeps markup
 * from the network out of the page, and keeps the two credits styled like
 * every other link here. Anything in it that is not a link is dropped.
 */
export function attributionCredits(html: string): Credit[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return Array.from(doc.querySelectorAll('a[href]')).flatMap((anchor) => {
    const href = anchor.getAttribute('href') ?? ''
    const text = anchor.textContent.trim()
    return /^https:\/\//.test(href) && text !== '' ? [{ href, text }] : []
  })
}
