// Question of the day and family trivia (docs/using/newscast.md#question-of-the-day): one question for
// the whole family each day, at the top of Newscast. Everyone answers once (typed, or one of two
// choices), and the answers show under it for the day. Kept 30 days. A grown-up can remove any
// answer; a person's own device can take back its own.
//
// The questions: the family's own first (a grown-up adds them; a kid's suggestion waits until a
// grown-up says yes), else one from the built-in list (questions.ts BANK), the same on every screen.
// Family trivia: one question built from what Newscast shows (a book someone finished, a dinner
// cooked), with no score kept. Points-free throughout. People answer; pets and helpers don't.
// Never reads health, check-ins, journals, insights or points.
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import type { KinwallDb } from '../db.ts';
import { emit } from '../bus.ts';
import { ownerBlock, requestKey } from '../auth.ts';
import { people } from '../pets.ts';
import { ErrorSchema } from '../schemas.ts';
import { requestLang, stored, words, type Lang } from '../i18n.ts';
import { household, todayInTz } from './members.ts';
import { readSettings } from './settings.ts';
import { BANK, buildTrivia, dayHash } from '../questions.ts';
import { HOME_DINNER } from '../wrapped.ts';
import { hasLink } from '../links.ts';

export const questionsRoutes = createRouter();

const KEEP_DAYS = 30;
const MAX_PENDING = 10;
const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

const QuestionSchema = z.object({
  key: z.string().openapi({ description: 'b:<n> for a built-in question, f:<id> for one of the family’s.' }),
  text: z.string(),
  choices: z.array(z.string()).openapi({ description: 'Two to four choices to pick from, or none for a typed answer.' }),
  suggestedBy: z.string().nullable().openapi({ description: 'The person who suggested it, for a family question a kid suggested.' }),
});
export const QuestionsTodaySchema = z
  .object({
    date: z.string(),
    question: QuestionSchema.nullable().openapi({ description: 'null while question of the day is off.' }),
    answers: z.array(z.object({ memberId: z.string(), text: z.string().nullable(), choice: z.number().int().nullable() })).openapi({ description: "Today's answers, in the family's member order: a typed answer (text) or the index of a choice." }),
    trivia: z
      .object({
        kind: z.enum(['book', 'dinner']),
        question: z.string(),
        choices: z.array(z.object({ label: z.string(), memberId: z.string().nullable() })),
        answer: z.number().int().openapi({ description: 'The right choice. Apps reveal it only after someone taps a choice.' }),
      })
      .nullable(),
    pending: z.array(z.object({ id: z.string(), text: z.string(), choices: z.array(z.string()), memberId: z.string().nullable() })).openapi({ description: 'Kids’ suggestions waiting for a grown-up (full-access devices only; empty elsewhere).' }),
  })
  .openapi('QuestionsToday');
type Today = z.infer<typeof QuestionsTodaySchema>;

const parseChoices = (raw: string): string[] => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };

type Ctx = Context<{ Bindings: Env }>;
const isGrownUpDevice = async (c: Ctx) => (await requestKey(c))?.scope === 'admin';

/** Today's question, decided once a day and kept (settings 'questionToday' {date, key}) so it never
 *  changes during the day: the family's oldest waiting question, else today's built-in one. A
 *  question added or approved during the day waits for the next. */
async function todaysQuestion(db: KinwallDb, today: string, lang: Lang): Promise<NonNullable<Today['question']>> {
  type Row = { id: string; text: string; choices: string; suggested_by: string | null };
  const read = async () => {
    const raw = (await db.prepare("SELECT value FROM settings WHERE key = 'questionToday'").first<{ value: string }>())?.value;
    try { const v = JSON.parse(raw ?? 'null') as { date?: string; key?: string } | null; return v?.date === today && typeof v.key === 'string' ? v.key : null; } catch { return null; }
  };
  let key = await read();
  if (!key) {
    const next = await db.prepare("SELECT id FROM family_questions WHERE status = 'approved' AND asked_on IS NULL ORDER BY created_at, id LIMIT 1").first<{ id: string }>();
    const picked = next ? `f:${next.id}` : `b:${dayHash(today) % BANK.length}`;
    // Two screens at once: the first to write wins, and both read back what it wrote.
    await db.prepare("INSERT INTO settings (key, value) VALUES ('questionToday', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE json_extract(settings.value, '$.date') IS NOT ?")
      .bind(JSON.stringify({ date: today, key: picked }), today).run();
    key = (await read()) ?? picked;
    if (key.startsWith('f:')) await db.prepare('UPDATE family_questions SET asked_on = ? WHERE id = ? AND asked_on IS NULL').bind(today, key.slice(2)).run();
  }
  if (key.startsWith('f:')) {
    const fq = await db.prepare('SELECT id, text, choices, suggested_by FROM family_questions WHERE id = ?').bind(key.slice(2)).first<Row>();
    if (fq) return { key, text: fq.text, choices: parseChoices(fq.choices), suggestedBy: fq.suggested_by };
  }
  const w = words(lang);
  const i = key.startsWith('b:') ? Number(key.slice(2)) % BANK.length : dayHash(today) % BANK.length; // a removed family question: today's built-in one
  return { key: `b:${i}`, text: w.t(BANK[i].text), choices: (BANK[i].choices ?? []).map((x) => w.t(x)), suggestedBy: null };
}

