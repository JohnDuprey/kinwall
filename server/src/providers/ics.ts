// Read-only ICS URL subscription provider (Google "secret address", Outlook "published
// calendar", iCloud public calendar, or any plain .ics URL).
import ICAL from 'ical.js';
import { isValidRrule, rruleOccurs, zonedTimeToUtc } from '../recurrence.ts';
import { FEED_TIMEOUT_MS, MAX_FEED_BYTES, feedFetch, readCapped, type FeedEnv } from '../outbound.ts';
import { stored } from '../i18n.ts';
import { notesText } from './notes.ts';
import type { NormalizedEvent, Provider, ProviderCtx } from './types.ts';

// Floating times (no TZID, no Z) must be interpreted in the household timezone, not UTC (and
// not the host machine's timezone - ICAL.Time#toJSDate() resolves a floating time against
// whatever Intl/system timezone the process happens to be running in, which is neither of
// those, so we read the wall-clock components straight off the ICAL.Time instead).
function isFloating(t: ICAL.Time): boolean {
  return t.zone === ICAL.Timezone.localTimezone;
}

// `as`: the property the time came from, when it isn't `t` itself (a repeat's occurrence carries no
// TZID of its own, the series' DTSTART/DTEND does).
function resolveDate(t: ICAL.Time, tz: string, as: ICAL.Time = t): Date {
  // A date (all-day) is UTC midnight of that date, which isoDate reads back unchanged. toJSDate()
  // would give the process's local midnight, a day early once the host's TZ is east of UTC.
  if (t.isDate) return new Date(Date.UTC(t.year, t.month - 1, t.day));
  if (!isFloating(t)) return t.toJSDate();
  return zonedTimeToUtc({ y: t.year, mo: t.month - 1, d: t.day, h: t.hour, mi: t.minute, s: t.second }, namedZone(as) ?? tz);
}

// A TZID with no VTIMEZONE in the feed leaves the time floating in ical.js, though the feed named
// its zone: use that zone when it's one Intl knows (an IANA name), else the household's. ical.js
// keeps such a TZID on the time's untyped `timezone` field.
function namedZone(t: ICAL.Time): string | null {
  const tzid = (t as ICAL.Time & { timezone?: unknown }).timezone;
  if (typeof tzid !== 'string' || !tzid) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tzid }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

// Cheap pre-filter run on the raw ICS text before ical.js ever parses it, so a large feed
// doesn't cost a full parse + recurrence expansion for events far outside the sync window.
// Drops: non-recurring VEVENTs whose DTSTART is clearly before `from` - 1 day, and recurring
// VEVENTs whose RRULE UNTIL is before `from`. Never drops a RECURRENCE-ID override (it has no
// RRULE of its own but must survive alongside its kept master), any VTIMEZONE, or the header.
// ponytail: text-scan heuristic (UTC/local date digits only, ignores TZID offset on DTSTART) -
// upgrade to a value-aware scan if a feed's TZID makes the day-level slop matter.
export function prefilterIcs(icsText: string, from: Date): string {
  const chunks = icsText.split('BEGIN:VEVENT');
  if (chunks.length <= 1) return icsText;
  const header = chunks[0];
  const cutoffMs = from.getTime() - 24 * 60 * 60 * 1000;
  const kept: string[] = [];

  for (let i = 1; i < chunks.length; i++) {
    // Each chunk is everything between this 'BEGIN:VEVENT' and the next one (or EOF for the
    // last) - keeping the whole chunk (not just up to 'END:VEVENT') preserves exact formatting
    // when reassembled, since chunks are contiguous slices of the original text.
    const chunk = chunks[i];
    const endIdx = chunk.indexOf('END:VEVENT');
    const scanRegion = endIdx === -1 ? chunk : chunk.slice(0, endIdx + 'END:VEVENT'.length);
    // A dropped event still leaves what follows its END:VEVENT: END:VCALENDAR when it's the last
    // one (without it the whole feed failed to parse and every event vanished), or a VTIMEZONE.
    const rest = chunk.slice(scanRegion.length);

    if (/[\r\n]RECURRENCE-ID[:;]/i.test(`\n${scanRegion}`)) {
      kept.push('BEGIN:VEVENT' + chunk);
      continue;
    }
    const rruleMatch = scanRegion.match(/[\r\n]RRULE[:;]([^\r\n]*)/i);
    if (!rruleMatch) {
      const dtstartMatch = scanRegion.match(/[\r\n]DTSTART[^:\r\n]*:(\d{8})/i);
      if (dtstartMatch) {
        const d = dtstartMatch[1];
        const dtstartMs = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)));
        if (dtstartMs < cutoffMs) {
          kept.push(rest); // clearly old, no recurrence to bring it forward
          continue;
        }
      }
      kept.push('BEGIN:VEVENT' + chunk);
      continue;
    }
    const untilMatch = rruleMatch[1].match(/UNTIL=(\d{8})/i);
    if (untilMatch) {
      const u = untilMatch[1];
      const untilMs = Date.UTC(Number(u.slice(0, 4)), Number(u.slice(4, 6)) - 1, Number(u.slice(6, 8)));
      if (untilMs < from.getTime()) {
        kept.push(rest); // series ended before the window opens
        continue;
      }
    }
    kept.push('BEGIN:VEVENT' + chunk);
  }
  return header + kept.join('');
}

