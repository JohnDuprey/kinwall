import { people } from '../pets.ts';
// Newscast (docs/using/newscast.md): a calm digest of what the family did and shared. Most of it is
// read from the family's own tables when it's asked for (approved chores, rewards given, family
// photos and Paint drawings, finished books, memories' headlines, birthdays), so a deletion or a
// privacy change shows at once and nothing is stored twice. Only announcements and reactions are
// stored (migration 0081), for 30 days (pruneNewscast, from notify.ts's tick).
//
// Never featured, because it's never read here: health, medications, journals, Temp check goals
// and answers, check-ins, battery, insights, Security activity, chore rejections, pending chores,
// reward requests and declines, points and balances. A memory shows its headline, never its words.
//
// Who sees what: everything is family news except grown-ups-only announcements, which only parents'
// devices (admin keys) see; never kids' devices or wall screens. A post a parent removed shows as
// "Removed by a parent" on the author's own devices and parents' devices, and to nobody else.
// Members a parent set "Not featured" (settings.newscastNotFeatured) have no derived items.
//
// Rows read: one range read per source over the window (7 days, Earlier up to 30), through indexes
// (test/query-plans.test.ts). The app asks only while the tab is showing and /api/rev moved.
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { hostTimezone } from '../env.ts';
import type { KinwallDb, KinwallStatement } from '../db.ts';
import { emit } from '../bus.ts';
import { ownDevice, requestKey } from '../auth.ts';
import { ErrorSchema } from '../schemas.ts';
import { isSingleEmoji } from '../emoji.ts';
import { todayInTz } from './members.ts';
import { parseFeatures, parseIds, readFeatures } from './settings.ts';
import { msg, requestLang, tm, words, type Lang } from '../i18n.ts';
import { hasLink } from '../links.ts';

export const newscastRoutes = createRouter();

export const NEWSCAST_DAYS = 30; // the feed reaches back this far; posts and reactions are kept this long
const REACTIONS = ['👏', '❤️', '🎉'] as const;
const KINDS = ['post', 'chores', 'reward', 'photos', 'drawings', 'book', 'memory', 'birthday'] as const;
type Kind = (typeof KINDS)[number];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// A post, or a derived item's stable key (what reactions hang off).
const ITEM_KEY = /^(post|reward|book|memory):[\w-]{1,64}$|^(chores|photos|drawings|birthday):[\w-]{1,64}:\d{4}-\d{2}-\d{2}$/;

const PhotoRefSchema = z.object({ id: z.string(), url: z.string() });
const ReactionSchema = z.object({ emoji: z.enum(REACTIONS), memberIds: z.array(z.string()).openapi({ description: 'Who reacted, oldest first. Shown as faces, never a count.' }) });
export const NewscastItemSchema = z
  .object({
    key: z.string().openapi({ description: 'Stable id: post:<id>, chores:<member>:<date>, photos:<member|family>:<date>, drawings:<member|family>:<date>, reward:<id>, book:<id>, memory:<id>, birthday:<member>:<date>.' }),
    kind: z.enum(KINDS),
    date: z.string().openapi({ description: 'The household day (YYYY-MM-DD).' }),
    at: z.string().nullable().openapi({ description: 'When (ISO), or null for a day-long item.' }),
    memberId: z.string().nullable().openapi({ description: 'Who it is about or who posted it; null = the family.' }),
    emoji: z.string(),
    title: z.string().openapi({ description: 'One plain sentence, e.g. "Leo finished 4 chores". A post: its text.' }),
    detail: z.string().nullable(),
    count: z.number().openapi({ description: 'How many things it groups (chores, photos, drawings); 1 otherwise. For family totals, never ranking.' }),
    photos: z.array(PhotoRefSchema),
    post: z
      .object({
        id: z.string(), text: z.string().nullable(), emoji: z.string().nullable(), audience: z.enum(['everyone', 'grownups']), removed: z.boolean(),
        kudos: z.object({ to: z.string(), kudo: z.string(), points: z.number().nullable() }).nullable().optional()
          .openapi({ description: 'A kudos: who it is for, its preset phrase (KUDOS) and any bonus points a grown-up added. Older apps show the text.' }),
      })
      .nullable()
      .openapi({ description: 'Announcements only. removed: a parent took it down (only the author and parents see it, without its text).' }),
    reactions: z.array(ReactionSchema),
  })
  .openapi('NewscastItem');
export const NewscastSchema = z
  .object({
    today: z.string(),
    from: z.string(),
    to: z.string(),
    earlier: z.boolean().openapi({ description: 'Older days within 30 are there: ask again with before=<from>.' }),
    items: z.array(NewscastItemSchema),
  })
  .openapi('Newscast');
type Item = z.infer<typeof NewscastItemSchema>;
type C = Context<{ Bindings: Env }>;

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const photoRef = (id: string) => ({ id, url: `/api/photos/${id}/image` });
const OFF = { error: 'Newscast is turned off in Settings → General → Features' };

