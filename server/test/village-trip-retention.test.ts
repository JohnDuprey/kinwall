import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptInvites } from './village-accept.ts';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createInvite, redeem, signMessage, flushVillage, groupIdFor } from '../src/village.ts';
import { decrypt } from '../src/crypto.ts';
import { isValidRrule } from '../src/recurrence.ts';
const KEY = 'village_fake_admin';
const peers = new Map<string, any>();
const offline = new Set<string>();
const deliveries: any[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
 const u = new URL(typeof input === 'string' ? input : input.url);
 if (!peers.has(u.origin) || offline.has(u.origin)) return new Response('{}', {status:503});
 if (u.pathname === '/api/village/inbox') deliveries.push({to:u.origin, msg:JSON.parse(init.body)});
 const p = peers.get(u.origin);
 return p.app.request(u.pathname+u.search, init, p.env);
}) as typeof fetch;
let seq=0;
async function family() {
 const origin = `http://localhost:${19100+(++seq)}`;
 const db:any = openDb(':memory:'); applyMigrations(db, './migrations');
 const env:any = {DB:db,ADMIN_API_KEY:KEY,ENCRYPTION_KEY:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',PUBLIC_URL:origin,ALLOW_PRIVATE_VILLAGE_URLS:'1'};
 const app = createApp();
 const send = async (method:string,path:string,body?:any,extra:any={}) => {
  const r = await app.request(path,{method,headers:{Authorization:`Bearer ${KEY}`,'Content-Type':'application/json',...extra},body:body===undefined?undefined:JSON.stringify(body)},env);
  return {status:r.status,body:await r.json() as any};
 };
 const f = {origin,db,env,app,send}; peers.set(origin,f);
 const features=(await send('GET','/api/settings')).body.features;
 await send('PATCH','/api/settings',{familyName:'Our Family',features:{...features,village:true,trips:true}});
 await send('PUT', '/api/village/name', { name: `Family at ${new URL(origin).host}` }); // the name other families see, confirmed
 return f;
}
async function link(a:any,b:any) {
 const j=await b.send('POST','/api/village/join',{invite:(await a.send('POST','/api/village/invites')).body.invite}); assert.equal(j.status,201);
 const row=(await a.send('GET','/api/village')).body.links.find((l:any)=>l.url===b.origin);
 assert.equal((await a.send('POST',`/api/village/links/${row.id}/accept`)).status,200);
 return {onA:row.id,onB:j.body.id};
}
async function token(a:any,b:any) {const r=await a.db.prepare('SELECT id,their_token FROM village_links WHERE url=?').bind(b.origin).first();return decrypt(a.env,r.their_token,`village:${r.id}`);}
async function inbox(to:any,from:any,m:any) {const r=await to.app.request('/api/village/inbox',{method:'POST',headers:{Authorization:`Bearer ${await token(from,to)}`,'Content-Type':'application/json'},body:JSON.stringify(await signMessage(from.env,m))},to.env);return r.status;}
async function settle() {await new Promise(r=>setTimeout(r,80));}
async function group(a:any, b:any, id:string) {const g=(await a.send('POST','/api/village/groups',{name:'Family',color:'#336699'})).body;await a.send('PUT',`/api/village/groups/${g.id}/families/${id}`);await settle();return g;}
const stamp=()=>new Date().toISOString();
const event=()=>({id:crypto.randomUUID(),title:'Picnic',start:'2027-01-15T15:00:00.000Z',end:'2027-01-15T16:00:00.000Z',allDay:false,location:null});

test('only a neutral header and own additions enter MCP after unsharing',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 const t=(await a.send('POST','/api/trips',{title:'Lake week',location:'Cabin area',startDate:'2027-06-01',endDate:'2027-06-03'})).body;
 await a.send('PUT',`/api/trips/${t.id}/village`,{groupId:g.id});await settle();await acceptInvites(b);await settle();
 const copy=(await b.send('GET','/api/trips')).body.find((v:any)=>v.title==='Lake week');assert.ok(copy);
 await b.send('POST',`/api/trips/${copy.id}/items`,{kind:'activity',title:'Picnic',date:'2027-06-02',revision:copy.revision});await settle();
 assert.equal((await b.send('GET','/api/trips',undefined,{'X-Kinwall-Source':'mcp'})).body.length,0);
 await a.send('DELETE',`/api/trips/${t.id}/village`);await settle();
 const mcp=(await b.send('GET','/api/trips',undefined,{'X-Kinwall-Source':'mcp'})).body;
 assert.ok(mcp.some((v:any)=>v.title==='Trip'&&v.location===null&&v.startDate==='2027-06-02'));
 assert.ok(!JSON.stringify(mcp).includes('Lake week'));
 assert.ok(!JSON.stringify(mcp).includes('Cabin area'));
});