async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Some ICS generators (observed: a Thrillshare/icalendar-ruby feed) regenerate UID and DTSTAMP
// on every single fetch for the same underlying events, which would otherwise make every sync
// look like a brand new set of events. Since ICS calendars are read-only (externalId is never
// sent back to the source - contrast CalDAV, which needs the real UID for writes), replace it
// with a hash of the fields that actually describe the instance, so it's stable across fetches.
// Exact duplicates (rare, but possible) get '#1', '#2', ... appended to stay unique.
async function withStableExternalIds(events: NormalizedEvent[]): Promise<NormalizedEvent[]> {
  const seen = new Map<string, number>();
  const out: NormalizedEvent[] = [];
  for (const ev of events) {
    const base = await sha256Hex(`${ev.title}|${ev.start}|${ev.end}|${ev.allDay}`);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ ...ev, externalId: n === 0 ? base : `${base}#${n}` });
  }
  return out;
}

// Shared by provider.listEvents (full sync) and sync.ts's chunked tick (conditional sync), so
// the prefilter + expand + stable-id pipeline only lives in one place.
export async function parseIcsEvents(icsText: string, from: Date, to: Date, tz = 'UTC'): Promise<NormalizedEvent[]> {
  const raw = await expandICS(prefilterIcs(icsText, from), from, to, tz, { seriesIdMode: 'content' });
  return withStableExternalIds(raw);
}

// Content fingerprint used by sync.ts to skip a parse + DB replace when a feed's *content*
// hasn't changed even though ETag/If-Modified-Since didn't help (observed: a feed that ignores
// If-None-Match and hands back a fresh weak ETag on every request). Strips DTSTAMP/UID lines
// first since those are exactly the fields such a feed rewrites on every fetch.
export async function icsFingerprint(icsText: string): Promise<string> {
  const stripped = icsText.replace(/^(?:DTSTAMP|UID)[:;][^\r\n]*\r?\n/gim, '');
  return sha256Hex(stripped);
}

// About 55 years of a daily repeat (each costs microseconds), so a long-running series still
// reaches today while a hostile feed can't spin forever.
const MAX_SKIPPED_OCCURRENCES = 20000;