type PostRow = {
  id: string; member_id: string | null; text: string; emoji: string | null; photo_id: string | null; audience: 'everyone' | 'grownups'; status: 'live' | 'removed'; created_at: string;
  to_member_id?: string | null; kudo?: string | null; points?: number | null;
};

/** Kudos' preset phrases: kind words only, no free text, so a thank-you can't be turned into teasing. */
export const KUDOS: Record<string, { emoji: string; phrase: string }> = {
  help: { emoji: '🤝', phrase: msg('Thanks for helping!') },
  kindness: { emoji: '💛', phrase: msg('That was so kind.') },
  teamwork: { emoji: '🙌', phrase: msg('Great teamwork!') },
  laugh: { emoji: '😂', phrase: msg('You made me laugh.') },
  share: { emoji: '🎁', phrase: msg('Thanks for sharing.') },
  tried: { emoji: '💪', phrase: msg('You kept trying.') },
  brave: { emoji: '🦁', phrase: msg('That was brave.') },
  proud: { emoji: '🌟', phrase: msg('So proud of you!') },
};

/** A post's item. A kudos reads "Leo to Maya: Thanks for helping!" in the device's language. */
function postItem(r: PostRow, date: string, lang: Lang, name: (id: string | null) => string | null = () => null): Item {
  const { t } = words(lang);
  const removed = r.status === 'removed';
  const kudo = r.kudo && r.to_member_id ? KUDOS[r.kudo] : undefined;
  const title = removed ? t('Removed by a parent')
    : kudo ? t('{from} to {to}: {phrase}', { from: name(r.member_id) ?? '', to: name(r.to_member_id ?? null) ?? '', phrase: tm(lang, kudo.phrase) })
    : r.text;
  return {
    key: `post:${r.id}`, kind: 'post', date, at: r.created_at, memberId: r.member_id, emoji: kudo ? kudo.emoji : '📣',
    title, detail: null, count: 1, photos: !removed && r.photo_id ? [photoRef(r.photo_id)] : [],
    post: {
      id: r.id, text: removed ? null : kudo ? tm(lang, kudo.phrase) : r.text, emoji: removed ? null : kudo ? kudo.emoji : r.emoji, audience: r.audience, removed,
      kudos: kudo && !removed ? { to: r.to_member_id!, kudo: r.kudo!, points: r.points ?? null } : null,
    },
    reactions: [],
  };
}

// The source reads, one per item type, over [isoFrom, isoTo) or [from, to]. Exported for test/query-plans.test.ts.
export const NEWSCAST_SQL = {
  chores: `SELECT cc.member_id, cc.date, cc.completed_at, c.title FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id
           WHERE cc.date BETWEEN ? AND ? AND cc.status = 'approved' AND cc.member_id IS NOT NULL ORDER BY cc.completed_at`,
  rewards: "SELECT id, member_id, title, emoji, given_at FROM reward_redemptions WHERE status = 'given' AND given_at >= ? AND given_at < ?",
  photos: `SELECT id, caption, created_at, drawing, added_by FROM photos
           WHERE family = 1 AND created_at >= ? AND created_at < ? AND id NOT IN (SELECT photo_id FROM newscast_posts WHERE photo_id IS NOT NULL)
           ORDER BY created_at`,
  books: `SELECT id, member_id, title, json_extract(data, '$.finishedOn') AS finished_on, json_extract(data, '$.rating') AS rating, updated_at FROM tracker_entries
          WHERE kind = 'reading' AND json_extract(data, '$.status') = 'finished' AND json_extract(data, '$.finishedOn') BETWEEN ? AND ?`,
  memories: `SELECT t.id, t.member_id, t.title, t.date, t.created_at, t.photo_id, p.family AS photo_family FROM tracker_entries t LEFT JOIN photos p ON p.id = t.photo_id
             WHERE t.kind = 'memory' AND t.date BETWEEN ? AND ?`,
  posts: 'SELECT * FROM newscast_posts WHERE created_at >= ? AND created_at < ?',
  reactions: 'SELECT item_key, member_id, emoji FROM newscast_reactions ORDER BY created_at, rowid',
};

type Member = { id: string; name: string; grown_up: number; birthday: string | null };

/** What derived photos, drawings, books and memories say, shared with On this day (routes/on-this-day.ts):
 * one reading of the same rows, the same sentences, the same keys. */
