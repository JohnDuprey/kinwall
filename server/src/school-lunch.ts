// School lunch (docs/using/school.md#lunch): each kid who goes to a school has school lunch, a packed
// lunch, or is asked the day before (school_kids.lunch). The answer lives in Meals (migration 0171):
// a packed lunch is the day's lunch meal marked packed_lunch, with the kids having one as its eaters,
// and they come off the school lunch (the day's other lunches that only kids in school eat). With no
// answer a kid has school lunch. The packing chore is a one-off chore (chores.lunch_date) for whoever
// packs: the kid when they pack their own, else the family's packer (settings 'school'), else anyone.
import type { KinwallDb, KinwallStatement } from './db.ts';
import type { DayKind } from './school-days.ts';
import { words, type Lang } from './i18n.ts';

export type LunchChoice = 'school' | 'packed';
export const shiftDay = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** When to ask about tomorrow's lunch ("HH:MM"): once today's school is out (early on a half day), else 3 PM. */
export function lunchAskAt(kid: { dayEnd: string | null; halfDayEnd: string | null }, today: DayKind): string {
  return (today === 'half' && kid.halfDayEnd) || kid.dayEnd || '15:00';
}
/** Until when a kid can change a day's lunch ("HH:MM" that morning): the bus or drop-off, else school starts, else 8 AM. */
export function lunchCutoff(kid: { toSchoolTime: string | null; dayStart: string | null }): string {
  return kid.toSchoolTime || kid.dayStart || '08:00';
}

type MealRow = { id: string; title: string; eater_ids: string | null; packed_lunch: number };
const eaters = (m: MealRow): string[] => { try { return JSON.parse(m.eater_ids || '[]'); } catch { return []; } };

async function lunches(db: KinwallDb, date: string) {
  const [meals, kids] = await db.batch<unknown>([
    db.prepare("SELECT id, title, eater_ids, packed_lunch FROM meals WHERE date = ? AND slot = 'lunch' ORDER BY packed_lunch, planned_time, created_at").bind(date),
    db.prepare('SELECT member_id FROM school_kids'),
  ]);
  const all = meals.results as MealRow[], inSchool = new Set((kids.results as { member_id: string }[]).map(k => k.member_id));
  return {
    packed: all.find(m => m.packed_lunch) ?? null,
    // The school lunch: a lunch for everyone, or only for kids in school (a grown-up's lunch isn't it).
    school: all.filter(m => !m.packed_lunch && eaters(m).every(id => inSchool.has(id))),
  };
}

/** Each kid's lunch on `date`: packed when they're on its packed lunch, and the school lunch they'd have. */
export async function readLunch(db: KinwallDb, date: string): Promise<{ packed: Set<string>; menu: (memberId: string) => string[] }> {
  const { packed, school } = await lunches(db, date);
  return { packed: new Set(packed ? eaters(packed) : []), menu: id => school.filter(m => !eaters(m).length || eaters(m).includes(id)).map(m => m.title) };
}

