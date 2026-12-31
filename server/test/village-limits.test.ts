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

test('a blocked family cannot send through an independent linked hub',async()=>{
 const h=await family(), b=await family(), m=await family();const hb=await link(h,b);const hm=await link(h,m);const bm=await link(b,m);
 const g=await group(h,b,hb.onA);await h.send('PUT',`/api/village/groups/${g.id}/families/${hm.onA}`);await settle();
 await b.send('POST',`/api/village/links/${bm.onA}/block`);await settle();
 assert.equal(await inbox(h,m,{type:'event',groupId:g.id,family:{url:m.origin,name:'Our Family'},updatedAt:stamp(),event:event()}),200);await settle();
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n,0);
});


test('arbitrary deletion IDs cannot exceed a permanent replay fence',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 a.db.prepare("UPDATE village_limits SET maximum=2 WHERE name='seen_link'").run(); // markers are charged to the link they came through
 for(let i=0;i<3;i++) assert.equal(await inbox(a,b,{type:'event.removed',groupId:g.id,eventId:crypto.randomUUID(),family:{url:b.origin,name:'Our Family'}}),i<2?200:429);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_seen').first().n,2);
});


test('shared repeat validator rejects nonpositive intervals',()=>{
 assert.equal(isValidRrule('FREQ=DAILY;INTERVAL=0'),false);
 assert.equal(isValidRrule('FREQ=DAILY;INTERVAL=-1'),false);
});

test('a signed unsafe recurrence rule is not persisted',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 const ev={...event(),rrule:'FREQ=DAILY;INTERVAL=-1',tz:'UTC'};
 assert.equal(await inbox(a,b,{type:'event',groupId:g.id,family:{url:b.origin,name:'Our Family'},updatedAt:stamp(),event:ev}),200);
 assert.equal(a.db.prepare('SELECT rrule FROM events WHERE external_id=?').bind(ev.id).first(),null);
});


test('group churn cleans generated categories',async()=>{
 const a=await family(),b=await family();await link(a,b);
 const before=b.db.prepare('SELECT count(*) n FROM categories').first().n;
 for(let i=0;i<3;i++){
  const nonce=crypto.randomUUID();const id=await groupIdFor(a.origin,nonce);
  assert.equal(await inbox(b,a,{type:'group',group:{id,nonce,name:'Family',color:'#336699',emoji:null,families:[{url:a.origin,name:'Our Family'},{url:b.origin,name:'Our Family'}]}}),200);
  assert.equal(await inbox(b,a,{type:'group.removed',groupId:id}),200);
 }
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_groups').first().n,0);
 assert.equal(b.db.prepare('SELECT count(*) n FROM categories').first().n,before);
});

test('tombstone scopes saturate permanently without evicting replay markers', async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 a.db.prepare("UPDATE village_limits SET maximum=3 WHERE name='seen_link'").run();
 const removed=event();
 for(let i=0;i<3;i++) assert.equal(await inbox(a,b,{type:'event.removed',groupId:g.id,eventId:i===0?removed.id:crypto.randomUUID(),family:{url:b.origin,name:'Our Family'}}),200);
 assert.equal(await inbox(a,b,{type:'event.removed',groupId:g.id,eventId:crypto.randomUUID(),family:{url:b.origin,name:'Our Family'}}),429);
 assert.equal(await inbox(a,b,{type:'event',groupId:g.id,event:removed,updatedAt:stamp(),family:{url:b.origin,name:'Our Family'}}),429);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_seen').first().n,3);
 // Removing/recreating the same group cannot reset the replay fence.
 await a.send('DELETE',`/api/village/groups/${g.id}`);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_seen').first().n,3);
});

test('another group member cannot preclaim an event or trip author id', async()=>{
 const h=await family(),a=await family(),b=await family();const ha=await link(h,a),hb=await link(h,b);
 const g=await group(h,a,ha.onA);await h.send('PUT',`/api/village/groups/${g.id}/families/${hb.onA}`);await settle();
 const ev=event();
 for(const f of [a,b]) assert.equal(await inbox(h,f,{type:'event',groupId:g.id,event:{...ev,title:f===a?'Picnic':'Hike'},updatedAt:stamp(),family:{url:f.origin,name:'Our Family'}}),200);
 assert.equal(h.db.prepare("SELECT count(*) n FROM village_events WHERE kind='event'").first().n,2);
 const id=crypto.randomUUID();
 for(const f of [a,b]) assert.equal(await inbox(h,f,{type:'trip.invite',groupId:g.id,tripId:id,invitee:h.origin,invitedAt:stamp(),updatedAt:stamp(),trip:{title:'Trip'},family:{url:f.origin,name:'Our Family'}}),200);
 await acceptInvites(h);
 for(const f of [a,b]) assert.equal(await inbox(h,f,{type:'trip',groupId:g.id,trip:{id,title:'Trip',status:'idea'},updatedAt:stamp(),family:{url:f.origin,name:'Our Family'}}),200);
 assert.equal(h.db.prepare("SELECT count(*) n FROM village_events WHERE kind='trip'").first().n,2);
 const target=h.db.prepare('SELECT event_id FROM village_events WHERE owner=? AND kind=?').bind(b.origin,'event').first();
 await h.send('POST',`/api/events/${target.event_id}/village/comments`,{body:'Our picnic'});await settle();
 const signed=h.db.prepare("SELECT message FROM village_outbox WHERE json_extract(message,'$.type')='comment'").first();
 if(signed) assert.equal(JSON.parse(signed.message).eventFamily,b.origin);
});