export type SharedCtx = {
  members: Map<string, unknown>; shown: (id: string | null) => boolean; name: (id: string | null) => string | null; you: (id: string | null) => boolean;
  t: ReturnType<typeof words>['t']; tn: ReturnType<typeof words>['tn']; quote: (text: string | null | undefined) => string | null;
  dayOf: (iso: string) => string; inWindow: (date: string) => boolean; paint: boolean;
};
export type SharedItem = Omit<Item, 'reactions' | 'post' | 'photos' | 'detail' | 'count'> & Partial<Pick<Item, 'photos' | 'detail' | 'count'>>;
export function deriveShared(rows: Record<string, any[]>, ctx: SharedCtx, add: (i: SharedItem) => void): void {
  const { members, shown, name, you, t, tn, quote, dayOf, inWindow } = ctx;
  const pics = new Map<string, { kind: 'photos' | 'drawings'; memberId: string | null; date: string; ids: string[]; captions: (string | null)[]; at: string }>();
  for (const r of (rows.photos ?? []) as { id: string; caption: string | null; created_at: string; drawing: number; added_by: string | null }[]) {
    const date = dayOf(r.created_at);
    const kind = r.drawing ? 'drawings' : 'photos';
    if (!inWindow(date) || (kind === 'drawings' && !ctx.paint)) continue;
    const by = r.added_by && members.has(r.added_by) ? r.added_by : null;
    if (!shown(by)) continue;
    const k = `${kind}:${by ?? 'family'}:${date}`;
    const g = pics.get(k) ?? { kind, memberId: by, date, ids: [], captions: [], at: r.created_at };
    g.ids.push(r.id);
    // Paint captions a drawing "Rocket by Maya" ("Rakete von Maya" in German); the item already says who.
    g.captions.push(r.caption && by && kind === 'drawings' ? r.caption.replace(` by ${name(by)}`, '').replace(` von ${name(by)}`, '') : r.caption);
    g.at = r.created_at;
    pics.set(k, g);
  }
  for (const [k, g] of pics) {
    const n = g.ids.length;
    const who = name(g.memberId);
    const caption = g.captions.find(Boolean) ?? null;
    const v = { name: who ?? '', caption: caption ?? '' };
    const mine = you(g.memberId);
    const title = g.kind === 'drawings'
      ? n === 1
        ? caption
          ? mine ? t('You saved a drawing: “{caption}”', v) : who ? t('{name} saved a drawing: “{caption}”', v) : t('A new drawing: “{caption}”', v)
          : mine ? t('You saved a drawing') : who ? t('{name} saved a drawing', v) : t('A new drawing')
        : mine ? tn(n, 'You saved {n} drawing', 'You saved {n} drawings') : who ? tn(n, '{name} saved {n} drawing', '{name} saved {n} drawings', v) : tn(n, '{n} new drawing', '{n} new drawings')
      : n === 1
        ? mine ? t('You added a photo') : who ? t('{name} added a photo', v) : t('A new photo')
        : mine ? tn(n, 'You added {n} photo', 'You added {n} photos') : who ? tn(n, '{name} added {n} photo', '{name} added {n} photos', v) : tn(n, '{n} new photo', '{n} new photos');
    add({ key: k, kind: g.kind, date: g.date, at: g.at, memberId: g.memberId, emoji: g.kind === 'drawings' ? '🎨' : '📸', title, detail: g.kind === 'photos' || n > 1 ? quote(caption) : null, count: n, photos: g.ids.slice(-4).reverse().map(photoRef) });
  }

  const bookTitle = (id: string | null, book: string | null) => {
    const v = { name: name(id) ?? '', book: book ?? '' };
    if (you(id)) return book ? t('You finished {book}', v) : t('You finished a book');
    if (v.name) return book ? t('{name} finished {book}', v) : t('{name} finished a book', v);
    return book ? t('The family finished {book}', v) : t('The family finished a book');
  };
  for (const r of (rows.books ?? []) as { id: string; member_id: string | null; title: string | null; finished_on: string; rating: number | null; updated_at: string }[]) {
    if (!shown(r.member_id)) continue;
    add({ key: `book:${r.id}`, kind: 'book', date: r.finished_on, at: dayOf(r.updated_at) === r.finished_on ? r.updated_at : null, memberId: r.member_id, emoji: '📚', title: bookTitle(r.member_id, r.title), detail: r.rating ? '⭐'.repeat(r.rating) : null });
  }

  for (const r of (rows.memories ?? []) as { id: string; member_id: string | null; title: string | null; date: string; created_at: string; photo_id: string | null; photo_family: number | null }[]) {
    if (!shown(r.member_id)) continue;
    add({ key: `memory:${r.id}`, kind: 'memory', date: r.date, at: dayOf(r.created_at) === r.date ? r.created_at : null, memberId: r.member_id, emoji: '📝', title: you(r.member_id) ? t('You added a memory') : name(r.member_id) ? t('{name} added a memory', { name: name(r.member_id)! }) : t('The family added a memory'), detail: quote(r.title), photos: r.photo_id && r.photo_family === 1 ? [photoRef(r.photo_id)] : [] });
  }
}

