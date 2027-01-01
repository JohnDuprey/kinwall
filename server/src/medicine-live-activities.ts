// Medicine Live Activities are independent of event reminders, including during night hours.
// Tokens and medicine data remain sealed; persisted identifiers/state are one-way fingerprints.
import type { Env } from './env.ts';
import { sha256Hex } from './auth.ts';
import { unseal } from './crypto.ts';
import { nativePushConfigured, sendNativeLiveActivity, type NativePushResult } from './native-push.ts';
import { readFeatures } from './routes/settings.ts';
import { addDays, dueAt, loadLogs, loadMedications, medicineLabel, scheduledOn, timeKey, windowEnd } from './routes/medications.ts';
import { todayInTz } from './routes/members.ts';
import { familyLang, isLang, words } from './i18n.ts';
import { formatTime, hour12For } from './timeFormat.ts';
import { hostTimezone } from './env.ts';
import { swiftDate, unixSeconds } from './apns.ts';

export type ActivityPreferences = { events:boolean; leaveBy: boolean; medications: boolean; medicationNames: boolean; kidDoses: boolean; medicationPerPerson: boolean };
export function activityPreferences(raw: string): ActivityPreferences {
  let p: Partial<ActivityPreferences> = {};
  try { p = JSON.parse(raw); } catch { /* old or damaged: no medicine opt-in */ }
  return { events:p?.events === true, leaveBy: p?.leaveBy !== false, medications: p?.medications === true, medicationNames: p?.medicationNames === true, kidDoses: p?.kidDoses === true, medicationPerPerson: p?.medicationPerPerson === true };
}
export const medicineActivityId = async (id: string, date: string, time: string, names: boolean, until: number) =>
  `medication:${await sha256Hex(`medication:${id}:${date}:${time}:${new Date(until).toISOString()}`)}:${names ? 'names' : 'private'}`;
type Token = { id: string; device: string; kind: string; activity: string; token: string; preferences: string; state_hash: string; generation: number; ends_at: string | null; phone_key: string | null; owner: string | null; scope: string | null };
// Reserve room for other activities. iOS owns the actual device/app limits.
const MEDICINE_CARD_LIMIT = 3;
// Most holds are released by reconciliation. This only bounds orphaned rows
// if a registration disappears and its dose can no longer be checked.
const ORPHANED_START_TTL = 48 * 3600000;
const GONE_GRACE_MS = 10 * 60_000;
const noUpdateToken = `NOT EXISTS (
  SELECT 1 FROM live_activity_tokens t WHERE t.device=medicine_activity_starts.device
    AND t.kind='update' AND t.activity=medicine_activity_starts.activity
)`;
type Person = { id: string; name: string; grown_up: number; language: string | null };