// Shared by caldav.ts so recurrence expansion isn't duplicated: CalDAV objects are plain
// iCalendar text (one VEVENT series per object, but a full VCALENDAR can also contain many).
//
// seriesId (only set for occurrences of a recurring VEVENT): default mode 'uid' uses the VEVENT's
// own UID, which is what CalDAV needs (it's the real, stable object identity used for writes too).
// ICS subscriptions can't rely on UID staying stable across fetches (some feeds regenerate it -
// see withStableExternalIds above), so parseIcsEvents passes mode 'content' instead, which derives
// a hash from fields that actually describe the series (SUMMARY + RRULE text) - ponytail: renaming
// the series or changing its recurrence rule loses the series tag; a real ceiling of "unknowable
// per fetch", not a bug.
export async function expandICS(
  icsText: string,
  from: Date,
  to: Date,
  tz = 'UTC',
  opts?: { seriesIdMode?: 'uid' | 'content'; keepCancelled?: boolean },
): Promise<NormalizedEvent[]> {
  const seriesIdMode = opts?.seriesIdMode ?? 'uid';
  // Outings' community calendars (outing-feeds.ts) keep STATUS:CANCELLED ones, marked, to mark a kept outing "Canceled".
  const keep = opts?.keepCancelled ?? false;
  let root: ICAL.Component;
  try {
    root = new ICAL.Component(ICAL.parse(icsText));
  } catch {
    // One event ical.js can't read (a repeat on day 400 of the year) fails the whole parse: leave
    // just that one out. Still unreadable -> no events rather than a hard failure.
    try {
      root = new ICAL.Component(ICAL.parse(readableEventsOnly(icsText)));
    } catch {
      return [];
    }
  }

  // Register any VTIMEZONE definitions so ICAL.Time resolves TZID offsets (incl. DST).
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    try {
      const timezone = new ICAL.Timezone(tz);
      if (timezone.tzid) ICAL.TimezoneService.register(timezone);
    } catch {
      // ignore malformed VTIMEZONE
    }
  }

  const veventComps = root.getAllSubcomponents('vevent');
  const byUid = new Map<string, { master?: ICAL.Component; overrides: ICAL.Component[] }>();
  for (const comp of veventComps) {
    const uid = comp.getFirstPropertyValue('uid') as string | null;
    if (!uid) continue;
    const entry = byUid.get(uid) ?? { overrides: [] };
    if (comp.getFirstProperty('recurrence-id')) entry.overrides.push(comp);
    else entry.master = comp;
    byUid.set(uid, entry);
  }

  const results: NormalizedEvent[] = [];

  for (const [uid, { master, overrides }] of byUid) {
    if (!master) {
      // Orphan overrides with no master (feed only sent the exception) - treat each as a
      // standalone one-off instance.
      for (const comp of overrides) pushSingle(uid, new ICAL.Event(comp), results, from, to, tz, keep);
      continue;
    }

    const event = new ICAL.Event(master, { exceptions: overrides.map((c) => new ICAL.Event(c)) });

    if (!event.isRecurring()) {
      pushSingle(uid, event, results, from, to, tz, keep);
      continue;
    }

    const seriesId =
      seriesIdMode === 'uid'
        ? uid
        : 'ics:' +
          (await sha256Hex(
            `${(master.getFirstPropertyValue('summary') as string | null) || ''}\n${master.getFirstProperty('rrule')?.toICALString() ?? ''}`,
          ));

    let iterator: ICAL.RecurExpansion;
    try {
      if (!repeatsFinish(master, event.startDate)) continue;
      iterator = event.iterator();
    } catch {
      continue;
    }
    let next: ICAL.Time | null;
    let guard = 0;
    let skipped = 0;
    // The iterator starts at DTSTART, so a series running for years walks its whole past first.
    // Occurrences that ended well before the window are passed over without reading their details
    // (cheap), under their own, larger cap; a week's slack keeps one moved (RECURRENCE-ID) into it.
    const span = event.endDate.toJSDate().getTime() - event.startDate.toJSDate().getTime();
    const skipBefore = from.getTime() - Math.max(0, span) - 7 * 24 * 60 * 60 * 1000;
    // ponytail: hard iteration caps, upgrade to CPU-time based cutoff if a feed abuses this
    while (guard < 5000 && (next = iterator.next())) {
      const at = next.toJSDate().getTime();
      if (at >= to.getTime()) break;
      if (at < skipBefore) {
        if (++skipped >= MAX_SKIPPED_OCCURRENCES) break;
        continue;
      }
      guard++;
      const details = event.getOccurrenceDetails(next);
      const item = details.item;
      const cancelled = isCancelled(item.component);
      if (cancelled && !keep) continue;
      const startD = resolveDate(details.startDate, tz, item.startDate);
      const endD = resolveDate(details.endDate, tz, item.endDate);
      if (endD <= from) continue;
      const allDay = details.startDate.isDate;
      results.push({
        externalId: `${uid}::${details.recurrenceId.toICALString()}`,
        title: item.summary || '(untitled)',
        start: allDay ? isoDate(startD) : startD.toISOString(),
        end: allDay ? isoDate(endD) : endD.toISOString(),
        allDay,
        location: item.location || undefined,
        description: notesText(item.description),
        seriesId,
        reminders: minutesFromValarms(item.component),
        busy: !isTransparent(item.component),
        ...(cancelled && { cancelled }),
      });
    }
  }

  return results;
}

