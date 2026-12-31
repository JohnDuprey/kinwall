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

test('removing an offline group member cancels queued content',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);await settle();
 offline.add(b.origin);
 const cal=(await a.send('POST','/api/calendars',{kind:'local',name:'Family'})).body;
 const ev=(await a.send('POST','/api/events',{calendarId:cal.id,title:'Picnic pending removal',start:'2027-01-15T15:00:00Z',end:'2027-01-15T16:00:00Z',allDay:false})).body;
 await a.send('PUT',`/api/events/${ev.id}/village`,{groupId:g.id});await settle();
 assert.equal((await a.send('DELETE',`/api/village/groups/${g.id}/families/${ab.onA}`)).status,200);await settle();
 assert.ok(!a.db.prepare("SELECT 1 FROM village_outbox WHERE link_id=? AND json_extract(message,'$.type')='event'").bind(ab.onA).first());
 offline.delete(b.origin);a.db.prepare("UPDATE village_outbox SET next_at='2000-01-01'").run();
 const mark=deliveries.length;await flushVillage(a.env);
 assert.ok(!deliveries.slice(mark).some(d=>d.to===b.origin&&d.msg.type==='event'));
});

test('failed unlink notification retries after peer returns',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);await group(a,b,ab.onA);
 offline.add(b.origin);assert.equal((await a.send('POST',`/api/village/links/${ab.onA}/block`)).status,200);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_outbox').first().n,0);
 offline.delete(b.origin);a.db.prepare("UPDATE village_revocations SET next_at='2000-01-01'").run();await flushVillage(a.env);
 assert.equal((await b.send('GET','/api/village')).body.groups.length,0);
 assert.equal((await b.send('GET','/api/village')).body.links.length,0);
});

test('queued trip snapshots disappear when switches turn off or sharing stops', async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 let trip=(await a.send('POST','/api/trips',{title:'Lake week'})).body;
 trip=(await a.send('POST',`/api/trips/${trip.id}/legs`,{mode:'drive',from:'Home',to:'Cabin',revision:trip.revision})).body;
 assert.equal((await a.send('PUT',`/api/trips/${trip.id}/village`,{groupId:g.id,legs:true})).status,200);await settle();
 await acceptInvites(b);await settle();
 offline.add(b.origin);
 trip=(await a.send('GET',`/api/trips/${trip.id}`)).body;
 trip=(await a.send('PATCH',`/api/trips/${trip.id}`,{title:'Lake week!',revision:trip.revision})).body;await settle();
 assert.ok(a.db.prepare("SELECT 1 FROM village_outbox WHERE json_array_length(message,'$.trip.legs')>0").first());
 await a.send('PUT',`/api/trips/${trip.id}/village`,{groupId:g.id,legs:false});await settle();
 assert.equal(a.db.prepare("SELECT 1 FROM village_outbox WHERE json_array_length(message,'$.trip.legs')>0").first(),null);
 assert.equal(a.db.prepare("SELECT count(*) n FROM village_outbox WHERE json_extract(message,'$.type')='trip'").first().n,1);
 await a.send('DELETE',`/api/trips/${trip.id}/village`);await settle();
 assert.equal(a.db.prepare("SELECT 1 FROM village_outbox WHERE json_extract(message,'$.type')='trip'").first(),null);
 assert.ok(a.db.prepare("SELECT 1 FROM village_outbox WHERE json_extract(message,'$.type')='trip.removed'").first());
 offline.delete(b.origin);
});

test('delivery cancels unread bodies and revocation jobs expire without retaining endpoints',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);await settle();
 const routed=globalThis.fetch;let canceled=0;
 globalThis.fetch=(async(input:any,init:any)=>{
  if(String(input)===b.origin+'/api/village/inbox')return new Response(new ReadableStream({cancel(){canceled++;}}),{status:200});
  return routed(input,init);
 }) as typeof fetch;
 try {
  const {send}=await import('../src/village.ts');await send(a.env,undefined,ab.onA,{type:'family.removed',groupId:g.id,family:{url:b.origin,name:'Our Family'}});await settle();
  assert.equal(canceled,1);
 }finally{globalThis.fetch=routed;}
 offline.add(b.origin);await a.send('DELETE',`/api/village/links/${ab.onA}`);await settle();
 const job=a.db.prepare('SELECT secret FROM village_revocations').first();assert.ok(job);assert.ok(!job.secret.includes(b.origin));
 a.db.prepare("UPDATE village_revocations SET expires_at='2000-01-01'").run();await flushVillage(a.env);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_revocations').first().n,0);
 offline.delete(b.origin);
});

test('delivery batches give another group a turn behind a busy group',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);await settle();
 const groups=Array.from({length:5},()=>crypto.randomUUID());
 for(let g=0;g<5;g++)for(let i=0;i<(g===0?12:1);i++)a.db.prepare('INSERT INTO village_outbox (id,link_id,message,group_id,next_at,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),ab.onA,JSON.stringify({type:'family.removed',groupId:groups[g],family:{url:a.origin,name:'Our Family'}}),groups[g],'2000-01-01',`2020-01-0${g+1}`).run();
 const before=deliveries.length;await flushVillage(a.env);
 const sent=deliveries.slice(before).map(d=>d.msg.groupId);assert.equal(sent.length,16,'one wake sends four turns of four');
 assert.equal(new Set(sent.slice(0,4)).size,4,'the first turn goes to four groups');
 assert.equal(new Set(sent.slice(0,8)).size,5,'the fifth group gets a turn before the busy group drains');
});

test('a removal replaces a queued future version and cannot be replaced by late content',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);offline.add(b.origin);
 const cal=(await a.send('POST','/api/calendars',{kind:'local',name:'Family'})).body;
 const ev=(await a.send('POST','/api/events',{calendarId:cal.id,title:'Picnic',start:'2027-01-15T15:00:00Z',end:'2027-01-15T16:00:00Z',allDay:false})).body;
 await a.send('PUT',`/api/events/${ev.id}/village`,{groupId:g.id});await settle();
 const share=a.db.prepare('SELECT * FROM village_events WHERE event_id=?').bind(ev.id).first();
 const future=new Date(Date.now()+3600000).toISOString();
 a.db.prepare("UPDATE village_outbox SET version=?,message=json_set(message,'$.updatedAt',?) WHERE json_extract(message,'$.type')='event'").bind(future,future).run();
 const {send}=await import('../src/village.ts');
 await send(a.env,undefined,ab.onA,{type:'event.removed',groupId:g.id,eventId:share.share_id,eventFamily:a.origin,family:{url:a.origin,name:'Our Family'}});await settle();
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_outbox').first().n,1);
 assert.equal(JSON.parse(a.db.prepare('SELECT message FROM village_outbox').first().message).type,'event.removed');
 await send(a.env,undefined,ab.onA,{type:'event',groupId:g.id,updatedAt:future,event:{...event(),id:share.share_id},family:{url:a.origin,name:'Our Family'}});await settle();
 assert.equal(JSON.parse(a.db.prepare('SELECT message FROM village_outbox').first().message).type,'event.removed');
 offline.delete(b.origin);
});