export async function runMedicineLiveActivities(env: Env, now = new Date()): Promise<void> {
  if (!await nativePushConfigured(env)) return;
  const db = env.DB;
  const { results: tokens } = await db.prepare('SELECT t.*,COALESCE(k.owner,g.owner) AS owner,COALESCE(k.scope,g.scope) AS scope FROM live_activity_tokens t LEFT JOIN api_keys k ON k.id=t.api_key_id LEFT JOIN oauth_grants g ON g.id=t.oauth_grant_id').all<Token>();
  await db.prepare(`DELETE FROM medicine_activity_starts WHERE (expires_at<=? OR gone_until<=?) AND ${noUpdateToken}`)
    .bind(now.getTime(),now.getTime()).run();
  if (!tokens.some(t => (t.kind === 'start' && activityPreferences(t.preferences).medications) || t.activity.startsWith('medication:'))) return;
  const { results: settings } = await db.prepare("SELECT key,value FROM settings WHERE key IN ('medications','timezone','timeFormat','location')").all<{ key: string; value: string }>();
  const prefs = new Map(settings.map(s => [s.key,s.value]));
  const on = prefs.get('medications') === 'true' && (await readFeatures(db)).trackersHealth;
  const tz = prefs.get('timezone') ?? hostTimezone(), today = todayInTz(tz,now);
  let country: string | undefined;
  try { country = JSON.parse(prefs.get('location') ?? 'null')?.countryCode; } catch { /* unset */ }
  const h12 = hour12For(prefs.get('timeFormat'),country), fam = await familyLang(db);
  const meds = on ? await loadMedications(env) : [];
  const logs = meds.length ? await loadLogs(env,meds.map(m => m.id),addDays(today,-1),today) : new Map();
  const clock = now.getTime();
  const dates = [addDays(today,-1),today];
  // Also index non-current doses, so a failed end can be attributed after a mark,
  // snooze, window expiry or privacy change. The index only lives for this pass.
  const persons = new Map<string,string>();
  const completed = new Set<string>();
  const doses = [];
  for (const m of meds) for (const date of dates) for (const time of m.times) {
    const key = timeKey(time), entry = logs.get(`${m.id}:${date}`)?.[key];
    const due = dueAt(time,date,tz,entry), until = windowEnd(m.lateWindow,date,due,tz);
    const activities = await Promise.all([false,true].map(names => medicineActivityId(m.id,date,key,names,until)));
    for (const activity of activities) {
      persons.set(activity,m.memberId);
      if (entry?.status) completed.add(activity);
    }
    if (!entry?.status && due <= clock && clock < until && scheduledOn(m,date)) {
      doses.push({m,date,time:key,due,until,entry,activities});
    }
  }
  const { results: members } = await db.prepare("SELECT id,name,grown_up,language FROM members WHERE kind = 'person'").all<Person>();
  const member = new Map(members.map(m => [m.id,m]));
  const retire = (token: Token) => db.prepare('DELETE FROM live_activity_tokens WHERE id=? AND token=? RETURNING id').bind(token.id,token.token);
  const send = async (token: Token, aps: Record<string,unknown>, priority: 5 | 10 = 10, card?: Record<string,unknown>, requireSealing = false): Promise<NativePushResult> => {
    const raw = await unseal(env,token.token,`live-activity-token:${token.id}`).catch(() => null);
    if (!raw) return {ok:false,gone:false};
    return sendNativeLiveActivity(env,raw,{timestamp:unixSeconds(clock),...aps},priority,token.id,card,requireSealing);
  };
  const { results: reservations } = await db.prepare('SELECT device,person,activity,claim,gone_until FROM medicine_activity_starts')
    .all<{ device: string; person: string; activity: string; claim: string; gone_until: number | null }>();
  const starts = tokens.filter(t => t.kind === 'start');
  // Include devices whose start token was revoked: their remaining medicine activities must end.
  for (const device of new Set(tokens.filter(t => t.kind === 'start' || t.activity.startsWith('medication:')).map(t => t.device))) {
    const start = starts.find(t => t.device === device), owner = start?.owner ? member.get(start.owner) : undefined;
    const p = activityPreferences(start?.preferences ?? '{}');
    const stacked = p.medicationPerPerson && start?.phone_key != null;
    let held = reservations.filter(r => r.device === device);
    const updates = tokens.filter(t => t.device === device && t.kind === 'update' && t.activity.startsWith('medication:'));
    const retireGone = async (row: Token) => {
      // Change the reservation only when this is still the rejected token.
      const [,removed] = await db.batch([
        db.prepare(`UPDATE medicine_activity_starts SET gone_until=? WHERE device=? AND activity=?
          AND EXISTS (SELECT 1 FROM live_activity_tokens WHERE id=? AND token=?)`)
          .bind(clock+GONE_GRACE_MS,device,row.activity,row.id,row.token),
        retire(row),
      ]);
      return !!removed.results.length;
    };
    const slotFor = (person: string) => sha256Hex(JSON.stringify([device,person]));
    const { t } = words(owner && isLang(owner.language) ? owner.language : fam);
    const candidates = [];
    if (start && owner && p.medications) for (const dose of doses) {
      const who = member.get(dose.m.memberId);
      if (!who || (who.id !== owner.id && !(p.kidDoses && start.scope === 'admin' && owner.grown_up && !who.grown_up))) continue;
      const snooze = Math.max(Date.parse(dose.entry?.snoozedUntil ?? '') || 0,Date.parse(dose.entry?.snoozedFor?.[owner.id] ?? '') || 0);
      if (clock < snooze) continue;
      const activity = dose.activities[Number(p.medicationNames)];
      const key = `mla:${await sha256Hex(`${device}:${start.generation}:${activity}:${snooze}:${dose.entry?.editedAt ?? ''}`)}`;
      candidates.push({...dose,who,snooze,activity,key});
    }
    candidates.sort((a,b) => a.due-b.due || a.activity.localeCompare(b.activity));
    const dueByActivity = new Map(candidates.map(candidate => [candidate.activity,candidate]));
    for (const reservation of held) {
      const due = dueByActivity.get(reservation.activity);
      const grace = reservation.gone_until;
      // A snooze can finish slightly before the grace measured from APNs'
      // answer. Honor the dose's return time when the two windows overlap.
      const snoozeFinished = due && grace !== null && due.snooze > grace-GONE_GRACE_MS && due.snooze <= clock;
      if (grace === null ? dueByActivity.has(reservation.activity) : !snoozeFinished) continue;
      const released = await db.prepare(`DELETE FROM medicine_activity_starts WHERE device=? AND person=? AND claim=?
        AND gone_until IS ? AND ${noUpdateToken}`).bind(device,reservation.person,reservation.claim,grace).run();
      if (released.meta.changes) held = held.filter(r => r !== reservation);
    }
    const managed = new Set(held.map(r => r.activity));
    const tracked = new Set(updates.map(row => row.activity));
    const { results: receipts } = stacked && candidates.length
      ? await db.prepare('SELECT key FROM sent_notifications WHERE key IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(candidates.map(candidate => candidate.key))).all<{ key: string }>()
      : {results:[]};
    const sent = new Set(receipts.map(receipt => receipt.key));
    const grouped = new Map<string,(typeof candidates)>();
    for (const candidate of candidates) {
      // Dismissing a card frees room for another person without starting the
      // dismissed dose again. Snooze and correction use a fresh receipt key.
      if (sent.has(candidate.key) && !managed.has(candidate.activity) && !tracked.has(candidate.activity)) continue;
      const slot = stacked ? await slotFor(candidate.who.id) : '';
      const group = grouped.get(slot);
      if (group) group.push(candidate);
      else grouped.set(slot,[candidate]);
    }
    const selected = [...grouped].slice(0,MEDICINE_CARD_LIMIT);
    const wanted = new Set(selected.map(([,group]) => group[0].activity)
      .filter(activity => stacked || !managed.has(activity)));
    const blocked = new Set<string>();
    for (const old of updates.filter(u => !wanted.has(u.activity))) {
      // Foreground-only devices can have no push-to-start registration.
      let revoked = false;
      try { revoked = JSON.parse(old.preferences)?.endRequested === true; } catch { /* no request */ }
      if (!start && on && !revoked && !completed.has(old.activity) && (!old.ends_at || Date.parse(old.ends_at) > clock)) continue;
      const result = await send(old,{event:'end','dismissal-date':unixSeconds(clock),'content-state':{title:'',detail:null,date:null,count:0,done:true}});
      const reservation = held.find(r => r.activity === old.activity);
      if (result.ok) {
        // Clear the slot only if this token is still the one we ended. A rotated
        // update token can be reconciled on the next pass.
        const [,,removed] = await db.batch([
          db.prepare(`DELETE FROM sent_notifications WHERE key=? AND EXISTS (
            SELECT 1 FROM medicine_activity_starts WHERE device=? AND activity=? AND claim=?
          ) AND EXISTS (SELECT 1 FROM live_activity_tokens WHERE id=? AND token=?)`)
            .bind(dueByActivity.get(old.activity)?.key ?? '',device,old.activity,reservation?.claim ?? '',old.id,old.token),
          db.prepare(`DELETE FROM medicine_activity_starts WHERE device=? AND activity=? AND claim=?
            AND EXISTS (SELECT 1 FROM live_activity_tokens WHERE id=? AND token=?)`)
            .bind(device,old.activity,reservation?.claim ?? '',old.id,old.token),
          retire(old),
        ]);
        if (removed.results.length) continue;
      } else if (result.gone) {
        const removed = await retireGone(old);
        // The durable reservation holds this person only during rotation grace.
        if (reservation || removed && !stacked) continue;
      } else if (!stacked && !reservation && result.undeliverable) {
        if ((await retire(old).run()).meta.changes) continue;
      }
      const person = persons.get(old.activity);
      blocked.add(stacked ? reservation?.person ?? (person ? await slotFor(person) : '') : '');
    }
    if (!start) continue;
    for (const [slot,group] of selected) {
      const next = group[0];
      const current = wanted.has(next.activity) && updates.find(u => u.activity === next.activity);
      // A failed end blocks replacements for this person, but updates to an
      // existing card and delivery for other people can still proceed.
      if (!current && (blocked.has(slot) || blocked.has(''))) continue;
      const name = next.who.name.split(' ')[0];
      const late = next.until-next.due > 3*3600000 && clock >= next.due+(next.until-next.due)/2;
      const label = p.medicationNames ? medicineLabel(next.m) : t("{name}'s medicine",{name});
      const headline = next.who.id === owner!.id
        ? late ? t("Still time for {name}'s medicine",{name}) : t("Time for {name}'s medicine",{name})
        : `${name} · ${p.medicationNames ? medicineLabel(next.m) : next.time === 'wake' ? t('Start-of-day medicine') : t('{time} medicine',{time:formatTime(next.time,{h12})})}`;
      const count = stacked ? candidates.filter(candidate => candidate.who.id === next.who.id).length : group.length;
      const content = {title:headline+(count>1 ? ` · ${t('+{n} more',{n:count-1})}` : ''),detail:late?'late':'due',date:swiftDate(next.until),count:0,done:false};
      const attributes = {
        kind:'medication',name:label,activity:next.activity,endsAt:swiftDate(next.until),dose:{medicationId:next.m.id,date:next.date,time:next.time},
        // The app can reconcile two arrivals for different doses of the same
        // person without loading health data from the web view in the background.
        ...(stacked ? {person:await sha256Hex(`medication-person:${next.who.id}`)} : {}),
      };
      if (current) {
        const hash = await sha256Hex(JSON.stringify(content));
        if (current.state_hash === hash) continue;
        const changed = await db.prepare('UPDATE live_activity_tokens SET state_hash=? WHERE id=? AND token=? AND state_hash=?').bind(hash,current.id,current.token,current.state_hash).run();
        if (!changed.meta.changes) continue;
        const result = await send(current,{event:'update','content-state':content,'stale-date':unixSeconds(next.until)},5,attributes,stacked);
        if (result.gone) await retireGone(current);
        else if (!result.ok) await db.prepare('UPDATE live_activity_tokens SET state_hash=? WHERE id=? AND token=? AND state_hash=?').bind(current.state_hash,current.id,current.token,hash).run();
      } else {
        const { key } = next;
        const nonce = crypto.randomUUID();
        if (stacked) {
          // An accepted start and a start in flight both occupy a slot. The SQL
          // checks capacity and the current registration together with the insert.
          const [claimed] = await db.batch([db.prepare(`
            INSERT INTO medicine_activity_starts(device,person,activity,claim,expires_at)
            SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM live_activity_tokens WHERE id=? AND token=?)
              AND NOT EXISTS (SELECT 1 FROM live_activity_tokens WHERE device=? AND kind='update' AND activity=?)
              AND NOT EXISTS (SELECT 1 FROM sent_notifications WHERE key=?)
              AND (SELECT COUNT(*) FROM medicine_activity_starts WHERE device=?) < ?
            ON CONFLICT DO NOTHING RETURNING claim`)
            .bind(device,slot,next.activity,nonce,clock+ORPHANED_START_TTL,start.id,start.token,device,next.activity,key,device,MEDICINE_CARD_LIMIT),
          db.prepare(`INSERT INTO sent_notifications(key,sent_at) SELECT ?,? WHERE EXISTS (
            SELECT 1 FROM medicine_activity_starts WHERE device=? AND person=? AND claim=?
          ) ON CONFLICT DO NOTHING`).bind(key,now.toISOString(),device,slot,nonce)]);
          if (!claimed.results.length) continue;
        } else {
          if (await db.prepare('SELECT 1 FROM medicine_activity_starts WHERE device=?').bind(device).first()) continue;
          const claimed = await db.prepare('INSERT INTO sent_notifications(key,sent_at) VALUES(?,?) ON CONFLICT(key) DO NOTHING').bind(key,now.toISOString()).run();
          if (!claimed.meta.changes) continue;
        }
        const result = await send(start,{event:'start','attributes-type':'KinwallActivityAttributes',attributes,'content-state':content,'stale-date':unixSeconds(next.until),alert:{title:headline,body:t('Tap to mark it taken.')}},10,undefined,stacked);
        if (result.gone) await retire(start).run();
        if (stacked && !result.ok && !result.uncertain) {
          await db.batch([
            db.prepare(`DELETE FROM sent_notifications WHERE key=? AND EXISTS (
              SELECT 1 FROM medicine_activity_starts WHERE device=? AND person=? AND claim=?
            )`).bind(key,device,slot,nonce),
            db.prepare('DELETE FROM medicine_activity_starts WHERE device=? AND person=? AND claim=?').bind(device,slot,nonce),
          ]);
        } else if (!stacked && !result.ok && !result.gone) {
          await db.prepare('DELETE FROM sent_notifications WHERE key=? AND sent_at=?').bind(key,now.toISOString()).run();
        }
        if (result.gone) break;
      }
    }
  }
}
