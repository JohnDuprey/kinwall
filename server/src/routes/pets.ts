import { familyLang, msg, tm } from '../i18n.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { idsOf, validIds, people } from '../pets.ts';
import { requestKey } from '../auth.ts';
import { ChoreDaySchema, ErrorSchema } from '../schemas.ts';
import { household, todayInTz } from './members.ts';
import { readJobs, readLog } from '../upkeep.ts';
import { readFeatures } from './settings.ts';
import { choreInsert, type ChoreRow } from './chores.ts';
import { emit } from '../bus.ts';

const params = z.object({ id: z.string() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });
const error = { description: 'Not found or invalid care choices', content: json(ErrorSchema) };
const job = z.object({ id: z.string(), title: z.string(), petIds: z.array(z.string()), memberId: z.string().nullable(), nextDue: z.string().nullable(), status: z.string(), lastDone: z.object({ id: z.string(), doneOn: z.string(), memberId: z.string().nullable() }).nullable() });
const history = z.object({ id: z.string(), title: z.string(), petIds: z.array(z.string()), doneOn: z.string(), memberId: z.string().nullable() });
export const PetCareSchema = z.object({ date, chores: z.array(ChoreDaySchema), jobs: z.array(job), history: z.array(history) }).openapi('PetCare');
const starter = z.object({ key: z.string(), title: z.string(), emoji: z.string(), rrule: z.string(), dueTime: z.string().nullable() });
export const PetStartersSchema = z.array(starter);
const common = [{ key: 'food', title: msg('Feed {name}'), emoji: '🥣', rrule: 'FREQ=DAILY', dueTime: '08:00' }, { key: 'water', title: msg('Fresh water for {name}'), emoji: '💧', rrule: 'FREQ=DAILY', dueTime: null }];
const templates: Record<string, typeof common> = {
  dog: [...common, { key: 'walk', title: msg('Walk {name}'), emoji: '🐕', rrule: 'FREQ=DAILY', dueTime: null }],
  cat: [...common, { key: 'litter', title: msg('Scoop the litter for {name}'), emoji: '🐈', rrule: 'FREQ=DAILY', dueTime: null }],
  fish: [common[0], { key: 'tank', title: msg('Clean the tank for {name}'), emoji: '🐠', rrule: 'FREQ=WEEKLY', dueTime: null }],
  bird: [...common, { key: 'enclosure', title: msg('Clean the enclosure for {name}'), emoji: '🪶', rrule: 'FREQ=WEEKLY', dueTime: null }],
  smallAnimal: [...common, { key: 'enclosure', title: msg('Clean the enclosure for {name}'), emoji: '🐹', rrule: 'FREQ=WEEKLY', dueTime: null }],
  reptile: [...common, { key: 'enclosure', title: msg('Clean the enclosure for {name}'), emoji: '🦎', rrule: 'FREQ=WEEKLY', dueTime: null }], other: common,
};

