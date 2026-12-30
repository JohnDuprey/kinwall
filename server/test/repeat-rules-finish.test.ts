// A repeat rule must finish expanding: one that never reaches its next date (a negative or
// fractional INTERVAL, a start centuries ago, a feed rule whose dates never come) used to keep the
// server busy forever. The checks that could hang run in a child process with a timeout, so a
// regression fails here instead of stalling the suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { expand, isValidRrule } from '../src/recurrence.ts';
import { parseIcsEvents } from '../src/providers/ics.ts';

const src = (file: string) => new URL(`../src/${file}`, import.meta.url).href;
const MIGRATIONS = new URL('../migrations', import.meta.url).pathname;

const feed = (events: [uid: string, dtstart: string, rrule: string | null, title: string][]) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  ...events.flatMap(([uid, dtstart, rrule, title]) => [
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${dtstart}`, `DTEND:${dtstart.replace('T10', 'T11')}`,
    ...(rrule ? [`RRULE:${rrule}`] : []), `SUMMARY:${title}`, 'END:VEVENT',
  ]),
  'END:VCALENDAR', '',
].join('\r\n');

// Every check here once hung or ran for seconds; the child prints what it found.
const child = `
import assert from 'node:assert/strict';
import { expand, isValidRrule } from ${JSON.stringify(src('recurrence.ts'))};
import { parseIcsEvents } from ${JSON.stringify(src('providers/ics.ts'))};
import { createApp } from ${JSON.stringify(src('app.ts'))};
import { openDb, applyMigrations } from ${JSON.stringify(src('d1-sqlite.ts'))};

const out = {};
const day = [new Date('2027-01-10T00:00:00Z'), new Date('2027-01-11T00:00:00Z')];
for (const rule of ${JSON.stringify([
  'FREQ=DAILY;INTERVAL=-1', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;INTERVAL=1.5', 'FREQ=DAILY;INTERVAL=0x10',
  'FREQ=DAILY;INTERVAL= 2', 'FREQ=DAILY;INTERVAL=2;INTERVAL=-1', 'FREQ=DAILY;INTERVAL=10000',
  'FREQ=DAILY;COUNT=-1', 'FREQ=DAILY;COUNT=1.5', 'FREQ=MONTHLY;BYMONTHDAY=', 'FREQ=WEEKLY;BYDAY=MO;BYDAY=TU',
])}) {
  out[rule] = [isValidRrule(rule), expand(rule, '2027-01-01T10:00:00Z', '2027-01-01T11:00:00Z', false, 'UTC', ...day).length];
}
// A daily repeat said to start in the year 100 or 1000: rrule walks every day since.
for (const start of ['0100-01-01T10:00:00Z', '1000-01-01T10:00:00Z']) out[start] = expand('FREQ=DAILY', start, start, false, 'UTC', ...day).length;

// A feed: dates that never come, a huge INTERVAL, a rule ical.js can't read. The rest still loads.
out.feed = (await parseIcsEvents(${JSON.stringify(feed([
  ['never', '20270101T100000Z', 'FREQ=DAILY;INTERVAL=7;BYDAY=MO', 'Never'], // counted from a Friday
  ['far', '20270101T100000Z', 'FREQ=DAILY;INTERVAL=999999999', 'Far apart'],
  ['minutes', '20270101T100000Z', 'FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=30', 'Every minute'],
  ['hours', '20270101T100000Z', 'FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30', 'Every hour'],
  ['week-of-hours', '20270101T100000Z', 'FREQ=HOURLY;INTERVAL=168;BYDAY=MO', 'Every 168 hours'],
  ['timed-never', '20270101T100000Z', 'FREQ=DAILY;INTERVAL=7;BYDAY=MO;BYHOUR=9', 'Never at 9'],
  ['unreadable', '20270101T100000Z', 'FREQ=YEARLY;BYYEARDAY=400', 'Unreadable'],
  ['weekly', '20270104T100000Z', 'FREQ=WEEKLY;BYDAY=MO', 'Soccer'],
  ['once', '20270112T100000Z', null, 'Dentist'],
]))}, new Date('2027-01-10T00:00:00Z'), new Date('2027-01-20T00:00:00Z'), 'UTC')).map(e => e.title);

// Already stored (an older server, an import): skipped on read, the rest of the family's day still loads.
const db = openDb(':memory:');
applyMigrations(db, ${JSON.stringify(MIGRATIONS)});
const env = { DB: db, ADMIN_API_KEY: 'fc_test_admin_key', PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
const app = createApp();
const api = async (p, method = 'GET', body) => {
  const res = await app.request(p, { method, headers: { Authorization: 'Bearer fc_test_admin_key', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }, env);
  return { status: res.status, body: await res.json() };
};
await api('/api/settings', 'PATCH', { timezone: 'UTC' });
const cal = (await api('/api/calendars', 'POST', { kind: 'local', name: 'Family' })).body;
const today = new Date().toISOString().slice(0, 10);
await api('/api/events', 'POST', { calendarId: cal.id, title: 'Science Fair', start: today + 'T10:00:00Z', end: today + 'T11:00:00Z', allDay: false });
const bad = (await api('/api/events', 'POST', { calendarId: cal.id, title: 'Piano', start: today + 'T12:00:00Z', end: today + 'T13:00:00Z', allDay: false, rrule: 'FREQ=DAILY' })).body;
db.prepare('UPDATE events SET rrule = ? WHERE id = ?').bind('FREQ=DAILY;INTERVAL=-1', bad.id).run();
const chore = (await api('/api/chores', 'POST', { title: 'Water plants', points: 1, rrule: 'FREQ=DAILY', dueDate: today })).body;
db.prepare('UPDATE chores SET rrule = ? WHERE id = ?').bind('FREQ=DAILY;INTERVAL=-1', chore.id).run();
const events = await api('/api/events?from=' + today + 'T00:00:00Z&to=' + today + 'T23:59:59Z');
out.stored = { events: [events.status, events.body.map(e => e.title)], board: (await api('/api/board')).status, chores: (await api('/api/chores')).status };
console.log(JSON.stringify(out));
`;

test('repeats: rules that never finish are refused, skipped when stored, and leave a feed\'s other events', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '--no-warnings', '-e', child], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(run.signal, null, `timed out: a repeat rule never finished expanding\n${run.stderr}`);
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout.trim().split('\n').at(-1)!);
  for (const [rule, verdict] of Object.entries(out)) {
    if (rule.startsWith('FREQ=')) assert.deepEqual(verdict, [false, 0], rule);
  }
  assert.equal(out['0100-01-01T10:00:00Z'], 0);
  assert.equal(out['1000-01-01T10:00:00Z'], 0);
  assert.deepEqual(out.feed.sort(), ['Dentist', 'Soccer', 'Soccer']);
  assert.deepEqual(out.stored, { events: [200, ['Science Fair']], board: 200, chores: 200 });
});

test('repeats: rules real calendars and feeds send still expand', async () => {
  const jan = [new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z')] as const;
  const dates = (rule: string, start: string, range: readonly [Date, Date] = jan) => {
    assert.equal(isValidRrule(rule), true, rule);
    return expand(rule, start, start, true, 'UTC', ...range).map((i) => i.start);
  };
  assert.deepEqual(dates('FREQ=WEEKLY;WKST=SU;BYDAY=MO,WE;INTERVAL=1', '2027-01-04').length, 8); // Google
  assert.deepEqual(dates('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20270131T235959Z', '2027-01-05'), ['2027-01-05', '2027-01-19']); // Outlook
  assert.deepEqual(dates('FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU,WE,TH,FR', '2027-01-29'), ['2027-01-29']); // Apple: last weekday
  assert.deepEqual(dates('FREQ=MONTHLY;BYDAY=5FR', '2027-01-29'), ['2027-01-29']);
  assert.deepEqual(dates('FREQ=DAILY;COUNT=3', '2027-01-30'), ['2027-01-30', '2027-01-31']);
  // Every 4 years on February 29.
  assert.deepEqual(dates('FREQ=YEARLY;INTERVAL=4;BYMONTH=2;BYMONTHDAY=29', '2028-02-29', [new Date('2032-02-01T00:00:00Z'), new Date('2032-03-01T00:00:00Z')]), ['2032-02-29']);
  // A daily reminder since 1990, and a birthday since 1900, still show.
  assert.deepEqual(dates('FREQ=DAILY', '1990-01-01', [new Date('2027-01-10T00:00:00Z'), new Date('2027-01-11T00:00:00Z')]), ['2027-01-10']);
  assert.deepEqual(dates('FREQ=YEARLY', '1900-01-10', [new Date('2027-01-10T00:00:00Z'), new Date('2027-01-11T00:00:00Z')]), ['2027-01-10']);

  // Feeds may repeat at set times or within a day: the same as before these checks.
  const meds = (rrule: string) => parseIcsEvents(feed([['meds', '20270104T090000Z', rrule, 'Medicine']]).replace('DTEND:20270104T090000Z', 'DTEND:20270104T100000Z'), new Date('2027-01-04T00:00:00Z'), new Date('2027-01-12T00:00:00Z'), 'UTC');
  for (const [rrule, count] of [
    ['FREQ=DAILY;BYHOUR=9;BYMINUTE=0', 8],
    ['FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0;BYSECOND=0', 2],
    ['FREQ=DAILY;BYHOUR=8,20', 15],
    ['FREQ=HOURLY;INTERVAL=8', 23],
  ] as const) assert.equal((await meds(rrule)).length, count, rrule);

  const fifth = await parseIcsEvents(feed([['fifth', '20270129T100000Z', 'FREQ=MONTHLY;BYDAY=5FR', 'Book club']]), new Date('2027-01-01T00:00:00Z'), new Date('2027-05-01T00:00:00Z'), 'UTC');
  assert.deepEqual(fifth.map((e) => e.start.slice(0, 10)), ['2027-01-29', '2027-04-30']);
  // A weekly series in Berlin ended after its first date: UNTIL is that start in UTC, an hour before the wall clock.
  const berlin = 'BEGIN:VTIMEZONE\r\nTZID:Europe/Berlin\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n';
  const ics = feed([['ended', '20270115T100000Z', 'FREQ=WEEKLY;UNTIL=20270115T090000Z', 'Piano']])
    .replace('BEGIN:VEVENT', berlin + 'BEGIN:VEVENT').replace(/DT(START|END):20270115T1(\d)0000Z/g, 'DT$1;TZID=Europe/Berlin:20270115T1$20000');
  const ended = await parseIcsEvents(ics, new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z'), 'UTC');
  assert.deepEqual(ended.map((e) => e.start), ['2027-01-15T09:00:00.000Z']);
});