test('ISO versions reject loose dates and normalize offsets before comparing',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);const ev=event();
 assert.equal(await inbox(a,b,{type:'event',groupId:g.id,event:ev,updatedAt:'December 30, 2026',family:{url:b.origin,name:'Our Family'}}),400);
 assert.equal(await inbox(a,b,{type:'event',groupId:g.id,event:ev,updatedAt:'2026-02-30T00:00:00Z',family:{url:b.origin,name:'Our Family'}}),400);
 assert.equal(await inbox(a,b,{type:'event',groupId:g.id,event:ev,updatedAt:'2026-01-02T01:00:00+01:00',family:{url:b.origin,name:'Our Family'}}),200);
 assert.equal(await inbox(a,b,{type:'event',groupId:g.id,event:{...ev,title:'Earlier'},updatedAt:'2026-01-01T23:30:00Z',family:{url:b.origin,name:'Our Family'}}),200);
 assert.equal(a.db.prepare('SELECT title FROM events WHERE external_id=?').bind(ev.id).first().title,'Picnic');
});

test('parent chooses each third-party group after blocking, with no default', async()=>{
 const h=await family(),b=await family(),m=await family();const hb=await link(h,b),hm=await link(h,m),bm=await link(b,m);
 const g=await group(h,b,hb.onA);await h.send('PUT',`/api/village/groups/${g.id}/families/${hm.onA}`);await settle();
 const ev=event();await inbox(h,m,{type:'event',groupId:g.id,event:ev,updatedAt:stamp(),family:{url:m.origin,name:'Our Family'}});await settle();
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n,1);
 await b.send('POST',`/api/village/links/${bm.onA}/block`);await settle();
 const pending=(await b.send('GET','/api/village')).body.blocks;
 assert.equal(pending.length,1);assert.equal(pending[0].choice,null);
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n,0);
 assert.equal((await b.send('PUT',`/api/village/groups/${g.id}/block-choice`,{family:m.origin,choice:'stay'})).status,200);
 assert.equal((await b.send('GET','/api/village')).body.blocks[0].choice,'stay');
 await inbox(h,m,{type:'event',groupId:g.id,event:event(),updatedAt:stamp(),family:{url:m.origin,name:'Our Family'}});await settle();
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n,0);
 await b.send('DELETE',`/api/village/links/${bm.onA}`); // Unblock never restores removed content.
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n,0);
 // It does end the question: their new shares are welcome again, and leaving is the usual Leave group.
 assert.equal((await b.send('PUT',`/api/village/groups/${g.id}/block-choice`,{family:m.origin,choice:'leave'})).status,404);
 assert.equal((await b.send('DELETE',`/api/village/groups/${g.id}`)).status,200);
 assert.equal((await b.send('GET','/api/village')).body.groups.length,0);
});

test('small retained-event, notification and outbox caps hold under create/delete churn',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 a.db.prepare("UPDATE village_limits SET maximum=2 WHERE name IN ('events_group','notifications','outbox_link')").run();
 for(let i=0;i<3;i++) {
  const status=await inbox(a,b,{type:'event',groupId:g.id,event:event(),updatedAt:stamp(),family:{url:b.origin,name:'Our Family'}});
  assert.equal(status,i<2?200:429);
 }
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_events').first().n,2);
 assert.ok(a.db.prepare("SELECT count(*) n FROM notifications WHERE kind='village'").first().n<=2);
 offline.add(b.origin);
 const {send}=await import('../src/village.ts');
 for(let i=0;i<5;i++) await send(a.env,undefined,ab.onA,{type:'family.removed',groupId:g.id,family:{url:`http://localhost:${19500+i}`,name:'Our Family'}});
 await settle();
 assert.ok(a.db.prepare('SELECT count(*) n FROM village_outbox').first().n<=2);
 offline.delete(b.origin);
});



test('a stored invalid Village repeat is skipped without hiding safe events',async()=>{
 const a=await family(),b=await family();const ab=await link(a,b);const g=await group(a,b,ab.onA);
 const bad=event(),good=event();
 for(const ev of [bad,good]) await inbox(a,b,{type:'event',groupId:g.id,event:ev,updatedAt:stamp(),family:{url:b.origin,name:'Our Family'}});
 a.db.prepare("UPDATE events SET rrule='FREQ=SECONDLY' WHERE external_id=?").bind(bad.id).run();
 const found=(await a.send('GET','/api/events?from=2027-01-01&to=2027-01-31')).body;
 assert.ok(found.some((e:any)=>e.externalId===good.id || e.id===a.db.prepare('SELECT id FROM events WHERE external_id=?').bind(good.id).first().id));
 assert.ok(!found.some((e:any)=>e.id===a.db.prepare('SELECT id FROM events WHERE external_id=?').bind(bad.id).first().id));
});