// ical.js looks for a repeat's next date with no limit, so one whose dates never come (Mondays
// counted every 7 days from a Friday) or come centuries apart would stop the whole sync. Each RRULE
// must pass the checks Kinwall's own repeats do (recurrence.ts), on the event's own wall-clock
// start; an event whose rule doesn't is skipped, like one whose rule ical.js can't read. That
// includes repeats more often than daily, which Kinwall doesn't show.
function repeatsFinish(master: ICAL.Component, start: ICAL.Time): boolean {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  const day = `${pad(start.year, 4)}-${pad(start.month)}-${pad(start.day)}`;
  const at = start.isDate ? day : `${day}T${pad(start.hour)}:${pad(start.minute)}:${pad(start.second)}Z`;
  return master.getAllProperties('rrule').every((prop) => {
    const rule = String(prop.getFirstValue());
    // Only the pattern can make ical.js search forever; UNTIL (in UTC, unlike this wall-clock start) and COUNT only end it.
    const pattern = rule.split(';').filter((part) => !/^(UNTIL|COUNT)=/i.test(part)).join(';');
    return isValidRrule(rule) && rruleOccurs(pattern, at, start.isDate, 'UTC');
  });
}

// The feed without the VEVENTs ical.js can't parse on their own (each is tried alone).
function readableEventsOnly(icsText: string): string {
  const [header, ...chunks] = icsText.split('BEGIN:VEVENT');
  return header + chunks.map((chunk) => {
    const end = chunk.indexOf('END:VEVENT');
    const event = end === -1 ? chunk : chunk.slice(0, end + 'END:VEVENT'.length);
    try {
      ICAL.parse(['BEGIN:VCALENDAR', 'BEGIN:VEVENT' + event, 'END:VCALENDAR', ''].join('\r\n'));
      return 'BEGIN:VEVENT' + chunk;
    } catch {
      return chunk.slice(event.length); // keep what follows it: a VTIMEZONE, END:VCALENDAR
    }
  }).join('');
}

function pushSingle(
  uid: string,
  event: ICAL.Event,
  results: NormalizedEvent[],
  from: Date,
  to: Date,
  tz: string,
  keep = false,
) {
  const cancelled = isCancelled(event.component);
  if (cancelled && !keep) return;
  const startD = resolveDate(event.startDate, tz);
  const endD = resolveDate(event.endDate, tz);
  if (endD <= from || startD >= to) return;
  const allDay = event.startDate.isDate;
  results.push({
    externalId: `${uid}::${event.startDate.toICALString()}`,
    title: event.summary || '(untitled)',
    start: allDay ? isoDate(startD) : startD.toISOString(),
    end: allDay ? isoDate(endD) : endD.toISOString(),
    allDay,
    location: event.location || undefined,
    description: notesText(event.description),
    reminders: minutesFromValarms(event.component),
    busy: !isTransparent(event.component),
    ...(cancelled && { cancelled }),
  });
}