/** Reactions on items, in REACTIONS order, only the ones someone gave. */
function groupReactions(rows: { item_key: string; member_id: string; emoji: string }[], known: Set<string>) {
  const by = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    if (!known.has(r.member_id)) continue;
    const m = by.get(r.item_key) ?? new Map<string, string[]>();
    m.set(r.emoji, [...(m.get(r.emoji) ?? []), r.member_id]);
    by.set(r.item_key, m);
  }
  return (key: string) => REACTIONS.flatMap((emoji) => (by.get(key)?.get(emoji)?.length ? [{ emoji, memberIds: by.get(key)!.get(emoji)! }] : []));
}

newscastRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/newscast',
    tags: ['Newscast'],
    summary: "What the family did and shared, newest first, grouped per person per day: chores finished, rewards given, new photos and drawings, books finished, memories, birthdays and announcements, each with its reactions. Never health, journals, check-ins, goals, battery, insights, security, rejections, declines or points. Kids' devices and wall screens never see grown-ups-only posts.",
    security: [{ Bearer: [] }],
    request: {
      query: z.object({
        days: z.coerce.number().int().min(1).max(NEWSCAST_DAYS).optional().openapi({ description: 'How many days, ending the day before `before` (default: 7 ending today). Never older than 30 days.' }),
        before: z.string().regex(DATE).optional().openapi({ description: 'YYYY-MM-DD: only days before this one (for Earlier).' }),
      }),
    },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: NewscastSchema } } },
      404: { description: 'Newscast is turned off (settings.features.newscast)', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { days = 7, before } = c.req.valid('query');
    const db = c.env.DB;
    const [setRes, memRes] = await db.batch<unknown>([
      db.prepare("SELECT key, value FROM settings WHERE key IN ('timezone', 'features', 'newscastNotFeatured', 'rewardsEnabled')"),
      db.prepare('SELECT id, name, grown_up, birthday FROM members'),
    ]);
    const settings = new Map((setRes.results as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    const features = parseFeatures(settings.get('features'));
    if (!features.newscast) return c.json(OFF, 404);
    const tz = settings.get('timezone') ?? hostTimezone();
    const hidden = new Set(parseIds(settings.get('newscastNotFeatured')));
    const members = new Map((memRes.results as Member[]).map((m) => [m.id, m]));
    const shown = (id: string | null) => !id || (members.has(id) && !hidden.has(id)); // null = the family
    const name = (id: string | null) => (id && members.get(id)?.name) || null;

    const today = todayInTz(tz);
    const oldest = addDays(today, -(NEWSCAST_DAYS - 1));
    const to = before && before <= today ? addDays(before, -1) : today;
    const from = [addDays(to, -(days - 1)), oldest].sort()[1];
    if (to < from) return c.json({ today, from: to, to, earlier: false, items: [] }, 200);
    // Timestamps are UTC: read a day either side and keep the ones on the household's days.
    const isoFrom = `${addDays(from, -1)}T00:00:00.000Z`;
    const isoTo = `${addDays(to, 2)}T00:00:00.000Z`;
    const dayOf = (iso: string) => todayInTz(tz, new Date(iso));
    const inWindow = (d: string) => d >= from && d <= to;

    const key = await requestKey(c);
    const parent = key?.scope === 'admin';
    // On a person's own device, lines about them read "You finished 4 chores" (their own words, not a rewrite).
    const me = await ownDevice(c);
    const lang = await requestLang(c);
    const { t, tn } = words(lang);
    const quote = (text: string | null | undefined) => (text ? t('“{text}”', { text }) : null);
    const you = (id: string | null) => !!me && id === me;
    const S = NEWSCAST_SQL;
    const reads: [string, KinwallStatement][] = [
      ['posts', db.prepare(S.posts).bind(isoFrom, isoTo)],
      ['reactions', db.prepare(S.reactions)],
      ...(features.chores ? ([['chores', db.prepare(S.chores).bind(from, to)]] as [string, KinwallStatement][]) : []),
      ...(features.chores && settings.get('rewardsEnabled') !== 'false' ? ([['rewards', db.prepare(S.rewards).bind(isoFrom, isoTo)]] as [string, KinwallStatement][]) : []),
      ...(features.photos ? ([['photos', db.prepare(S.photos).bind(isoFrom, isoTo)]] as [string, KinwallStatement][]) : []),
      ...(features.trackersReading ? ([['books', db.prepare(S.books).bind(from, to)]] as [string, KinwallStatement][]) : []),
      ...(features.trackersMemories ? ([['memories', db.prepare(S.memories).bind(from, to)]] as [string, KinwallStatement][]) : []),
    ];
    const results = await db.batch<unknown>(reads.map(([, s]) => s));
    const rows = Object.fromEntries(reads.map(([k], i) => [k, results[i].results])) as Record<string, any[]>;
    const items: Item[] = [];
    const add = (i: Omit<Item, 'reactions' | 'post' | 'photos' | 'detail' | 'count'> & Partial<Pick<Item, 'photos' | 'detail' | 'count'>>) => items.push({ detail: null, count: 1, photos: [], post: null, reactions: [], ...i });

    for (const r of (rows.posts ?? []) as PostRow[]) {
      const date = dayOf(r.created_at);
      if (!inWindow(date) || (r.audience === 'grownups' && !parent)) continue;
      if (r.status === 'removed' && !parent && (!me || me !== r.member_id)) continue;
      if (r.to_member_id && !shown(r.to_member_id)) continue; // a kudos is about who it's for: "Leave out" covers it
      items.push(postItem(r, date, lang, name));
    }

    const chores = new Map<string, { memberId: string; date: string; titles: string[]; at: string }>();
    for (const r of (rows.chores ?? []) as { member_id: string; date: string; completed_at: string; title: string }[]) {
      if (!shown(r.member_id)) continue;
      const k = `chores:${r.member_id}:${r.date}`;
      const g = chores.get(k) ?? { memberId: r.member_id, date: r.date, titles: [], at: r.completed_at };
      g.titles.push(r.title);
      g.at = r.completed_at > g.at ? r.completed_at : g.at;
      chores.set(k, g);
    }
    for (const [k, g] of chores) {
      const n = g.titles.length;
      const v = { name: name(g.memberId) ?? '', chore: g.titles[0] };
      const title = you(g.memberId)
        ? n === 1 ? t('You finished {chore}', v) : tn(n, 'You finished {n} chore', 'You finished {n} chores')
        : n === 1 ? t('{name} finished {chore}', v) : tn(n, '{name} finished {n} chore', '{name} finished {n} chores', v);
      add({ key: k, kind: 'chores', date: g.date, at: g.at, memberId: g.memberId, emoji: '✅', title, detail: n > 1 ? g.titles.join(' · ') : null, count: n });
    }

    for (const r of (rows.rewards ?? []) as { id: string; member_id: string; title: string; emoji: string | null; given_at: string }[]) {
      const date = dayOf(r.given_at);
      if (!inWindow(date) || !shown(r.member_id)) continue;
      add({ key: `reward:${r.id}`, kind: 'reward', date, at: r.given_at, memberId: r.member_id, emoji: '🎁', title: you(r.member_id) ? t('You got a reward: {reward}', { reward: r.emoji ? `${r.emoji} ${r.title}` : r.title }) : t('{name} got a reward: {reward}', { name: name(r.member_id) ?? '', reward: r.emoji ? `${r.emoji} ${r.title}` : r.title }) });
    }

    deriveShared(rows, { members, shown, name, you, t, tn, quote, dayOf, inWindow, paint: features.paint }, add);

    for (const m of members.values()) {
      const md = m.birthday?.slice(-5);
      if (!md || hidden.has(m.id)) continue;
      for (let d = from; d <= to; d = addDays(d, 1)) {
        if (d.slice(5) !== md) continue;
        const age = DATE.test(m.birthday!) ? Number(d.slice(0, 4)) - Number(m.birthday!.slice(0, 4)) : null;
        add({ key: `birthday:${m.id}:${d}`, kind: 'birthday', date: d, at: null, memberId: m.id, emoji: '🎂', title: t('Happy birthday, {name}!', { name: m.name }), detail: age && age > 0 ? t('{name} turned {age}', { name: m.name, age }) : null });
      }
    }

    const reactionsOf = groupReactions((rows.reactions ?? []) as { item_key: string; member_id: string; emoji: string }[], new Set(members.keys()));
    for (const i of items) i.reactions = reactionsOf(i.key);
    items.sort((a, b) => b.date.localeCompare(a.date) || (b.at ?? '').localeCompare(a.at ?? '') || a.key.localeCompare(b.key));
    return c.json({ today, from, to, earlier: from > oldest, items }, 200);
  },
);

/** Who is posting or reacting: a person's own device is always them (asking for anyone else is
 * refused); a wall screen or an unclaimed sign-in says who. */
/** Who's acting: a person's own device always acts as them; a wall screen (or a shared full-access key) must say. */
export async function actingMember(c: C, asked: string | undefined, verb: 'posts' | 'reacts' | 'sends'): Promise<(Member & { helper?: number }) | { status: 400 | 403; error: string }> {
  const own = await ownDevice(c);
  const db = c.env.DB;
  if (own && asked && asked !== own) {
    const ownName = (await db.prepare('SELECT name FROM members WHERE id = ?').bind(own).first<{ name: string }>())?.name;
    return { status: 403, error: `This device ${verb} as ${ownName ?? 'its owner'}.` };
  }
  const id = asked ?? own;
  if (!id) return { status: 400, error: verb === 'posts' ? "Pick who's posting." : verb === 'sends' ? "Pick who's sending." : "Pick who's reacting." };
  const m = await db.prepare('SELECT id, name, grown_up, helper, birthday FROM members WHERE id = ?').bind(id).first<Member & { helper: number }>();
  return m ?? { status: 400, error: 'memberId: member not found' };
}

const PostInputSchema = z
  .object({
    text: z.string().trim().min(1).max(280).refine((t) => !hasLink(t), "Links can't go in an announcement yet."),
    emoji: z.string().max(16).refine(isSingleEmoji, 'one emoji').nullable().optional(),
    photoId: z.string().nullable().optional().openapi({ description: 'One family photo (upload it first with POST /api/photos).' }),
    audience: z.enum(['everyone', 'grownups']).default('everyone').openapi({ description: "grownups: only parents' devices see it (a grown-up's post only); no webhook." }),
    memberId: z.string().optional().openapi({ description: "Who's posting. A person's own device always posts as them; a wall screen must say." }),
  })
  .openapi('NewscastPostInput');

newscastRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/newscast/posts', middleware: [people('body:memberId')] as const,
    tags: ['Newscast'],
    summary: 'Share an announcement: up to 280 characters, no links, an optional emoji and one family photo. Anyone can post as themselves unless a parent paused their posting.',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: PostInputSchema } } } },
    responses: {
      201: { description: 'posted', content: { 'application/json': { schema: NewscastItemSchema } } },
      400: { description: 'invalid, or no one picked to post as', content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: "posting as someone else from a person's own device, or their posting is paused", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'Newscast is turned off', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const db = c.env.DB;
    if (!(await readFeatures(db)).newscast) return c.json(OFF, 404);
    const body = c.req.valid('json');
    const who = await actingMember(c, body.memberId, 'posts');
    if ('error' in who) return c.json({ error: who.error }, who.status);
    const paused = parseIds((await db.prepare("SELECT value FROM settings WHERE key = 'newscastPostingPaused'").first<{ value: string }>())?.value);
    if (paused.includes(who.id)) return c.json({ error: `${who.name} is taking a break from posting for now. A parent can turn it back on in Settings.` }, 403);
    if (body.audience === 'grownups' && (!who.grown_up || who.helper)) return c.json({ error: 'Only grown-ups can post to grown-ups only.' }, 400);
    if (body.photoId && !(await db.prepare('SELECT id FROM photos WHERE id = ? AND family = 1').bind(body.photoId).first())) return c.json({ error: 'photoId: photo not found' }, 400);
    const row: PostRow = { id: crypto.randomUUID(), member_id: who.id, text: body.text, emoji: body.emoji ?? null, photo_id: body.photoId ?? null, audience: body.audience, status: 'live', created_at: new Date().toISOString() };
    await db
      .prepare('INSERT INTO newscast_posts (id, member_id, text, emoji, photo_id, audience, status, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(row.id, row.member_id, row.text, row.emoji, row.photo_id, row.audience, row.status, row.created_at)
      .run();
    // Grown-ups-only posts never leave the family's own devices: no webhook with their words.
    if (row.audience === 'everyone') emit(c, 'newscast.posted', { id: row.id, memberId: row.member_id, text: row.text, emoji: row.emoji, photoId: row.photo_id, audience: row.audience });
    else emit(c, 'newscast.changed', {});
    const tz = (await db.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value ?? hostTimezone();
    return c.json(postItem(row, todayInTz(tz, new Date(row.created_at)), await requestLang(c)), 201);
  },
);

const KudosInputSchema = z
  .object({
    to: z.string().openapi({ description: "Who it's for: a person in the family, not the giver, never a pet." }),
    kudo: z.enum(Object.keys(KUDOS) as [string, ...string[]]).openapi({ description: 'The preset phrase: help, kindness, teamwork, laugh, share, tried, brave or proud. No free text.' }),
    points: z.number().int().min(1).max(500).optional().openapi({ description: "Bonus points to add with it (a grown-up's device only). They go in the points ledger as a bonus; no push." }),
    memberId: z.string().optional().openapi({ description: "Who's giving it. A person's own device always gives as them; a wall screen must say." }),
  })
  .openapi('KudosInput');

newscastRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/newscast/kudos', middleware: [people('body:memberId'), people('body:to')] as const,
    tags: ['Newscast'],
    summary: "Give someone kudos: a thank-you in Newscast with a preset phrase (no free text), shown at once and moderated like any post (a parent can remove it or pause someone's posting). A grown-up's device can add bonus points. Nobody gets a push.",
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: KudosInputSchema } } } },
    responses: {
      201: { description: 'given', content: { 'application/json': { schema: NewscastItemSchema } } },
      400: { description: "invalid, to yourself, a pet, or no one picked to give it", content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: "giving as someone else from a person's own device, posting paused, or points from a device that isn't a grown-up's", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'Newscast is turned off', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const db = c.env.DB;
    const features = await readFeatures(db);
    if (!features.newscast) return c.json(OFF, 404);
    const body = c.req.valid('json');
    const who = await actingMember(c, body.memberId, 'posts');
    if ('error' in who) return c.json({ error: who.error }, who.status);
    if (body.to === who.id) return c.json({ error: 'Kudos go to someone else.' }, 400);
    const to = await db.prepare('SELECT id, name FROM members WHERE id = ?').bind(body.to).first<{ id: string; name: string }>();
    if (!to) return c.json({ error: 'to: member not found' }, 400);
    const paused = parseIds((await db.prepare("SELECT value FROM settings WHERE key = 'newscastPostingPaused'").first<{ value: string }>())?.value);
    if (paused.includes(who.id)) return c.json({ error: `${who.name} is taking a break from posting for now. A parent can turn it back on in Settings.` }, 403);
    if (body.points && (await requestKey(c))?.scope !== 'admin') return c.json({ error: "Bonus points need a grown-up's device with full access." }, 403);
    if (body.points && !features.chores) return c.json({ error: 'Chores and points are turned off' }, 403);
    const lang = await requestLang(c);
    const kudo = KUDOS[body.kudo];
    const tz = (await db.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value ?? hostTimezone();
    const now = new Date().toISOString();
    // The text older apps and webhooks see, in English like other stored text.
    const row: PostRow = { id: crypto.randomUUID(), member_id: who.id, text: `${kudo.emoji} ${to.name}: ${kudo.phrase}`, emoji: kudo.emoji, photo_id: null, audience: 'everyone', status: 'live', created_at: now, to_member_id: to.id, kudo: body.kudo, points: body.points ?? null };
    const writes = [
      db.prepare('INSERT INTO newscast_posts (id, member_id, text, emoji, photo_id, audience, status, created_at, to_member_id, kudo, points) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(row.id, row.member_id, row.text, row.emoji, null, 'everyone', 'live', now, row.to_member_id, row.kudo, row.points),
    ];
    // Bonus points, as the bonus route records them (so the profile, balance and leaderboard count them), but no push.
    if (body.points) writes.push(db.prepare("INSERT INTO point_entries (id, member_id, amount, reason, ref, at, note) VALUES (?, ?, ?, 'bonus', ?, ?, ?)").bind(crypto.randomUUID(), to.id, body.points, todayInTz(tz), now, tm(lang, kudo.phrase)));
    await db.batch(writes);
    emit(c, 'newscast.posted', { id: row.id, memberId: row.member_id, text: row.text, emoji: row.emoji, photoId: null, audience: 'everyone', kudos: { to: to.id, kudo: body.kudo, points: row.points } });
    if (body.points) emit(c, 'points.awarded', { memberId: to.id, points: body.points, note: tm(lang, kudo.phrase), date: todayInTz(tz) });
    const names = new Map([[who.id, who.name], [to.id, to.name]]);
    return c.json(postItem(row, todayInTz(tz, new Date(now)), lang, (id) => (id && names.get(id)) || null), 201);
  },
);

newscastRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/newscast/posts/{id}',
    tags: ['Newscast'],
    summary: "Delete your own announcement (from your own device), or, from a parent's device, remove anyone's: it then shows as \"Removed by a parent\" to its author and parents only. The photo stays in family photos unless a parent sends alsoPhoto=true.",
    security: [{ Bearer: [] }],
    request: {
      params: z.object({ id: z.string() }),
      query: z.object({ alsoPhoto: z.enum(['true', 'false']).optional().openapi({ description: "true: also delete the post's photo from family photos (parents only)." }) }),
    },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.literal(true), removed: z.enum(['deleted', 'hidden']) }) } } },
      403: { description: "not the author's own device or a parent's", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found, or Newscast is turned off', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const db = c.env.DB;
    if (!(await readFeatures(db)).newscast) return c.json(OFF, 404);
    const { id } = c.req.valid('param');
    const alsoPhoto = c.req.valid('query').alsoPhoto === 'true';
    const row = await db.prepare('SELECT * FROM newscast_posts WHERE id = ?').bind(id).first<PostRow>();
    if (!row) return c.json({ error: 'not found' }, 404);
    const parent = (await requestKey(c))?.scope === 'admin';
    const me = await ownDevice(c);
    const author = !!me && me === row.member_id;
    if (!parent && !author) return c.json({ error: 'Only the person who posted this, or a parent, can remove it.' }, 403);
    if (alsoPhoto && !parent) return c.json({ error: 'Only a parent can remove the photo from family photos.' }, 403);
    const writes = author
      ? [db.prepare('DELETE FROM newscast_posts WHERE id = ?').bind(id), db.prepare('DELETE FROM newscast_reactions WHERE item_key = ?').bind(`post:${id}`)]
      : [db.prepare("UPDATE newscast_posts SET status = 'removed' WHERE id = ?").bind(id)];
    if (alsoPhoto && row.photo_id) writes.push(db.prepare('UPDATE newscast_posts SET photo_id = NULL WHERE photo_id = ?').bind(row.photo_id), db.prepare('DELETE FROM photos WHERE id = ?').bind(row.photo_id));
    await db.batch(writes);
    if (alsoPhoto && row.photo_id) emit(c, 'photo.changed', { id: row.photo_id, deleted: true });
    emit(c, 'newscast.changed', {});
    return c.json({ ok: true as const, removed: author ? ('deleted' as const) : ('hidden' as const) }, 200);
  },
);

