// Public recipe and Village pages use the same phone-first handoff to the Kinwall app.
export const APP_PAGE_PREFIX = 'kinwall://open?link=';
export const APP_LINK_MEDIA = ['(max-width:700px)', '(max-height:500px)']
  .map(size => ['(pointer:coarse)', size].join(' and ')).join(',');
export const APP_LINK_WAIT_MS = 1600;
export const appPageUrl = (page: string) => APP_PAGE_PREFIX + encodeURIComponent(page);