// TRANSP:TRANSPARENT = free; OPAQUE or no TRANSP = busy (RFC 5545's default).
function isTransparent(component: ICAL.Component): boolean {
  const transp = component.getFirstPropertyValue('transp') as string | null;
  return typeof transp === 'string' && transp.toUpperCase() === 'TRANSPARENT';
}

// VALARM reminders: only ACTION:DISPLAY/AUDIO (an EMAIL alarm isn't a push notification), and
// only a relative TRIGGER (e.g. -PT15M, -P1D) - an absolute TRIGGER;VALUE=DATE-TIME is ignored
// (ponytail: rare in practice; upgrade if a feed needs it). A positive trigger (after the start)
// is also ignored - "reminders" here means "before".
function minutesFromValarms(component: ICAL.Component): number[] | null {
  const out: number[] = [];
  for (const alarm of component.getAllSubcomponents('valarm')) {
    const action = (alarm.getFirstPropertyValue('action') as string | null)?.toString().toUpperCase();
    if (action !== 'DISPLAY' && action !== 'AUDIO') continue;
    const triggerProp = alarm.getFirstProperty('trigger');
    if (!triggerProp || triggerProp.getParameter('value') === 'DATE-TIME') continue;
    const dur = triggerProp.getFirstValue() as { toSeconds?: () => number } | null;
    const seconds = dur?.toSeconds?.();
    if (typeof seconds === 'number' && seconds < 0) out.push(Math.round(-seconds / 60));
  }
  return out.length ? out : null;
}

function isCancelled(component: ICAL.Component): boolean {
  const status = component.getFirstPropertyValue('status') as string | null;
  return typeof status === 'string' && status.toUpperCase() === 'CANCELLED';
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function fetchIcs(env: FeedEnv, url: string): Promise<string> {
  const res = await fetchIcsConditional(env, url, null, null);
  return res.notModified ? '' : res.text; // no validators sent, so never a 304
}

export type ConditionalFetchResult =
  | { notModified: true }
  | { notModified: false; text: string; etag: string | null; lastModified: string | null };

// Used by sync.ts's chunked sync tick: If-None-Match / If-Modified-Since so an unchanged feed
// costs one cheap round trip instead of a full fetch + parse + event replace.
// Stops at MAX_FEED_BYTES and FEED_TIMEOUT_MS (`timeoutMs` is for tests).
export async function fetchIcsConditional(env: FeedEnv, url: string, etag: string | null, lastModified: string | null, timeoutMs = FEED_TIMEOUT_MS): Promise<ConditionalFetchResult> {
  const httpUrl = url.replace(/^webcal:\/\//i, 'https://');
  const headers: Record<string, string> = {};
  if (etag) headers['If-None-Match'] = etag;
  if (lastModified) headers['If-Modified-Since'] = lastModified;
  const signal = AbortSignal.timeout(timeoutMs);
  let res: Response, bytes: Uint8Array | null;
  try {
    res = await feedFetch(env, httpUrl, { headers, signal });
    if (res.status === 304) return { notModified: true };
    if (!res.ok) { await res.body?.cancel(); throw new Error(`ICS feed fetch failed (HTTP ${res.status})`); }
    bytes = await readCapped(res, MAX_FEED_BYTES);
  } catch (err) {
    if (signal.aborted) throw new Error(stored('error', 'The calendar took longer than {n} seconds to download.', { n: Math.round(timeoutMs / 1000) }));
    throw err;
  }
  if (!bytes) throw new Error(stored('error', 'The calendar is larger than {n} MB.', { n: MAX_FEED_BYTES / 1024 / 1024 }));
  return { notModified: false, text: new TextDecoder().decode(bytes), etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') };
}

export const provider: Provider = {
  async listEvents(ctx: ProviderCtx, from: Date, to: Date): Promise<NormalizedEvent[]> {
    const url = ctx.calendar.config?.url;
    if (!url) throw new Error('ICS calendar is missing a url');
    const text = await fetchIcs(ctx.env, url);
    return parseIcsEvents(text, from, to, ctx.env.TIMEZONE ?? 'UTC');
  },
};