/** Everything for today, or null while Newscast (or both parts) is off. */
export async function readToday(db: KinwallDb, now: Date, lang: Lang, grownUp: boolean): Promise<Today | null> {
  const [settings, { tz }] = await Promise.all([readSettings(db), household(db)]);
  if (!settings.features.newscast || (!settings.questionOfTheDay && !settings.familyTrivia)) return null;
  const today = todayInTz(tz, now);
  const [peopleRes, answersRes, booksRes, dinnersRes, pendingRes] = await db.batch<unknown>([
    db.prepare("SELECT id, name FROM members WHERE kind = 'person' AND helper = 0 ORDER BY sort, created_at"),
    db.prepare('SELECT member_id, question_key, answer FROM question_answers WHERE date = ?').bind(today),
    db.prepare("SELECT member_id, title FROM tracker_entries WHERE kind = 'reading' AND member_id IS NOT NULL AND json_extract(data, '$.status') = 'finished' AND json_extract(data, '$.finishedOn') BETWEEN ? AND ? ORDER BY json_extract(data, '$.finishedOn') DESC LIMIT 20").bind(addDays(today, -30), today),
    db.prepare(`SELECT m.date, COALESCE(r.name, m.title) AS title FROM meals m LEFT JOIN recipes r ON r.id = m.recipe_id WHERE ${HOME_DINNER} AND m.date BETWEEN ? AND ? ORDER BY m.date DESC LIMIT 14`).bind(addDays(today, -7), addDays(today, -1)),
    db.prepare("SELECT id, text, choices, suggested_by FROM family_questions WHERE status = 'pending' ORDER BY created_at LIMIT ?").bind(MAX_PENDING),
  ]);
  const everyone = peopleRes.results as { id: string; name: string }[];
  const featured = everyone.filter((m) => !settings.newscastNotFeatured.includes(m.id));
  const question = settings.questionOfTheDay ? await todaysQuestion(db, today, lang) : null;
  const answerRows = new Map((answersRes.results as { member_id: string; question_key: string; answer: string }[]).filter((a) => a.question_key === question?.key).map((a) => [a.member_id, a.answer]));
  const answers = question
    ? everyone.filter((m) => answerRows.has(m.id)).map((m) => {
        const a = answerRows.get(m.id)!;
        const choice = question.choices.length && /^\d+$/.test(a) ? Number(a) : null;
        return { memberId: m.id, text: choice === null ? a : null, choice };
      })
    : [];

  let trivia: Today['trivia'] = null;
  if (settings.familyTrivia) {
    const built = buildTrivia(today, {
      books: settings.features.trackersReading ? (booksRes.results as { member_id: string; title: string }[]).map((b) => ({ memberId: b.member_id, title: b.title })) : [],
      dinners: settings.features.meals ? (dinnersRes.results as { date: string; title: string }[]) : [],
      people: featured.map((m) => m.id),
    });
    if (built) {
      const { t } = words(lang);
      const name = (id: string) => everyone.find((m) => m.id === id)?.name ?? '';
      trivia = built.kind === 'book'
        ? { kind: 'book', question: t('Who finished “{title}” this month?', { title: built.title }), choices: built.choices.map((id) => ({ label: name(id), memberId: id })), answer: built.answer }
        : { kind: 'dinner', question: t('What did we have for dinner on {day}?', { day: new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${built.date}T12:00:00Z`)) }), choices: built.choices.map((label) => ({ label, memberId: null })), answer: built.answer };
    }
  }
  const pending = grownUp ? (pendingRes.results as { id: string; text: string; choices: string; suggested_by: string | null }[]).map((p) => ({ id: p.id, text: p.text, choices: parseChoices(p.choices), memberId: p.suggested_by })) : [];
  return { date: today, question, answers, trivia, pending };
}

const OFF = stored('error', 'Question of the day is turned off.');
const todayResponse = { description: 'today', content: { 'application/json': { schema: QuestionsTodaySchema } } };
const errors = {
  400: { description: 'bad input', content: { 'application/json': { schema: ErrorSchema } } },
  403: { description: 'not allowed from this device', content: { 'application/json': { schema: ErrorSchema } } },
  404: { description: 'turned off, or not found', content: { 'application/json': { schema: ErrorSchema } } },
};
const today = async (c: Ctx) => readToday(c.env.DB, new Date(), await requestLang(c), await isGrownUpDevice(c));

questionsRoutes.openapi(
  createRoute({
    method: 'get', path: '/api/questions/today', tags: ['Newscast'], security: [{ Bearer: [] }],
    summary: "Today's question of the day, everyone's answers and a family trivia question",
    description: 'The same question on every screen all day: the family’s own (oldest waiting first), else a built-in one. Trivia comes from what Newscast shows (finished books, dinners cooked) and keeps no score. 404 while Newscast is off or both parts are.',
    responses: { 200: todayResponse, 404: errors[404] },
  }),
  async (c) => {
    const t = await today(c);
    return t ? c.json(t, 200) : c.json({ error: OFF }, 404);
  },
);

questionsRoutes.openapi(
  createRoute({
    method: 'put', path: '/api/questions/today/answer', middleware: [people('body:memberId')] as const, tags: ['Newscast'], security: [{ Bearer: [] }],
    summary: "Answer today's question for a family member (or change the answer)",
    description: "`text` for a typed answer (up to 100 characters, no links), or `choice` for a question with choices. A person's own device answers only for them; a wall screen for anyone. Pets and helpers don't answer.",
    request: { body: { content: { 'application/json': { schema: z.object({ memberId: z.string(), text: z.string().trim().min(1).max(100).optional(), choice: z.number().int().min(0).optional() }) } }, required: true } },
    responses: { 200: todayResponse, ...errors },
  }),
  async (c) => {
    const { memberId, text, choice } = c.req.valid('json');
    const blocked = await ownerBlock(c, memberId);
    if (blocked) return c.json({ error: blocked }, 403);
    const t = await today(c);
    if (!t?.question) return c.json({ error: OFF }, 404);
    const m = await c.env.DB.prepare("SELECT helper FROM members WHERE id = ? AND kind = 'person'").bind(memberId).first<{ helper: number }>();
    if (!m) return c.json({ error: stored('error', 'member not found') }, 404);
    if (m.helper) return c.json({ error: stored('error', 'The question of the day is for the family. Helpers don’t answer.') }, 400);
    let answer: string;
    if (t.question.choices.length) {
      if (choice === undefined || choice >= t.question.choices.length) return c.json({ error: stored('error', 'Pick one of the choices.') }, 400);
      answer = String(choice);
    } else {
      if (!text) return c.json({ error: stored('error', 'Type an answer.') }, 400);
      if (hasLink(text)) return c.json({ error: stored('error', 'Links can’t go in an answer.') }, 400);
      answer = text;
    }
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO question_answers (date, member_id, question_key, answer, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(date, member_id) DO UPDATE SET question_key = excluded.question_key, answer = excluded.answer, created_at = excluded.created_at')
        .bind(t.date, memberId, t.question.key, answer, new Date().toISOString()),
      c.env.DB.prepare('DELETE FROM question_answers WHERE date < ?').bind(addDays(t.date, -KEEP_DAYS)),
    ]);
    emit(c, 'newscast.changed', { questions: true });
    return c.json((await today(c))!, 200);
  },
);

questionsRoutes.openapi(
  createRoute({
    method: 'delete', path: '/api/questions/today/answer/{memberId}', middleware: [people('param:memberId')] as const, tags: ['Newscast'], security: [{ Bearer: [] }],
    summary: "Remove someone's answer to today's question",
    description: "A grown-up's device removes anyone's; a person's own device takes back its own. A shared wall can't remove answers.",
    request: { params: z.object({ memberId: z.string() }) },
    responses: { 200: todayResponse, ...errors },
  }),
  async (c) => {
    const { memberId } = c.req.valid('param');
    const key = await requestKey(c);
    const own = key?.scope === 'display' && key.owner === memberId;
    if (key?.scope !== 'admin' && !own) return c.json({ error: stored('error', 'Only a grown-up or the person who answered can remove an answer.') }, 403);
    const t = await today(c);
    if (!t) return c.json({ error: OFF }, 404);
    await c.env.DB.prepare('DELETE FROM question_answers WHERE date = ? AND member_id = ?').bind(t.date, memberId).run();
    emit(c, 'newscast.changed', { questions: true });
    return c.json((await today(c))!, 200);
  },
);

const QuestionInput = z.object({
  text: z.string().trim().min(3).max(120),
  choices: z.array(z.string().trim().min(1).max(40)).max(4).optional().refine((x) => !x || x.length === 0 || x.length >= 2, 'Give two to four choices, or none.'),
  memberId: z.string().optional().openapi({ description: 'Who is suggesting it (a wall screen must say; a person’s own device is them).' }),
});
/** A question as POST /api/questions would save it (trimmed; length, two to four choices or none, no links), or null; an import checks each with it. */
export function questionIn(text: string, choices: string[]): { text: string; choices: string[] } | null {
  const r = QuestionInput.safeParse({ text, choices });
  if (!r.success || hasLink(r.data.text) || (r.data.choices ?? []).some(hasLink)) return null;
  return { text: r.data.text, choices: r.data.choices ?? [] };
}

questionsRoutes.openapi(
  createRoute({
    method: 'post', path: '/api/questions', middleware: [people('body:memberId')] as const, tags: ['Newscast'], security: [{ Bearer: [] }],
    summary: 'Add a family question (grown-ups), or suggest one (kids and wall screens)',
    description: "From a grown-up's device it joins the family's questions straight away and comes up on the next day without one. From a kid's device or a wall screen it's a suggestion that waits for a grown-up's OK (at most 10 waiting). No links.",
    request: { body: { content: { 'application/json': { schema: QuestionInput } }, required: true } },
    responses: { 201: { description: 'added or suggested', content: { 'application/json': { schema: z.object({ id: z.string(), status: z.enum(['approved', 'pending']) }) } } }, ...errors },
  }),
  async (c) => {
    const { text, choices = [], memberId } = c.req.valid('json');
    const settings = await readSettings(c.env.DB);
    if (!settings.features.newscast || !settings.questionOfTheDay) return c.json({ error: OFF }, 404);
    if (hasLink(text) || choices.some(hasLink)) return c.json({ error: stored('error', 'Links can’t go in a question.') }, 400);
    const grownUp = await isGrownUpDevice(c);
    const key = await requestKey(c);
    const by = grownUp ? memberId ?? null : key?.owner && key.owner !== 'shared' ? key.owner : memberId ?? null;
    if (!grownUp) {
      const blocked = await ownerBlock(c, memberId);
      if (blocked) return c.json({ error: blocked }, 403);
      if (!by) return c.json({ error: stored('error', 'Say who is suggesting it.') }, 400);
      const waiting = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM family_questions WHERE status = 'pending'").first<{ n: number }>();
      if ((waiting?.n ?? 0) >= MAX_PENDING) return c.json({ error: stored('error', 'There are already 10 questions waiting for a grown-up. Try again after they look.') }, 400);
    }
    const id = crypto.randomUUID();
    const status = grownUp ? 'approved' : 'pending';
    await c.env.DB.prepare('INSERT INTO family_questions (id, text, choices, status, suggested_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, text, JSON.stringify(choices), status, by, new Date().toISOString()).run();
    emit(c, 'newscast.changed', { questions: true });
    return c.json({ id, status } as const, 201);
  },
);

questionsRoutes.openapi(
  createRoute({
    method: 'post', path: '/api/questions/{id}/approve', tags: ['Newscast'], security: [{ Bearer: [] }],
    summary: "Say yes to a kid's suggested question (grown-ups)",
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: { description: 'approved', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } }, ...errors },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const r = await c.env.DB.prepare("UPDATE family_questions SET status = 'approved' WHERE id = ? AND status = 'pending'").bind(id).run();
    if (!r.meta.changes) return c.json({ error: stored('error', 'question not found') }, 404);
    emit(c, 'newscast.changed', { questions: true });
    return c.json({ ok: true }, 200);
  },
);

questionsRoutes.openapi(
  createRoute({
    method: 'delete', path: '/api/questions/{id}', tags: ['Newscast'], security: [{ Bearer: [] }],
    summary: "Decline a suggested question, or remove one of the family's questions (grown-ups)",
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: { description: 'removed', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } }, ...errors },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const r = await c.env.DB.prepare('DELETE FROM family_questions WHERE id = ?').bind(id).run();
    if (!r.meta.changes) return c.json({ error: stored('error', 'question not found') }, 404);
    emit(c, 'newscast.changed', { questions: true });
    return c.json({ ok: true }, 200);
  },
);
