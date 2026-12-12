import { testLibraryJson } from './openlibrary-fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { mcpToolsRegistered } from '../src/mcp.ts';
import type { Env } from '../src/env.ts';

// Every /mcp request used to build all ~200 tools (schemas included) before answering, which on a
// Cloudflare Free plan's 10 ms CPU budget failed most tool calls under load. These pin that a call
// builds only the tool it runs, that the tool list is built once per process, and that what
// clients see is unchanged.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_KEY = 'fc_test_admin_key';

function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(__dirname, '..', 'migrations'));
  const env: Env = { DB: db as unknown as D1Database, OPEN_LIBRARY_JSON: testLibraryJson(), ADMIN_API_KEY: ADMIN_KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  let id = 1;
  const post = (body: unknown, accept = 'application/json, text/event-stream') => app.request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept, Authorization: `Bearer ${ADMIN_KEY}` },
    body: JSON.stringify(body),
  }, env);
  const rpc = async (method: string, params: unknown = {}) => (await post({ jsonrpc: '2.0', id: id++, method, params })).json() as Promise<any>;
  return { post, rpc };
}

test('mcp: a tool call builds only the tool it runs', async () => {
  const { rpc } = setup();
  await rpc('tools/list');
  const before = mcpToolsRegistered();
  const res = await rpc('tools/call', { name: 'get_household', arguments: {} });
  assert.notEqual(res.result.isError, true);
  assert.ok(mcpToolsRegistered() - before <= 2, `built ${mcpToolsRegistered() - before} tools for one call`);
});

test('mcp: tools/list is built once and stays the same', async () => {
  const { rpc } = setup();
  const first = await rpc('tools/list');
  const before = mcpToolsRegistered();
  const second = await rpc('tools/list');
  assert.ok(mcpToolsRegistered() - before <= 2, `rebuilt ${mcpToolsRegistered() - before} tools for a repeat list`);
  assert.ok(first.result.tools.length > 150);
  assert.deepEqual(second.result, first.result);
  assert.equal(second.id, first.id + 1);
  assert.equal(second.jsonrpc, '2.0');
  for (const t of second.result.tools) assert.ok(!JSON.stringify(t.outputSchema ?? {}).includes('"additionalProperties":false'), t.name);
});

test('mcp: a tool that does not exist is still an error result', async () => {
  const { rpc } = setup();
  const res = await rpc('tools/call', { name: 'no_such_tool', arguments: {} });
  const failed = res.error !== undefined || res.result?.isError === true;
  assert.ok(failed, JSON.stringify(res));
  assert.match(JSON.stringify(res), /no_such_tool/);
});

test('mcp: initialize still offers tools and prompts, and prompts still work', async () => {
  const { rpc } = setup();
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.ok(init.result.capabilities.tools);
  assert.ok(init.result.capabilities.prompts);
  const prompts = await rpc('prompts/list');
  assert.ok(prompts.result.prompts.some((p: any) => p.name === 'tag_my_recipes'));
});

test('mcp: a client that refuses event streams is still told no, even for a cached list', async () => {
  const { rpc, post } = setup();
  await rpc('tools/list');
  const res = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, 'text/html');
  assert.equal(res.status, 406);
});

test('mcp: overlapping calls each run with their own key', async () => {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(__dirname, '..', 'migrations'));
  const env: Env = { DB: db as unknown as D1Database, OPEN_LIBRARY_JSON: testLibraryJson(), ADMIN_API_KEY: ADMIN_KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const headers = (key: string) => ({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${key}` });
  const display = await (await app.request('/api/keys', { method: 'POST', headers: headers(ADMIN_KEY), body: JSON.stringify({ name: 'Kitchen', scope: 'display' }) }, env)).json() as any;
  const addMember = async (key: string, name: string) => (await app.request('/mcp', {
    method: 'POST', headers: headers(key),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_member', arguments: { name, color: '#3b82f6' } } }),
  }, env)).json() as any;
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => i % 2 ? addMember(display.key, `Leo ${i}`) : addMember(ADMIN_KEY, `Maya ${i}`)));
  results.forEach((r: any, i: number) => assert.equal(r.result.isError === true, i % 2 === 1, `call ${i}: ${JSON.stringify(r.result.content)}`));
  const members = await (await app.request('/api/members', { headers: headers(ADMIN_KEY) }, env)).json() as any[];
  assert.deepEqual(members.map(m => m.name).sort(), ['Maya 0', 'Maya 2', 'Maya 4', 'Maya 6', 'Maya 8']);
});
