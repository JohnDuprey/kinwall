// Recipe links (/r/{name or code}) inside the app. #/r/{code} opens that recipe for the family, and a
// tap on one of this server's /r/ links in the app goes there too, instead of the public page.

/** The routes this web app has beyond its tabs, space-separated. The Kinwall phone app reads
 * <html data-routes> before handing off an invite or opening #/r/ on an older web app. */
export const ROUTES = 'r village-invite stay-link'

/** What follows #/r/ (decoded), or null. */
export function shareCodeOfHash(hash: string): string | null {
  const m = /^#\/r\/([^/?#]+)/.exec(hash)
  if (!m) return null
  try { return decodeURIComponent(m[1]) } catch { return null }
}

/** The in-app address for a link to one of this server's recipe pages, or null for anything else. */
export function inAppShareHash(href: string, origin: string): string | null {
  let u: URL
  try { u = new URL(href, origin) } catch { return null }
  if (u.origin !== origin) return null
  const m = /^\/r\/([^/]+)\/?$/.exec(u.pathname)
  return m ? `#/r/${m[1]}` : null
}