/** Compose existing permission-aware reads. Never include health in a general care response. */
export function createPetsRoutes(app: ReturnType<typeof createRouter>) {
  const router = createRouter();
  router.openapi(createRoute({ method: 'get', path: '/api/pets/{id}/care', tags: ['Members'], summary: 'Nonmedical pet care for a household day; shared tasks keep their original completion identity', security: [{ Bearer: [] }], request: { params, query: z.object({ date: date.optional() }) }, responses: { 200: { description: 'care', content: json(PetCareSchema) }, 404: error } }), async c => {
    const { id } = c.req.valid('param');
    if (!(await validIds(c.env.DB, [id], 'pet'))) return c.json({ error: 'Pet not found.' }, 404);
    const { tz } = await household(c.env.DB);
    const day = c.req.valid('query').date ?? todayInTz(tz);
    const features = await readFeatures(c.env.DB);
    const response = features.chores ? await app.request(`/api/chores/day?date=${day}`, { headers: c.req.raw.headers }, c.env) : null;
    const chores = response?.ok ? z.array(ChoreDaySchema).parse(await response.json()).filter(chore => chore.petIds.includes(id)) : [];
    const key = await requestKey(c);
    const own = key?.scope === 'display' && key.owner !== 'shared' ? key.owner : null;
    const jobs = features.upkeep ? (await readJobs(c.env.DB, day, iso => todayInTz(tz, new Date(iso)))).filter(j => !j.archived && j.petIds?.includes(id) && (key?.scope !== 'display' || (own ? j.memberId === own : j.wallVisible))) : [];
    const entries = features.upkeep && key?.scope !== 'display' ? (await readLog(c.env.DB, { limit: 100 })).filter(e => e.petIds?.includes(id)) : [];
    return c.json({ date: day, chores, jobs: jobs.map(j => ({ id: j.id, title: j.title, petIds: j.petIds ?? [], memberId: j.memberId, nextDue: j.nextDue, status: j.status, lastDone: j.lastDone })), history: entries.map(e => ({ id: e.id, title: e.title, petIds: e.petIds ?? [], doneOn: e.doneOn, memberId: e.memberId })) }, 200);
  });
  router.openapi(createRoute({ method: 'get', path: '/api/pets/{id}/starters', tags: ['Members'], summary: 'Optional care suggestions for this pet type; edit schedules to match the family’s instructions', security: [{ Bearer: [] }], request: { params }, responses: { 200: { description: 'suggestions', content: json(PetStartersSchema) }, 404: error } }), async c => {
    const { id } = c.req.valid('param');
    const pet = await c.env.DB.prepare("SELECT name, pet_type FROM members WHERE id = ? AND kind = 'pet'").bind(id).first<{ name: string; pet_type: string }>();
    if (!pet) return c.json({ error: 'Pet not found.' }, 404);
    const lang = await familyLang(c.env.DB);
    const used = new Set((await c.env.DB.prepare('SELECT template_key FROM pet_starters WHERE member_id = ?').bind(id).all<{ template_key: string }>()).results.map(r => r.template_key));
    return c.json((templates[pet.pet_type] ?? common).filter(t => !used.has(t.key)).map(t => ({ ...t, title: tm(lang, t.title, { name: pet.name }) })), 200);
  });
  router.openapi(createRoute({ method: 'post', path: '/api/pets/{id}/starters', middleware: [people('body:tasks.memberId')] as const, tags: ['Members'], summary: 'Add selected editable pet care suggestions once; they become ordinary human-assigned chores', security: [{ Bearer: [] }], request: { params, body: { content: json(z.object({ tasks: z.array(starter.extend({ title: z.string().trim().min(1).max(200), rrule: z.enum(['FREQ=DAILY', 'FREQ=WEEKLY']), dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(), memberId: z.string().nullable(), points: z.number().int().min(0).max(100).default(0) })).max(20) })) } }, responses: { 201: { description: 'added', content: json(z.object({ added: z.number() })) }, 400: error, 404: error } }), async c => {
    const { id } = c.req.valid('param');
    const pet = await c.env.DB.prepare("SELECT pet_type FROM members WHERE id = ? AND kind = 'pet'").bind(id).first<{ pet_type: string }>();
    if (!pet) return c.json({ error: 'Pet not found.' }, 404);
    const tasks = c.req.valid('json').tasks;
    const available = new Set((templates[pet.pet_type] ?? common).map(t => t.key));
    if (!tasks.every(t => available.has(t.key)) || !(await validIds(c.env.DB, tasks.flatMap(t => t.memberId ? [t.memberId] : []), 'person'))) return c.json({ error: 'Choose care suggestions and people in your family.' }, 400);
    if (!(await readFeatures(c.env.DB)).chores) return c.json({ error: 'Chores are turned off.' }, 400);
    const { tz } = await household(c.env.DB);
    let added = 0;
    for (const t of tasks) {
      const prior = await c.env.DB.prepare('SELECT 1 FROM pet_starters WHERE member_id = ? AND template_key = ?').bind(id, t.key).first();
      if (prior) continue;
      const row: ChoreRow = { id: crypto.randomUUID(), title: t.title, emoji: t.emoji, member_id: t.memberId, points: t.points, rrule: t.rrule, due_date: todayInTz(tz), due_time: t.dueTime, active: 1, sort: 0, created_at: new Date().toISOString(), pet_ids: JSON.stringify([id]) };
      await c.env.DB.batch([choreInsert(c.env.DB, row), c.env.DB.prepare('INSERT INTO pet_starters (member_id, template_key, chore_id) VALUES (?,?,?)').bind(id, t.key, row.id)]);
      added++;
    }
    if (added) emit(c, 'chore.changed', { id });
    return c.json({ added }, 201);
  });
  return router;
}