/** Puts a kid on the packed lunch or the school lunch for `date`, and updates the packing chore. */
export async function setLunch(db: KinwallDb, memberId: string, date: string, choice: LunchChoice, today: string, lang: Lang): Promise<void> {
  const { packed, school } = await lunches(db, date);
  const now = new Date().toISOString();
  const writes: KinwallStatement[] = [];
  const save = (m: MealRow, ids: string[]) => writes.push(db.prepare('UPDATE meals SET eater_ids = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(ids), now, m.id));
  if (choice === 'packed') {
    if (packed && !eaters(packed).includes(memberId)) writes.push(db.prepare('UPDATE meals SET eater_ids = ?, servings = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify([...eaters(packed), memberId]), eaters(packed).length + 1, now, packed.id));
    if (!packed) writes.push(db.prepare("INSERT INTO meals (id, date, slot, title, meal_kind, servings, eater_ids, status, created_at, updated_at, packed_lunch) VALUES (?, ?, 'lunch', ?, 'freeform', 1, ?, 'planned', ?, ?, 1)")
      .bind(crypto.randomUUID(), date, words(lang).t('Packed lunch'), JSON.stringify([memberId]), now, now));
    // No eaters would mean everyone, so the last kid stays on it (the packed lunch still shows).
    // ponytail: that kid's filtered Meals view shows both lunches; a "nobody" eater list would fix it.
    for (const m of school) if (eaters(m).includes(memberId) && eaters(m).length > 1) save(m, eaters(m).filter(id => id !== memberId));
  } else {
    const left = packed ? eaters(packed).filter(id => id !== memberId) : [];
    if (packed && !left.length) writes.push(db.prepare('DELETE FROM meals WHERE id = ?').bind(packed.id));
    else if (packed && left.length < eaters(packed).length) writes.push(db.prepare('UPDATE meals SET eater_ids = ?, servings = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(left), left.length, now, packed.id));
    // A school lunch for everyone already has them, and so does one they were the last kid on; one for some kids gets them back.
    for (const m of school) if (eaters(m).length && !eaters(m).includes(memberId)) save(m, [...eaters(m), memberId]);
  }
  if (writes.length) await db.batch(writes);
  await syncPackingChores(db, date, today, lang);
}

/** One "Pack lunch for Maya and Leo" chore per packer for `date`'s packed lunches, due the day before
 * (or that day once it's come); a packer with nothing to pack loses theirs unless it's done. */
export async function syncPackingChores(db: KinwallDb, date: string, today: string, lang: Lang): Promise<void> {
  const { packed } = await lunches(db, date);
  const kids = packed ? eaters(packed) : [];
  const [peopleRes, ownRes, settingsRes, choresRes] = await db.batch<unknown>([
    db.prepare('SELECT id, name FROM members'),
    db.prepare('SELECT member_id FROM school_kids WHERE packs_own_lunch = 1'),
    db.prepare("SELECT value FROM settings WHERE key = 'school'"),
    db.prepare('SELECT c.id, c.member_id, c.title, EXISTS (SELECT 1 FROM chore_completions d WHERE d.chore_id = c.id) AS done FROM chores c WHERE c.lunch_date = ?').bind(date),
  ]);
  const names = new Map((peopleRes.results as { id: string; name: string }[]).map(m => [m.id, m.name.split(' ')[0]]));
  const own = new Set((ownRes.results as { member_id: string }[]).map(r => r.member_id));
  let packer: string | null = null;
  try { packer = JSON.parse((settingsRes.results as { value: string }[])[0]?.value ?? '{}').lunchPackerId ?? null; } catch { /* no settings */ }
  if (packer && !names.has(packer)) packer = null;
  const groups = new Map<string | null, string[]>();
  for (const id of kids) { const by = own.has(id) ? id : packer; groups.set(by, [...(groups.get(by) ?? []), id]); }
  const existing = choresRes.results as { id: string; member_id: string | null; title: string; done: number }[];
  const due = today >= date ? date : shiftDay(date, -1);
  const now = new Date().toISOString();
  let sort = ((await db.prepare('SELECT MAX(sort) AS m FROM chores').first<{ m: number | null }>())?.m ?? -1) + 1;
  const writes: KinwallStatement[] = [];
  for (const [by, ids] of groups) {
    const { t } = words(lang);
    const title = by && ids.length === 1 && ids[0] === by ? t('Pack your lunch') : t('Pack lunch for {names}', { names: new Intl.ListFormat(lang, { type: 'conjunction' }).format(ids.map(id => names.get(id) ?? '')) });
    const chore = existing.find(c => c.member_id === by);
    // ponytail: a done chore keeps its tick when another kid's lunch joins it; a new chore if that's ever missed.
    if (chore) { if (chore.title !== title && !chore.done) writes.push(db.prepare('UPDATE chores SET title = ? WHERE id = ?').bind(title, chore.id)); }
    else writes.push(db.prepare("INSERT INTO chores (id, title, emoji, member_id, points, rrule, due_date, due_time, active, sort, created_at, lunch_date) VALUES (?, ?, '🥪', ?, 0, NULL, ?, NULL, 1, ?, ?, ?)").bind(crypto.randomUUID(), title, by, due, sort++, now, date));
  }
  for (const c of existing) if (!groups.has(c.member_id) && !c.done) writes.push(db.prepare('DELETE FROM chores WHERE id = ?').bind(c.id));
  if (writes.length) await db.batch(writes);
}