/** Whether `key` names something the feed could show in its 30 days, so reactions can't pile up on
 * made-up keys (the feed reads them all). Keys with an id are looked up; a person's day of chores,
 * photos or drawings is bounded by who exists and the window, and chores by an approved one that
 * day. A reaction row per member and emoji per item is the primary key, so that's the per-item cap. */
async function itemInWindow(env: Env, key: string): Promise<boolean> {
  const db = env.DB;
  const [kind, id, date] = key.split(':');
  const has = async (sql: string, ...binds: unknown[]) => !!(await db.prepare(sql).bind(...binds).first());
  if (date === undefined) {
    if (kind === 'post') return has('SELECT 1 FROM newscast_posts WHERE id = ?', id);
    if (kind === 'reward') return has("SELECT 1 FROM reward_redemptions WHERE id = ? AND status = 'given'", id);
    return has('SELECT 1 FROM tracker_entries WHERE id = ? AND kind = ?', id, kind === 'book' ? 'reading' : 'memory');
  }
  const tz = (await db.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value ?? hostTimezone();
  const today = todayInTz(tz);
  if (date > today || date < addDays(today, -(NEWSCAST_DAYS - 1))) return false;
  if (kind === 'photos' || kind === 'drawings') return id === 'family' || has('SELECT 1 FROM members WHERE id = ?', id);
  if (kind === 'chores') return has("SELECT 1 FROM chore_completions WHERE member_id = ? AND date = ? AND status = 'approved'", id, date);
  const birthday = (await db.prepare('SELECT birthday FROM members WHERE id = ?').bind(id).first<{ birthday: string | null }>())?.birthday;
  return !!birthday && birthday.slice(-5) === date.slice(5);
}

newscastRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/newscast/reactions', middleware: [people('body:memberId')] as const,
    tags: ['Newscast'],
    summary: "React to an item (👏 ❤️ 🎉, each once per person), or take it back with on: false. A person's own device reacts as them; a wall screen says who. Reacting never notifies anyone.",
    security: [{ Bearer: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              itemKey: z.string().regex(ITEM_KEY, 'not a Newscast item'),
              emoji: z.enum(REACTIONS),
              on: z.boolean().default(true),
              memberId: z.string().optional().openapi({ description: "Who's reacting. A person's own device always reacts as them; a wall screen must say." }),
            }),
          },
        },
      },
    },
    responses: {
      200: { description: "the item's reactions now", content: { 'application/json': { schema: z.object({ reactions: z.array(ReactionSchema) }) } } },
      400: { description: 'invalid, or no one picked', content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: "reacting as someone else from a person's own device", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: "Newscast is turned off, or the item isn't in the last 30 days of it", content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const db = c.env.DB;
    if (!(await readFeatures(db)).newscast) return c.json(OFF, 404);
    const { itemKey, emoji, on, memberId } = c.req.valid('json');
    const who = await actingMember(c, memberId, 'reacts');
    if ('error' in who) return c.json({ error: who.error }, who.status);
    if (on && !(await itemInWindow(c.env, itemKey))) return c.json({ error: "That isn't in the Newscast" }, 404);
    const write = on
      ? db.prepare('INSERT INTO newscast_reactions (item_key, member_id, emoji, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').bind(itemKey, who.id, emoji, new Date().toISOString())
      : db.prepare('DELETE FROM newscast_reactions WHERE item_key = ? AND member_id = ? AND emoji = ?').bind(itemKey, who.id, emoji);
    const [, now, mem] = await db.batch<unknown>([
      write,
      db.prepare('SELECT item_key, member_id, emoji FROM newscast_reactions WHERE item_key = ? ORDER BY created_at, rowid').bind(itemKey),
      db.prepare('SELECT id FROM members'),
    ]);
    emit(c, 'newscast.changed', {});
    const known = new Set((mem.results as { id: string }[]).map((m) => m.id));
    return c.json({ reactions: groupReactions(now.results as { item_key: string; member_id: string; emoji: string }[], known)(itemKey) }, 200);
  },
);

/** Announcements and reactions older than 30 days, for notify.ts's prune (same batch as the bell's). */
export function newscastPrunes(db: KinwallDb, now: Date): KinwallStatement[] {
  const cutoff = new Date(now.getTime() - NEWSCAST_DAYS * 86_400_000).toISOString();
  return [db.prepare('DELETE FROM newscast_posts WHERE created_at < ?').bind(cutoff), db.prepare('DELETE FROM newscast_reactions WHERE created_at < ?').bind(cutoff)];
}
export async function pruneNewscast(db: KinwallDb, now: Date): Promise<void> {
  await db.batch(newscastPrunes(db, now));
}
