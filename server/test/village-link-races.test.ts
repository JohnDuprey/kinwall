import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('one invite refuses a concurrent second redemption',async()=>{
 const a=await family();const {invite}=await createInvite(a.env);const code=new URLSearchParams(invite.split('?')[1]).get('code');
 const results=await Promise.all([19201,19202].map(p=>redeem(a.env,{code,url:`http://localhost:${p}`,name:'Our Family',replyCode:'FAKE-REPLY'},'test')));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_links').first().n,1);
});

test('pending confirmation cannot clear a local block',async()=>{
 const a=await family(),b=await family();
 await b.send('POST','/api/village/join',{invite:(await a.send('POST','/api/village/invites')).body.invite});
 const l=(await a.send('GET','/api/village')).body.links[0];
 const routed=globalThis.fetch;
 let reached!:()=>void, release!:()=>void;
 const barrier=new Promise<void>(r=>{reached=r}),gate=new Promise<void>(r=>{release=r});
 globalThis.fetch=(async(input:any,init:any)=>{
  const res=await routed(input,init);
  if(String(input)===b.origin+'/api/village/redeem'){reached();await gate;}
  return res;
 }) as typeof fetch;
 try {
 const pending=a.send('POST',`/api/village/links/${l.id}/accept`);
 await barrier;
 assert.equal((await a.send('POST',`/api/village/links/${l.id}/block`)).status,200);
 assert.equal(a.db.prepare('SELECT status FROM village_links WHERE id=?').bind(l.id).first().status,'blocked');
 release();assert.equal((await pending).status,502);
 assert.equal(a.db.prepare('SELECT status FROM village_links WHERE id=?').bind(l.id).first().status,'blocked');
 // The late token is never stored on the link, only sealed in a removal notice that clears their side.
 assert.equal(a.db.prepare('SELECT their_token FROM village_links WHERE id=?').bind(l.id).first().their_token,null);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_revocations').first().n,1);
 globalThis.fetch=routed;await flushVillage(a.env);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_revocations').first().n,0);
 assert.equal(b.db.prepare('SELECT count(*) n FROM village_links').first().n,0);
 } finally {release();globalThis.fetch=routed;}
});

test('invite and reply claims roll back if issuing the credential fails', async () => {
 const a=await family(), b=await family();
 const invite=await createInvite(a.env), code=new URLSearchParams(invite.invite.split('?')[1]).get('code');
 a.db.exec("CREATE TRIGGER fail_token BEFORE INSERT ON village_tokens BEGIN SELECT RAISE(ABORT, 'test token failure'); END;");
 const input={code,url:b.origin,name:'Our Family',replyCode:'FAKE-REPLY'};
 await assert.rejects(()=>redeem(a.env,input,'rollback'), /test token failure/);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_codes').first().n,1);
 assert.equal(a.db.prepare('SELECT count(*) n FROM village_links').first().n,0);
 a.db.exec('DROP TRIGGER fail_token');
 assert.equal((await redeem(a.env,input,'rollback')).status,200);
 // A reply is scoped to a waiting link and shares the same atomic claim.
 const c=await family(), d=await family();
 await d.send('POST','/api/village/join',{invite:(await c.send('POST','/api/village/invites')).body.invite});
 const pending=c.db.prepare('SELECT * FROM village_links').first();
 const reply=await decrypt(c.env,pending.reply_code,`village-reply:${d.origin}`);
 d.db.exec("CREATE TRIGGER fail_token BEFORE INSERT ON village_tokens BEGIN SELECT RAISE(ABORT, 'test reply failure'); END;");
 const replyInput={code:reply,url:c.origin,name:'Our Family'};
 await assert.rejects(()=>redeem(d.env,replyInput,'reply'),/test reply failure/);
 assert.equal(d.db.prepare('SELECT status FROM village_links').first().status,'waiting');
 assert.equal(d.db.prepare('SELECT count(*) n FROM village_codes').first().n,1);
 d.db.exec('DROP TRIGGER fail_token');
 const replies=await Promise.all([redeem(d.env,replyInput,'reply1'),redeem(d.env,replyInput,'reply2')]);
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,403]);
 assert.equal(d.db.prepare('SELECT count(*) n FROM village_tokens').first().n,1);
});

test('a join response cannot restore credentials after a concurrent block',async()=>{
 const a=await family(),b=await family();const invitation=(await a.send('POST','/api/village/invites')).body.invite;
 const routed=globalThis.fetch;let reached!:()=>void,release!:()=>void;
 const barrier=new Promise<void>(r=>{reached=r}),gate=new Promise<void>(r=>{release=r});
 globalThis.fetch=(async(input:any,init:any)=>{const response=await routed(input,init);if(String(input)===a.origin+'/api/village/redeem'){reached();await gate;}return response;}) as typeof fetch;
 try{
  const pending=b.send('POST','/api/village/join',{invite:invitation});await barrier;
  const waiting=b.db.prepare('SELECT id FROM village_links').first();await b.send('POST',`/api/village/links/${waiting.id}/block`);
  release();assert.equal((await pending).status,502);
  const row=b.db.prepare('SELECT status,their_token FROM village_links').first();assert.equal(row.status,'blocked');assert.equal(row.their_token,null);
  globalThis.fetch=routed;await flushVillage(b.env);
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_links').first().n,0);
 }finally{release();globalThis.fetch=routed;}
});
