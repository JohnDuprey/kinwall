// The fragment never goes to the server serving the public landing document.
export const STAY_LINK_PATH = '/stay-link';
export const STAY_LINK_HASH = '#/stay-link';
export const OPEN_STAY_HASH = '#/open-stay';
export const STAY_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function stayLinkUrl(origin: string, code: string, group?: string) {
  return origin + STAY_LINK_PATH + STAY_LINK_HASH + '?' + new URLSearchParams({ code, ...(group && { group }) });
}

export function readStayLink(link: string) {
  try {
    const url = new URL(link);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname !== STAY_LINK_PATH || url.search || !url.hash.startsWith(STAY_LINK_HASH + '?')) return null;
    const q = new URLSearchParams(url.hash.slice(STAY_LINK_HASH.length + 1));
    const code = q.get('code'), group = q.get('group');
    if (!code || !STAY_ID.test(code) || (group !== null && !STAY_ID.test(group)) || [...q].length !== (group ? 2 : 1) || q.getAll('code').length !== 1) return null;
    return { origin: url.origin, code, group };
  } catch { return null; }
}
