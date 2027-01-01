import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApiKey } from '../src/auth.ts';
import { runMedicineLiveActivities } from '../src/medicine-live-activities.ts';
import type { Env } from '../src/env.ts';
import type { NativePushRequest } from '../src/native-push.ts';
const START = 'ab'.repeat(32), UPDATE = 'cd'.repeat(32);
const at = (time: string) => new Date(`2030-03-04T${time}:00Z`);
async function fixture(t: { after(f: () => void): void }) {
 mock.timers.enable({ apis: ['Date'], now: at('07:00') }); t.after(() => mock.timers.reset());
 const db = openDb(':memory:'); applyMigrations(db,fileURLToPath(new URL('../migrations',import.meta.url)));
 const env: Env = { DB: db, ADMIN_API_KEY:'test-admin', ENCRYPTION_KEY:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
 const app=createApp(), sent: Extract<NativePushRequest,{type:'liveactivity'}>[]=[];
 let failing=false;
 const req=async(path:string,method='GET',body?:unknown,key='test-admin')=> app.request(path,{method,headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})},env);
 const json=async(path:string,method='GET',body?:unknown,key?:string):Promise<any>=>{const r=await req(path,method,body,key); assert.ok(r.ok,`${path}: ${r.status} ${await r.clone().text()}`);return r.status===204 ? null : r.json();};
 await json('/api/settings','PATCH',{timezone:'UTC',medications:true,quietFrom:'07:00',quietTo:'09:00'});
 const sam=await json('/api/members','POST',{name:'Sam',grownUp:true,color:'#FF8FA3'});
 const leo=await json('/api/members','POST',{name:'Leo',color:'#7ED9A6'});
 const phone=await createApiKey(db,"Sam's phone",'admin',{owner:sam.id});
 const kid=await createApiKey(db,"Leo's phone",'display',{owner:leo.id});
 const med=await json('/api/medications','POST',{memberId:sam.id,name:'Private medicine',dose:'1 tablet',times:['08:00'],lateWindow:'evening'});
 const register=(key=phone.key,preferences={leaveBy:false,medications:true,medicationNames:false,kidDoses:false})=>json('/api/live-activities/tokens','PUT',{kind:'start',token:START,preferences},key);
 const enable=()=>{env.NATIVE_PUSH_SEND=async r=>{if(r.type==='liveactivity')sent.push(r);return{ok:!failing,gone:false};};};
 const tick=async(time:string)=>{mock.timers.setTime(at(time).getTime());await runMedicineLiveActivities(env,at(time));};
 return{db,env,req,json,sam,leo,phone,kid,med,register,enable,tick,sent,fail:(v:boolean)=>{failing=v;}};
}
test('medicine activities start with the app closed, independently of travel reminders and night hours, once',async t=>{
 const f=await fixture(t);await f.register();f.enable();await f.tick('07:59');assert.equal(f.sent.length,0);
 await f.tick('08:00');assert.equal(f.sent.length,1);const a=f.sent[0].aps;
 assert.equal(a.event,'start');assert.equal(a['attributes-type'],'KinwallActivityAttributes');
 assert.equal((a.attributes as any).kind,'medication');assert.equal((a.attributes as any).dose.medicationId,f.med.id);
 assert.ok(!JSON.stringify(a).includes('Private medicine'));assert.match((a.attributes as any).name,/Sam/);
 await f.tick('08:01');assert.equal(f.sent.length,1);
});
test('medicine activities update at the follow-up point and end when taken on another device',async t=>{
 const f=await fixture(t);await f.register();f.enable();await f.tick('08:00');const activity=(f.sent[0].aps.attributes as any).activity;
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 f.sent.length=0;await f.tick('14:00');assert.equal(f.sent.at(-1)?.aps.event,'update');assert.match((f.sent.at(-1)?.aps['content-state'] as any).title,/Still time/);
 const count=f.sent.length;await f.tick('14:01');assert.equal(f.sent.length,count,'unchanged state is not pushed again');
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'taken'});
 assert.equal(f.sent.at(-1)?.aps.event,'end','the successful write reconciles immediately');
});
test('snooze ends the current activity, and the dose can start again after the snooze',async t=>{
 const f=await fixture(t);await f.register();f.enable();await f.tick('08:00');const activity=(f.sent[0].aps.attributes as any).activity;
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'snooze'},f.phone.key);
 assert.equal(f.sent.at(-1)?.aps.event,'end');const count=f.sent.length;await f.tick('08:09');assert.equal(f.sent.length,count);
 await f.tick('08:10');assert.equal(f.sent.at(-1)?.aps.event,'start');
});
test('only explicit parent opt-in includes kids; a kid cannot enable household medicine activities',async t=>{
 const f=await fixture(t);await f.json(`/api/medications/${f.med.id}`,'DELETE');
 await f.json('/api/medications','POST',{memberId:f.leo.id,name:'Private kid medicine',times:['08:00']});
 await f.register();f.enable();await f.tick('08:00');assert.equal(f.sent.length,0);
 await f.register(f.phone.key,{leaveBy:false,medications:true,medicationNames:true,kidDoses:true});
 assert.equal(f.sent.at(-1)?.aps.event,'start');assert.match(JSON.stringify(f.sent.at(-1)?.aps),/Private kid medicine/);
 assert.equal((await f.req('/api/live-activities/tokens','PUT',{kind:'start',token:START,preferences:{medications:true,kidDoses:true}},f.kid.key)).status,403);
});
test('old registrations do not opt into medicine pushes; disabled features stop activities and failed sends retry',async t=>{
 const f=await fixture(t);await f.json('/api/live-activities/tokens','PUT',{kind:'start',token:START},f.phone.key);f.enable();await f.tick('08:00');assert.equal(f.sent.length,0);
 f.fail(true);await f.register();const n=f.sent.length;await f.tick('08:01');assert.ok(f.sent.length>n,'a failed start is not marked delivered');
 f.fail(false);await f.tick('08:02');const activity=(f.sent.at(-1)?.aps.attributes as any).activity;
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 f.fail(true);await f.json('/api/settings','PATCH',{medications:false});
 assert.equal(f.sent.at(-1)?.aps.event,'end');assert.equal((await f.db.prepare("SELECT count(*) AS n FROM live_activity_tokens WHERE kind='update'").first<{n:number}>())?.n,1);
 f.fail(false);await f.tick('08:03');assert.equal(f.sent.at(-1)?.aps.event,'end');assert.equal((await f.db.prepare("SELECT count(*) AS n FROM live_activity_tokens WHERE kind='update'").first<{n:number}>())?.n,0);
});

