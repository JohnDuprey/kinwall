import { createEventPlanReader } from './routes/event-follows.ts';
import { activityPreferences } from './medicine-live-activities.ts';
import { nextMedicinePushRetryAt } from './medicine-push-retries.ts';
import type { Env } from './env.ts';
import { hostTimezone } from './env.ts';
import { readFeatures } from './routes/settings.ts';
import { addDays, doseAt, loadLogs, loadMedications, scheduledOn, timeKey } from './routes/medications.ts';
import { todayInTz } from './routes/members.ts';
import { sha256Hex } from './auth.ts';
import { MED_GRACE_MS, REFILL_REMIND_AT, medicineReminderTimes } from './medicine-reminder-times.ts';

/** Next medicine deadline before the host's routine tick (at most 24 hours ahead).
 * Only a timestamp leaves this function; health schedules stay encrypted in storage. */
async function nextMedicineReminderAt(env: Env, now: Date, before: Date): Promise<number | null> {
  if (!(await readFeatures(env.DB)).trackersHealth) return null;
  const { results: settings } = await env.DB.prepare("SELECT key,value FROM settings WHERE key IN ('medications','timezone')").all<{ key: string; value: string }>();
  if (settings.find(s => s.key === 'medications')?.value !== 'true') return null;
  const tz = settings.find(s => s.key === 'timezone')?.value ?? hostTimezone();
  const today = todayInTz(tz, now), yesterday = addDays(today,-1), tomorrow = addDays(today,1);
  const meds = await loadMedications(env);
  if (!meds.length) return null;
  const logs = await loadLogs(env,meds.map(m => m.id),yesterday,tomorrow);
  const { results: members } = await env.DB.prepare('SELECT id,grown_up FROM members').all<{ id: string; grown_up: number }>();
  const candidates: { at: number; key: string }[] = [];
  const { results: liveTokens } = await env.DB.prepare("SELECT preferences FROM live_activity_tokens WHERE kind='start'").all<{ preferences: string }>();
  const medicineActivities = liveTokens.some(t => activityPreferences(t.preferences).medications);
  const horizon = Math.min(before.getTime(), now.getTime() + 86400000);
  const grace = liveTokens.some(t => activityPreferences(t.preferences).medicationPerPerson)
    ? await env.DB.prepare(`SELECT gone_until FROM medicine_activity_starts
      WHERE gone_until>? AND gone_until<=? ORDER BY gone_until LIMIT 1`)
      .bind(now.getTime(),horizon).first<{gone_until:number}>()
    : null;
  let activityDeadline = grace?.gone_until ?? null;
  for (const med of meds) {
    const member = members.find(m => m.id === med.memberId);
    if (!member) continue;
    for (const date of [yesterday,today,tomorrow]) {
      if (!scheduledOn(med,date)) continue;
      for (const time of med.times) {
        const entry = logs.get(`${med.id}:${date}`)?.[timeKey(time)];
        if (entry?.status) continue;
        const { due,snooze,follow,late,end } = medicineReminderTimes(med,date,time,tz,entry,!!member.grown_up);
        if (medicineActivities) {
          // Updates and expiry are needed even after the normal notification was claimed.
          // Parent-only snoozes have no household reminder, but still need an exact restart.
          const times = [end,follow?.at,...Object.values(entry?.snoozedFor ?? {}).map(Date.parse)];
          for (const at of times) if (at !== undefined && at > now.getTime() && at <= horizon) activityDeadline = Math.min(activityDeadline ?? Infinity,at);
        }
        for (const target of [due,snooze,follow,late]) {
          if (target && Number.isFinite(target.at) && target.at <= horizon && target.at > now.getTime() - MED_GRACE_MS) candidates.push(target);
        }
      }
    }
  }
  // Batched, indexed dedupe lookups; past but unclaimed deadlines ask the host to wake promptly.
  const hashed = await Promise.all(candidates.map(async c => ({ at: c.at, key: `med:${await sha256Hex(c.key)}` })));
  let next = await nextMedicinePushRetryAt(env,now.getTime(),horizon);
  if (activityDeadline !== null) next = Math.min(next ?? Infinity,activityDeadline);
  for (let i=0; i<hashed.length; i+=100) {
    const batch = hashed.slice(i,i+100);
    const { results } = await env.DB.prepare('SELECT key FROM sent_notifications WHERE key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(batch.map(c=>c.key))).all<{ key: string }>();
    const claimed = new Set(results.map(r=>r.key));
    for (const c of batch) if (!claimed.has(c.key)) next = Math.min(next ?? Infinity,Math.max(now.getTime(),c.at));
  }
  for (const med of meds) {
    if (!med.refill.remindOn || med.refillRequest || !members.some(m=>m.id===med.memberId)) continue;
    const at = Math.max(now.getTime(),doseAt(med.refill.remindOn,REFILL_REMIND_AT,tz));
    if (at <= horizon) next = Math.min(next ?? Infinity,at);
  }
  return next;
}

/** Followed event boundaries also wake hosts that support exact reminder deadlines. */
export async function nextReminderAt(env:Env,now:Date,before:Date):Promise<number|null> {
 const medicine=await nextMedicineReminderAt(env,now,before);
 const {results:tokens}=await env.DB.prepare("SELECT t.preferences,COALESCE(k.owner,g.owner) AS owner FROM live_activity_tokens t LEFT JOIN api_keys k ON k.id=t.api_key_id LEFT JOIN oauth_grants g ON g.id=t.oauth_grant_id WHERE t.kind='start'").all<{preferences:string;owner:string|null}>();
 let next=medicine;
 const readPlans=createEventPlanReader(env.DB,true);
 for(const owner of new Set(tokens.filter(t=>t.owner&&t.owner!=='shared'&&activityPreferences(t.preferences).events).map(t=>t.owner!))) {
  // A pre-start activity may be due before maintenance even though its event starts later.
  const plans=await readPlans(owner,new Date(now.getTime()-8*3600000),new Date(now.getTime()+48*3600000));
  for(const p of plans)for(const iso of [p.showAt,p.leadAt,p.startsAt,p.endsAt]) {
   const at=iso?Date.parse(iso):NaN;
   if(at>now.getTime()&&at<=before.getTime())next=Math.min(next??Infinity,at);
  }
 }
 return next;
}
