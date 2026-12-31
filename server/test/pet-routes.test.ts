// Walks every route that changes something and names a family member, and sends a pet where a
// person belongs (and a person where a task's petIds belong). A route either lists the field as a pet subject below, or refuses the pet with
// people() (src/pets.ts). A new route that names a member fails here until someone decides which.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { NOT_A_PERSON, NOT_PETS } from '../src/pets.ts';
import { FeaturesSchema } from '../src/schemas.ts';
import type { Env } from '../src/env.ts';

/** Fields that look like a member but name something else. */
const NOT_MEMBERS = new Set([
  'childId', // a trip's own items, stops and stays
  'packId', // a sticker pack
  'cookBy', // a meal kit's cook-by day
  'linkId', // a family linked in the village ("linKId" isn't a kid)
]);

/** Where a pet is the subject, not a person acting: "METHOD /path field". */
const PET_SUBJECTS = new Set([
  'POST /api/calendars memberId', 'POST /api/calendars memberIds', 'PATCH /api/calendars/{id} memberId', 'PATCH /api/calendars/{id} memberIds',
  'POST /api/contacts memberIds', 'PATCH /api/contacts/{id} memberIds', 'POST /api/contacts/import contacts.memberIds', 'POST /api/contacts/import/preview contacts.memberIds',
  'POST /api/events memberIds', 'PATCH /api/events/{id} memberIds', 'POST /api/inbox/{id}/sort event.memberIds',
  'POST /api/medications memberId',
  'PATCH /api/photos/{id} memberId',
  'POST /api/trackers memberId', 'PATCH /api/trackers/{id} memberId', // a reading log refuses pets in the route (pets.test.ts)
  'POST /api/lists/{id}/items forMemberIds', 'PATCH /api/lists/{id}/items/{itemId} forMemberIds',
  'PATCH /api/members/{id} id', 'DELETE /api/members/{id} id', 'PUT /api/members/{id}/avatar id', 'PUT /api/members/{id}/picture id', 'DELETE /api/members/{id}/picture id',
  'PUT /api/members/{id}/language id', 'POST /api/members/{id}/birthday-welcome id', 'POST /api/members/{id}/birthday-welcome/dismiss id',
]);

const LOOKS_LIKE_MEMBER = /member|owner|voter|eater|cook|assignee|doneBy|createdBy|kid|child|^by$|recipient|player|people|person|who/i;
const MEMBER_PATHS = /^\/api\/(members|school\/(kids|lunch|days))\//;

type Schema = { $ref?: string; type?: string | string[]; items?: Schema; properties?: Record<string, Schema>; allOf?: Schema[]; anyOf?: Schema[]; oneOf?: Schema[] };
type Field = { at: 'path' | 'query' | 'body'; path: string[]; many: boolean; pets?: boolean };

test('pets: every route that needs a person refuses a pet, and pet subjects refuse people', async () => {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: 'kw_fake_routes_admin', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { Authorization: 'Bearer kw_fake_routes_admin', 'Content-Type': 'application/json', 'Accept-Language': 'en' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
  // Every area on, so a feature switch can't hide a route from the walk.
  assert.equal((await call('PATCH', '/api/settings', { features: Object.fromEntries(Object.keys(FeaturesSchema.shape).map((k) => [k, true])) })).status, 200);
  const alex = await (await call('POST', '/api/members', { name: 'Alex', color: '#123456', grownUp: true })).json() as { id: string };
  const pet = await (await call('POST', '/api/members', { name: 'Mochi', color: '#c9a27e', kind: 'pet', petType: 'dog', caregiverIds: [alex.id] })).json() as { id: string };
  assert.ok(pet.id);
  const doc = await (await app.request('/openapi.json', {}, env)).json() as { paths: Record<string, Record<string, { parameters?: { name: string; in: string }[]; requestBody?: { content?: Record<string, { schema: Schema }> } }>>; components: { schemas: Record<string, Schema> } };
  const resolve = (s: Schema | undefined): Schema | undefined => s?.$ref ? doc.components.schemas[s.$ref.split('/').pop()!] : s;
  const fields = (s: Schema | undefined, path: string[], out: Field[], depth = 0) => {
    s = resolve(s);
    if (!s || depth > 8) return;
    for (const alt of [...(s.allOf ?? []), ...(s.anyOf ?? []), ...(s.oneOf ?? [])]) fields(alt, path, out, depth + 1);
    if (s.items) fields(s.items, path, out, depth + 1);
    for (const [key, value] of Object.entries(s.properties ?? {})) {
      const v = resolve(value)!;
      const leaf = [v.type, resolve(v.items)?.type].flat().includes('string') && !resolve(v.items)?.properties;
      if (leaf && key === 'petIds') out.push({ at: 'body', path: [...path, key], many: true, pets: true });
      else if (leaf && LOOKS_LIKE_MEMBER.test(key) && !NOT_MEMBERS.has(key)) out.push({ at: 'body', path: [...path, key], many: [v.type].flat().includes('array') });
      else fields(v, [...path, key], out, depth + 1);
    }
  };
  const failures: string[] = [];
  let probed = 0;
  for (const [route, ops] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(ops)) {
      if (method === 'get' || route === '/api/import') continue; // the import checks a whole family file (pets.test.ts)
      const found: Field[] = [];
      for (const p of op.parameters ?? []) {
        if (p.in !== 'path' && p.in !== 'query') continue;
        if ((LOOKS_LIKE_MEMBER.test(p.name) && !NOT_MEMBERS.has(p.name)) || (p.in === 'path' && p.name === 'id' && MEMBER_PATHS.test(route))) found.push({ at: p.in, path: [p.name], many: false });
      }
      fields(op.requestBody?.content?.['application/json']?.schema, [], found);
      for (const f of found) {
        const name = `${method.toUpperCase()} ${route} ${f.path.join('.')}`;
        if (!f.pets && PET_SUBJECTS.has(name)) continue;
        const id = f.pets ? alex.id : pet.id; // a person where pets belong, or a pet where a person does
        probed++;
        let url = route.replace(/\{(\w+)\}/g, (_, p) => (f.at === 'path' && p === f.path[0] ? id : 'x'));
        if (f.at === 'query') url += `?${f.path[0]}=${id}`;
        let body: unknown = f.many ? [id] : id;
        if (f.at === 'body') for (const key of [...f.path].reverse()) body = { [key]: body };
        else body = {};
        const res = await call(method.toUpperCase(), url, body);
        const error = res.status === 400 ? ((await res.json()) as { error?: string }).error : undefined;
        if (error !== (f.pets ? NOT_PETS : NOT_A_PERSON)) failures.push(`${name} → ${res.status}`);
      }
    }
  }
  assert.ok(probed > 50, `probed only ${probed} fields`);
  assert.deepEqual(failures, [], 'Each of these needs people(...) on its route, or a PET_SUBJECTS entry if a pet really is its subject');
});