test('a parent-only snooze hides a kid’s activity on that parent’s phone, leaving the kid’s own activity active',async t=>{
 const f=await fixture(t);await f.json(`/api/medications/${f.med.id}`,'DELETE');
 const med=await f.json('/api/medications','POST',{memberId:f.leo.id,name:'Private kid medicine',times:['08:00']});
 await f.register(f.phone.key,{leaveBy:false,medications:true,medicationNames:false,kidDoses:true});
 const kidStart='ef'.repeat(32),kidUpdate='12'.repeat(32);
 await f.json('/api/live-activities/tokens','PUT',{kind:'start',token:kidStart,preferences:{medications:true}},f.kid.key);
 f.enable();await f.tick('08:00');assert.equal(f.sent.length,2);
 const activity=(f.sent[0].aps.attributes as any).activity;
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('11:00').toISOString()},f.phone.key);
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:kidUpdate,activity,endsAt:at('11:00').toISOString()},f.kid.key);
 f.sent.length=0;
 await f.json(`/api/medications/${med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'snooze'},f.phone.key);
 assert.deepEqual(f.sent.filter(s=>s.aps.event==='end').map(s=>s.token),[UPDATE]);
 assert.ok(!JSON.stringify(f.sent).includes('Private kid medicine'));
 await f.tick('08:10');assert.equal(f.sent.at(-1)?.aps.event,'start');assert.equal(f.sent.at(-1)?.token,START);
});
test('a start-of-day dose can start remotely as soon as its person checks in elsewhere',async t=>{
 const f=await fixture(t);await f.json(`/api/medications/${f.med.id}`,'PATCH',{times:[{wake:true,latest:'12:00'}]});
 await f.register();f.enable();await f.tick('07:01');assert.equal(f.sent.length,0);
 await f.json(`/api/members/${f.sam.id}/day-started`,'POST',{},f.phone.key);
 assert.equal(f.sent.at(-1)?.aps.event,'start');assert.equal((f.sent.at(-1)?.aps.attributes as any).dose.time,'wake');
});

test('correcting a dose back to unmarked and re-enabling reminders can restart it, without repeats from token refresh',async t=>{
 const f=await fixture(t);await f.register();f.enable();await f.tick('08:00');
 const activity=(f.sent[0].aps.attributes as any).activity;
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'taken'});
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'unmark'});
 assert.equal(f.sent.at(-1)?.aps.event,'start');
 const n=f.sent.length;await f.register();assert.equal(f.sent.length,n,'routine registration does not restart an already-sent activity');
 await f.register(f.phone.key,{leaveBy:false,medications:false,medicationNames:false,kidDoses:false});
 await f.register();assert.equal(f.sent.at(-1)?.aps.event,'start');assert.equal(f.sent.length,n+1);
});

test('foreground-only iOS activities survive before start registration, but explicit unregistration ends them',async t=>{
 const f=await fixture(t);f.enable();await f.tick('08:00');
 const {medicineActivityId}=await import('../src/medicine-live-activities.ts');
 const activity=await medicineActivityId(f.med.id,'2030-03-04','08:00',false,at('20:00').getTime());
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 assert.equal(f.sent.length,0,'does not immediately end a foreground activity on iOS without push-to-start');
 await f.json('/api/live-activities/tokens','DELETE',{},f.phone.key);
 assert.equal(f.sent.at(-1)?.aps.event,'end');
});

for (const action of ['taken', 'skipped']) test(`${action} clears the dose on every subscribed device, including foreground-only activities`, async t => {
 const f=await fixture(t);
 const tablet=await createApiKey(f.db,"Sam's tablet",'admin',{owner:f.sam.id});
 const {medicineActivityId}=await import('../src/medicine-live-activities.ts');
 const activity=await medicineActivityId(f.med.id,'2030-03-04','08:00',false,at('20:00').getTime());
 const named=await medicineActivityId(f.med.id,'2030-03-04','08:00',true,at('20:00').getTime());
 await f.register();f.enable();await f.tick('08:00');
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 const tabletToken='34'.repeat(32);
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:tabletToken,activity:named,endsAt:at('20:00').toISOString()},tablet.key);
 // A different person's unmarked dose must keep its foreground countdown.
 const other=await f.json('/api/medications','POST',{memberId:f.leo.id,name:'Other medicine',times:['08:00'],lateWindow:'evening'});
 const otherActivity=await medicineActivityId(other.id,'2030-03-04','08:00',false,at('20:00').getTime());
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:'56'.repeat(32),activity:otherActivity,endsAt:at('20:00').toISOString()},f.kid.key);
 f.sent.length=0;
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action});
 assert.deepEqual(f.sent.filter(s=>s.aps.event==='end').map(s=>s.token).sort(),[UPDATE,tabletToken].sort());
 const {results:remaining}=await f.db.prepare("SELECT activity FROM live_activity_tokens WHERE kind='update'").all<{activity:string}>();
 assert.deepEqual(remaining.map(r=>r.activity),[otherActivity]);
});

test('completed foreground activities retry failed ends and end even if their token arrives after the mark',async t=>{
 const f=await fixture(t);f.enable();await f.tick('08:00');
 const {medicineActivityId}=await import('../src/medicine-live-activities.ts');
 const activity=await medicineActivityId(f.med.id,'2030-03-04','08:00',false,at('20:00').getTime());
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'taken'});
 f.fail(true);
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity,endsAt:at('20:00').toISOString()},f.phone.key);
 assert.equal(f.sent.at(-1)?.aps.event,'end');
 assert.equal((await f.db.prepare("SELECT count(*) AS n FROM live_activity_tokens WHERE kind='update'").first<{n:number}>())?.n,1);
 f.fail(false);await f.tick('08:01');
 assert.equal(f.sent.at(-1)?.aps.event,'end');
 assert.equal((await f.db.prepare("SELECT count(*) AS n FROM live_activity_tokens WHERE kind='update'").first<{n:number}>())?.n,0);
});
test('a phone signed in again keeps one push-to-start registration, so a dose starts once',async t=>{
 const f=await fixture(t);await f.register();
 const again=await createApiKey(f.db,"Sam's phone",'admin',{owner:f.sam.id});await f.register(again.key);
 const starts=await f.db.prepare("SELECT COUNT(*) AS n FROM live_activity_tokens WHERE kind='start'").first<{n:number}>();
 assert.equal(starts?.n,1);
 f.enable();await f.tick('08:00');assert.equal(f.sent.length,1);
});

test('an old activity the server can no longer reach does not block the next dose from starting',async t=>{
 // The phone's update token for the first dose has no usable gateway credential (enrollment failed,
 // or its 12-hour credential ran out): ending it can't be sent. The next dose must still start.
 const f=await fixture(t);
 f.env.NATIVE_PUSH_SEND=async r=>{if(r.type==='liveactivity')f.sent.push(r);return r.token===UPDATE?{ok:false,gone:false,undeliverable:true}:{ok:true,gone:false};};
 await f.register();await f.tick('08:00');
 assert.equal(f.sent.at(-1)?.aps.event,'start');
 const {medicineActivityId}=await import('../src/medicine-live-activities.ts');
 const first=await medicineActivityId(f.med.id,'2030-03-04','08:00',false,at('20:00').getTime());
 await f.json('/api/live-activities/tokens','PUT',{kind:'update',token:UPDATE,activity:first,endsAt:at('20:00').toISOString()},f.phone.key);
 await f.json(`/api/medications/${f.med.id}/doses`,'POST',{date:'2030-03-04',time:'08:00',action:'taken'});
 // Marking it tries to end it at once; unreachable, the token goes rather than waiting for a retry.
 assert.equal(f.sent.at(-1)?.aps.event,'end');
 assert.equal((await f.db.prepare("SELECT count(*) AS n FROM live_activity_tokens WHERE kind='update'").first<{n:number}>())?.n,0);
 await f.json('/api/medications','POST',{memberId:f.sam.id,name:'Second medicine',dose:'1 tablet',times:['09:00'],lateWindow:'evening'});
 const before=f.sent.length;
 await f.tick('09:00');
 assert.deepEqual(f.sent.slice(before).map(s=>s.aps.event),['start'],'nothing holds back the next dose');
});

test('a phone with only an alert key gets one medicine alert and legacy activity updates', async t => {
 const f = await fixture(t);
 const { announcement } = await import('./phone-key.ts');
 const { runMedicineReminders } = await import('../src/notify.ts');
 const { medicineActivityId } = await import('../src/medicine-live-activities.ts');
 const sent: NativePushRequest[] = [];
 f.env.NATIVE_PUSH_SEND = async r => { sent.push(r); return { ok: true, gone: false }; };
 await f.json('/api/push/native', 'PUT', { token: 'ef'.repeat(32), encryption: announcement }, f.phone.key);
 await f.register();

 await runMedicineReminders(f.env, at('08:00'));
 assert.deepEqual(sent.map(r => r.type), ['sealed-alert']);

 const activity = await medicineActivityId(f.med.id, '2030-03-04', '08:00', false, at('20:00').getTime());
 mock.timers.setTime(at('14:00').getTime());
 sent.length = 0;
 await f.json('/api/live-activities/tokens', 'PUT', { kind: 'update', token: UPDATE, activity, endsAt: at('20:00').toISOString() }, f.phone.key);
 await f.tick('14:00');
 assert.equal(sent.length, 1);
 assert.equal(sent[0].type, 'liveactivity');
 if (sent[0].type === 'liveactivity') {
   assert.equal(sent[0].aps.event, 'update');
   assert.match(JSON.stringify(sent[0].aps['content-state']), /Still time for Sam/);
 }
});

test('a phone with a key gets the start’s attributes sealed into every update', async t => {
 const f = await fixture(t);
 const { announcement, openSealed } = await import('./phone-key.ts');
 const sent: NativePushRequest[] = [];
 f.env.NATIVE_PUSH_SEND = async r => { sent.push(r); return { ok: true, gone: false }; };
 const opened = async () => { const r = sent.at(-1)!; assert.equal(r.type, 'sealed-liveactivity'); return (await openSealed((r as any).aps['content-state'].sealed.c)).aps; };
 await f.json('/api/live-activities/tokens', 'PUT', { kind: 'start', token: START, encryption: announcement, preferences: { leaveBy: false, medications: true } }, f.phone.key);
 await f.tick('08:00');
 const start = await opened();
 assert.equal(start.attributes.dose.medicationId, f.med.id);
 assert.equal(start.alert, undefined);
 await f.json('/api/live-activities/tokens', 'PUT', { kind: 'update', token: UPDATE, activity: start.attributes.activity, endsAt: at('20:00').toISOString() }, f.phone.key);
 await f.tick('14:00');
 const update = await opened();
 assert.equal(update.event, 'update');
 assert.deepEqual(update.attributes, start.attributes);
});

const perPerson = { medications: true, kidDoses: true, medicationPerPerson: true };
async function stackedFixture(t: { after(f: () => void): void }) {
 const f = await fixture(t);
 const { announcement, openSealed } = await import('./phone-key.ts');
 const sent: { token: string; event: string; aps: any; outer: any }[] = [];
 const alerts: NativePushRequest[] = [];
 let result = (_token: string, _event: string): { ok: boolean; gone: boolean; undeliverable?: true } => ({ ok: true, gone: false });
 f.env.NATIVE_PUSH_SEND = async request => {
   if (request.type === 'sealed-liveactivity') {
     const outer = request.aps;
     const aps = (await openSealed((outer['content-state'] as any).sealed.c)).aps;
     sent.push({ token: request.token, event: aps.event, aps, outer });
     return result(request.token, aps.event);
   }
   if (request.type === 'alert' || request.type === 'sealed-alert') alerts.push(request);
   return { ok: true, gone: false };
 };
 await f.json('/api/live-activities/tokens','PUT',{kind:'start',token:START,encryption:announcement,preferences:perPerson},f.phone.key);
 const add = (memberId: string, time: string, lateWindow = 'evening') =>
   f.json('/api/medications','POST',{memberId,name:'Sample medicine',times:[time],lateWindow});
 const track = (medicationId: string, token: string) => {
   const a = sent.find(s => s.event === 'start' && s.aps.attributes.dose.medicationId === medicationId)!.aps.attributes;
   return f.json('/api/live-activities/tokens','PUT',{kind:'update',token,activity:a.activity,endsAt:at('20:00').toISOString()},f.phone.key);
 };
 const mark = (medicationId: string, time: string, action: string, key?: string) =>
   f.json(`/api/medications/${medicationId}/doses`,'POST',{date:'2030-03-04',time,action},key);
 return { ...f, sent, alerts, add, track, mark, setResult: (value: typeof result) => { result = value; } };
}

test('the owner and two kids have separate quiet starts, with only the owner’s extra dose counted on their card', async t => {
 const f = await stackedFixture(t);
 const maya = await f.json('/api/members','POST',{name:'Maya',color:'#FF8FA3'});
 const leo = await f.add(f.leo.id,'08:01');
 const mayaMed = await f.add(maya.id,'08:02');
 await f.add(f.sam.id,'08:03');
 await f.tick('08:03');
 assert.deepEqual(f.sent.map(s => s.aps.attributes.dose.medicationId), [f.med.id, leo.id, mayaMed.id]);
 assert.deepEqual(f.sent.map(s => s.aps['content-state'].title.includes('+1 more')), [true,false,false]);
 assert.equal(new Set(f.sent.map(s => s.aps.attributes.person)).size,3);
 const person = f.sent[0].aps.attributes.person;
 assert.match(person,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(f.sent[0].outer).includes(person));
 const stored = JSON.stringify((await f.db.prepare('SELECT * FROM medicine_activity_starts').all()).results);
 for (const privateValue of [f.sam.id,f.med.id,person,'Sample medicine']) assert.ok(!stored.includes(privateValue));
 for (const { outer } of f.sent) {
   assert.ok(outer.alert);
   assert.equal(outer.alert.sound, undefined);
   assert.ok(!JSON.stringify(outer).includes('Sample medicine'));
 }
 await f.tick('08:04');
 assert.equal(f.sent.length,3,'an accepted start awaiting its update token is not sent twice');
});

test('a failed end holds only that person; when it succeeds the next dose starts', async t => {
 const f = await stackedFixture(t);
 const second = await f.add(f.sam.id,'08:01');
 const leo = await f.add(f.leo.id,'08:01');
 await f.tick('08:00');
 await f.track(f.med.id,UPDATE);
 f.setResult((token,event) => ({ ok: token !== UPDATE || event !== 'end', gone: false }));
 await f.mark(f.med.id,'08:00','taken');
 await f.tick('08:01');
 assert.deepEqual(f.sent.filter(s=>s.event==='start').map(s=>s.aps.attributes.dose.medicationId),[f.med.id,leo.id]);
 f.setResult(() => ({ok:true,gone:false}));
 await f.tick('08:02');
 assert.equal(f.sent.at(-1)?.aps.attributes.dose.medicationId,second.id);
 assert.equal(f.sent.at(-1)?.aps.attributes.person,f.sent[0].aps.attributes.person);
});

test('a dose mark frees an unregistered start on concurrent ticks and a late token still ends it', async t => {
 const f = await stackedFixture(t);
 const second = await f.add(f.sam.id,'08:01');
 const leo = await f.add(f.leo.id,'08:01');
 await f.tick('08:00');
 await f.mark(f.med.id,'08:00','taken');
 mock.timers.setTime(at('08:01').getTime());
 await Promise.all([runMedicineLiveActivities(f.env,at('08:01')),runMedicineLiveActivities(f.env,at('08:01'))]);
 assert.deepEqual(f.sent.map(s=>s.aps.attributes.dose.medicationId).sort(),[f.med.id,leo.id,second.id].sort());
 await f.track(f.med.id,UPDATE);
 assert.deepEqual(f.sent.slice(3).map(s=>s.event),['end']);
});

test('stacked starts are capped at three earliest people and the next person joins when a slot frees', async t => {
 const f = await stackedFixture(t);
 const maya = await f.json('/api/members','POST',{name:'Maya',color:'#FF8FA3'});
 const alex = await f.json('/api/members','POST',{name:'Alex',color:'#FF8FA3'});
 const leo = await f.add(f.leo.id,'08:01');
 const mayaMed = await f.add(maya.id,'08:02');
 const alexMed = await f.add(alex.id,'08:03','3h');
 await f.tick('08:03');
 assert.deepEqual(f.sent.map(s=>s.aps.attributes.dose.medicationId),[f.med.id,leo.id,mayaMed.id]);
 await f.json('/api/push/native','PUT',{token:'12'.repeat(32)},f.phone.key);
 const { runMedicineReminders } = await import('../src/notify.ts');
 mock.timers.setTime(at('08:33').getTime());
 await runMedicineReminders(f.env,at('08:33'));
 assert.ok(f.alerts.some(r=>r.type==='alert' && /Alex.*hasn't been marked yet/.test(r.payload.title)));
 await f.track(f.med.id,UPDATE);
 await f.mark(f.med.id,'08:00','taken');
 assert.equal(f.sent.at(-1)?.aps.attributes.dose.medicationId,alexMed.id);
});

test('snoozing one person leaves a sibling card up; a late card updates and an expired card ends', async t => {
 const f = await stackedFixture(t);
 const leo = await f.add(f.leo.id,'08:01','none');
 const leoToken = 'ef'.repeat(32);
 await f.tick('08:01');
 await f.track(f.med.id,UPDATE);
 await f.track(leo.id,leoToken);
 f.sent.length = 0;
 await f.mark(leo.id,'08:01','snooze',f.phone.key);
 assert.deepEqual(f.sent.map(s=>[s.token,s.event]),[[leoToken,'end']]);
 await f.tick('08:11');
 await f.track(leo.id,leoToken);
 f.sent.length = 0;
 await f.tick('09:01');
 assert.deepEqual(f.sent.map(s=>[s.token,s.event]),[[leoToken,'end']]);
 f.sent.length = 0;
 await f.tick('14:00');
 assert.deepEqual(f.sent.map(s=>[s.token,s.aps['content-state'].detail]),[[UPDATE,'late']]);
});

test('definitive start failure retries only that slot and a lost response does not resend a start', async t => {
 const f = await stackedFixture(t);
 const leo = await f.add(f.leo.id,'08:01');
 let startCount = 0;
 f.setResult(() => ++startCount === 1 ? {ok:false,gone:false} : {ok:true,gone:false});
 await f.tick('08:00');
 await f.tick('08:01');
 await f.tick('08:02');
 assert.deepEqual(f.sent.map(s=>s.aps.attributes.dose.medicationId),[f.med.id,f.med.id,leo.id]);
 const maya = await f.json('/api/members','POST',{name:'Maya',color:'#FF8FA3'});
 const mayaMed = await f.add(maya.id,'08:03');
 f.setResult(() => { throw new Error('Lost response'); });
 await f.tick('08:03');
 await f.tick('08:04');
 assert.equal(f.sent.filter(s=>s.aps.attributes.dose.medicationId===mayaMed.id).length,1);
});

test('a gone update token is retired but a rotation can still end its card before replacement', async t => {
 const f = await stackedFixture(t);
 const second = await f.add(f.sam.id,'08:01');
 const leo = await f.add(f.leo.id,'08:01');
 await f.tick('08:00');
 await f.track(f.med.id,UPDATE);
 f.setResult((token,event) => ({ok:token!==UPDATE||event!=='end',gone:token===UPDATE&&event==='end'}));
 await f.mark(f.med.id,'08:00','taken');
 await f.tick('08:01');
 assert.equal(f.sent.at(-1)?.aps.attributes.dose.medicationId,leo.id);
 assert.equal(await f.db.prepare("SELECT 1 FROM live_activity_tokens WHERE kind='update'").first(),null);
 await f.track(f.med.id,'ef'.repeat(32));
 assert.equal(f.sent.at(-1)?.aps.attributes.dose.medicationId,second.id);
});

test('a gone start token is retired and renewed registration starts only once per person', async t => {
 const f = await stackedFixture(t);
 const leo = await f.add(f.leo.id,'08:01');
 f.setResult(() => ({ok:false,gone:true}));
 await f.tick('08:01');
 assert.equal(f.sent.length,1);
 assert.equal(await f.db.prepare("SELECT 1 FROM live_activity_tokens WHERE kind='start'").first(),null);
 f.setResult(() => ({ok:true,gone:false}));
 const { announcement } = await import('./phone-key.ts');
 await f.json('/api/live-activities/tokens','PUT',{kind:'start',token:'ef'.repeat(32),encryption:announcement,preferences:perPerson},f.phone.key);
 await f.tick('08:02');
 assert.deepEqual(f.sent.slice(1).map(s=>s.aps.attributes.dose.medicationId),[f.med.id,leo.id]);
});

test('existing apps and registrations without a Live Activity key stay on the single card', async t => {
 const f = await fixture(t);
 const { announcement, openSealed } = await import('./phone-key.ts');
 await f.json('/api/medications','POST',{memberId:f.leo.id,name:'Other medicine',times:['08:01']});
 const messages: NativePushRequest[] = [];
 f.env.NATIVE_PUSH_SEND = async r => { messages.push(r); return {ok:true,gone:false}; };
 await f.json('/api/live-activities/tokens','PUT',{kind:'start',token:START,encryption:announcement,preferences:{medications:true,kidDoses:true}},f.phone.key);
 await f.tick('08:01');
 assert.equal(messages.length,1);
 assert.match((await openSealed((messages[0] as any).aps['content-state'].sealed.c)).aps['content-state'].title,/\+1 more/);
 await f.json('/api/live-activities/tokens','PUT',{kind:'start',token:START,encryption:null,preferences:{...perPerson,medicationNames:true}},f.phone.key);
 assert.equal(messages.length,2);
 assert.equal(messages[1].type,'liveactivity');
 assert.match((messages[1] as any).aps['content-state'].title,/\+1 more/);
});

test('child and limited sign-ins can announce support but only see their own doses', async t => {
 const f = await fixture(t);
 const { announcement, openSealed } = await import('./phone-key.ts');
 const leo = await f.json('/api/medications','POST',{memberId:f.leo.id,name:'Other medicine',times:['08:01']});
 const limited = await createApiKey(f.db,"Sam's limited phone",'display',{owner:f.sam.id});
 const seen = new Map<string,string>();
 f.env.NATIVE_PUSH_SEND = async r => {
   if (r.type==='sealed-liveactivity') seen.set(r.token,(await openSealed((r.aps['content-state'] as any).sealed.c)).aps.attributes.dose.medicationId);
   return {ok:true,gone:false};
 };
 const kidStart = 'ef'.repeat(32);
 for (const [token,key] of [[START,limited.key],[kidStart,f.kid.key]]) {
   const body = {kind:'start',token,encryption:announcement,preferences:perPerson};
   assert.equal((await f.req('/api/live-activities/tokens','PUT',body,key)).status,403);
   await f.json('/api/live-activities/tokens','PUT',{...body,preferences:{...perPerson,kidDoses:false}},key);
 }
 await f.tick('08:01');
 assert.deepEqual(seen,new Map([[START,f.med.id],[kidStart,leo.id]]));
});

test('a dose marked elsewhere ends that person’s cards on both phones', async t => {
 const f = await stackedFixture(t);
 const leo = await f.add(f.leo.id,'08:01');
 const { announcement } = await import('./phone-key.ts');
 await f.json('/api/live-activities/tokens','PUT',{
   kind:'start',token:'12'.repeat(32),encryption:announcement,preferences:{...perPerson,kidDoses:false},
 },f.kid.key);
 await f.tick('08:01');
 await f.track(f.med.id,UPDATE);
 await f.track(leo.id,'ef'.repeat(32));
 const leoCard = f.sent.find(s=>s.event==='start' && s.aps.attributes.dose.medicationId===leo.id)!.aps.attributes;
 await f.json('/api/live-activities/tokens','PUT',{
   kind:'update',token:'34'.repeat(32),activity:leoCard.activity,endsAt:at('20:00').toISOString(),
 },f.kid.key);
 f.sent.length = 0;
 await f.mark(leo.id,'08:01','taken');
 assert.deepEqual(f.sent.map(s=>[s.token,s.event]).sort(),[['34'.repeat(32),'end'],['ef'.repeat(32),'end']]);
 const remaining = await f.db.prepare("SELECT COUNT(*) AS count FROM live_activity_tokens WHERE kind='update'").first<{count:number}>();
 assert.equal(remaining?.count,1);
});

test('410 after Taken on the phone frees the slot before the next dose later that day', async t => {
 const f = await stackedFixture(t);
 const second = await f.add(f.sam.id,'11:00');
 await f.tick('08:00');
 await f.track(f.med.id,UPDATE);
 f.setResult((token,event) => ({ok:token!==UPDATE||event!=='end',gone:token===UPDATE&&event==='end'}));
 await f.mark(f.med.id,'08:00','taken',f.phone.key);
 await f.tick('11:00');
 assert.deepEqual(f.sent.filter(s=>s.event==='start').map(s=>s.aps.attributes.dose.medicationId),[f.med.id,second.id]);
});

for (const dismissal of ['gone', 'unregister', 'expired']) test(`frees capacity for the fourth person without restarting the same dose (${dismissal})`, async t => {
 const f = await stackedFixture(t);
 const maya = await f.json('/api/members','POST',{name:'Maya',color:'#FF8FA3'});
 const alex = await f.json('/api/members','POST',{name:'Alex',color:'#FF8FA3'});
 if (dismissal === 'expired') await f.json(`/api/medications/${f.med.id}`,'PATCH',{lateWindow:'none'});
 const leo = await f.add(f.leo.id,'08:01');
 const mayaMed = await f.add(maya.id,'08:02');
 const alexMed = await f.add(alex.id,'08:03');
 const started = () => f.sent.filter(s=>s.event==='start').map(s=>s.aps.attributes.dose.medicationId);
 await f.tick('08:03');
 assert.deepEqual(started(),[f.med.id,leo.id,mayaMed.id]);
 if (dismissal === 'gone') {
   await f.track(f.med.id,UPDATE);
   f.setResult((token,event) => ({ok:token!==UPDATE||event!=='update',gone:token===UPDATE&&event==='update'}));
   await f.tick('14:00');
   await f.tick('14:09');
   const { runMedicineReminders } = await import('../src/notify.ts');
   await runMedicineReminders(f.env,at('14:09'));
   assert.deepEqual(started(),[f.med.id,leo.id,mayaMed.id]);
   const { nextReminderAt } = await import('../src/reminder-schedule.ts');
   assert.equal(await nextReminderAt(f.env,at('14:09'),at('14:30')),at('14:10').getTime());
   await f.tick('14:10');
 } else if (dismissal === 'unregister') {
   await f.track(f.med.id,UPDATE);
   const activity = f.sent[0].aps.attributes.activity;
   await f.json('/api/live-activities/tokens','DELETE',{activity},f.phone.key);
 } else {
   await f.tick('08:59');
   assert.deepEqual(started(),[f.med.id,leo.id,mayaMed.id]);
   await f.tick('09:00');
 }
 assert.deepEqual(started(),[f.med.id,leo.id,mayaMed.id,alexMed.id]);
});

for (const tokenState of ['missing', 'gone']) test(`snooze restarts on time with a ${tokenState} update token`, async t => {
 const f = await stackedFixture(t);
 await f.tick('08:00');
 if (tokenState === 'gone') {
   await f.track(f.med.id,UPDATE);
   f.setResult((token,event) => ({ok:token!==UPDATE||event!=='end',gone:token===UPDATE&&event==='end'}));
 }
 await f.mark(f.med.id,'08:00','snooze',f.phone.key);
 if (tokenState === 'gone') {
   // The server can see the retired token just after the snooze was saved.
   await f.db.prepare('UPDATE medicine_activity_starts SET gone_until=? WHERE gone_until IS NOT NULL')
     .bind(at('08:11').getTime()).run();
 }
 await f.tick('08:09');
 assert.equal(f.sent.filter(s=>s.event==='start').length,1);
 await f.tick('08:10');
 await f.tick('08:11');
 assert.equal(f.sent.filter(s=>s.event==='start').length,2);
});