test('a blocked family added later to a third-party group creates a pending choice and parent note',async()=>{
 const h=await family(),b=await family(),m=await family();const hb=await link(h,b),hm=await link(h,m),bm=await link(b,m);
 const g=await group(h,b,hb.onA);await b.send('POST',`/api/village/links/${bm.onA}/block`);await settle();
 assert.equal((await b.send('GET','/api/village')).body.blocks.length,0);
 await h.send('PUT',`/api/village/groups/${g.id}/families/${hm.onA}`);await settle();
 const blocks=(await b.send('GET','/api/village')).body.blocks;assert.equal(blocks.length,1);assert.equal(blocks[0].choice,null);
 assert.ok(b.db.prepare("SELECT 1 FROM notifications WHERE kind='village' AND village_origin=? AND village_group=?").bind(m.origin,g.id).first());
});

test('one family at its own limit cannot lock the other families out of a group',async()=>{
 const h=await family(),b=await family(),m=await family();const hb=await link(h,b),hm=await link(h,m);
 const g=await group(h,b,hb.onA);await h.send('PUT',`/api/village/groups/${g.id}/families/${hm.onA}`);await settle();
 // Shipped limits keep one family well under its group's limit.
 const lim=(n:string)=>h.db.prepare('SELECT maximum FROM village_limits WHERE name=?').bind(n).first().maximum;
 for(const k of ['events','comments','parts']) assert.ok(lim(`${k}_origin`)*4<=lim(`${k}_group`),k);
 assert.ok(lim('seen_link_origin')*4<=lim('seen_link'));
 h.db.prepare("UPDATE village_limits SET maximum=1 WHERE name IN ('events_origin','seen_link_origin')").run();
 const said=(f:any)=>({url:f.origin,name:'Our Family'});
 assert.equal(await inbox(h,m,{type:'event',groupId:g.id,event:event(),updatedAt:stamp(),family:said(m)}),200);
 assert.equal(await inbox(h,m,{type:'event',groupId:g.id,event:event(),updatedAt:stamp(),family:said(m)}),429);
 assert.equal(await inbox(h,b,{type:'event',groupId:g.id,event:event(),updatedAt:stamp(),family:said(b)}),200);
 assert.equal(await inbox(h,m,{type:'event.removed',groupId:g.id,eventId:crypto.randomUUID(),family:said(m)}),200);
 assert.equal(await inbox(h,m,{type:'event.removed',groupId:g.id,eventId:crypto.randomUUID(),family:said(m)}),429);
 assert.equal(await inbox(h,b,{type:'event.removed',groupId:g.id,eventId:crypto.randomUUID(),family:said(b)}),200);
});

test('while a block question is unanswered the group is hidden and nothing is shared into it',async()=>{
 const h=await family(),b=await family(),m=await family();const hb=await link(h,b),hm=await link(h,m),bm=await link(b,m);
 const g=await group(h,b,hb.onA);await h.send('PUT',`/api/village/groups/${g.id}/families/${hm.onA}`);await settle();
 const hubCal=(await h.send('POST','/api/calendars',{kind:'local',name:'Family'})).body;
 const hubEv=(await h.send('POST','/api/events',{calendarId:hubCal.id,title:'Hub picnic',start:'2027-01-15T15:00:00Z',end:'2027-01-15T16:00:00Z',allDay:false})).body;
 await h.send('PUT',`/api/events/${hubEv.id}/village`,{groupId:g.id});await settle();
 const titles=async()=>(await b.send('GET','/api/events?from=2027-01-01&to=2027-01-31')).body.map((e:any)=>e.title);
 assert.ok((await titles()).includes('Hub picnic'));
 await b.send('POST',`/api/village/links/${bm.onA}/block`);await settle();
 assert.equal((await b.send('GET','/api/village')).body.blocks[0].choice,null);
 assert.ok(!(await titles()).includes('Hub picnic'));
 const cal=(await b.send('POST','/api/calendars',{kind:'local',name:'Family'})).body;
 const ev=(await b.send('POST','/api/events',{calendarId:cal.id,title:'Ours while pending',start:'2027-01-16T15:00:00Z',end:'2027-01-16T16:00:00Z',allDay:false})).body;
 await b.send('PUT',`/api/events/${ev.id}/village`,{groupId:g.id});await settle();
 assert.equal(b.db.prepare("SELECT count(*) n FROM village_outbox WHERE json_extract(message,'$.type')='event'").first().n,0);
 assert.equal(h.db.prepare('SELECT count(*) n FROM events WHERE title=?').bind('Ours while pending').first().n,0);
 assert.equal((await b.send('PUT',`/api/village/groups/${g.id}/block-choice`,{family:m.origin,choice:'stay'})).status,200);
 assert.ok((await titles()).includes('Hub picnic'));
});
