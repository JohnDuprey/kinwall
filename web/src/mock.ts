import { todayKeyInTz } from './date.ts'
import { exactInstant } from './travelContext.ts'
import { birthdayToday } from './birthdayWelcome.ts'
import { goalPeriod } from './choreGoal.ts'
import { ApiError } from './apiError.ts'
// Dev-only in-memory fixture, used when VITE_MOCK=1. Excluded from prod by the env check in api.ts.
import { scheduleDates } from './choreSchedule.ts'
import { stepsToDial, stepsToWords, telUri } from './dialSteps.ts'
import type { ActivityChoreProgress, Actor, OnlineTidbits, OnThisDay, OnThisDayItem, OurWeek, QuestionsToday, Together, Plugin, PluginCatalogEntry,
  Milestone, MilestoneInput, Account, ApiKey, AppNotification, SecurityEvent, CalendarEntry, Category, Chore, ChoreDay, ChoreDateCount, LibraryChore, LibraryChoreInput, EventInstance, HiddenEvent, LeaderboardEntry, LeaderboardPeriod, List, ListGroup,
  Newscast, NewscastItem, NewscastPostInput, NewscastReaction,
  Photo, PhotoQuota, FamilyColoringPage, GooglePhotos, TrackerEntry, TrackerInput, TrackerKind, GeocodeResult, BookResult, BarcodeLookup, ReadingDay, LibraryBook, LibraryBookInput, ReadingData, ListItem, ListItemInput, ListItemPatch, ListItemStep, ListCatalog, Member, RememberedItem, RememberedItemInput, Note, NoteTarget, Providers, RemoteCalendar, Settings, Snapshot, SnapshotBirthday, Board, StickerPack, StickerPatch, StickerPlacement, Webhook, Reward, Redemption, RewardShare, PointAward, PointEntry, TempCheck, TempCheckInput, Journal, JournalEntry, Insights, InsightDay, InsightRange, Battery, Medication, MedicationInput, MedicationRefill, RefillCard, MedicationsDue, MedicationDose, MedicationHistory, DoseStatus, MedTime,
} from './types.ts'
import type { ChoreSuggestion, ChoreSuggestionAnswer, ChoreSuggestionInput, TaskAccount, TaskAppList, TaskLink } from './types.ts'
import { eveningPending, FEELINGS, lastNightDate, TEMP_CHECK_OFF } from './tempCheck.ts'
import { aisleOrderMap, compareItems, rewardsOn } from './types.ts'
import { itemKey } from './itemSuggest.ts'
import { tagsInput } from './catalog.ts'
import { byListOrder, reorderWithin } from './listSections.ts'
import { dateKey } from './date.ts'
import { dayStyles, starterDays, type CountdownGate, type CountdownLock, type HolidayShop, type StyleOrder, type WrapStyle, type Countdown, type CountdownDayInput, type CountdownOpened, type CountdownWaiting } from './countdown.ts'
import { expiryStatus } from './pantry.ts'
import { similarRecipes } from '../../server/src/pantry-similar.ts'
import { hasArrivedRecipeKit, KIT_QUALIFIER } from '../../server/src/kit-balances.ts'
import type { PantryItem, PantryReceipt, PantrySuggestions, PendingApproval } from './types.ts'
import type { Recipe } from './meal-types.ts'
import { mealWeek, moveMealDate } from './meal-date.ts'
import { setLogDay } from './reading.ts'
import { DEMO_DRAWINGS, drawingPhoto } from './mock-drawings.ts'
import { SECURITY_PAGE, matchesSecurityQuery } from './securityActivity.ts'
import { FILTER_PRESETS, NO_FILTER, filterShows } from './calendarFilter.ts'
import { MAYA_ANALYSIS, MAYA_BATTERY, MAYA_DAYS, NEWS_TITLES } from './mock-insights.ts'
import { lang, t } from './i18n.ts'
import type { Contact, ContactCategory, ContactInput, ImportPreviewEntry } from './contact-types.ts'
import { emptyContact } from './contact-types.ts'
import { duplicateScore, parseVCards } from './vcard.ts'
import { freeTimeNeeds } from './mock-routine-policy.ts'

const uid = () => crypto.randomUUID()
const todayISO = () => dateKey(new Date()) // the local day, like the app's (not UTC's, a day ahead in a US evening)

const choreDismissals = new Set<string>()
let rev = 1
// The demo's holiday countdown: off until someone sets it up (the Board stays calm), with the starter days ready.
let countdown: { title: string; start: string | null; styles: WrapStyle[]; styleOrder: StyleOrder; gate: CountdownGate; days: { kind: 'points' | 'gift'; points: number; title: string | null; imageUrl: string | null; message: string | null }[] } = {
  title: '', start: null, styles: ['stripes', 'snow', 'stars', 'plaid'], styleOrder: 'rotate', gate: { needsOk: false, afterChores: false, opensAt: null },
  days: starterDays().map((d, i) => ({ kind: d.kind, points: d.points ?? 0, title: d.kind === 'gift' ? ['Art kit', 'Sledding afternoon', 'Puzzle box'][[7, 15, 23].indexOf(i)] ?? null : null, imageUrl: null, message: i === 0 ? 'Happy first day of the countdown!' : null })),
}
const countdownOpens = new Set<string>() // `${memberId}:${day}`
const countdownAsks = new Map<string, { asked: boolean; approved: boolean }>() // `${memberId}:${date}`, today's
// As the server's countdownLock(): the time of day, then today's chores (the demo counts them as done), then a grown-up's OK.
function countdownLockFor(memberId: string): CountdownLock | null {
  const g = countdown.gate, now = new Date(), hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  if (g.opensAt && hm < g.opensAt) return { kind: 'time', opensAt: g.opensAt, choresLeft: 0, asked: false }
  const ask = countdownAsks.get(`${memberId}:${dateKey(now)}`)
  if (g.needsOk && !ask?.approved) return { kind: 'ok', opensAt: null, choresLeft: 0, asked: !!ask?.asked }
  return null
}
const countdownDate = (day: number) => dateKey(new Date(new Date(`${countdown.start}T12:00:00`).getTime() + (day - 1) * 86_400_000))
function countdownOpenable(): number[] {
  if (!countdown.start) return []
  const today = dateKey(new Date()), n = countdown.days.length
  if (today < countdown.start || today > dateKey(new Date(new Date(`${countdown.start}T12:00:00`).getTime() + (n - 1 + 7) * 86_400_000))) return []
  return countdown.days.map((_, i) => i + 1).filter(day => countdownDate(day) <= today)
}
// The holiday shop is open from the countdown's first day to a week after its last (server: holidayShop()).
function holidayShopNow(): HolidayShop {
  const title = countdown.title || 'Holiday Countdown', n = countdown.days.length
  if (!countdown.start || !n) return { open: false, title, until: null, style: countdown.styles[0] }
  const until = dateKey(new Date(new Date(`${countdown.start}T12:00:00`).getTime() + (n - 1 + 7) * 86_400_000)), today = dateKey(new Date())
  const i = Math.min(Math.max(countdownOpenable().length - 1, 0), n - 1)
  return { open: today >= countdown.start && today <= until, title, until, style: countdownStyles()[i] }
}
const countdownStyles = () => dayStyles(countdown.styles, countdown.styleOrder, countdown.start, countdown.days.length)
const countdownOut = (): Countdown => ({ title: countdown.title || 'Holiday Countdown', start: countdown.start, styles: countdown.styles, styleOrder: countdown.styleOrder, days: countdown.days.map((d, i) => ({ day: i + 1, date: countdown.start ? countdownDate(i + 1) : null, ...d, style: countdownStyles()[i] })), today: dateKey(new Date()), gate: countdown.gate, asks: [...countdownAsks].filter(([k]) => k.endsWith(`:${dateKey(new Date())}`)).map(([k, v]) => ({ memberId: k.slice(0, k.lastIndexOf(':')), ...v })), opens: [...countdownOpens].map(k => ({ memberId: k.slice(0, k.lastIndexOf(':')), day: Number(k.slice(k.lastIndexOf(':') + 1)) })) })
const checkIns = new Set<string>() // `${memberId}:${date}` - the demo's daily check-ins
const tempChecks = new Map<string, Omit<TempCheck, 'settings' | 'private' | 'custom' | 'answered' | 'followupOpen' | 'drainedOpen' | 'lastNight'>>() // `${memberId}:${date}`
const lastNightSkips = new Set<string>() // `${memberId}:${date}`: last night's check-in skipped
const customFeelings = new Map<string, string[]>([['m3', ['excited']]]) // Maya added "excited" with "Other"
// Maya's journal: a goal today (the evening check shows any time of day in the demo), two past days and one entry.
// Before noon it's all a day earlier: she hasn't checked in yet, and last night's check-in is waiting.
const demoShift = lastNightDate(new Date()) ? -1 : 0
const demoDay = (n: number) => dateKey(new Date(Date.now() + n * 86_400_000))
const noNotes = { helped: null, hindered: null, next: null }
for (const [n, sleep, feelings, goal, followup] of [
  [0, 'good', ['good', 'excited'], 'Finish my book report', null],
  [-1, 'great', ['great'], 'Practice piano for 15 minutes', { outcome: 'yes', ...noNotes, helped: 'I did it right after snack' }],
  [-2, 'ok', ['tired'], 'Tidy my room', { outcome: 'partly', helped: 'Music on', hindered: 'Too many Legos', next: 'Start with the Legos' }],
] as const) tempChecks.set(`m3:${demoDay(n + demoShift)}`, { memberId: 'm3', date: demoDay(n + demoShift), sleep, feelings: [...feelings], goal, goalSkipped: false, followup })
const journalEntries: JournalEntry[] = [
  { id: 'je1', memberId: 'm3', date: demoDay(-1 + demoShift), text: 'We saw a double rainbow on the way home from soccer!', mood: '🌈', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
]
// Maya's six weeks of check-ins before that (mock-insights.ts, made up), so her journal and Insights have history.
const DEMO_GOALS = ['Read for 20 minutes', 'Practice piano for 15 minutes', 'Tidy my room', 'Finish my homework before dinner', 'Help make dinner', 'Ride my bike to the park']
const DEMO_LINES = ['Played tag at recess', 'Soccer practice was fun', 'Made pancakes with Dad', 'Built a fort with Leo', 'Finished a chapter of my book']
for (const d of MAYA_DAYS) {
  if (d.ago < 3 - demoShift || !d.checkedIn) continue
  const date = demoDay(-d.ago)
  tempChecks.set(`m3:${date}`, { memberId: 'm3', date, sleep: d.sleep, feelings: d.feelings.length ? [...d.feelings] : null, goal: d.goalSet ? DEMO_GOALS[d.ago % DEMO_GOALS.length] : null, goalSkipped: false, followup: d.goalOutcome ? { outcome: d.goalOutcome, ...noNotes } : null })
  // A few written while her journal was private (a parent's device sees the mood only).
  d.journalMoods.forEach((mood, i) => journalEntries.push({ id: `je-${d.ago}-${i}`, memberId: 'm3', date, text: DEMO_LINES[d.ago % DEMO_LINES.length], mood, private: d.ago % 4 === 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }))
}
journalEntries.push({ id: 'je-alex', memberId: 'm1', date: demoDay(-1), text: 'Long week. Glad the weekend is here.', mood: '😌', private: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
// Private journals: grown-ups private by default; Maya is allowed one (and has it off now). The demo is a parent's device that
// belongs to no one until "This is my device".
const journalPrivate = new Map<string, boolean>()
const journalAllowed = new Set(['m3'])
let demoOwner: string | null = null
const privacyOf = (m: Member) => ({ on: m.grownUp ? journalPrivate.get(m.id) ?? true : journalAllowed.has(m.id) && !!journalPrivate.get(m.id), allowed: !!m.grownUp || journalAllowed.has(m.id) })
const INSIGHT_DAYS: Record<InsightRange, number> = { '4w': 28, '3m': 91, '1y': 364 }
const blankInsightDay = (date: string): InsightDay => ({ date, checkedIn: false, sleep: null, feelings: [], goalSet: false, goalOutcome: null, journalEntries: 0, journalMoods: [], chores: 0, points: 0, activityMinutes: 0, booksFinished: 0, events: 0, lastEventEnd: null })
// Medication reminders: Leo's allergy medicine, Sam's vitamin and Sam's "When I start my day" medicine
// (his day started at 9:40 AM), with a week of history; Sam's vitamin wasn't marked yesterday, for the
// catch-up buttons. The demo is a parent's device, and today's doses are due any time of day so the
// Take now card always shows.
const NO_REFILL: MedicationRefill = { contactId: null, pharmacyContactId: null, pharmacy: '', dateOfBirth: null, callback: '', remindOn: null }
// Refills: Leo's allergy medicine comes from the pediatrician's office (a demo contact with a phone menu).
const DEFAULT_SCRIPT = 'Hi, this is a refill request for {name}, date of birth {dateOfBirth}.\nThe medicine is {medicine}, {dose}, taken {howOften}.\nPlease send it to {pharmacy}.\nYou can call me back at {callback}.\nThank you.'
const safeLink = (s: string) => /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^(javascript|data|vbscript|file|blob):/i.test(s)
// As the server's routes/medication-refills.ts fillScript and telUri, for the demo.
function refillCard(m: Medication): RefillCard {
  const c = contacts.find(x => x.id === m.refill.contactId)
  const contact = c ? { id: c.id, name: c.name, phones: c.phones.map(p => ({ label: p.label, number: p.value, steps: stepsToWords(p.menu ?? []), telUri: telUri(p.value, stepsToDial(p.menu ?? [])) })), websites: (c.websites ?? []).filter(w => safeLink(w.value)).map(w => ({ label: w.label, url: w.value })) } : null
  const n = m.times.length
  const dob = m.refill.dateOfBirth ? new Date(`${m.refill.dateOfBirth}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''
  const pc = contacts.find(x => x.id === m.refill.pharmacyContactId)
  const ph = pc ? { name: pc.name, contactId: pc.id, phone: pc.phones[0]?.value ?? null, telUri: pc.phones[0] ? telUri(pc.phones[0].value, '') : null, address: pc.addresses?.[0] ? [pc.addresses[0].street, [pc.addresses[0].city, pc.addresses[0].region].filter(Boolean).join(', '), pc.addresses[0].postalCode].filter(Boolean).join(', ') : null } : m.refill.pharmacy ? { name: m.refill.pharmacy, contactId: null, phone: null, telUri: null, address: null } : null
  const v: Record<string, [string, string]> = { name: [members.find(x => x.id === m.memberId)?.name ?? '', 'name'], dateOfBirth: [dob, 'date of birth'], medicine: [m.name, 'medicine'], dose: [m.dose, 'dose'], howOften: [n === 1 ? 'once a day' : n === 2 ? 'twice a day' : `${n} times a day`, 'how often'], pharmacy: [ph?.name ?? '', 'pharmacy'], callback: [m.refill.callback, 'callback number'] }
  const script = DEFAULT_SCRIPT.replace(/\{(\w+)\}/g, (all, k: string) => (v[k] ? v[k][0] || `[${v[k][1]}]` : all))
  return { medicationId: m.id, memberId: m.memberId, contact, pharmacy: ph, script, request: m.refillRequest }
}
const medications: Medication[] = [
  { id: 'med1', memberId: 'm4', name: 'Allergy medicine', dose: '1 tablet', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], endDate: null, totalDoses: null, lateWindow: 'evening', dosesLeft: null, refill: { contactId: 'contact-northside', pharmacyContactId: 'contact-pharmacy', pharmacy: 'Rose City Pharmacy', dateOfBirth: '2020-05-14', callback: '555-010-4400', remindOn: null }, refillRequest: null, createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), updatedAt: new Date().toISOString() },
  { id: 'med3', memberId: 'm2', name: 'Morning medicine', dose: '1 tablet', times: [{ wake: true, latest: '12:00' }], days: [0, 1, 2, 3, 4, 5, 6], endDate: null, totalDoses: null, lateWindow: '3h', dosesLeft: null, refill: { ...NO_REFILL }, refillRequest: null, createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), updatedAt: new Date().toISOString() },
  { id: 'med2', memberId: 'm2', name: 'Daily vitamin', dose: '1 capsule', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], endDate: null, totalDoses: null, lateWindow: 'endOfDay', dosesLeft: null, refill: { ...NO_REFILL }, refillRequest: null, createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), updatedAt: new Date().toISOString() },
]
type MockDose = { status?: 'taken' | 'skipped'; at?: string; by?: string; snoozedUntil?: string; startedAt?: string; edited?: boolean }
const timeKey = (t: MedTime) => (typeof t === 'string' ? t : 'wake')
const startedAt = (daysAgo: number) => { const d = new Date(Date.now() - daysAgo * 86_400_000); d.setHours(9, 40 - daysAgo * 7, 0, 0); return d.toISOString() }
const medLog = new Map<string, Record<string, MockDose>>() // `${medicationId}:${date}`
for (let n = 1; n <= 6; n++) {
  const at = new Date(Date.now() - n * 86_400_000).toISOString()
  if (n !== 4) medLog.set(`med1:${demoDay(-n)}`, { '08:00': { status: n === 2 ? 'skipped' : 'taken', at, by: 'Kitchen wall' } }) // 4 days ago: not marked
  if (n !== 1) medLog.set(`med2:${demoDay(-n)}`, { '08:00': { status: 'taken', at, by: "Sam's phone" } }) // yesterday: not marked
  medLog.set(`med3:${demoDay(-n)}`, { wake: { startedAt: startedAt(n), status: 'taken', at: startedAt(n), by: "Sam's phone" } })
}
// Today's doses are taken already, so the demo's Board has no Take now waiting (a new dose added in the demo shows it).
const takenAt = new Date(Math.min(Date.now(), new Date().setHours(8, 5, 0, 0))).toISOString()
medLog.set(`med1:${demoDay(0)}`, { '08:00': { status: 'taken', at: takenAt, by: 'Kitchen wall' } })
medLog.set(`med2:${demoDay(0)}`, { '08:00': { status: 'taken', at: takenAt, by: "Sam's phone" } })
medLog.set(`med3:${demoDay(0)}`, { wake: { startedAt: startedAt(0), status: 'taken', at: startedAt(0), by: "Sam's phone" } })
const doseStatus = (date: string, e: MockDose | undefined): DoseStatus => e?.status ?? (date < dateKey(new Date()) ? 'missed' : 'due')
const bump = () => { reconcileMockMilestones(); rev++ }

let quietPin: string | null = null
const settings: Settings = {
  familyName: 'Our Family',
  photoFolder: true, // a pretend photo folder on the server (nextFolderPhoto)
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  weekStart: 0,
  themeMode: 'auto',
  darkFrom: '20:00',
  darkTo: '07:00',
  quietFrom: null,
  quietTo: null,
  nightRest: true,
  nightHoldReminders: true,
  darkWithNight: false,
  quietPin: false,
  accent: '#FF9E7A',
  colorScheme: 'peacock',
  customColors: null,
  customSchemes: [],
  backgroundLight: 'warm',
  backgroundDark: 'cocoa',
  textScale: 'm',
  density: 'comfortable',
  typeface: 'default',
  timeFormat: 'auto',
  language: 'en',
  currency: 'USD',
  defaultCalendarId: null,
  defaultGroceryStore: null,
  defaultShoppingStore: null,
  defaultEventMinutes: 60,
  defaultReminderMinutes: [30],
  mealTimes: { breakfast: '07:30', brunch: '10:30', lunch: '12:00', dinner: '18:00', snack: '15:00' },
  stepAmounts: false,
  lateCompletionCredit: 50,
  streakGraceDays: 1,
  clearCheckedAfterDays: 7,
  pantryAtCheckout: true,
  pantryAtCheckoutStores: {},
  checkInPoints: 3, // on in the demo so the daily check-in can be tried
  leaderboardEnabled: true, // the demo shows everything; a real new family starts with it off
  togetherGoal: { on: true, chores: 30, reward: 'Pizza and a movie' },
  personalBest: true,
  stickersEnabled: true,
  rewardsEnabled: true,
  wrappedEnabled: true,
  questionOfTheDay: true,
  familyTrivia: true,
  kidChoreSuggestions: true,
  stickerPriceScale: 100,
  appTripDetails: 'off',
  aiHealthAccess: false,
  medications: true, // on in the demo, with samples for Leo and Sam
  medicationNamesOnWalls: false,
  location: { name: 'Portland', lat: 45.5152, lon: -122.6784, countryCode: 'US' },
  temperatureUnit: 'fahrenheit',
  boardPresets: [],
  nightLook: { sources: [], every: 5, brightness: 'low', clock: true, clockPosition: null },
  // The server's default day rules and reminder times (school-days.ts defaultDayRules).
  school: { busMinutes: 10, pickupMinutes: 15, rules: [
    ...['No School', 'No Classes', 'Schools Closed', 'Holiday', 'Recess', 'Break', 'Vacation', 'In-Service', 'Inservice', 'Professional Development', 'Teacher Workday'].map(words => ({ words, kind: 'off' as const })),
    ...['Early Release', 'Early Dismissal', 'Half Day', 'Noon Dismissal'].map(words => ({ words, kind: 'half' as const })),
    ...['Last Day of School', 'Last Day for Students'].map(words => ({ words, kind: 'last' as const })),
  ] },
  tidbits: { sources: ['quotes', 'facts', 'onthisday', 'trivia'], factCategories: [], tipCategories: [], onThisDay: ['holidays', 'births'], birthsAfter: 1900, triviaCategories: [27, 17, 22, 9], triviaDifficulties: ['easy'] },
  features: { chores: true, lists: true, contacts: true, paint: true, photos: true, notes: true, messages: true, trackersReading: true, trackersMemories: true, trackersHealth: true, meals: true, newscast: true, announcements: true, inbox: true, polls: true, outings: true, upkeep: true, school: false, village: false, checkIns: true, trips: true },
  newscastNotFeatured: [],
  newscastPostingPaused: [],
}

const members: Member[] = [
  { id: 'm1', name: 'Alex', color: '#7AB8FF', avatar: '🦊', birthday: '1988-03-14', grownUp: true, seesFamily: true, sort: 0, pointsToday: 10, pointsWeek: 40, balance: 12 },
  { id: 'm2', name: 'Sam', color: '#FF8FA3', avatar: '🐰', birthday: null, grownUp: true, seesFamily: true, sort: 1, pointsToday: 5, pointsWeek: 25, balance: 30 },
  { id: 'm3', name: 'Maya', color: '#7ED9A6', avatar: '🦄', picture: 'demo-drawings/maya-picture.webp', birthday: '2018-11-02', grownUp: false, sort: 2, pointsToday: 0, pointsWeek: 15, balance: 42, tempCheck: { on: true, sleep: true, feelings: true, goal: true, showGoal: true, evening: true, eveningTime: '21:00', journal: true, battery: true } },
  // Leo turns 6 tomorrow, so the snapshot's 🎂 always has something to show.
  { id: 'm4', name: 'Leo', color: '#F5A65B', avatar: '🦖', birthday: (t => `${t.getFullYear() - 6}${dateKey(t).slice(4)}`)(new Date(Date.now() + 86_400_000)), grownUp: false, sort: 3, pointsToday: 5, pointsWeek: 20, balance: 18 },
  { id: 'pet1', name: 'Mochi', kind: 'pet', petType: 'dog', caregiverIds: ['m1', 'm2'], color: '#C9A27E', avatar: '🐕', birthday: null, grownUp: false, sort: 4, pointsToday: 0, pointsWeek: 0, balance: 0 },
  { id: 'pet2', name: 'Pepper', kind: 'pet', petType: 'cat', caregiverIds: ['m1'], color: '#F2B880', avatar: '🐈', birthday: null, grownUp: false, sort: 5, pointsToday: 0, pointsWeek: 0, balance: 0 },
]

// Demo-only birthday preview: ?birthday=m1 (Alex), or m2/m3/m4. Shared mode is a wall screen (api.meStrict) that waits for their day.
const demoWall = typeof location !== 'undefined' && new URLSearchParams(location.search).get('birthdayDevice') === 'shared'
const birthdayPreview = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('birthday')
const birthdayPerson = members.find(m => m.id === birthdayPreview)
if (birthdayPerson) {
  birthdayPerson.birthday = `--${todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone).slice(5)}`
  if (!demoWall) demoOwner = birthdayPerson.id
}

// The demo's receipt, in this browser. Older demo builds stored only the date: already dismissed.
function demoWelcome(id: string): { date: string; dismissed: boolean } | null {
  const raw = localStorage.getItem(`kinwall.demoBirthdayWelcome:${id}`)
  try { return raw ? JSON.parse(raw) : null } catch { return { date: raw!, dismissed: true } }
}

const contactStamp = new Date().toISOString()
const demoContact = (record: { id: string; name: string } & Partial<ContactInput>): Contact => ({
  kind: 'person', organization: null, relationship: null, phones: [], emails: [], notes: null,
  favorite: false, emergency: false, wallVisible: false, addresses: [], websites: [], dates: [],
  givenName: null, familyName: null, nickname: null, title: null, sourceMetadata: { source: 'kinwall-demo' },
  privateFields: [], categoryIds: [], tags: [], memberIds: [], serviceHours: null, serviceArea: null,
  alwaysOpen: false, emergencyVisible: false, phoneVisibleOnWall: false,
  addressVisibleOnWall: false, visibility: 'household', selectedMemberIds: [], ...record,
  createdAt: contactStamp, updatedAt: contactStamp,
})
const contacts: Contact[] = [
  demoContact({ id: 'contact-school', kind: 'organization', name: 'Maple Grove School', organization: 'Maple Grove School', relationship: 'School office', title: 'Main office', phones: [{ label: 'Office', value: '555-010-2200' }], emails: [{ label: 'Office', value: 'office@example.org' }], notes: 'Front desk hours: 8–4. Call before pickup changes.', favorite: true, emergency: false, wallVisible: true, phoneVisibleOnWall: true, categoryIds: ['contact-category-8'], memberIds: ['m3', 'm4'], tags: ['school', 'pickup'], serviceHours: 'Mon–Fri, 8:00am–4:00pm', serviceArea: 'Maple Grove district', addresses: [{ label: 'Office', street: '124 Maple Street', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }], websites: [{ label: 'Website', value: 'https://maplegrove.example.org' }] }),
  demoContact({ id: 'contact-doctor', kind: 'person', name: 'Dr. Rivera', organization: 'Northside Pediatrics', relationship: 'Pediatrician', title: 'MD', phones: [{ label: 'Office', value: '555-010-3300' }, { label: 'Nurse line', value: '555-010-3301' }], emails: [{ label: 'Office', value: 'doctor@example.org' }], notes: 'Bring current medication list to visits.', favorite: true, emergency: true, wallVisible: true, phoneVisibleOnWall: true, categoryIds: ['contact-category-2'], memberIds: ['m3', 'm4'], tags: ['health', 'kids'], addresses: [{ label: 'Clinic', street: '42 Cedar Avenue', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }], websites: [{ label: 'Patient portal', value: 'https://northside.example.org' }] }),
  demoContact({ id: 'contact-neighbor', kind: 'person', name: 'Jordan Lee', organization: null, relationship: 'Neighbor', phones: [{ label: 'Mobile', value: '555-010-4400' }], emails: [{ label: 'Personal', value: 'jordan@example.org' }], notes: 'Has a spare house key and can help with school pickup.', favorite: false, emergency: false, categoryIds: ['contact-category-6', 'contact-category-7'], memberIds: ['m1', 'm2', 'm3', 'm4'], tags: ['nearby', 'backup-pickup'], addresses: [{ label: 'Home', street: '18 Willow Lane', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-babysitter', kind: 'person', name: 'Avery Chen', organization: null, relationship: 'Babysitter', phones: [{ label: 'Mobile', value: '555-010-5500' }], emails: [{ label: 'Personal', value: 'avery@example.org' }], notes: 'Available after school on Tuesdays and occasional date nights.', favorite: true, emergency: false, categoryIds: ['contact-category-4'], memberIds: ['m3', 'm4'], tags: ['childcare', 'pickup'], addresses: [{ label: 'Home', street: '7 Oak Street', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-grandparent', kind: 'person', name: 'Grandma Rosa', organization: null, relationship: 'Grandparent', phones: [{ label: 'Mobile', value: '555-010-6600' }], emails: [{ label: 'Personal', value: 'rosa@example.org' }], notes: 'Favorite Sunday dinner guest.', favorite: true, emergency: false, categoryIds: ['contact-category-5'], memberIds: ['m1', 'm2', 'm3', 'm4'], tags: ['family', 'backup-care'], addresses: [{ label: 'Home', street: '91 Rose Avenue', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-aunt', kind: 'person', name: 'Aunt Priya', givenName: 'Priya', familyName: 'Patel', nickname: 'Pia', organization: null, relationship: 'Aunt', phones: [{ label: 'Mobile', value: '555-010-7700' }], emails: [{ label: 'Personal', value: 'priya@example.org' }], notes: 'Sends birthday cards early.', favorite: false, emergency: false, categoryIds: ['contact-category-5'], memberIds: ['m1', 'm2', 'm3', 'm4'], tags: ['family'], dates: [{ label: 'Birthday', date: '1989-07-12' }], addresses: [{ label: 'Home', street: '203 Hawthorne Boulevard', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-uncle', kind: 'person', name: 'Uncle Mateo', givenName: 'Mateo', familyName: 'Garcia', organization: null, relationship: 'Uncle', phones: [{ label: 'Mobile', value: '555-010-8800' }], emails: [{ label: 'Personal', value: 'mateo@example.org' }], notes: 'The family photographer.', favorite: false, emergency: false, categoryIds: ['contact-category-5'], memberIds: ['m1', 'm2', 'm3', 'm4'], tags: ['family', 'photos'], addresses: [{ label: 'Home', street: '55 Alder Court', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-poison', kind: 'service', name: 'Poison Control', organization: 'National Poison Control Center', relationship: 'Emergency service', title: '24-hour hotline', phones: [{ label: 'Hotline', value: '555-010-1222' }], emails: [], notes: 'For suspected poison exposure. Call immediately; do not wait for symptoms.', favorite: true, emergency: true, alwaysOpen: true, wallVisible: true, emergencyVisible: true, phoneVisibleOnWall: true, categoryIds: ['contact-category-1'], tags: ['urgent', 'medical'], serviceHours: '24/7', serviceArea: 'United States' }),
  demoContact({ id: 'contact-fire', kind: 'service', name: 'Maple Grove Fire Department', organization: 'City emergency services', relationship: 'Emergency service', phones: [{ label: 'Emergency', value: '911' }, { label: 'Non-emergency', value: '555-010-9110' }], emails: [], notes: 'Call 911 for immediate danger, fire, or medical emergencies.', favorite: true, emergency: true, alwaysOpen: true, wallVisible: true, emergencyVisible: true, phoneVisibleOnWall: true, categoryIds: ['contact-category-1'], tags: ['urgent', 'fire'], serviceHours: '24/7', serviceArea: 'Maple Grove area', addresses: [{ label: 'Office', street: '55 Harbor Way', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-vet', kind: 'service', name: 'Oak Animal Clinic', organization: 'Oak Animal Clinic', relationship: 'Veterinarian', phones: [{ label: 'Office', value: '555-010-9900' }], emails: [{ label: 'Office', value: 'care@example.vet' }], notes: 'Biscuit is due for a wellness visit this fall.', favorite: true, emergency: false, categoryIds: ['contact-category-3'], memberIds: ['m4'], tags: ['pet', 'Biscuit'], serviceHours: 'Mon–Sat, 8:00am–6:00pm', serviceArea: 'Maple Grove area', addresses: [{ label: 'Clinic', street: '88 Oak Avenue', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }], websites: [{ label: 'Website', value: 'https://oak-animal.example.org' }] }),
  demoContact({ id: 'contact-northside', kind: 'service', name: 'Northside Pediatrics', relationship: 'Medical', phones: [{ label: 'Office', value: '555-010-3300', menu: [{ kind: 'wait', seconds: 4 }, { kind: 'press', digits: '2', label: 'Prescriptions' }, { kind: 'wait', seconds: 4 }, { kind: 'press', digits: '1', label: 'Refill line' }] }], categoryIds: ['contact-category-2'], memberIds: ['m3', 'm4'], serviceHours: 'Mon–Fri, 8:00am–5:00pm', websites: [{ label: 'Patient portal', value: 'https://northside.example.org/refills' }], addresses: [{ label: 'Clinic', street: '42 Cedar Avenue', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-pharmacy', kind: 'service', name: 'Rose City Pharmacy', organization: 'Rose City Pharmacy', relationship: 'Pharmacy', phones: [{ label: 'Pharmacy', value: '555-010-4455' }], emails: [{ label: 'Refills', value: 'refills@example.pharmacy' }], notes: 'Ask for the family pickup bin.', favorite: false, emergency: false, categoryIds: ['contact-category-2'], memberIds: ['m3', 'm4'], tags: ['medical', 'prescriptions'], serviceHours: 'Mon–Sun, 8:00am–9:00pm', serviceArea: 'Maple Grove area', websites: [{ label: 'Refill portal', value: 'https://rose-city.example.org' }], addresses: [{ label: 'Office', street: '210 Main Street', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-locksmith', kind: 'service', name: 'Harbor Locksmith', organization: 'Harbor Locksmith', relationship: 'Home service', phones: [{ label: 'Dispatch', value: '555-010-7788' }], emails: [{ label: 'Dispatch', value: 'dispatch@example.locksmith' }], notes: 'Trusted after-hours lockout service.', favorite: false, emergency: false, categoryIds: ['contact-category-10'], tags: ['home', 'after-hours'], serviceHours: 'Mon–Sun, 7:00am–10:00pm', serviceArea: 'Maple Grove area', addresses: [{ label: 'Office', street: '12 Industrial Way', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-utilities', kind: 'organization', name: 'Rose City Utilities', organization: 'Rose City Utilities', relationship: 'Utility company', phones: [{ label: 'Customer service', value: '555-010-1212' }], emails: [{ label: 'Support', value: 'support@example.utilities' }], notes: 'Account is in Alex and Sam’s names.', favorite: false, emergency: false, categoryIds: ['contact-category-10'], tags: ['home', 'account'], serviceHours: 'Mon–Fri, 7:00am–7:00pm', serviceArea: 'Maple Grove', websites: [{ label: 'Account portal', value: 'https://utilities.example.org' }], addresses: [{ label: 'Office', street: '400 Civic Plaza', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
  demoContact({ id: 'contact-library', kind: 'place', name: 'Maple Grove Library', organization: 'Maple Grove Library', relationship: 'Community place', phones: [{ label: 'Front desk', value: '555-010-3131' }], emails: [{ label: 'Info', value: 'library@example.org' }], notes: 'Story time is Saturdays at 10:30am.', favorite: false, emergency: false, categoryIds: ['contact-category-12'], tags: ['community', 'books'], serviceHours: 'Mon–Sat, 9:00am–6:00pm', serviceArea: 'Maple Grove neighborhood', websites: [{ label: 'Events', value: 'https://library.example.org' }], addresses: [{ label: 'Office', street: '600 Pine Street', city: 'Maple Grove', region: 'OR', postalCode: '97205', country: 'US' }] }),
]
const contactCategories: ContactCategory[] = ['Emergency services', 'Medical', 'Veterinary', 'Childcare', 'Family', 'Friends', 'Neighbors', 'School', 'Work', 'Home services', 'Transportation', 'Organizations', 'Other'].map((name, sort) => ({ id: `contact-category-${sort + 1}`, name, color: null, sort, createdAt: contactStamp, updatedAt: contactStamp }))

// Rewards (demo only): a few examples, Maya saving for movie night and a request of Leo's waiting.
const reward = (id: string, emoji: string, title: string, cost: number, extra: Partial<Reward> = {}): Reward =>
  ({ id, emoji, title, cost, memberIds: [], needsApproval: true, limit: null, active: true, sort: rewards.length, createdAt: '2026-01-01T00:00:00.000Z', ...extra })
const rewards: Reward[] = []
rewards.push(
  reward('rw1', '🍿', 'Movie night pick', 100),
  reward('rw2', '🍦', 'Ice cream trip', 50, { limit: { count: 1, period: 'week' } }),
  reward('rw3', '📺', '15 min screen time', 10, { needsApproval: false, limit: { count: 3, period: 'day' }, freeMinutes: 15, kind: 'freeTime' }),
  reward('rw4', '🌙', 'Stay up 30 min late', 40, { memberIds: ['m3', 'm4'], limit: { count: 2, period: 'total' } }),
  // The holiday shop: hidden until the demo's countdown is turned on.
  reward('rw5', '🎨', 'Art kit', 80, { holiday: true }),
  reward('rw6', '⛸️', 'Ice skating trip', 150, { holiday: true }),
  // A drop two days out, so the shop shows a surprise.
  reward('rw7', '🪁', 'Kite', 60, { dropsAt: new Date(Date.now() + 2 * 86_400_000).toISOString() }),
)
const redemption = (r: Reward, memberId: string, status: Redemption['status'], daysAgo: number): Redemption => {
  const at = new Date(Date.now() - daysAgo * 86_400_000)
  return { id: uid(), rewardId: r.id, memberId, title: r.title, emoji: r.emoji, cost: r.cost, status, note: null, date: dateKey(at), requestedAt: at.toISOString(), decidedAt: status === 'pending' ? null : at.toISOString(), givenAt: status === 'given' ? at.toISOString() : null, freeMinutes: r.freeMinutes ?? null }
}
const redemptions: Redemption[] = [
  redemption(rewards[2], 'm4', 'approved', 0), // a Free time reward, no OK needed: saved until Leo taps Use
  { ...redemption(rewards[0], 'm4', 'pending', 0), shares: [{ memberId: 'm4', points: 60 }, { memberId: 'm3', points: 40 }] },
  redemption(rewards[2], 'm3', 'given', 1),
  redemption(rewards[1], 'm3', 'given', 6),
]
// The points ledger, as the server keeps it (point_entries): rewards taken and given back, sticker packs
// and check-ins. Bonus points are their own list below. The seeded entries are already in the balances.
const ledger: PointEntry[] = []
const charge = (r: Redemption, pay: RewardShare[]) => {
  for (const s of pay) {
    members.find(x => x.id === s.memberId)!.balance -= s.points
    ledger.unshift({ id: uid(), memberId: s.memberId, amount: -s.points, reason: 'reward', ref: r.id, at: new Date().toISOString() })
  }
}
const charged = (r: Redemption) => ledger.filter(e => e.reason === 'reward' && e.ref === r.id)
/** Gives back what a request took (a split waiting for an OK has taken only the asker's share). */
const refund = (r: Redemption) => {
  for (const e of charged(r)) {
    members.find(x => x.id === e.memberId)!.balance -= e.amount
    ledger.unshift({ id: uid(), memberId: e.memberId, amount: -e.amount, reason: 'reward_refund', ref: r.id, at: new Date().toISOString() })
  }
}
for (const r of redemptions) {
  const pay = r.status === 'pending' && r.shares ? r.shares.slice(0, 1) : r.shares ?? [{ memberId: r.memberId, points: r.cost }]
  for (const s of pay) ledger.push({ id: uid(), memberId: s.memberId, amount: -s.points, reason: 'reward', ref: r.id, at: r.requestedAt })
}
// Chore points, as the server credits them: to whoever the completion names, not while it waits for an OK.
const credit = (memberId: string | null, points: number, date: string) => {
  const m = members.find(x => x.id === memberId); if (!m || !points) return
  m.balance += points
  if (date === dateKey(new Date())) m.pointsToday += points
  m.pointsWeek += points // ponytail: the demo doesn't check the week's start
}

// Bonus points (demo only): one a parent gave Maya yesterday (already in her balance above).
const pointAwards: PointAward[] = [
  (at => ({ id: 'pa1', memberId: 'm3', points: 10, note: 'Helped carry groceries', date: dateKey(at), at: at.toISOString() }))(new Date(Date.now() - 86_400_000)),
]
const goals = new Map<string, string | null>([['m3', 'rw1'], ['m4', 'rw2']])
const goalOf = (memberId: string) => {
  const r = rewards.find(x => x.id === goals.get(memberId) && x.active)
  if (r?.dropsAt && Date.parse(r.dropsAt) > Date.now()) return { rewardId: r.id, title: '', emoji: null, cost: r.cost, surprise: true } // as the server: not dropped yet
  return r ? { rewardId: r.id, title: r.title, emoji: r.emoji, cost: r.cost } : null
}
const usedOf = (r: Reward, memberId: string) => {
  const from = new Date(); from.setDate(from.getDate() - (r.limit?.period === 'week' ? (from.getDay() - settings.weekStart + 7) % 7 : 0))
  const since = r.limit?.period === 'total' ? (r.holiday ? countdown.start ?? '' : '') : dateKey(from) // as the server: in total, or this holiday season
  return redemptions.filter(x => x.rewardId === r.id && x.memberId === memberId && x.status !== 'declined' && x.date >= since).length
}

// Mirrors server/src/stickers.ts (the real list comes from GET /api/stickers/packs).
const STICKER_PACKS: Omit<StickerPack, 'price' | 'unlocked'>[] = [
  { id: 'animals', name: 'Animals', cover: '🐾', basePrice: 0, stickers: ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔'] },
  { id: 'sweets', name: 'Sweets', cover: '🍩', basePrice: 15, stickers: ['🍩', '🍪', '🧁', '🍰', '🎂', '🍭', '🍬', '🍫', '🍦', '🍨', '🥞', '🍓', '🍒', '🍉'] },
  { id: 'sports', name: 'Sports', cover: '⚽', basePrice: 15, stickers: ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🏓', '🏸', '🥅', '🏆', '🥇', '🛹', '⛸️', '🚴'] },
  { id: 'dinosaurs', name: 'Dinosaurs', cover: '🦖', basePrice: 20, stickers: ['🦖', '🦕', '🐊', '🦎', '🐢', '🥚', '🌋', '🌿', '🦴', '🌴', '🪨', '☄️'] },
  { id: 'ocean', name: 'Ocean', cover: '🐙', basePrice: 20, stickers: ['🐙', '🦑', '🐠', '🐟', '🐡', '🦈', '🐬', '🐳', '🦀', '🦞', '🐚', '🪸', '🌊', '🏝️'] },
  { id: 'space', name: 'Space', cover: '🚀', basePrice: 25, stickers: ['🚀', '🌍', '🌙', '⭐', '🌟', '☀️', '🪐', '🌠', '🛸', '👽', '🛰️', '👩‍🚀', '🔭', '🌌'] },
  { id: 'robots', name: 'Robots', cover: '🤖', basePrice: 25, stickers: ['🤖', '👾', '🦾', '🦿', '⚙️', '🔧', '🔩', '🔋', '💡', '🕹️', '💾', '📡', '🧲', '🖥️'] },
  { id: 'unicorns', name: 'Unicorns & Rainbows', cover: '🦄', basePrice: 30, stickers: ['🦄', '🌈', '✨', '💖', '🦋', '🌸', '🌺', '🧚', '👑', '💎', '🎀', '🍄', '🌷', '🪄'] },
]
const unlockedPacks = new Map<string, Set<string>>([['m3', new Set(['dinosaurs', 'space'])], ['m4', new Set(['ocean'])]])
const sticker = (memberId: string, s: string, x: number, y: number, scale: number, rotation: number, z: number): StickerPlacement =>
  ({ id: uid(), memberId, sticker: s, x, y, scale, rotation, z, placedAt: new Date().toISOString() })
const scrapbook: StickerPlacement[] = [
  sticker('m3', '🦖', 0.3, 0.55, 1.6, -8, 1), sticker('m3', '🌋', 0.72, 0.4, 1.3, 0, 2), sticker('m3', '🚀', 0.8, 0.18, 1, 30, 3),
  sticker('m3', '⭐', 0.15, 0.15, 0.7, 0, 4), sticker('m3', '🐱', 0.55, 0.8, 1, 12, 5),
  sticker('m4', '🐙', 0.4, 0.5, 1.8, 0, 1), sticker('m4', '🐠', 0.7, 0.3, 1, -15, 2), sticker('m4', '🐶', 0.2, 0.8, 1, 0, 3),
]
const packFor = (memberId: string) => (p: (typeof STICKER_PACKS)[number]): StickerPack =>
  ({ ...p, price: Math.round(p.basePrice * settings.stickerPriceScale / 100), unlocked: p.basePrice === 0 || !!unlockedPacks.get(memberId)?.has(p.id) })

// Demo photos: public Picsum images (the CSP already allows them for the screensaver).
const demoPhoto = (pic: number, caption: string | null, memberId: string | null, daysAgo: number): Photo => ({
  id: `photo${pic}`, caption, mime: 'image/webp', width: 1280, height: 853, bytes: 180_000 + pic * 97, memberId,
  createdAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(), url: `https://picsum.photos/id/${pic}/1280/853`,
})
const photos: Photo[] = [
  demoPhoto(1015, 'River trip', null, 1), demoPhoto(1025, 'Our dog', 'm3', 3), demoPhoto(1043, 'Fall leaves', null, 6),
  demoPhoto(1039, 'Waterfall hike', 'm4', 9), demoPhoto(1080, 'Strawberry picking', null, 14), demoPhoto(1062, 'Rainy Sunday in the blanket fort, where nobody comes out until the storm is over and dinner is on the table', 'm3', 20),
  // Paint drawings saved to family photos, credited to the artist (mock-drawings.ts).
  ...DEMO_DRAWINGS.map(d => ({ id: d.id, caption: d.caption, mime: 'image/webp', width: 800, height: 600, bytes: 60_000, memberId: d.memberId, createdAt: new Date(Date.now() - d.daysAgo * 86_400_000).toISOString(), url: d.url, drawing: true })),
].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) // newest first, like the server
// Demo Google Photos: a pretend connection (nothing goes to Google) that steps through signing in
// and picking albums on a timer, then shows Picsum pictures captioned as the demo.
const DEMO_GOOGLE = [1018, 1036, 1044, 1050, 1069]
let googleAt = 0 // when Connect was tapped; 0 = not connected
let googleN = 0
// The demo server's photo folder (routes/photo-folder.ts): a few beach pictures.
const DEMO_FOLDER = [1011, 1015, 1039, 1053]
let folderN = 0
// For screenshots of every state, sessionStorage 'kinwall.demoGooglePhotos' can pin one: 'reconnect',
// 'refused', or 'legacy' (connected before Kinwall kept the account).
const demoGoogle = () => { try { return sessionStorage.getItem('kinwall.demoGooglePhotos') } catch { return null } }
const googleState = (): GooglePhotos['state'] => {
  const pinned = demoGoogle()
  if (pinned === 'reconnect' || pinned === 'refused') return pinned
  return !googleAt ? 'off' : Date.now() - googleAt < 6000 ? 'signing-in' : Date.now() - googleAt < 16000 ? 'choosing' : 'ready'
}
const googleStatus = (): GooglePhotos => {
  const state = googleState()
  if (settings.googlePhotos !== state) { settings.googlePhotos = state; bump() }
  return {
    available: true, state, flow: 'web',
    ...(state === 'signing-in' ? { authUrl: 'https://accounts.google.com/', codeExpiresAt: new Date(googleAt + 600_000).toISOString() } : {}),
    ...(state === 'choosing' || state === 'ready' ? { settingsUri: 'https://photos.google.com/' } : {}),
    ...(state === 'ready' ? { photos: DEMO_GOOGLE.length } : {}),
    ...((state === 'choosing' || state === 'ready') && demoGoogle() !== 'legacy' ? { account: { name: 'Alex', email: 'alex@example.com' } } : {}),
  }
}

const coloringPages: FamilyColoringPage[] = [] // a parent adds one from a picture (Paint → Coloring pages → Add a page)

const PHOTO_LIMITS = { maxBytes: 2_147_483_648, maxPhotoBytes: 614_400 }

const accounts: Account[] = [{ id: 'demo-google', kind: 'google', name: 'Demo Google', createdAt: new Date().toISOString() }]

// To-do apps: a connected Todoist account, with Weekend To-Dos synced to its Weekend project.
const taskAccounts: TaskAccount[] = [{ id: 'demo-todoist', kind: 'todoist', name: 'alex@example.com', createdAt: new Date().toISOString(), alsoCalendar: false }]
const taskAppLists: TaskAppList[] = [{ remoteId: 'tp-inbox', name: 'Inbox' }, { remoteId: 'tp-weekend', name: 'Weekend' }, { remoteId: 'tp-errands', name: 'Errands' }]
const taskLinks: TaskLink[] = [{ listId: 'l2', accountId: 'demo-todoist', app: 'todoist', accountName: 'alex@example.com', needsReconnect: false, remoteId: 'tp-weekend', remoteName: 'Weekend', lastSyncedAt: new Date(Date.now() - 4 * 60_000).toISOString(), lastError: null, lastErrorCode: null, syncFailures: 0, retryAfter: null }]
// Demo only: ?taskSync=broken shows the link as Todoist turned the token down (its warning and Reconnect).
if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('taskSync') === 'broken') {
  Object.assign(taskLinks[0], { lastError: 'Todoist stopped letting Kinwall see this list. Reconnect alex@example.com to start syncing again.', lastErrorCode: 'revoked', syncFailures: 3 })
}

const calendars: CalendarEntry[] = [
  { id: 'c1', kind: 'local', accountId: null, remoteId: null, name: 'Family', color: '#B39DFF', memberId: null, memberIds: [], categoryId: null, writable: true, enabled: true, lastSyncedAt: null, lastError: null },
  { id: 'c2', kind: 'ics', accountId: null, remoteId: null, name: 'School (ICS)', color: '#FFD166', memberId: null, memberIds: [], categoryId: null, writable: false, enabled: true, lastSyncedAt: new Date().toISOString(), lastError: null },
  { id: 'c3', kind: 'google', accountId: 'demo-google', remoteId: 'remote-1', name: 'Work', color: '#7AB8FF', memberId: null, memberIds: [], categoryId: null, writable: true, enabled: true, lastSyncedAt: new Date().toISOString(), lastError: null },
  // A school's whole calendar, filtered down to days off and half days (Settings → Calendars → Filter).
  { id: 'c4', kind: 'ics', accountId: null, remoteId: null, name: 'Oak Hill Elementary', color: '#F5A65B', memberId: null, memberIds: ['m3', 'm4'], categoryId: null, writable: false, enabled: true, lastSyncedAt: new Date().toISOString(), lastError: null, filter: FILTER_PRESETS[0].filter },
]

const categories: Category[] = [
  { id: 'cat1', name: 'Birthdays', emoji: '🎂', color: '#FF9E7A', keywords: ['birthday', 'bday', 'b-day'], sort: 0, createdAt: new Date().toISOString() },
  { id: 'cat2', name: 'Sports', emoji: '⚽', color: '#7ED9A6', keywords: ['practice', 'game', 'soccer'], sort: 1, createdAt: new Date().toISOString() },
  // No emoji (one made through the API): the calendar shows its name instead.
  { id: 'cat3', name: 'Music', emoji: null, color: '#B39DFF', keywords: ['piano'], sort: 2, createdAt: new Date().toISOString() },
]

function at(daysFromToday: number, hh: number, mm = 0) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + daysFromToday)
  d.setHours(hh, mm, 0, 0)
  return d.toISOString()
}
/** Now + `min` minutes, rounded to 5 so the demo reads like real times. */
function fromNow(min: number) {
  const t = Date.now() + min * 60000
  return new Date(Math.round(t / 300000) * 300000).toISOString()
}
function dateOnly(daysFromToday: number) {
  const d = new Date()
  d.setDate(d.getDate() + daysFromToday)
  return dateKey(d) // the local day, not UTC's
}

// seriesId/memberScope: mock data has no synced recurring events, so every fixture is 'none'/null
// (matches how a local event or a non-recurring synced event reports these fields for real).
// e1/e7 demo a keyword auto-match (Sports/Birthdays); the rest have no category.
const events: EventInstance[] = [
  { id: 'e-stay', calendarId: 'c1', title: "🏠 At Sam's", start: at(-2, 18), end: at(2, 15), allDay: false, location: null, description: null, memberIds: ['m3', 'm4'], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: 20, leaveAt: null, remindBeforeLeave: true },
  { id: 'e1', calendarId: 'c1', title: 'Soccer Practice', start: at(0, 16), end: at(0, 17, 30), allDay: false, location: 'Park field', description: 'Bring shin guards and a water bottle.\nSnack: oranges (Alex)', memberIds: ['m2'], color: '#FF8FA3', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: 'cat2', categorySource: 'keyword', reminders: null, travelMinutes: 20, leaveAt: null, remindBeforeLeave: true },
  { id: 'e2', calendarId: 'c1', title: 'Team Meeting', start: at(0, 16, 30), end: at(0, 17), allDay: false, location: null, description: null, memberIds: ['m1'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e3', calendarId: 'c2', title: 'Teacher In-Service (No School)', start: dateOnly(1), end: dateOnly(2), allDay: true, location: null, description: null, memberIds: ['m3'], color: '#FFD166', rrule: null, occurrenceStart: null, readOnly: true, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e4', calendarId: 'c1', title: 'Family Dinner', start: at(2, 18), end: at(2, 19), allDay: false, location: 'Home', description: null, memberIds: [], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e5', calendarId: 'c1', title: 'Piano Lesson', start: at(3, 15), end: at(3, 15, 45), allDay: false, location: null, description: null, memberIds: ['m3'], color: '#7ED9A6', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: 'cat3', categorySource: 'keyword', reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e6', calendarId: 'c1', title: 'Book Club', start: at(-1, 19), end: at(-1, 20), allDay: false, location: null, description: null, memberIds: ['m1'], color: '#7AB8FF', rrule: 'FREQ=WEEKLY', occurrenceStart: at(-1, 19), readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e7', calendarId: 'c1', title: "Sam's Birthday", start: dateOnly(4), end: dateOnly(5), allDay: true, location: null, description: null, memberIds: ['m2'], color: '#FF8FA3', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: 'cat1', categorySource: 'keyword', reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  // A fuller two weeks around today so the demo never opens on an empty calendar.
  { id: 'e8', calendarId: 'c1', title: 'Dentist - Alex', start: at(-3, 10), end: at(-3, 11), allDay: false, location: 'Main St Dental', description: null, memberIds: ['m1'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  // Doctor's visits from synced calendars, for "Make it a health visit" (Trackers.tsx EventHealthVisit).
  { id: 'e-checkup', calendarId: 'c3', title: 'Checkup - Leo', start: at(4, 9, 30), end: at(4, 10, 15), allDay: false, location: 'Northside Pediatrics', description: 'Bring the shot record.', memberIds: ['m4'], color: '#F5A65B', rrule: null, occurrenceStart: null, readOnly: true, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e-flu', calendarId: 'c2', title: 'Flu shot clinic', start: dateOnly(12), end: dateOnly(13), allDay: true, location: 'School nurse office', description: null, memberIds: ['m3', 'm4'], color: '#F5A65B', rrule: null, occurrenceStart: null, readOnly: true, seriesId: null, memberScope: 'calendar', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e9', calendarId: 'c1', title: 'Swim Lessons', start: at(-2, 17), end: at(-2, 17, 45), allDay: false, location: 'Community pool', description: null, memberIds: ['m4'], color: '#F5A65B', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: 'cat2', categorySource: 'keyword', reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e10', calendarId: 'c1', title: 'Grocery Run', start: at(-1, 10), end: at(-1, 11), allDay: false, location: null, description: null, memberIds: ['m1', 'm2'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e11', calendarId: 'c1', title: 'Movie Night', start: at(1, 19), end: at(1, 21), allDay: false, location: 'Home', description: null, memberIds: [], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e-school-break', calendarId: 'c1', title: 'School break', start: dateOnly(-1), end: dateOnly(2), allDay: true, location: null, description: null, memberIds: [], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e12', calendarId: 'c1', title: 'Grandma Visits', start: dateOnly(2), end: dateOnly(4), allDay: true, location: null, description: null, memberIds: [], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e13', calendarId: 'c2', title: 'Parent-Teacher Conference', start: at(5, 15, 30), end: at(5, 16), allDay: false, location: 'Room 12', description: null, memberIds: ['m1', 'm3'], color: '#FFD166', rrule: null, occurrenceStart: null, readOnly: true, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e14', calendarId: 'c1', title: 'Soccer Game vs. Eagles', start: at(6, 9), end: at(6, 10, 30), allDay: false, location: 'Riverside fields', description: null, memberIds: ['m2'], color: '#FF8FA3', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: 'cat2', categorySource: 'keyword', reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e15', calendarId: 'c1', title: 'Dinner with the Nguyens', start: at(7, 18), end: at(7, 20), allDay: false, location: null, description: null, memberIds: [], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  // Added from trips (mock-trips.ts): a flight with its own clocks, and a stay whose notes keep a line someone wrote.
  { id: 'e-trip-flight', calendarId: 'c1', title: 'Flight to Denver', start: exactInstant(dateOnly(16), '07:05', 'America/New_York')!.toISOString(), end: exactInstant(dateOnly(16), '09:40', 'America/Denver')!.toISOString(), allDay: false, location: null, description: 'Kinwall trip: https://demo.kinwall.family/#/trips?trip=trip-work', memberIds: ['m1'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e-trip-stay', calendarId: 'c1', title: 'Grandma’s house', start: dateOnly(9), end: dateOnly(11), allDay: true, location: 'Maple Falls', description: 'Bring the pie dish back.\n\nKinwall trip: https://demo.kinwall.family/#/trips?trip=trip-grandma', memberIds: ['m1', 'm2', 'm3', 'm4'], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e16', calendarId: 'c1', title: 'Vet - Biscuit', start: at(8, 11), end: at(8, 11, 30), allDay: false, location: 'Oak Animal Clinic', description: null, memberIds: ['m3'], color: '#7ED9A6', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e17', calendarId: 'c1', title: 'Date Night', start: at(9, 19), end: at(9, 22), allDay: false, location: null, description: null, memberIds: ['m1'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e18', calendarId: 'c2', title: 'School Picture Day', start: dateOnly(10), end: dateOnly(11), allDay: true, location: null, description: null, memberIds: ['m3', 'm4'], color: '#FFD166', rrule: null, occurrenceStart: null, readOnly: true, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e19', calendarId: 'c1', title: 'Library Storytime', start: at(-5, 10, 30), end: at(-5, 11), allDay: false, location: 'Public library', description: null, memberIds: ['m4'], color: '#F5A65B', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e20', calendarId: 'c1', title: 'Car Service', start: at(-4, 8), end: at(-4, 9), allDay: false, location: null, description: null, memberIds: ['m1'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e23', calendarId: 'c1', title: "Leo's playdate with Theo", start: at(1, 14), end: at(1, 16), allDay: false, location: null, description: null, memberIds: ['m4'], color: '#F5A65B', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  // Relative to now, so the Now / Next card always has something to show in the demo.
  // A delivery window shown as free: in the calendar, but never "Now" all day.
  // Day view: one shared event for everyone, and the same meeting synced from two calendars (shown once).
  { id: 'e25', calendarId: 'c1', title: 'Family Dinner', start: at(0, 18), end: at(0, 19), allDay: false, location: 'Home', description: null, memberIds: ['m1', 'm2', 'm3', 'm4'], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e26', calendarId: 'c3', title: 'Team Meeting', start: at(0, 16, 30), end: at(0, 17), allDay: false, location: null, description: null, memberIds: ['m1'], color: '#7AB8FF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'calendar', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e24', calendarId: 'c1', title: '📦 Grocery delivery', start: at(0, 16), end: at(0, 18), allDay: false, location: null, description: 'Delivery window, 4 to 6 PM', memberIds: [], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false, busy: false },
  // Planned meals on the calendar (mock-meals.ts links them; GET /api/events adds each one's `meal`).
  ...([['demo-meal-ev-0', 0, 'Dinner · Lemon chicken with rice and broccoli', '18:00'], ['demo-meal-ev-2', 2, 'Dinner · Tuesday Tacos', '18:00'], ['demo-meal-ev-3', 3, 'Lunch · Leftover taco bowls', '12:00'], ['demo-meal-ev-5', 5, 'Dinner · Corner Slice', '18:00'], ['demo-meal-ev-last', -2, 'Dinner · Corner Slice', '18:00']] as const).map(([id, day, title, time]): EventInstance => {
    const date = day < 0 ? moveMealDate(mealWeek(dateKey(new Date()), 0)[0], day) : mealWeek(dateKey(new Date()), 0)[day]
    const start = new Date(`${date}T${time}:00`)
    return { id, calendarId: 'c1', title, start: start.toISOString(), end: new Date(start.getTime() + 3600000).toISOString(), allDay: false, location: null, description: null, memberIds: ['m1', 'm2', 'm3', 'm4'], color: '#B39DFF', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false }
  }),
  { id: 'e21', calendarId: 'c1', title: 'Reading Time', start: fromNow(-20), end: fromNow(25), allDay: false, location: null, description: null, memberIds: ['m3'], color: '#7ED9A6', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false },
  { id: 'e22', calendarId: 'c1', title: 'Piano Lesson', start: fromNow(70), end: fromNow(115), allDay: false, location: 'Music school', description: null, memberIds: ['m2'], color: '#FF8FA3', rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: 45, leaveAt: null, remindBeforeLeave: true },
]

// Oak Hill Elementary's feed: everything a school publishes, mostly all-day. Its filter keeps only
// days off and half days; the rest shows in Settings' preview and with Show hidden.
const SCHOOL_EVENTS: [number, string, number?, number?][] = [ // [days from today, title, start hour, length in days or hours]
  [0, 'Spirit Day: Pajamas'], [1, 'Breakfast with the Principal', 8], [3, 'Book Fair', undefined, 3], [4, 'PTA Meeting', 18],
  [6, 'Early Release – Half Day'], [8, 'Picture Day Retakes'], [11, 'Professional Development Day – No School'], [13, 'Science Fair', 17],
  [15, 'Field Trip: Science Museum'], [18, 'Teacher Workday – No School'], [20, 'Report Cards Go Home'], [22, 'Math Night', 18],
  [26, 'Fall Break – No School', undefined, 3], [33, 'Parent-Teacher Conferences – Half Day'], [36, 'Fall Concert', 18],
  [40, 'Spelling Bee'], [45, 'Mid-Term Break – No School', undefined, 5], [57, 'Classes Resume'], [60, 'Staff Development Day – No School'],
  [64, 'Winter Carnival', 17], [72, 'Snow Day Make-Up'], [80, 'Early Dismissal – Staff Training'], [86, 'Winter Recess – No School', undefined, 5],
]
for (const [i, [day, title, hour, length]] of SCHOOL_EVENTS.entries()) {
  const timed = hour !== undefined
  events.push({
    id: `s${i + 1}`, calendarId: 'c4', title, start: timed ? at(day, hour) : dateOnly(day), end: timed ? at(day, hour + (length ?? 1)) : dateOnly(day + (length ?? 1)),
    allDay: !timed, location: null, description: null, memberIds: ['m3', 'm4'], color: '#F5A65B', rrule: null, occurrenceStart: null, readOnly: true, seriesId: null,
    memberScope: 'calendar', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false,
  })
}

// Hidden one by one (Settings → Calendars → Hidden events): a make-up day is a school day, whatever the filter says.
const hiddenEvents: (HiddenEvent & { key: string })[] = []
const hideKeys = (e: EventInstance) => ({ occurrence: e.rrule ? `${e.id}@${e.occurrenceStart ?? e.start}` : e.id, series: e.seriesId ?? (e.rrule ? e.id : null) })
const hideInMock = (e: EventInstance, scope: 'occurrence' | 'series'): HiddenEvent => {
  const key = scope === 'series' ? hideKeys(e).series : hideKeys(e).occurrence
  if (!key) throw new Error('this event is not part of a series')
  const existing = hiddenEvents.find(h => h.calendarId === e.calendarId && h.scope === scope && h.key === key)
  if (existing) return existing
  const h = { id: uid(), calendarId: e.calendarId, scope, key, title: e.title, start: e.start, allDay: e.allDay, createdAt: new Date().toISOString() }
  hiddenEvents.push(h)
  return h
}
{ const makeUp = events.find(e => e.title === 'Snow Day Make-Up'); if (makeUp) hideInMock(makeUp, 'occurrence') }

/** Why the family doesn't see an event, like the server: hidden on its own or with its series, or by its calendar's filter (calendarFilter.ts). */
const hiddenWhy = (e: EventInstance): EventInstance['hidden'] => {
  const keys = hideKeys(e)
  const is = (scope: 'occurrence' | 'series', key: string | null) => !!key && hiddenEvents.some(h => h.calendarId === e.calendarId && h.scope === scope && h.key === key)
  if (is('series', keys.series)) return 'series'
  if (is('occurrence', keys.occurrence)) return 'event'
  return filterShows(calendars.find(c => c.id === e.calendarId)?.filter ?? NO_FILTER, e) ? null : 'filter'
}

// Mirrors the server: leaveAt = start - travelMinutes, only for timed events shown as busy.
const withLeave = (e: EventInstance): EventInstance =>
  ({ ...e, leaveAt: e.travelMinutes && !e.allDay && e.busy !== false ? new Date(new Date(e.start).getTime() - e.travelMinutes * 60000).toISOString() : null })

const chores: Chore[] = [
  { id: 'ch1', title: 'Make bed', emoji: '🛏️', memberId: 'm2', points: 5, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: 0, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch2', title: 'Feed Mochi', petIds: ['pet1'], emoji: '🐕', memberId: 'm3', points: 5, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: 1, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch2b', title: 'Fresh water for the pets', petIds: ['pet1', 'pet2'], emoji: '💧', memberId: 'm4', points: 3, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: 1, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch3', title: 'Take out trash', emoji: '🗑️', memberId: 'm1', points: 10, rrule: 'FREQ=WEEKLY;BYDAY=MO,TH', dueDate: null, dueTime: null, active: true, sort: 2, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch4', title: 'Water plants', emoji: '🪴', memberId: null, points: 5, rrule: null, dueDate: todayISO(), dueTime: null, active: true, sort: 3, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch5', title: 'Vacuum living room', emoji: '🧹', memberId: 'm2', points: 15, rrule: 'FREQ=WEEKLY', dueDate: null, dueTime: null, active: true, sort: 4, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch6', title: 'Tidy toys', emoji: '🧸', memberId: 'm4', points: 5, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: 5, listId: 'l4', pluginId: null, pluginMinutes: null },
  { id: 'ch7', title: 'Bedtime routine', emoji: '🌙', memberId: 'm4', points: 5, rrule: 'FREQ=DAILY', dueDate: null, dueTime: '20:00', active: true, sort: 7, listId: 'l6', pluginId: null, pluginMinutes: null },
  // An activity chore: tapping the card plays Spelling practice as Maya, and 10 minutes of it ticks it.
  { id: 'ch9', title: 'Practice piano', emoji: '🎹', memberId: 'm3', points: 5, rrule: 'FREQ=DAILY', dueDate: dateOnly(-7), repeatGoal: { times: 3, every: 1, unit: 'week', weekStart: 0 }, dueTime: '16:00', timerMinutes: 20, active: true, sort: 9, listId: null, pluginId: null, pluginMinutes: null },
  // Only required on school days: with School on, it's optional on Maya's weekends, days off and summer.
  { id: 'ch8', title: 'Spelling practice', emoji: '🐝', memberId: 'm3', points: 5, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: 8, listId: null, pluginId: 'spelling', pluginMinutes: 10, schoolDaysOnly: true },
]
// VITE_MOCK_HELPER=1 (off by default, never in the demo build): Pat, a helper who looks after Maya and
// Leo, with a pickup, a chore and a grown-ups-only evening, for trying Helpers (Settings → Family).
// The demo family stays Alex, Sam, Maya and Leo.
if (import.meta.env?.VITE_MOCK_HELPER === '1') {
  members.push({ id: 'm5', name: 'Pat', color: '#9C8CFF', avatar: '🧑‍🍼', birthday: null, grownUp: true, helper: true, looksAfter: ['m3', 'm4'], seesFamily: false, sort: 4, pointsToday: 0, pointsWeek: 0, balance: 0 })
  const event = (id: string, title: string, start: string, end: string, memberIds: string[], color: string): EventInstance => ({ id, calendarId: 'c1', title, start, end, allDay: false, location: null, description: null, memberIds, color, rrule: null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none', categoryId: null, categorySource: null, reminders: null, travelMinutes: null, leaveAt: null, remindBeforeLeave: false })
  events.push(event('e-pat-pickup', 'School pickup', fromNow(30), fromNow(50), ['m5'], '#9C8CFF'), event('e-pat-date', 'Date night', at(1, 19), at(1, 22), ['m1', 'm2'], '#7AB8FF'))
  chores.push({ id: 'ch-pat', title: "Kids' laundry", emoji: '🧺', memberId: 'm5', points: 0, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: chores.length, listId: null, pluginId: null, pluginMinutes: null })
}
// One-time examples: the completed chore is history; the future one can become a name requirement.
chores.push(
  { id: 'ch-late', title: 'Wash the car', emoji: '🚗', memberId: 'm2', points: 10, rrule: null, dueDate: dateOnly(1), dueTime: null, active: true, sort: 11, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch-late-anyone', title: 'Water the plants', emoji: '🌱', memberId: null, points: 10, rrule: null, dueDate: dateOnly(-1), dueTime: null, active: true, sort: 12, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch-late-shared', title: 'Take out recycling', emoji: '♻️', memberId: null, eligibleMemberIds: ['m3', 'm4'], points: 10, rrule: null, dueDate: dateOnly(-1), dueTime: null, active: true, sort: 13, listId: 'l4', pluginId: null, pluginMinutes: null },
  { id: 'ch-once-done', title: 'Return library books', emoji: '📚', memberId: 'm3', points: 5, rrule: null, dueDate: dateOnly(-1), dueTime: null, active: true, sort: 10, listId: null, pluginId: null, pluginMinutes: null },
  { id: 'ch-once-next', title: 'Clean your room', emoji: '🧹', memberId: 'm3', points: 5, rrule: null, dueDate: dateOnly(2), dueTime: null, active: true, sort: 11, listId: null, pluginId: null, pluginMinutes: null },
)
// A chore for two people: each has their own linked copy to tick off.
chores.push({ id: 'ch-wash', title: 'Put a wash on', emoji: '🧺', memberId: null, points: 5, ongoing: true, category: 'Household', rrule: null, dueDate: dateKey(new Date()), dueTime: null, active: true, sort: 14, listId: null, pluginId: null, pluginMinutes: null })
for (const c of chores) if (c.title === 'Set the table' || c.title === 'Empty dishwasher') c.category = 'Kitchen'
for (const [id, memberId] of [['ch-table-maya', 'm3'], ['ch-table-leo', 'm4']]) chores.push({ id, title: 'Set the table', emoji: '🍽️', memberId, points: 5, rrule: 'FREQ=DAILY', dueDate: null, dueTime: null, active: true, sort: 12, listId: null, pluginId: null, pluginMinutes: null, groupId: 'g-table', category: 'Kitchen' })
const completions = new Map<string, { completedAt: string; memberId: string | null; pending?: boolean; points?: number }>() // key `${choreId}:${date}`; points: what it earned
completions.set(`ch-once-done:${dateOnly(-1)}`, { completedAt: at(-1, 16), memberId: 'm3', points: 5 })
// Every repeating chore was done its last time, so the demo's Board opens with nothing late.
for (const c of chores.filter(x => x.rrule && !x.repeatGoal)) {
  const n = [1, 2, 3, 4, 5, 6, 7].find(n => dueOn(c, dateOnly(-n)))
  if (n) completions.set(`${c.id}:${dateOnly(-n)}`, { completedAt: at(-n, 18), memberId: c.memberId, points: c.points })
}
// Maya ticked Feed the dog on the kitchen wall this morning, so the demo has a chore waiting for an OK.
completions.set(`ch2:${dateOnly(0)}`, { completedAt: at(0, 7), memberId: 'm3', pending: true, points: 0 })
const choreRejections = new Map<string, { note: string | null; at: string }>() // a parent's "Not yet", key `${choreId}:${date}`
// Older kids whose own devices show the whole family (Settings → Family), kept like the suggestions below.
const SEES_FAMILY_KEY = 'kinwall.demoSeesFamily'
const seesFamilyFromSession = (m: Member) => {
  try { const ids = JSON.parse(sessionStorage.getItem(SEES_FAMILY_KEY) ?? 'null'); if (Array.isArray(ids)) m.seesFamily = ids.includes(m.id) } catch { /* the seed */ }
  return m
}
// Chores kids suggested. Kept in sessionStorage so the demo can switch between a kid's device and a
// parent's (kinwall.demoKid + reload) and still see the same ideas and answers; approved ones come back as chores.
const SUGGESTIONS_KEY = 'kinwall.demoSuggestions'
const suggestionSeed = (): ChoreSuggestion[] => [{
  id: 'cs1', memberId: 'm4', title: 'Feed the fish', emoji: '🐟', points: 2, rrule: 'FREQ=DAILY', dueDate: todayISO(), dueTime: '08:00', timerMinutes: null, done: false,
  status: 'pending', suggestedAt: new Date(Date.now() - 3_600_000).toISOString(), decidedAt: null, decidedBy: null, decidedByName: null, pointsGiven: null, note: null, choreId: null,
}]
const suggestions: (ChoreSuggestion & { seen?: boolean })[] = (() => {
  try { const v = JSON.parse(sessionStorage.getItem(SUGGESTIONS_KEY) ?? 'null'); return Array.isArray(v) ? v : suggestionSeed() } catch { return suggestionSeed() }
})()
const saveSuggestions = () => { try { sessionStorage.setItem(SUGGESTIONS_KEY, JSON.stringify(suggestions)) } catch { /* the demo just forgets on reload */ } }
const suggestionChore = (s: ChoreSuggestion, a: ChoreSuggestionAnswer = {}): Chore => ({
  id: s.choreId!, title: s.title, emoji: s.emoji ?? '⭐', memberId: s.memberId, points: s.pointsGiven ?? s.points, rrule: a.rrule !== undefined ? a.rrule : s.rrule, dueDate: s.dueDate,
  dueTime: a.dueTime !== undefined ? a.dueTime : s.dueTime, active: true, sort: chores.length, listId: null, pluginId: null, pluginMinutes: null, needsApproval: null,
  timerMinutes: a.timerMinutes !== undefined ? a.timerMinutes : s.timerMinutes,
})
for (const s of suggestions) {
  if (s.status !== 'approved' || !s.choreId || chores.some(c => c.id === s.choreId)) continue
  chores.push(suggestionChore(s))
  if (s.done) completions.set(`${s.choreId}:${s.dueDate}`, { completedAt: s.suggestedAt, memberId: s.memberId })
}
// Activity chores' play today, like the server's plugin_playtime: `${date}:${member}:${plugin}` -> seconds.
const playtime = new Map<string, number>([[`${dateKey(new Date())}:m3:spelling`, 3 * 60]])

// The chore library: occasional jobs, a few due-ish, one already handed out (the dog's bath, Saturday).
const dayOffset = (n: number) => dateKey(new Date(Date.now() + n * 86_400_000))
const saturday = () => { const d = new Date(); return dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + ((6 - d.getDay() + 7) % 7 || 0))) }
type DemoLibrary = Omit<LibraryChore, 'lastDone' | 'open' | 'timesAssigned' | 'lastMemberId' | 'lastMemberIds' | 'lastOneOf'> & { seenDone: LibraryChore['lastDone']; seenMember: string | null; seenTimes: number }
const lib = (id: string, emoji: string, title: string, points: number, every: [number, LibraryChore['everyUnit']] | null, done: [number, string] | null, memberId: string | null = null, notes: string | null = null): DemoLibrary => ({
  id, title, emoji, points, listId: null, memberId, everyN: every?.[0] ?? null, everyUnit: every?.[1] ?? null, needsApproval: null, notes, createdAt: '2026-01-01T00:00:00.000Z',
  seenDone: done ? { date: dayOffset(-done[0]), memberId: done[1] } : null, seenMember: done?.[1] ?? null, seenTimes: done ? 3 : 0,
})
const library: DemoLibrary[] = [
  lib('lib-car', '🚗', 'Clean out the car', 10, [4, 'week'], [36, 'm3'], 'm3', 'Vacuum the mats and empty the cup holders.'),
  lib('lib-windows', '🪟', 'Wash the windows', 15, [3, 'month'], [100, 'm1'], 'm1'),
  lib('lib-baseboards', '🧽', 'Wipe the baseboards', 10, [2, 'month'], [58, 'm2']),
  lib('lib-fridge', '🧊', 'Deep-clean the fridge', 10, [2, 'month'], [20, 'm2'], 'm2'),
  lib('lib-dog', '🛁', 'Give the dog a bath', 10, [1, 'month'], [33, 'm3'], 'm3'),
  lib('lib-mattress', '🛏️', 'Flip the mattresses', 5, [6, 'month'], [150, 'm1']),
  lib('lib-garage', '🧰', 'Organize the garage', 20, [6, 'month'], null, 'm1'),
  lib('lib-leaves', '🍂', 'Rake leaves', 15, null, [340, 'm4'], 'm4'),
  lib('lib-toys', '🧸', 'Sort out old toys to give away', 10, null, null, 'm4'),
]
chores.push({ id: 'ch-lib-dog', title: 'Give the dog a bath', emoji: '🛁', memberId: 'm3', points: 10, rrule: null, dueDate: saturday(), dueTime: null, active: true, sort: 6, listId: null, pluginId: null, pluginMinutes: null, libraryId: 'lib-dog' })
function libraryView(l: DemoLibrary): LibraryChore {
  const { seenDone, seenMember, seenTimes, ...item } = l
  const made = chores.filter(c => c.libraryId === l.id)
  let lastDone = seenDone
  for (const [k, v] of completions) {
    const [choreId, date] = [k.slice(0, k.lastIndexOf(':')), k.slice(k.lastIndexOf(':') + 1)]
    const c = made.find(x => x.id === choreId)
    if (c && (!lastDone || date >= lastDone.date)) lastDone = { date, memberId: v.memberId ?? c.memberId }
  }
  const open = made.filter(c => c.active && (c.rrule || ![...completions.keys()].some(k => k.startsWith(`${c.id}:`)))).sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))[0]
  const last = made.at(-1)
  const lastMembers = last ? (last.groupId ? made.filter(c => c.groupId === last.groupId).map(c => c.memberId) : last.eligibleMemberIds ?? [last.memberId]) : [seenMember]
  return { ...item, lastDone, lastMemberId: last ? last.memberId : seenMember, lastMemberIds: lastMembers.filter((m): m is string => !!m), lastOneOf: !!last?.eligibleMemberIds, timesAssigned: seenTimes + made.length, open: open ? { choreId: open.id, dueDate: open.dueDate, memberId: open.memberId, eligibleMemberIds: open.eligibleMemberIds ?? null, repeats: !!open.rrule } : null }
}
const libraryRow = (body: LibraryChoreInput, from?: Chore): DemoLibrary => ({
  id: uid(), title: body.title ?? from?.title ?? 'New chore', emoji: body.emoji ?? from?.emoji ?? null, points: body.points ?? from?.points ?? 0, listId: body.listId ?? from?.listId ?? null,
  memberId: body.memberId !== undefined ? body.memberId : from?.memberId ?? null, everyN: body.everyN ?? null, everyUnit: body.everyUnit ?? null, needsApproval: body.needsApproval ?? from?.needsApproval ?? null,
  notes: body.notes?.trim() || null, createdAt: new Date().toISOString(), seenDone: null, seenMember: null, seenTimes: 0,
})

/** Pantry item id → the grocery item restock added for it (the server's restock_item_id). */
const restocked = new Map<string, string>()
const lists: List[] = [
  { id: 'l1', name: 'Groceries', emoji: '🛒', color: '#7ED9A6', kind: 'shopping', catalog: 'groceries', memberIds: [], groupBy: 'store', sortBy: 'aisle', keepChecked: true, sort: 0, archived: false, createdAt: new Date().toISOString(), itemCount: 5, openCount: 4 },
  { id: 'l5', name: 'Hardware store', emoji: '🔨', color: '#FFB86B', kind: 'shopping', catalog: 'shopping', memberIds: [], groupBy: 'aisle', sortBy: 'aisle', keepChecked: true, sort: 4, archived: false, createdAt: new Date().toISOString(), itemCount: 5, openCount: 4 },
  { id: 'l2', name: 'Weekend To-Dos', emoji: '✅', color: '#7AB8FF', kind: 'todo', memberIds: ['m1'], groupBy: 'none', sortBy: 'due', keepChecked: false, sort: 1, archived: false, createdAt: new Date().toISOString(), itemCount: 6, openCount: 5 },
  { id: 'l3', name: 'Camping Packing List', emoji: '🎒', color: '#FFD166', kind: 'reusable', memberIds: [], groupBy: 'none', sortBy: 'manual', keepChecked: true, sort: 2, archived: false, createdAt: new Date().toISOString(), itemCount: 4, openCount: 4,
    lastDoneAt: new Date(Date.now() - 4 * 86_400_000 - 2 * 3_600_000).toISOString(), lastDoneBy: { memberId: 'm3' } },
  { id: 'l4', name: 'Living room reset', emoji: '🛋️', color: '#C9A7FF', kind: 'reusable', memberIds: [], groupBy: 'none', sortBy: 'manual', keepChecked: true, sort: 3, archived: false, createdAt: new Date().toISOString(), itemCount: 3, openCount: 3 },
  { id: 'l7', name: 'Kitchen', emoji: '🥫', color: '#7ED9A6', kind: 'todo', purpose: 'pantry', restock: true, catalog: null, memberIds: [], groupBy: 'category', sortBy: 'due', keepChecked: false, sort: 6, archived: false, createdAt: new Date().toISOString(), itemCount: 9, openCount: 8 },
  // Occasions: food set aside for the holidays (on now) and a game night that ended yesterday (its leftovers to sort).
  { id: 'l8', name: 'Holiday treats', emoji: '🎄', color: '#7ED9A6', kind: 'todo', purpose: 'pantry', restock: false, catalog: null, memberIds: [], groupBy: 'category', sortBy: 'due', keepChecked: false, sort: 7, archived: false, createdAt: new Date().toISOString(), itemCount: 7, openCount: 6, startsOn: dateKey(new Date(Date.now() - 86_400_000)), endsOn: dateKey(new Date(Date.now() + 8 * 86_400_000)) },
  { id: 'l9', name: 'Game night', emoji: '🎲', color: '#C9A7FF', kind: 'todo', purpose: 'pantry', restock: false, catalog: null, memberIds: [], groupBy: 'category', sortBy: 'due', keepChecked: false, sort: 8, archived: false, createdAt: new Date().toISOString(), itemCount: 4, openCount: 3, startsOn: dateKey(new Date(Date.now() - 86_400_000)), endsOn: dateKey(new Date(Date.now() - 86_400_000)) },
  { id: 'l6', name: 'Bedtime', emoji: '🌙', color: '#7AB8FF', kind: 'reusable', memberIds: [], groupBy: 'none', sortBy: 'manual', keepChecked: true, sort: 5, archived: false, createdAt: new Date().toISOString(), itemCount: 6, openCount: 4 },
]
type SeedItem = Omit<ListItem, 'priority' | 'steps' | 'stepsDone' | 'stepsTotal' | 'aisle'> & { priority?: ListItem['priority']; steps?: string[] | ListItemStep[]; aisle?: string | null }
const seedItem = (i: SeedItem): ListItem => withStepCounts({
  ...i, aisle: i.aisle ?? null, priority: i.priority ?? 'normal',
  steps: (i.steps ?? []).map((st, sort) => typeof st === 'string' ? { id: uid(), title: st, done: false, sort } : st),
  stepsDone: 0, stepsTotal: 0,
})
function withStepCounts(i: ListItem) { i.stepsDone = i.steps.filter(st => st.done).length; i.stepsTotal = i.steps.length; return i }
const iso = () => new Date().toISOString()
const inDays = (n: number) => dateKey(new Date(Date.now() + n * 86_400_000))
let listItems: ListItem[] = ([
  { id: 'li1', listId: 'l1', title: 'Milk', notes: null, quantity: '1 gal', store: 'Neighborhood market', aisle: 'Dairy', category: 'Dairy', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: new Date().toISOString(), priority: 'urgent', updatedAt: new Date().toISOString() },
  { id: 'li2', listId: 'l1', title: 'Eggs', notes: null, quantity: '1 dozen', store: 'Neighborhood market', aisle: 'Dairy', category: 'Dairy', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li3', listId: 'l1', title: 'Bread', notes: null, quantity: null, store: 'Neighborhood market', aisle: 'Bakery', category: 'Bakery', memberId: null, dueDate: null, eventId: null, done: true, doneAt: new Date().toISOString(), doneBy: 'm1', sort: 2, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li4', listId: 'l1', title: 'Apples', notes: null, quantity: '6', onSale: true, store: 'Neighborhood market', aisle: 'Produce', category: 'Produce', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 3, createdAt: new Date().toISOString(), priority: 'low', updatedAt: new Date().toISOString() },
  { id: 'li5', listId: 'l1', title: 'Paper towels', notes: null, quantity: '12 rolls', store: 'Warehouse club', aisle: 'Aisle 14', category: 'Household', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 4, createdAt: new Date().toISOString(), priority: 'high', updatedAt: new Date().toISOString() },
  { id: 'li6', listId: 'l2', title: 'Mow the lawn', notes: null, quantity: null, store: null, category: null, memberId: 'm1', dueDate: inDays(3), eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li7', listId: 'l2', title: 'Return library books', notes: null, quantity: null, store: null, category: null, memberId: 'm2', dueDate: inDays(9), eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: new Date().toISOString(), priority: 'high', updatedAt: new Date().toISOString() },
  { id: 'li8', listId: 'l2', title: 'Book dentist appointment', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: true, doneAt: new Date().toISOString(), doneBy: 'm1', sort: 2, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li13', listId: 'l2', title: 'Pack shin guards + water bottle', notes: null, quantity: null, store: null, category: null, memberId: 'm2', dueDate: null, eventId: 'e1', done: false, doneAt: null, doneBy: null, sort: 3, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li17', listId: 'l2', title: 'Rake the leaves', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: inDays(1), eventId: null, done: false, doneAt: null, doneBy: null, sort: 5, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Todoist' } },
  { id: 'li14', listId: 'l2', title: 'Clean out backpack', notes: null, quantity: null, store: null, category: null, memberId: 'm4', dueDate: inDays(4), eventId: null, done: false, doneAt: null, doneBy: null, sort: 4, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li9', listId: 'l3', title: 'Tent', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li10', listId: 'l3', title: 'Sleeping bags', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li11', listId: 'l3', title: 'Flashlight', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 2, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li12', listId: 'l3', title: 'Bug spray', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 3, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 'li15', listId: 'l4', title: 'Tidy the couch and put every blanket back in the basket by the window', notes: 'The gray throw goes in the hall closet, not the basket.', quantity: null, store: null, category: null, memberId: 'm3', dueDate: inDays(5), eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: iso(), updatedAt: iso(), priority: 'urgent',
    steps: [{ id: uid(), title: 'Fold the blankets', done: true, sort: 0 }, { id: uid(), title: 'Fluff the cushions', done: false, sort: 1 }, { id: uid(), title: 'Find the remote', done: false, sort: 2 }] },
  { id: 'li16', listId: 'l4', title: 'Toys back in their bins', notes: null, quantity: null, store: null, category: null, memberId: 'm4', dueDate: inDays(2), eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: iso(), updatedAt: iso(),
    steps: ['Blocks in the red bin', 'Cars in the blue bin', 'Books on the shelf', 'Stuffies on the bed', 'Check under the couch'] },
  { id: 'li18', listId: 'l5', title: 'Wood screws', notes: null, quantity: '1 box', store: 'Home center', aisle: 'Aisle 12', category: 'Fasteners', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: iso(), updatedAt: iso() },
  { id: 'li19', listId: 'l5', title: 'Furnace filter', notes: '16x25x1', quantity: '2', store: 'Home center', aisle: 'Aisle 21', category: 'Heating', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: iso(), updatedAt: iso() },
  { id: 'li20', listId: 'l5', title: "Painter's tape", notes: null, quantity: null, store: 'Home center', aisle: 'Aisle 9', category: 'Paint', memberId: null, dueDate: null, eventId: null, done: true, doneAt: iso(), doneBy: 'm1', sort: 2, createdAt: iso(), updatedAt: iso() },
  // A supercenter trip walks both lists: a few things for each.
  { id: 'li21', listId: 'l1', title: 'Cereal', notes: null, quantity: '2 boxes', store: 'Supercenter', aisle: 'Aisle 7', category: 'Breakfast', memberId: null, forMemberIds: ['m3', 'm4'], dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 30, createdAt: iso(), updatedAt: iso() },
  { id: 'li22', listId: 'l1', title: 'Sparkling water', notes: null, quantity: '12 pack', store: 'Supercenter', aisle: 'Aisle 12', category: 'Drinks', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 31, createdAt: iso(), updatedAt: iso() },
  { id: 'li23', listId: 'l5', title: 'Extension cord', notes: null, quantity: null, store: 'Supercenter', aisle: 'Aisle 21', category: 'Electrical', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 3, createdAt: iso(), updatedAt: iso() },
  { id: 'li24', listId: 'l5', title: 'Storage bins', notes: null, quantity: '3', store: 'Supercenter', aisle: 'Aisle 9', category: 'Storage', memberId: null, forMemberIds: ['m3'], dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 4, createdAt: iso(), updatedAt: iso() },
  { id: 'li-bed0', listId: 'l6', title: 'Bath or shower', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: true, doneAt: iso(), doneBy: 'm4', sort: 0, createdAt: iso(), updatedAt: iso() },
  { id: 'li-bed1', listId: 'l6', title: 'Pajamas on', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: true, doneAt: iso(), doneBy: 'm4', sort: 1, createdAt: iso(), updatedAt: iso() },
  { id: 'li-bed2', listId: 'l6', title: 'Brush teeth', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 2, createdAt: iso(), updatedAt: iso(), steps: ['Top teeth', 'Bottom teeth', 'Rinse and spit'] },
  { id: 'li-bed3', listId: 'l6', title: 'Pack backpack for tomorrow', notes: null, quantity: null, store: null, category: null, memberId: 'm3', dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 3, createdAt: iso(), updatedAt: iso() },
  { id: 'li-bed4', listId: 'l6', title: 'Pick a bedtime story', notes: null, quantity: null, store: null, category: null, memberId: 'm4', dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 4, createdAt: iso(), updatedAt: iso() },
  { id: 'li-bed5', listId: 'l6', title: 'Lights out', notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 5, createdAt: iso(), updatedAt: iso() },
  // The pantry: what's in the fridge, freezer and cupboard, and when to use it by.
  { id: 'lp1', listId: 'l7', title: 'Spinach', notes: null, quantity: '1 bag', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(-1), eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: iso(), updatedAt: iso() },
  { id: 'lp2', listId: 'l7', title: 'Broccoli', notes: null, quantity: '1 head', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(0), eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: iso(), updatedAt: iso() },
  { id: 'lp3', listId: 'l7', title: 'Chicken breast', notes: null, quantity: '1.5 lb', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(1), eventId: null, done: false, doneAt: null, doneBy: null, sort: 2, createdAt: iso(), updatedAt: iso() },
  { id: 'lp4', listId: 'l7', title: 'Greek yogurt', notes: null, quantity: '32 oz', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(2), eventId: null, done: false, doneAt: null, doneBy: null, sort: 3, createdAt: iso(), updatedAt: iso() },
  { id: 'lp5', listId: 'l7', title: 'Strawberries', notes: null, quantity: null, store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(3), eventId: null, done: false, doneAt: null, doneBy: null, sort: 4, createdAt: iso(), updatedAt: iso() },
  { id: 'lp6', listId: 'l7', title: 'Milk', notes: null, quantity: '½ gal', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(6), eventId: null, done: false, doneAt: null, doneBy: null, sort: 5, createdAt: iso(), updatedAt: iso() },
  { id: 'lp7', listId: 'l7', title: 'Rice', notes: null, quantity: '2 lb', store: null, category: 'Pantry', memberId: null, gotOn: inDays(-3), dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 6, createdAt: iso(), updatedAt: iso() },
  { id: 'lp8', listId: 'l7', title: 'Frozen peas', notes: null, quantity: '1 bag', store: null, category: 'Freezer', memberId: null, gotOn: inDays(-3), dueDate: inDays(60), eventId: null, done: false, doneAt: null, doneBy: null, sort: 7, createdAt: iso(), updatedAt: iso() },
  { id: 'lp9', listId: 'l7', title: 'Truffle Mashed Potatoes', notes: null, quantity: '1 container', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-3), dueDate: inDays(-1), eventId: null, done: false, doneAt: null, doneBy: null, sort: 8, createdAt: iso(), updatedAt: iso() },
  // The grocery order five days ago (the store sync added it): some still in Kitchen, the treats set aside.
  { id: 'lr1', listId: 'l7', title: 'Butter', notes: null, quantity: '2', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-1), dueDate: inDays(40), eventId: null, done: false, doneAt: null, doneBy: null, sort: 9, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lr2', listId: 'l7', title: 'Eggs', notes: null, quantity: '12', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-1), dueDate: inDays(18), eventId: null, done: false, doneAt: null, doneBy: null, sort: 10, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lr3', listId: 'l7', title: 'Mini cocktail sausages', notes: null, quantity: '1', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-1), dueDate: inDays(9), eventId: null, done: false, doneAt: null, doneBy: null, sort: 11, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lr4', listId: 'l7', title: 'Water crackers', notes: null, quantity: '2', store: null, category: 'Pantry', memberId: null, gotOn: inDays(-1), dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 12, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh1', listId: 'l8', fromListId: 'l7', title: 'Salami and prosciutto', notes: null, quantity: null, store: null, category: 'Fridge', memberId: null, gotOn: inDays(-1), dueDate: inDays(2), eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh2', listId: 'l8', fromListId: 'l7', title: 'Eggnog', notes: null, quantity: '2', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-1), dueDate: inDays(3), eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh3', listId: 'l8', fromListId: 'l7', title: 'Goat cheese', notes: null, quantity: null, store: null, category: 'Fridge', memberId: null, gotOn: inDays(-1), dueDate: inDays(10), eventId: null, done: false, doneAt: null, doneBy: null, sort: 2, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh4', listId: 'l8', fromListId: 'l7', title: 'Crescent roll dough', notes: 'For pigs in blankets', quantity: '2', store: null, category: 'Fridge', memberId: 'm2', gotOn: inDays(-1), dueDate: inDays(11), eventId: null, done: false, doneAt: null, doneBy: null, sort: 3, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh5', listId: 'l8', fromListId: 'l7', title: 'Potato skins', notes: null, quantity: '1', store: null, category: 'Freezer', memberId: null, gotOn: inDays(-1), dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 4, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh6', listId: 'l8', fromListId: 'l7', title: 'Water crackers', notes: null, quantity: '1', store: null, category: 'Pantry', memberId: null, gotOn: inDays(-1), dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 5, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lh7', listId: 'l8', fromListId: 'l7', title: 'Mozzarella sticks', notes: null, quantity: null, store: null, category: 'Freezer', memberId: null, gotOn: inDays(-1), dueDate: null, eventId: null, done: true, doneAt: iso(), doneBy: 'm4', checkedBy: { memberId: 'm4' }, sort: 6, createdAt: iso(), updatedAt: iso(), addedBy: { label: 'Grocery sync' } },
  { id: 'lg1', listId: 'l9', fromListId: 'l7', title: 'Tortilla chips', notes: null, quantity: null, store: null, category: 'Pantry', memberId: null, gotOn: inDays(-8), dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: iso(), updatedAt: iso(), addedBy: { memberId: 'm1' } },
  { id: 'lg2', listId: 'l9', fromListId: 'l7', title: 'Salsa', notes: null, quantity: null, store: null, category: 'Fridge', memberId: null, gotOn: inDays(-8), dueDate: inDays(-1), eventId: null, done: false, doneAt: null, doneBy: null, sort: 1, createdAt: iso(), updatedAt: iso(), addedBy: { memberId: 'm1' } },
  { id: 'lg3', listId: 'l9', fromListId: 'l7', title: 'Root beer', notes: null, quantity: '4', store: null, category: 'Fridge', memberId: null, gotOn: inDays(-8), dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 2, createdAt: iso(), updatedAt: iso(), addedBy: { memberId: 'm1' } },
  { id: 'lg4', listId: 'l9', fromListId: 'l7', title: 'Popcorn', notes: null, quantity: null, store: null, category: 'Pantry', memberId: null, gotOn: inDays(-8), dueDate: null, eventId: null, done: true, doneAt: iso(), doneBy: 'm3', sort: 3, createdAt: iso(), updatedAt: iso(), addedBy: { memberId: 'm1' } },
  { id: 'lp9', listId: 'l7', title: 'Bananas', notes: null, quantity: null, store: null, category: 'Pantry', memberId: null, gotOn: inDays(-3), dueDate: inDays(-2), eventId: null, done: true, doneAt: iso(), doneBy: 'm2', sort: 8, createdAt: iso(), updatedAt: iso() },
  { id: 'li17', listId: 'l4', title: 'Clear the coffee table', notes: null, quantity: null, store: null, category: null, memberId: 'm2', dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 2, createdAt: iso(), priority: 'low', updatedAt: iso() },
] as SeedItem[]).map(seedItem)
// Who added and checked off what (the item sheet's "Added by" line): kids add snacks, the wall adds
// staples, the Assistant planned a meal. Hours ago, so the times read like a real week.
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
for (const [id, addedBy, hours, checkedBy] of [
  ['li1', { label: 'Kitchen wall' }, 26], ['li2', { memberId: 'm2' }, 50], ['li3', { memberId: 'm1' }, 75, { memberId: 'm3' }],
  ['li4', { label: 'Assistant' }, 4], ['li21', { memberId: 'm4' }, 3], ['li22', { memberId: 'm3' }, 28],
  ['li8', { memberId: 'm2' }, 30, { memberId: 'm1' }], ['li15', { memberId: 'm1' }, 52], ['li20', { memberId: 'm1' }, 100, { label: 'Kitchen wall' }],
] as [string, Actor, number, Actor?][]) {
  const i = listItems.find(x => x.id === id)!
  Object.assign(i, { addedBy, createdAt: hoursAgo(hours), ...(checkedBy ? { checkedBy, doneAt: hoursAgo(1.5) } : {}) })
}
// A starter grocery run for the meal fixtures; projection can still add the week's full quantities.
const mealGroceries: [string, string, string, string, boolean, string, string[]][] = [
  ['Ground beef', '2.5 lb', 'Meat', 'Tuesday Tacos and Spaghetti Bolognese', false, 'Meat', ['Tuesday Tacos', 'Spaghetti Bolognese']],
  ['Corn tortillas', '18', 'Bakery', 'Tuesday Tacos, including leftovers for Wednesday', false, 'Bakery', ['Tuesday Tacos']],
  ['Tomatoes', '8', 'Produce', 'Tacos, wraps, and garden vegetable pizza', true, 'Produce', ['Tuesday Tacos', 'Garden vegetable pizza']],
  ['Chicken breast', '3 lb', 'Meat', 'Sunday and Saturday lemon chicken dinners', false, 'Meat', ['Lemon chicken with rice and broccoli']],
  ['Broccoli', '3 lb', 'Produce', 'Lemon chicken and tofu stir-fry', false, 'Produce', ['Lemon chicken with rice and broccoli', 'Tofu vegetable stir-fry']],
  ['Rice', '4.5 cup', 'Pantry', 'Chicken dinners and stir-fry', true, 'Aisle 5', ['Lemon chicken with rice and broccoli', 'Tofu vegetable stir-fry']],
  ['Blueberries', '3 pints', 'Produce', 'Pancakes and yogurt parfaits', false, 'Produce', ['Blueberry pancakes', 'Berry yogurt parfaits']],
  ['Salmon', '1.5 lb', 'Seafood', 'Thursday dinner; buy fresh or keep frozen', false, 'Seafood', ['Salmon with potatoes and green beans']],
  ['Frozen peas', '2 bags', 'Frozen', 'Tofu stir-fry', false, 'Frozen', ['Tofu vegetable stir-fry']],
]
listItems.push(...mealGroceries.map(([title, quantity, category, notes, done, aisle, meals], sort) => ({ ...seedItem({
  id: `demo-grocery-${sort}`, listId: 'l1', title, quantity, category, notes, store: 'Neighborhood market', aisle, memberId: 'm1',
  dueDate: null, eventId: null, done, doneAt: done ? iso() : null, doneBy: done ? 'm1' : null,
  sort: sort + 5, createdAt: iso(), updatedAt: iso(),
}), meals })))
// The market's walking order (Frozen sits between the numbered aisles) and the home center's, each in its
// list type's catalog, and remembered places: what a checked-out item leaves behind so the next "milk" lands in the right spot.
let aisleOrder: { catalog: ListCatalog; store: string | null; aisles: string[] }[] = [
  { catalog: 'groceries', store: 'Neighborhood market', aisles: ['Produce', 'Bakery', 'Deli', 'Meat', 'Seafood', 'Aisle 3', 'Aisle 4', 'Aisle 5', 'Frozen', 'Aisle 6', 'Dairy'] },
  { catalog: 'shopping', store: 'Home center', aisles: ['Aisle 1', 'Aisle 18', 'Garden'] },
]
const DEFAULT_STORE_KEY = { groceries: 'defaultGroceryStore', shopping: 'defaultShoppingStore' } as const
let remembered: ListItem[] = []
// Each shopping list type keeps its own catalog: an item (on a list, or remembered from one) belongs to its list's.
const catalogOf = (listId: string): ListCatalog => lists.find(l => l.id === listId)?.catalog ?? 'groceries'
const inCatalog = (catalog: ListCatalog) => (i: ListItem) => (lists.find(l => l.id === i.listId)?.kind ?? 'shopping') === 'shopping' && catalogOf(i.listId) === catalog
const sameName = (a: string, b: string) => a.trim().toLowerCase().replace(/s$/, '') === b.trim().toLowerCase().replace(/s$/, '')
// Where an item has been kept, per store, newest first (the server's item_memory, roughly).
const placesOf = (title: string, catalog: ListCatalog = 'groceries') => {
  const seen = new Map<string | null, string | null>()
  for (const i of [...listItems, ...remembered].filter(inCatalog(catalog)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    if (sameName(i.title, title) && !seen.has(i.store)) seen.set(i.store, i.aisle)
  }
  return [...seen].map(([store, aisle]) => ({ store, aisle }))
}
// The market's usual spots for things on the list that are planned for "anywhere" or the club.
const seenAt = (title: string, store: string, aisle: string | null, listId = 'l1') => remembered.push(seedItem({ id: uid(), listId, title, notes: null, quantity: null, store, aisle, category: null, memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 0, createdAt: minsAgo(9000), updatedAt: minsAgo(9000) }))
// Autocomplete: every shopping name seen (the server's item_names, roughly), most used first,
// plus a few from past trips.
const pastGroceries = ['Bananas', 'Banana milk', 'Bagels', 'Baby spinach', 'Basil', 'Blueberries', 'Butter', 'Cheddar', 'Coffee', 'Oat milk', 'Yogurt', 'Tortillas', 'Rice', 'Pasta']
const forgotten = new Set<string>()
function nameSuggestions(catalog: ListCatalog) {
  const out = new Map<string, { title: string; key: string; uses: number; category?: string; place?: { store: string; aisle: string | null } }>()
  for (const i of [...remembered, ...listItems].filter(inCatalog(catalog)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const key = itemKey(i.title), was = out.get(key)
    out.set(key, { title: i.title, key, uses: (was?.uses ?? 0) + 1, category: i.category ?? was?.category, place: i.store ? { store: i.store, aisle: i.aisle ?? null } : was?.place })
  }
  if (catalog === 'groceries') pastGroceries.forEach((title, n) => { const key = itemKey(title); if (!out.has(key)) out.set(key, { title, key, uses: pastGroceries.length - n }) })
  return [...out.values()].filter(s => !forgotten.has(`${catalog}:${s.key}`)).sort((a, b) => b.uses - a.uses)
}
const catalogItems = new Map<ListCatalog, Map<string, RememberedItem>>()
function mockCatalog(catalog: ListCatalog) {
  if (!catalogItems.has(catalog)) catalogItems.set(catalog, new Map(nameSuggestions(catalog).map(s => {
    const places = placesOf(s.title, catalog).filter((p): p is { store: string; aisle: string | null } => !!p.store)
    return [s.key, { key: s.key, title: s.title, uses: s.uses, lastUsed: iso(), category: s.category ?? DEMO_DEPARTMENT[s.title] ?? null, lastStore: places[0]?.store ?? null,
      places: places.map(p => ({ ...p, updatedAt: iso() })).sort((a, b) => a.store.localeCompare(b.store)), tags: DEMO_TAGS[s.title] ?? [] }]
  })))
  return catalogItems.get(catalog)!
}
// The demo family's own catalog categories.
const DEMO_TAGS: Record<string, string[]> = {
  Bananas: ['Breakfast', 'Snacks', 'Lunchbox'], Bagels: ['Breakfast'], Yogurt: ['Breakfast', 'Lunchbox'], 'Oat milk': ['Breakfast'], Coffee: ['Breakfast', 'Pantry staples'],
  Blueberries: ['Snacks', 'Breakfast'], Cheddar: ['Lunchbox', 'Snacks'], Tortillas: ['Lunchbox'], Rice: ['Pantry staples'], Pasta: ['Pantry staples'],
  'Paper towels': ['Cleaning'], 'Dish soap': ['Cleaning'], Milk: ['Breakfast'], Eggs: ['Breakfast'],
  'Light bulbs': ['Around the house'], Batteries: ['Around the house'], 'Furnace filter': ['Seasonal'], 'Wood screws': ['Projects'], "Painter's tape": ['Projects'],
}
const DEMO_DEPARTMENT: Record<string, string> = {
  Bananas: 'Produce', 'Baby spinach': 'Produce', Basil: 'Produce', Blueberries: 'Produce', Butter: 'Dairy', Cheddar: 'Dairy', Yogurt: 'Dairy', 'Oat milk': 'Dairy', 'Banana milk': 'Dairy',
  Coffee: 'Pantry', Rice: 'Pantry', Pasta: 'Pantry', Tortillas: 'Bakery', Bagels: 'Bakery', 'Paper towels': 'Household',
  'Light bulbs': 'Lighting', Batteries: 'Electrical',
}
recomputeListCounts('l1')
let listGroups: ListGroup[] = []
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
seenAt('Paper towels', 'Neighborhood market', 'Aisle 6')
seenAt('Dish soap', 'Neighborhood market', 'Aisle 6')
// Past trips for the grocery catalog: where things are found at each store.
for (const [title, store, aisle] of [
  ['Milk', 'Warehouse club', 'Aisle 12'], ['Eggs', 'Warehouse club', 'Aisle 12'], ['Coffee', 'Warehouse club', 'Aisle 7'], ['Rice', 'Warehouse club', 'Aisle 9'],
  ['Bananas', 'Neighborhood market', 'Produce'], ['Baby spinach', 'Neighborhood market', 'Produce'], ['Butter', 'Neighborhood market', 'Dairy'], ['Cheddar', 'Neighborhood market', 'Dairy'],
  ['Yogurt', 'Neighborhood market', 'Dairy'], ['Oat milk', 'Neighborhood market', 'Dairy'], ['Coffee', 'Neighborhood market', 'Aisle 4'], ['Pasta', 'Neighborhood market', 'Aisle 3'],
  ['Bagels', 'Neighborhood market', 'Bakery'], ['Tortillas', 'Neighborhood market', 'Aisle 5'], ['Pasta', 'Warehouse club', 'Aisle 9'],
] as const) seenAt(title, store, aisle)
listItems.push(seedItem({ id: 'demo-grocery-anywhere', listId: 'l1', title: 'Dish soap', notes: null, quantity: null, store: null, category: 'Household', memberId: null, dueDate: null, eventId: null, done: false, doneAt: null, doneBy: null, sort: 20, createdAt: iso(), updatedAt: iso() }))
recomputeListCounts('l1')
// The hardware store's own catalog: past trips there.
seenAt('Light bulbs', 'Home center', 'Aisle 18', 'l5')
seenAt('Batteries', 'Home center', 'Aisle 1', 'l5')
recomputeListCounts('l5')
let notes: Note[] = [
  { id: 'n1', targetType: 'event', targetId: 'e1', memberId: 'm1', body: 'Coach says bring a light and a dark shirt.', createdAt: minsAgo(300), updatedAt: minsAgo(300) },
  { id: 'n2', targetType: 'event', targetId: 'e1', memberId: 'm2', body: 'I can drive this week!\nPickup is by the north gate.', createdAt: minsAgo(95), updatedAt: minsAgo(40) },
  { id: 'n3', targetType: 'event', targetId: 'e1', memberId: 'm3', body: 'Snack sign-up: https://example.com/snacks', createdAt: minsAgo(12), updatedAt: minsAgo(12) },
  { id: 'n4', targetType: 'list_item', targetId: 'li15', memberId: 'm3', body: 'Remote was under the cushion again 🙃', createdAt: minsAgo(60), updatedAt: minsAgo(60) },
  { id: 'n5', targetType: 'list_item', targetId: 'li15', memberId: null, body: 'Thanks Maya!', createdAt: minsAgo(20), updatedAt: minsAgo(20) },
]
const noteCount = (type: Note['targetType'], id: string) => notes.filter(n => n.targetType === type && n.targetId === id).length
let webhooks: Webhook[] = []


/** Mirrors the server: an item with steps is done exactly when every step is. */
function syncFromSteps(i: ListItem) {
  withStepCounts(i)
  if (i.stepsTotal === 0) return
  const allDone = i.stepsDone === i.stepsTotal
  if (allDone !== i.done) { i.done = allDone; i.doneAt = allDone ? iso() : null; i.doneBy = null }
  i.updatedAt = iso()
  recomputeListCounts(i.listId)
}
const findItem = (listId: string, itemId: string) => { const i = listItems.find(x => x.id === itemId && x.listId === listId); if (!i) throw new Error('not found'); return i }

function recomputeListCounts(id: string) {
  const l = lists.find(x => x.id === id); if (!l) return
  const items = listItems.filter(i => i.listId === id)
  l.itemCount = items.length
  l.openCount = items.filter(i => !i.done).length
  const today = new Date().toLocaleDateString('en-CA')
  l.overdueCount = items.filter(i => !i.done && i.dueDate && i.dueDate < today).length
}
for (const l of lists) recomputeListCounts(l.id)

// Notification feed: a few days of what the server would have recorded (newest first).
const notifications: AppNotification[] = [
  { id: 'n1', at: fromNow(-10), kind: 'reminder', title: '⚽ Soccer Practice', body: 'Leave by 3:40 PM for Soccer Practice · starts 4:00 PM\n📍 Park field\n👥 Sam', url: `/#/calendar?event=e1&at=${encodeURIComponent(at(0, 16))}`, memberIds: ['m2'], source: 'system' },
  { id: 'n2', at: fromNow(-95), kind: 'message', title: 'Dinner at 6', body: 'Tacos tonight 🌮 - wash up by 5:50', url: null, memberIds: [], source: 'api' },
  { id: 'n3', at: fromNow(-180), kind: 'list', title: 'List updated', body: 'Groceries has new items', url: '/lists', memberIds: [], source: 'system' },
  { id: 'n4', at: at(0, 8), kind: 'chore', title: '3 chores left today', body: 'Make bed, Feed Biscuit, Unload dishwasher', url: '/chores', memberIds: ['m3', 'm4'], source: 'system' },
  { id: 'n5', at: at(0, 7, 30), kind: 'summary', title: 'Today', body: '3 events · 4 chores — Soccer Practice, Team Meeting…', url: '/', memberIds: [], source: 'system' },
  { id: 'n6', at: at(-1, 18, 30), kind: 'reminder', title: 'Book Club', body: 'In 30 minutes · 7:00 PM\n👥 Alex', url: `/#/calendar?event=e6&at=${encodeURIComponent(at(-1, 19))}`, memberIds: ['m1'], source: 'system' },
  { id: 'n7', at: at(-1, 12, 15), kind: 'message', title: 'Pick-up change', body: 'Grandma is getting the kids from school today', url: null, memberIds: ['m3', 'm4'], source: 'mcp' },
  { id: 'n8', at: at(-2, 7, 30), kind: 'summary', title: 'Today', body: '2 events · 3 chores — Swim Lessons', url: '/', memberIds: [], source: 'system' },
  { id: 'n9', at: at(-2, 16, 30), kind: 'reminder', title: '⚽ Swim Lessons', body: 'In 30 minutes · 5:00 PM\n📍 Community pool\n👥 Leo', url: `/#/calendar?event=e9&at=${encodeURIComponent(at(-2, 17))}`, memberIds: ['m4'], source: 'system' },
].sort((a, b) => b.at.localeCompare(a.at)) as AppNotification[]

// Security activity (Settings → Access): what the server would have logged, newest first, over a
// couple of months and every filter chip, so the sheet has days to group and pages to scroll.
const securityEvents: SecurityEvent[] = [
  { id: 's1', at: fromNow(-25), kind: 'passkey.added', summary: 'Passkey "Alex\'s iPhone" added', by: { memberId: 'm1' }, device: "Alex's iPhone", detail: null },
  { id: 's2', at: fromNow(-140), kind: 'device.paired', summary: '"Kitchen wall" paired as a wall screen', by: { memberId: 'm2' }, device: 'Kitchen wall', detail: { kind: 'wall' } },
  { id: 's3', at: at(-1, 19, 40), kind: 'device.owner', summary: '"Sam\'s laptop" now belongs to Sam (a grown-up\'s device)', by: null, device: "Sam's laptop", detail: null },
  { id: 's4', at: at(-1, 16, 12), kind: 'signin.recovery', summary: 'Recovery code used to sign in (7 left)', by: null, device: null, detail: { remaining: 7 } },
  { id: 's5', at: at(-2, 20, 5), kind: 'app.connected', summary: 'MCP client connected with full access', by: { memberId: 'm1' }, device: 'MCP client', detail: { scope: 'admin' } },
  { id: 's6', at: at(-2, 9, 30), kind: 'journal.privacy', summary: 'Maya can keep a private journal', by: { memberId: 'm2' }, device: null, detail: null },
  { id: 's7', at: at(-3, 18, 0), kind: 'pin.set', summary: 'Night PIN changed', by: { memberId: 'm1' }, device: null, detail: null },
  { id: 's8', at: at(-4, 8, 15), kind: 'key.created', summary: 'Full-access API key "Home Assistant" created', by: { memberId: 'm1' }, device: 'Home Assistant', detail: { scope: 'admin' } },
  { id: 's9', at: at(-5, 21, 0), kind: 'passkey.removed', summary: 'Passkey "Old iPad" removed; its sign-ins ended', by: { memberId: 'm2' }, device: 'Old iPad', detail: null },
  { id: 's10', at: at(-6, 17, 45), kind: 'device.paired', summary: '"Leo\'s tablet" paired as Leo\'s device', by: { memberId: 'm2' }, device: "Leo's tablet", detail: { kind: 'kid' } },
  { id: 's11', at: at(0, 7, 10), kind: 'signin.passkey', summary: 'Signed in with passkey "Sam\'s Pixel"', by: { memberId: 'm2' }, device: "Sam's Pixel", detail: null },
  { id: 's12', at: at(-1, 8, 2), kind: 'widgets.added', summary: 'Widgets key "Kitchen widgets" added', by: { label: 'Kitchen wall' }, device: 'Kitchen widgets', detail: null },
  { id: 's13', at: at(-6, 18, 5), kind: 'signout', summary: 'Signed out (passkey "Old iPad")', by: { memberId: 'm2' }, device: 'Old iPad', detail: null },
  { id: 's14', at: at(-4, 8, 0), kind: 'recovery.generated', summary: 'Recovery codes made', by: { memberId: 'm1' }, device: null, detail: null },
  { id: 's15', at: at(-8, 19, 30), kind: 'app.disconnected', summary: 'Old app disconnected', by: { memberId: 'm1' }, device: 'Old app', detail: null },
  { id: 's16', at: at(-9, 12, 0), kind: 'passkey.renamed', summary: 'Passkey "iPhone" renamed to "Alex\'s iPhone"', by: { memberId: 'm1' }, device: "Alex's iPhone", detail: null },
  { id: 's17', at: at(-12, 20, 15), kind: 'key.removed', summary: 'API key "Test script" removed and signed out', by: { memberId: 'm2' }, device: 'Test script', detail: null },
  { id: 's18', at: at(-15, 21, 10), kind: 'pin.removed', summary: 'Night PIN removed', by: { memberId: 'm2' }, device: null, detail: null },
  { id: 's19', at: at(-20, 10, 0), kind: 'widgets.removed', summary: 'Widgets key "Hall widgets" signed out', by: { memberId: 'm1' }, device: 'Hall widgets', detail: null },
  // Alex signs in every few days on the same phone, so scrolling loads more pages.
  ...Array.from({ length: 30 }, (_, i): SecurityEvent => ({ id: `s${20 + i}`, at: at(-5 - i * 2, 7, 50), kind: 'signin.passkey', summary: 'Signed in with passkey "Alex\'s iPhone"', by: { memberId: 'm1' }, device: "Alex's iPhone", detail: null })),
].sort((a, b) => b.at.localeCompare(a.at))

// Trackers: a few books, memories and one checkup (dates relative to today, so "On this day" has a year-ago entry).
const daysAgo = (n: number) => dateKey(new Date(Date.now() - n * 86_400_000))
const tracker = (kind: TrackerKind, memberId: string | null, date: string, title: string | null, data: Record<string, unknown>, photoId: string | null = null): TrackerEntry =>
  ({ id: uid(), kind, memberId, formerMember: null, date, title, photoId, photoOwned: false, photoFamily: photoId ? true : null, data: data as never, createdAt: `${date}T18:00:00.000Z`, updatedAt: `${date}T18:00:00.000Z` })
// The family's library: Maya's Charlotte's Web and Matilda were started from it (bookId).
const libraryBook = (id: string, title: string, author: string, d: Partial<LibraryBook> = {}): LibraryBook => ({
  id, title, author, isbn: null, pages: null, coverUrl: null, year: null, series: null, seriesNumber: null, lexile: null, description: null, genres: [], location: null, lentTo: null, lentOn: null, borrowedFrom: null, dueOn: null, returnedOn: null,
  format: 'book', workKey: null, ratingsAverage: null, ratingsCount: null, lookedUpAt: null,
  addedBy: { memberId: 'm1' }, readers: [], createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), updatedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), ...d,
})
const bookLibrary: LibraryBook[] = [
  libraryBook('book-charlotte', "Charlotte's Web", 'E. B. White', { isbn: '9780064400558', workKey: '/works/OL45804W', ratingsAverage: 4.1, ratingsCount: 860, pages: 184, year: 1952, lexile: 680, genres: ['Fantasy', 'Animals'], location: "Maya's room", coverUrl: 'https://picsum.photos/seed/kinwall-charlotte/120/180', description: 'Some pig! A runt piglet, a clever spider and a promise to save his life.' }),
  libraryBook('book-matilda', 'Matilda', 'Roald Dahl', { isbn: '9780142410370', pages: 240, year: 1988, lexile: 840, genres: ['Fantasy', 'Humor'], location: 'Living room shelf', lentTo: 'Grandma', lentOn: daysAgo(9), coverUrl: 'https://picsum.photos/seed/kinwall-matilda/120/180' }),
  libraryBook('book-holes', 'Holes', 'Louis Sachar', { isbn: '9780440414803', pages: 233, year: 1998, lexile: 660, genres: ['Adventure', 'Mystery'], location: 'Living room shelf', description: 'There is no lake at Camp Green Lake.' }),
  libraryBook('book-warriors-1', 'Into the Wild', 'Erin Hunter', { isbn: '9780060000028', workKey: '/works/OL5720023W', ratingsAverage: 4.3, ratingsCount: 1240, lookedUpAt: daysAgo(20), pages: 272, year: 2003, series: 'Warriors', seriesNumber: '1', lexile: 970, genres: ['Fantasy', 'Animals', "Children's"], description: 'Fire alone can save our Clan. For generations, four Clans of wild cats have shared the forest according to the laws laid down by their ancestors. But the warrior code is threatened, and the ThunderClan cats are in grave danger. When an ordinary housecat named Rusty wanders into the woods, he is invited to join the Clan as an apprentice and given a new name. Under the eye of his mentor, he learns to hunt, to fight and to keep the code, and he finds friends, rivals and a mystery that reaches back to the death of a deputy. Is he brave enough to become a true warrior, and can he find out who among the Clan cannot be trusted before it is too late?' }),
  libraryBook('book-warriors-2', 'Fire and Ice', 'Erin Hunter', { pages: 320, year: 2003, series: 'Warriors', seriesNumber: '2', lexile: 1010, genres: ['Fantasy', 'Animals', "Children's"] }),
  libraryBook('book-frog', 'Frog and Toad Are Friends', 'Arnold Lobel', { pages: 64, year: 1970, lexile: 400 }),
  libraryBook('book-wonder', 'Wonder', 'R. J. Palacio', { pages: 310, year: 2012, lexile: 790, genres: ['Realistic fiction'], borrowedFrom: 'Town library', dueOn: inDays(3), location: "Maya's room" }),
  libraryBook('book-wild-robot', 'The Wild Robot', 'Peter Brown', { pages: 279, year: 2016, lexile: 740, genres: ['Science fiction', 'Animals'], wanted: true }),
  libraryBook('book-dragon-masters', 'Rise of the Earth Dragon', 'Tracey West', { pages: 90, year: 2014, series: 'Dragon Masters', seriesNumber: '1', lexile: 500, genres: ['Fantasy'], location: "Leo's room", coverUrl: 'https://picsum.photos/seed/kinwall-dragon/120/180' }),
  libraryBook('book-hail-mary', 'Project Hail Mary', 'Andy Weir', { pages: 476, year: 2021, genres: ['Science fiction'], location: 'Living room shelf', coverUrl: 'https://picsum.photos/seed/kinwall-hailmary/120/180' }),
  // The grown-ups' shelf: Auto (no kids' genre, reading level or readers), and The Hobbit picked for Everyone.
  libraryBook('book-midnight', 'The Midnight Library', 'Matt Haig', { pages: 304, year: 2020, genres: ['Fantasy'], location: 'Living room shelf', coverUrl: 'https://picsum.photos/seed/kinwall-midnight/120/180' }),
  libraryBook('book-educated', 'Educated', 'Tara Westover', { pages: 334, year: 2018, genres: ['Biography'], location: 'Bedroom shelf', coverUrl: 'https://picsum.photos/seed/kinwall-educated/120/180' }),
  libraryBook('book-ramona', 'Ramona Quimby, Age 8', 'Beverly Cleary', { pages: 190, year: 1981, lexile: 860, genres: ['Realistic fiction', 'Humor'], location: "Maya's room", coverUrl: 'https://picsum.photos/seed/kinwall-ramona/120/180' }),
  libraryBook('book-owl-moon', 'Owl Moon', 'Jane Yolen', { pages: 32, year: 1987, genres: ['Picture book', 'Animals'], borrowedFrom: 'Town library', dueOn: inDays(9), coverUrl: 'https://picsum.photos/seed/kinwall-owlmoon/120/180' }),
  libraryBook('book-magic-tree', 'Dinosaurs Before Dark', 'Mary Pope Osborne', { pages: 80, year: 1992, series: 'Magic Tree House', seriesNumber: '1', lexile: 510, genres: ['Adventure', 'Fantasy'], location: "Leo's room", coverUrl: 'https://picsum.photos/seed/kinwall-treehouse/120/180' }),
  libraryBook('book-dog-man', 'Dog Man', 'Dav Pilkey', { pages: 240, year: 2016, genres: ['Graphic novel', 'Humor', "Children's"], wanted: true, coverUrl: 'https://picsum.photos/seed/kinwall-dogman/120/180' }),
  libraryBook('book-wings-of-fire', 'The Dragonet Prophecy', 'Tui T. Sutherland', { pages: 336, year: 2012, series: 'Wings of Fire', seriesNumber: '1', genres: ['Fantasy', "Children's"], wanted: true }),
  // Made from Maya's audiobook, then looked up on Open Library (book-details.ts).
  libraryBook('book-mouse', 'The Mouse and the Motorcycle', 'Beverly Cleary', { format: 'audiobook', year: 1965, series: 'Ralph S. Mouse', seriesNumber: '1', lexile: 860, genres: ['Adventure', 'Animals', 'Fantasy', 'Humor'], workKey: '/works/OL2649765W', ratingsAverage: 4.0, ratingsCount: 312, lookedUpAt: daysAgo(6), isbn: '9780062874511', coverUrl: 'https://picsum.photos/seed/kinwall-mouse/300/300',
    description: 'Ralph is a mouse who lives in a knothole in Room 215 of the Mountain View Inn. When a boy named Keith checks in with a shiny toy motorcycle, Ralph can hardly believe his luck: if he makes the right noise, it really goes. Soon Ralph is racing down the hallway, and a friendship begins that takes both of them on a wild, sometimes dangerous adventure, from a scary trip into the laundry basket to a midnight search for an aspirin when Keith runs a fever.' }),
  libraryBook('book-hatchet', 'Hatchet', 'Gary Paulsen', { pages: 195, year: 1987, lexile: 1020, genres: ['Adventure'], borrowedFrom: 'Town library', dueOn: daysAgo(12), returnedOn: daysAgo(14) }),
  // More audiobooks for the crate: Sam listening, one not started, one without a cover.
  libraryBook('audio-hobbit', 'The Hobbit', 'J. R. R. Tolkien', { format: 'audiobook', year: 1937, genres: ['Fantasy'], shelf: 'everyone', coverUrl: 'https://picsum.photos/seed/kinwall-hobbit-audio/300/300' }),
  libraryBook('audio-charlotte', "Charlotte's Web", 'E. B. White', { format: 'audiobook', isbn: '9780739367216', year: 1952, genres: ['Fantasy', 'Animals', "Children's"], coverUrl: 'https://picsum.photos/seed/kinwall-charlotte-audio/300/300' }),
  libraryBook('audio-martian', 'The Martian', 'Andy Weir', { format: 'audiobook', year: 2011, genres: ['Science fiction'], coverUrl: 'https://picsum.photos/seed/kinwall-martian-audio/300/300' }),
  libraryBook('audio-ramona-pest', 'Ramona the Pest', 'Beverly Cleary', { format: 'audiobook', year: 1968, genres: ['Realistic fiction', 'Humor'] }),
]
// Mirrors the server's Auto shelf (shelve.ts autoShelf): kids' genres, under 1000L, 48 pages or fewer, or only kids read it.
const autoShelfMock = (b: LibraryBook): 'kids' | 'grownups' => {
  const read = b.readers.filter(r => r.status !== 'want' && r.memberId)
  return b.genres.some(g => /children|juvenile|picture book|middle grade|young adult/i.test(g)) || (b.lexile !== null && b.lexile < 1000)
    || (b.format !== 'audiobook' && b.pages !== null && b.pages <= 48)
    || (read.length > 0 && read.every(r => members.find(m => m.id === r.memberId)?.grownUp === false)) ? 'kids' : 'grownups'
}
const withReaders = (b: LibraryBook): LibraryBook => {
  const reads = trackers.filter(t => t.kind === 'reading' && (t.data as ReadingData).bookId === b.id)
  const read: LibraryBook = { ...b, readers: reads.map(t => { const d = t.data as ReadingData; return { entryId: t.id, memberId: t.memberId, status: d.status, readAt: (d.status === 'finished' && d.finishedOn) || d.log?.at(-1)?.date || (d.status !== 'want' ? t.updatedAt.slice(0, 10) : null), ...(d.format === 'audiobook' && { narrator: d.narrator ?? null, minutesListened: d.minutesListened ?? null, totalMinutes: d.totalMinutes ?? null }) } }) }
  return { ...read, shelf: b.shelf ?? null, effectiveShelf: b.shelf ?? autoShelfMock(read) }
}

const trackers: TrackerEntry[] = [
  tracker('reading', 'm3', daysAgo(12), "Charlotte's Web", { author: 'E. B. White', status: 'reading', bookId: 'book-charlotte', pagesRead: 83, totalPages: 184, log: [{ date: daysAgo(9), amount: 12 }, { date: daysAgo(8), amount: 9 }, { date: daysAgo(6), amount: 15 }, { date: daysAgo(4), amount: 11 }, { date: daysAgo(3), amount: 14 }, { date: daysAgo(1), amount: 10 }, { date: daysAgo(0), amount: 12 }], coverUrl: 'https://picsum.photos/seed/kinwall-charlotte/120/180' }),
  tracker('reading', 'm3', daysAgo(40), 'Matilda', { author: 'Roald Dahl', status: 'finished', pagesRead: 240, totalPages: 240, finishedOn: daysAgo(20), rating: 5, notes: 'Loved Miss Honey.', bookId: 'book-matilda', coverUrl: 'https://picsum.photos/seed/kinwall-matilda/120/180' }),
  tracker('reading', 'm3', daysAgo(70), 'The Wild Robot', { author: 'Peter Brown', status: 'finished', pagesRead: 288, totalPages: 288, finishedOn: daysAgo(45), rating: 4 }),
  tracker('reading', 'm3', daysAgo(75), 'Because of Winn-Dixie', { author: 'Kate DiCamillo', status: 'finished', pagesRead: 182, totalPages: 182, finishedOn: daysAgo(60), rating: 4 }),
  tracker('reading', 'm3', daysAgo(100), 'Stuart Little', { author: 'E. B. White', status: 'finished', pagesRead: 131, totalPages: 131, finishedOn: daysAgo(85), rating: 3 }),
  tracker('reading', 'm3', daysAgo(6), 'The Mouse and the Motorcycle', { format: 'audiobook', author: 'Beverly Cleary', narrator: 'Nora Bell', status: 'reading', minutesListened: 95, totalMinutes: 225, bookId: 'book-mouse', coverUrl: 'https://picsum.photos/seed/kinwall-mouse/300/300' }),
  tracker('reading', 'm3', daysAgo(35), 'Ramona the Pest', { format: 'audiobook', author: 'Beverly Cleary', narrator: 'Nora Bell', status: 'finished', minutesListened: 250, totalMinutes: 250, finishedOn: daysAgo(28), rating: 5, bookId: 'audio-ramona-pest' }),
  tracker('reading', 'm2', daysAgo(10), 'The Hobbit', { format: 'audiobook', author: 'J. R. R. Tolkien', narrator: 'Theo Marsh', status: 'reading', minutesListened: 410, totalMinutes: 683, bookId: 'audio-hobbit', coverUrl: 'https://picsum.photos/seed/kinwall-hobbit-audio/300/300' }),
  tracker('reading', 'm3', daysAgo(2), 'Wonder', { author: 'R. J. Palacio', status: 'want', totalPages: 310 }),
  tracker('reading', 'm4', daysAgo(5), 'Rise of the Earth Dragon', { author: 'Tracey West', status: 'reading', pagesRead: 45, totalPages: 90, bookId: 'book-dragon-masters', coverUrl: 'https://picsum.photos/seed/kinwall-dragon/120/180' }),
  tracker('reading', 'm4', daysAgo(30), 'Frog and Toad Are Friends', { author: 'Arnold Lobel', status: 'finished', pagesRead: 64, totalPages: 64, finishedOn: daysAgo(25), rating: 5 }),
  tracker('reading', 'm1', daysAgo(8), 'Project Hail Mary', { author: 'Andy Weir', status: 'reading', pagesRead: 210, totalPages: 476, bookId: 'book-hail-mary', coverUrl: 'https://picsum.photos/seed/kinwall-hailmary/120/180' }),
  tracker('memory', null, daysAgo(0), 'Pancake Saturday', { text: 'Leo flipped his first pancake and it landed in the pan!', mood: '🥞' }),
  tracker('memory', 'm3', daysAgo(1), 'Lost a tooth', { text: 'Maya lost her top tooth at lunch. The tooth fairy owes her one.', mood: '🦷' }),
  tracker('memory', null, daysAgo(3), 'River walk', { text: 'Found a heron standing on one leg.', mood: '😊' }, 'photo1015'),
  tracker('memory', 'm4', daysAgo(365), 'First day of kindergarten', { text: 'Leo waved from the door and did not look back.', mood: '🎒' }),
  tracker('health', 'm4', daysAgo(14), 'Six-year checkup', { type: 'checkup', provider: 'Dr. Patel', time: '09:30', height: { value: 45.5, unit: 'in' }, weight: { value: 46, unit: 'lb' }, notes: 'All good. Next checkup in a year.', followUp: daysAgo(-351) }),
  tracker('health', 'm3', daysAgo(-9), 'Cleaning', { type: 'dentist', provider: 'Bright Smiles Dental', time: '15:40' }),
]
// Mirrors the server (shelve.ts, roughly: same title, any case, same format): every book on a Reading shelf is in the library.
function shelveMock(t: TrackerEntry) {
  if (t.kind !== 'reading' || !t.title) return
  const d = t.data as ReadingData
  const key = t.title.split(':')[0].trim().toLowerCase()
  const format = d.format === 'audiobook' ? 'audiobook' : 'book'
  let b = d.bookId ? bookLibrary.find(x => x.id === d.bookId) : bookLibrary.find(x => x.format === format && x.title.split(':')[0].trim().toLowerCase() === key)
  if (!d.bookId && !b) {
    b = libraryBook(`book-${uid()}`, t.title, d.author ?? '', { format, author: d.author ?? null, pages: d.format === 'audiobook' ? null : d.totalPages ?? null, coverUrl: d.coverUrl ?? null, wanted: d.status === 'want', addedBy: t.memberId ? { memberId: t.memberId } : null })
    bookLibrary.push(b)
  }
  if (b && d.status !== 'want') b.wanted = false
  if (b) t.data = { ...d, bookId: b.id }
}
trackers.forEach(shelveMock)
// Mirrors the server: a memory owns a photo uploaded for it (family false), which the toggle shares.
const settleMockPhoto = (t: TrackerEntry, family?: boolean) => {
  const p = photos.find(x => x.id === t.photoId)
  if (!p) { t.photoOwned = false; t.photoFamily = null; return }
  if (p.family === false && !t.photoOwned) t.photoOwned = true
  if (t.photoOwned && family !== undefined) p.family = family
  t.photoFamily = p.family !== false
}
// Mirrors the server: a finished book gets today's date and its last page (or minute); null clears a field.
// The server's daily reading log (server/src/reading.ts logReading), simplified: forward progress adds to today.
const demoLog = (kind: TrackerKind, old: Record<string, unknown>, next: Record<string, unknown>) => {
  if (kind !== 'reading') return next
  const field = next.format === 'audiobook' ? 'minutesListened' : 'pagesRead'
  const delta = Number(next[field] ?? 0) - Number(old[field] ?? 0)
  const log = [...((old.log as ReadingDay[] | undefined) ?? [])]
  if (delta > 0) { const today = todayISO(); if (log.at(-1)?.date === today) log[log.length - 1] = { date: today, amount: log.at(-1)!.amount + delta }; else log.push({ date: today, amount: delta }) }
  return { ...next, ...(log.length ? { log } : {}) }
}
const trackerData = (kind: TrackerKind, data: Record<string, unknown>) => {
  const d = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined))
  return kind === 'reading' && d.status === 'finished' ? { ...d, finishedOn: d.finishedOn ?? todayISO(), ...(d.totalPages ? { pagesRead: d.totalPages } : {}), ...(d.totalMinutes ? { minutesListened: d.totalMinutes } : {}) } : d
}

// Newscast: a lively week for Our Family, laid out like the server's (routes/newscast.ts), plus
// whatever is posted or reacted in the demo. Times are hours before now, so today always has some.
type DemoPost = { id: string; memberId: string; text: string; emoji: string | null; photo: { id: string; url: string } | null; audience: 'everyone' | 'grownups'; removed: boolean; at: string; kudos?: { to: string; kudo: string; points: number | null } }
const pic = (n: number) => ({ id: `news${n}`, url: `https://picsum.photos/id/${n}/640/480` })
const NIGHT_GARDEN = drawingPhoto('drawing-garden'), ROCKET = drawingPhoto('drawing-rocket')
const newsPosts: DemoPost[] = [
  { id: 'np1', memberId: 'm2', text: 'Pizza night is moving to Friday so we can all be home. Pick your toppings on the Groceries list!', emoji: '🍕', photo: null, audience: 'everyone', removed: false, at: hoursAgo(0.6) },
  { id: 'npk1', memberId: 'm4', text: '🤝 Maya: Thanks for helping!', emoji: '🤝', photo: null, audience: 'everyone', removed: false, at: hoursAgo(1.5), kudos: { to: 'm3', kudo: 'help', points: null } },
  { id: 'npk2', memberId: 'm1', text: '🙌 Leo: Great teamwork!', emoji: '🙌', photo: null, audience: 'everyone', removed: false, at: hoursAgo(25), kudos: { to: 'm4', kudo: 'teamwork', points: 10 } },
  { id: 'np2', memberId: 'm4', text: 'I lost my first tooth!!!', emoji: '🦷', photo: null, audience: 'everyone', removed: false, at: hoursAgo(22) },
  { id: 'np3', memberId: 'm1', text: "Leo's birthday is coming up. Gift ideas are on the Gifts list, shh!", emoji: '🎁', photo: null, audience: 'grownups', removed: false, at: hoursAgo(26) },
  { id: 'np4', memberId: 'm1', text: 'Grandma lands at 3 on Saturday. Who wants to come to the airport?', emoji: '✈️', photo: null, audience: 'everyone', removed: false, at: hoursAgo(4 * 24 + 3) },
  { id: 'np5', memberId: 'm3', text: 'Our class hatched ducklings today', emoji: '🐣', photo: pic(1074), audience: 'everyone', removed: false, at: hoursAgo(11 * 24) },
]
type DemoNews = Omit<NewscastItem, 'reactions' | 'post' | 'date' | 'at' | 'count' | 'photos' | 'detail'> & { ago: number; count?: number; detail?: string | null; photos?: { id: string; url: string }[]; allDay?: boolean }
const DEMO_NEWS: DemoNews[] = [
  { key: 'chores:m4:0', kind: 'chores', ago: 1, memberId: 'm4', emoji: '✅', title: 'Leo finished 4 chores', detail: 'Feed the cat · Make bed · Toys away · Water plants', count: 4 },
  { key: 'drawings:m3:0', kind: 'drawings', ago: 2.5, memberId: 'm3', emoji: '🎨', title: 'Maya saved a drawing: “Our garden at night”', photos: [NIGHT_GARDEN] },
  { key: 'book:demo1', kind: 'book', ago: 3.5, memberId: 'm3', emoji: '📚', title: "Maya finished Charlotte's Web", detail: '⭐⭐⭐⭐⭐' },
  { key: 'chores:m1:0', kind: 'chores', ago: 5, memberId: 'm1', emoji: '✅', title: 'Alex finished 2 chores', detail: 'Mow the lawn · Fix the gate', count: 2 },
  { key: 'reward:demo1', kind: 'reward', ago: 21, memberId: 'm4', emoji: '🎁', title: 'Leo got a reward: 🍦 Ice cream trip' },
  { key: 'photos:m1:1', kind: 'photos', ago: 23, memberId: 'm1', emoji: '📸', title: 'Alex added 3 photos', detail: '“Apple picking at the orchard”', count: 3, photos: [pic(1080), pic(1043), pic(1015)] },
  { key: 'chores:m3:1', kind: 'chores', ago: 25, memberId: 'm3', emoji: '✅', title: 'Maya finished 3 chores', detail: 'Set the table · Fold laundry · Feed the cat', count: 3 },
  { key: 'memory:demo1', kind: 'memory', ago: 2 * 24 + 2, memberId: 'm2', emoji: '📝', title: 'Sam added a memory', detail: '“First frost on the pumpkins”' },
  { key: 'book:demo2', kind: 'book', ago: 2 * 24 + 4, memberId: 'm4', emoji: '📚', title: 'Leo finished Frog and Toad Are Friends', detail: '⭐⭐⭐⭐' },
  { key: 'chores:m4:2', kind: 'chores', ago: 2 * 24 + 5, memberId: 'm4', emoji: '✅', title: 'Leo finished 3 chores', detail: 'Make bed · Toys away · Brush teeth', count: 3 },
  { key: 'chores:m2:2', kind: 'chores', ago: 2 * 24 + 6, memberId: 'm2', emoji: '✅', title: 'Sam finished 2 chores', detail: 'Laundry · Pay the water bill', count: 2 },
  { key: 'photos:family:3', kind: 'photos', ago: 3 * 24 + 1, memberId: null, emoji: '📸', title: '2 new photos', detail: '“Soccer Saturday”', count: 2, photos: [pic(1058), pic(1011)] },
  { key: 'reward:demo2', kind: 'reward', ago: 3 * 24 + 3, memberId: 'm3', emoji: '🎁', title: 'Maya got a reward: 🎬 Movie night pick' },
  { key: 'chores:m3:3', kind: 'chores', ago: 3 * 24 + 4, memberId: 'm3', emoji: '✅', title: 'Maya finished 5 chores', detail: 'Feed the cat · Set the table · Make bed · Piano practice · Fold laundry', count: 5 },
  { key: 'chores:m4:4', kind: 'chores', ago: 4 * 24 + 2, memberId: 'm4', emoji: '✅', title: 'Leo finished Feed the cat', count: 1 },
  { key: 'drawings:m4:5', kind: 'drawings', ago: 5 * 24 + 1, memberId: 'm4', emoji: '🎨', title: 'Leo saved a drawing: “Rocket to the moon”', photos: [ROCKET] },
  { key: 'chores:m1:5', kind: 'chores', ago: 5 * 24 + 3, memberId: 'm1', emoji: '✅', title: 'Alex finished Clean the gutters', count: 1 },
  { key: 'memory:demo2', kind: 'memory', ago: 6 * 24 + 2, memberId: null, emoji: '📝', title: 'The family added a memory', detail: '“Beach day with the cousins”', photos: [pic(1050)] },
  { key: 'chores:m3:6', kind: 'chores', ago: 6 * 24 + 4, memberId: 'm3', emoji: '✅', title: 'Maya finished 2 chores', detail: 'Feed the cat · Make bed', count: 2 },
  { key: 'book:demo3', kind: 'book', ago: 9 * 24, memberId: 'm2', emoji: '📚', title: 'Sam finished The Night Circus', detail: '⭐⭐⭐⭐⭐' },
  { key: 'chores:m4:12', kind: 'chores', ago: 12 * 24, memberId: 'm4', emoji: '✅', title: 'Leo finished 3 chores', detail: 'Make bed · Toys away · Feed the cat', count: 3 },
  { key: 'reward:demo3', kind: 'reward', ago: 16 * 24, memberId: 'm4', emoji: '🎁', title: 'Leo got a reward: 🛝 Park after school' },
]
const newsReactions = new Map<string, Map<NewscastReaction, string[]>>([
  ['post:np1', new Map([['🎉', ['m1', 'm4']], ['❤️', ['m3']]])],
  ['chores:m4:0', new Map([['👏', ['m1', 'm2']]])],
  ['drawings:m3:0', new Map([['❤️', ['m2', 'm1']]])],
  ['book:demo1', new Map([['🎉', ['m1', 'm2', 'm4']]])],
  ['post:np2', new Map([['🎉', ['m1', 'm2', 'm3']], ['❤️', ['m2']]])],
  ['photos:m1:1', new Map([['❤️', ['m2', 'm3', 'm4']]])],
  ['reward:demo1', new Map([['🎉', ['m3']]])],
] as [string, Map<NewscastReaction, string[]>][])
const NEWS_REACTIONS: NewscastReaction[] = ['👏', '❤️', '🎉']
const newsReactionsOf = (key: string) => NEWS_REACTIONS.flatMap(emoji => newsReactions.get(key)?.get(emoji)?.length ? [{ emoji, memberIds: [...newsReactions.get(key)!.get(emoji)!] }] : [])
const NEWS_FEATURE: Partial<Record<NewscastItem['kind'], () => boolean>> = {
  chores: () => settings.features.chores, reward: () => settings.features.chores && settings.rewardsEnabled, photos: () => settings.features.photos,
  drawings: () => settings.features.photos && settings.features.paint, book: () => settings.features.trackersReading, memory: () => settings.features.trackersMemories,
}
// The family's own On this day (routes/on-this-day.ts): a memory, photos and a finished book from earlier years.
const yearsBack = (n: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return dateKey(d) }
const DEMO_ON_THIS_DAY: OnThisDayItem[] = [
  { key: 'memory:otd1', kind: 'memory', date: yearsBack(1), yearsAgo: 1, memberId: 'm4', emoji: '📝', title: 'Leo added a memory', detail: '“First day of kindergarten”', count: 1, photos: [{ id: 'photo1062', url: '' }] },
  { key: 'photos:m2:otd', kind: 'photos', date: yearsBack(2), yearsAgo: 2, memberId: 'm2', emoji: '📸', title: 'Sam added 2 photos', detail: '“Waterfall hike”', count: 2, photos: [{ id: 'photo1039', url: '' }, { id: 'photo1043', url: '' }] },
  { key: 'book:otd1', kind: 'book', date: yearsBack(3), yearsAgo: 3, memberId: 'm3', emoji: '📚', title: 'Maya finished Frog and Toad Are Friends', detail: '⭐⭐⭐⭐', count: 1, photos: [] },
]
const hiddenOnThisDay = new Set<string>()
/** The together goal in the demo: this week so far, and each person's own best week. */
function mockTogether(): Together | null {
  const goal = settings.togetherGoal
  if (!settings.features.chores || (!goal.on && !settings.personalBest)) return null
  const start = new Date(); start.setDate(start.getDate() - ((start.getDay() - settings.weekStart + 7) % 7))
  const end = new Date(start); end.setDate(end.getDate() + 6)
  const done = 23
  return {
    from: dateKey(start), to: dateKey(end),
    goal: goal.on ? { chores: goal.chores, reward: goal.reward, done, met: done >= goal.chores, streak: done >= goal.chores ? 3 : 2 } : null,
    best: settings.personalBest ? [{ memberId: 'm1', thisWeek: 5, best: 9 }, { memberId: 'm2', thisWeek: 6, best: 11 }, { memberId: 'm3', thisWeek: 7, best: 6 }, { memberId: 'm4', thisWeek: 5, best: 9 }] : null,
  }
}
/** Our week in the demo: last full week before today, in the family's week. */
function mockOurWeek(): OurWeek {
  const start = new Date(); start.setDate(start.getDate() - ((start.getDay() - settings.weekStart + 7) % 7) - 7)
  const end = new Date(start); end.setDate(end.getDate() + 6)
  return {
    from: dateKey(start), to: dateKey(end),
    chores: { done: 41, members: [{ memberId: 'm1', count: 9 }, { memberId: 'm2', count: 11 }, { memberId: 'm3', count: 12 }, { memberId: 'm4', count: 9 }] },
    dinners: 5, books: { finished: 2, members: [{ memberId: 'm3', count: 1 }, { memberId: 'm4', count: 1 }] },
    pictures: 7, outings: 1, rewards: rewardsOn(settings) ? 3 : null,
    pets: [{ memberId: 'pet1', care: 14 }, { memberId: 'pet2', care: 6 }],
    nextWeek: { events: 9, dinners: 4 },
  }
}
/** Question of the day in the demo: a would-you-rather, two answers in, a trivia question about a
 *  book Maya finished, and Leo's suggestion waiting for a grown-up. */
const demoQuestions = {
  answers: [{ memberId: 'm1', text: null, choice: 1 }, { memberId: 'm3', text: null, choice: 0 }] as QuestionsToday['answers'],
  pending: [{ id: 'q1', text: 'What is your favorite dinosaur?', choices: [] as string[], memberId: 'm4' }],
}
function mockQuestions(): QuestionsToday {
  return {
    date: dateKey(new Date()),
    question: settings.questionOfTheDay === false ? null : { key: 'b:20', text: 'Would you rather be a dolphin or an eagle?', choices: ['🐬 A dolphin', '🦅 An eagle'], suggestedBy: null },
    answers: demoQuestions.answers,
    trivia: settings.familyTrivia === false ? null : { kind: 'book', question: 'Who finished “Charlotte’s Web” this month?', choices: [{ label: 'Leo', memberId: 'm4' }, { label: 'Maya', memberId: 'm3' }, { label: 'Sam', memberId: 'm2' }], answer: 1 },
    pending: mock.demoKid() ? [] : demoQuestions.pending,
  }
}
const mockOnThisDay = (): OnThisDay => ({ today: dateKey(new Date()), items: DEMO_ON_THIS_DAY.filter(i => !hiddenOnThisDay.has(i.key)) })

function mockNewscast(q: { days?: number; before?: string }): Newscast {
  const today = dateKey(new Date())
  const shift = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); return dateKey(new Date(y, m - 1, dd + n)) }
  const oldest = shift(today, -29)
  const to = q.before && q.before <= today ? shift(q.before, -1) : today
  const from = [shift(to, -((q.days ?? 7) - 1)), oldest].sort()[1]
  const hidden = new Set(settings.newscastNotFeatured ?? [])
  const items: NewscastItem[] = [
    ...DEMO_NEWS.filter(d => (!d.memberId || !hidden.has(d.memberId)) && (NEWS_FEATURE[d.kind]?.() ?? true)).map(({ ago, ...d }): NewscastItem => {
      const at = hoursAgo(ago)
      // The server writes its lines in the screen's language (mock-insights.ts has them per language).
      return { detail: null, count: 1, photos: [], ...d, title: NEWS_TITLES[d.key]?.[lang()] ?? d.title, date: dateKey(new Date(at)), at, post: null, reactions: [] }
    }),
    ...newsPosts.map((p): NewscastItem => ({
      key: `post:${p.id}`, kind: 'post', date: dateKey(new Date(p.at)), at: p.at, memberId: p.memberId, emoji: p.kudos ? p.emoji ?? '🙌' : '📣', title: p.removed ? 'Removed by a parent' : p.text, detail: null, count: 1,
      photos: p.photo && !p.removed ? [p.photo] : [], post: { id: p.id, text: p.removed ? null : p.text, emoji: p.removed ? null : p.emoji, audience: p.audience, removed: p.removed, kudos: p.removed ? null : p.kudos ?? null }, reactions: [],
    })),
  ].filter(i => i.date >= from && i.date <= to)
  for (const i of items) i.reactions = newsReactionsOf(i.key)
  items.sort((a, b) => b.date.localeCompare(a.date) || (b.at ?? '').localeCompare(a.at ?? ''))
  return { today, from, to, earlier: from > oldest, items }
}

const milestones: Milestone[] = [
  { id: 'ms1', title: '100-point club', emoji: '🍿', reward: 'Pick the family movie', metric: 'points', target: 100, active: true, createdAt: '2026-01-01T00:00:00Z', members: [
    { memberId: 'm3', startedAt: '2026-01-01T00:00:00Z', progress: 65, earnedAt: null, givenAt: null },
    { memberId: 'm4', startedAt: '2026-01-01T00:00:00Z', progress: 40, earnedAt: null, givenAt: null },
  ] },
  { id: 'ms2', title: 'Helping hands', emoji: '🍦', reward: 'An ice cream trip together', metric: 'chores', target: 20, active: true, createdAt: '2026-01-02T00:00:00Z', members: [
    { memberId: 'm3', startedAt: '2026-01-02T00:00:00Z', progress: 20, earnedAt: new Date().toISOString(), givenAt: null },
    { memberId: 'm4', startedAt: '2026-01-02T00:00:00Z', progress: 12, earnedAt: null, givenAt: null },
  ] },
]

function milestoneSources(memberId: string) {
  const sources = new Map<string, { points: number; chores: number }>()
  for (const [key, c] of completions) if (c.memberId === memberId && !c.pending) sources.set(`chore:${key}`, { points: c.points ?? chores.find(chore => key.startsWith(`${chore.id}:`))?.points ?? 0, chores: 1 })
  for (const a of pointAwards) if (a.memberId === memberId) sources.set(`bonus:${a.id}`, { points: a.points, chores: 0 })
  for (const e of ledger) if (e.memberId === memberId && e.reason === 'check_in') sources.set(`checkin:${e.ref}`, { points: e.amount, chores: 0 })
  return sources
}
type MockMilestoneBaseline = { excluded: Set<string>; initial: number; paused: Set<string> | null }
const milestoneBaselines = new Map<string, MockMilestoneBaseline>(milestones.flatMap(m => m.members.map(p => [`${m.id}:${p.memberId}`, { excluded: new Set(milestoneSources(p.memberId).keys()), initial: p.progress, paused: null }])))
function reconcileMockMilestones() {
  if (!rewardsOn(settings)) return
  for (const m of milestones) if (m.active) for (const p of m.members) {
    if (p.earnedAt) continue
    const baseline = milestoneBaselines.get(`${m.id}:${p.memberId}`)
    if (!baseline) continue
    p.progress = Math.min(m.target, Math.max(0, baseline.initial + [...milestoneSources(p.memberId)].reduce((n, [key, value]) => n + (baseline.excluded.has(key) ? 0 : value[m.metric]), 0)))
    if (p.progress >= m.target) p.earnedAt = new Date().toISOString()
  }
}

let mockKeys: ApiKey[] = [
  { id: 'k1', name: 'Kitchen wall', prefix: 'kw_ab12', scope: 'display', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), owner: 'shared', kind: 'wall' },
  { id: 'k2', name: "Leo's tablet", prefix: 'kw_cd34', scope: 'display', createdAt: new Date().toISOString(), lastUsedAt: null, owner: 'm4', kind: 'kid' },
  { id: 'k3', name: 'Widgets on Android', prefix: 'kw_ef56', scope: 'display', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), owner: 'm4', kind: 'widgets', parentKeyId: 'k2' },
]

// The feature switches outlive a reload in this tab (sessionStorage), so turning one on (School starts
// off) doesn't undo itself; the rest of the demo starts fresh each time.
const boardCounts = (list: Chore[], owners: (string | null)[], today: string) => owners.map(id => {
  const mine = list.filter(c => c.memberId === id)
  const m = members.find(x => x.id === id)
  return { memberId: id, name: m?.name ?? null, avatar: m?.avatar ?? null, color: m?.color ?? null, total: mine.length, remaining: mine.filter(c => !completions.has(`${c.id}:${today}`) || !!completions.get(`${c.id}:${today}`)?.pending).length }
}).filter(c => c.total > 0)
// "Only required on school days" (server school-days.ts): optional on a day with no school for its
// kid, or for every one of a one-of chore's people. mock-school.ts says which days those are; it loads
// only while School is on and a chore uses it, so the Board stays as it was otherwise.
let mockSchool: typeof import('./mock-school.ts') | null = null
const loadMockSchool = async () => { if (settings.features.school && !mockSchool && chores.some(c => c.schoolDaysOnly)) mockSchool = await import('./mock-school.ts') }
const optionalOn = (c: Chore, d: string) => {
  const people = c.memberId ? [c.memberId] : c.eligibleMemberIds ?? []
  return !!c.schoolDaysOnly && !!settings.features.school && !!mockSchool && !c.schoolKind && !c.ongoing && !c.repeatGoal && people.length > 0 && people.every(m => mockSchool!.noSchoolOn(m, d))
}
const schoolworkVisible = (c: Chore) => !(c.schoolSubjectId || c.schoolKind) || !!settings.features.school
const FEATURES_KEY = 'kinwall.demoFeatures'
try { Object.assign(settings.features, JSON.parse(sessionStorage.getItem(FEATURES_KEY) ?? '{}')) } catch { /* starts with the defaults */ }
const saveDemoFeatures = () => { try { sessionStorage.setItem(FEATURES_KEY, JSON.stringify(settings.features)) } catch { /* the demo just forgets on reload */ } }

export const mock = {
  getContacts: async () => contacts.map(c => ({ ...c, phones: [...c.phones], emails: [...c.emails] })),
  getContactCategories: async () => [...contactCategories],
  createContact: async (body: ContactInput): Promise<Contact> => {
    const now = new Date().toISOString()
    const contact = { ...body, id: uid(), createdAt: now, updatedAt: now }
    contacts.push(contact); bump(); return contact
  },
  updateContact: async (id: string, patch: Partial<ContactInput>): Promise<Contact> => {
    const contact = contacts.find(c => c.id === id)
    if (!contact) throw new Error('Contact not found')
    Object.assign(contact, patch, { updatedAt: new Date().toISOString() }); bump(); return { ...contact }
  },
  deleteContact: async (id: string) => {
    const index = contacts.findIndex(c => c.id === id)
    if (index < 0) throw new Error('Contact not found')
    contacts.splice(index, 1); bump()
  },
  // The server's parser and duplicate rule (vcard.ts), with the API's defaults filled in.
  previewContactImport: async (body: { vcard: string } | { contacts: ContactInput[] }): Promise<{ entries: ImportPreviewEntry[] }> => {
    const drafts = 'contacts' in body ? body.contacts : parseVCards(body.vcard).map(draft => ({ ...emptyContact(), ...draft }))
    const kinded = (c: ContactInput) => ({ ...c, kind: c.kind ?? 'person' })
    return { entries: drafts.map(contact => ({ contact, duplicateIds: contacts.filter(c => duplicateScore(kinded(contact), kinded(c)) > 0).map(c => c.id) })) }
  },
  importContacts: async (body: { contacts: ContactInput[]; strategy: 'create' | 'merge'; mergeTargets?: string[] }) => {
    const ids = body.contacts.map((input, i) => {
      const target = body.strategy === 'merge' ? contacts.find(c => c.id === body.mergeTargets?.[i]) : undefined
      if (target) { Object.assign(target, { phones: [...target.phones, ...input.phones.filter(p => !target.phones.some(t => t.value === p.value))] }); return target.id }
      const contact = { ...input, id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      contacts.push(contact); return contact.id
    })
    bump()
    return { created: body.strategy === 'create' ? ids.length : 0, merged: body.strategy === 'merge' ? ids.length : 0, skipped: 0, ids }
  },
  getRev: async () => ({ rev }),
  getNewscast: async (q: { days?: number; before?: string }) => mockNewscast(q),
  getOnThisDay: async () => mockOnThisDay(),
  getTogether: async () => { const r = mockTogether(); if (!r) throw new ApiError(404, 'The together goal is turned off.'); return r },
  getOurWeek: async () => mockOurWeek(),
  getQuestionsToday: async () => mockQuestions(),
  answerQuestion: async (memberId: string, a: { text: string } | { choice: number }) => {
    demoQuestions.answers = [...demoQuestions.answers.filter(x => x.memberId !== memberId), { memberId, text: 'text' in a ? a.text : null, choice: 'choice' in a ? a.choice : null }]
    return mockQuestions()
  },
  removeQuestionAnswer: async (memberId: string) => { demoQuestions.answers = demoQuestions.answers.filter(x => x.memberId !== memberId); return mockQuestions() },
  addQuestion: async (_text: string, _memberId?: string) => ({ id: 'q-new', status: (mock.demoKid() ? 'pending' : 'approved') as 'approved' | 'pending' }),
  approveQuestion: async (id: string) => { demoQuestions.pending = demoQuestions.pending.filter(p => p.id !== id); return { ok: true } },
  deleteQuestion: async (id: string) => { demoQuestions.pending = demoQuestions.pending.filter(p => p.id !== id); return { ok: true } },
  hideOnThisDay: async (key: string) => { hiddenOnThisDay.add(key); return { ok: true as const } },
  postNewscast: async (b: NewscastPostInput): Promise<NewscastItem> => {
    const memberId = b.memberId ?? demoOwner ?? 'm1'
    if (settings.newscastPostingPaused?.includes(memberId)) throw new Error(`${members.find(m => m.id === memberId)?.name} is taking a break from posting for now. A parent can turn it back on in Settings.`)
    const photo = b.photoId ? photos.find(p => p.id === b.photoId) : undefined
    newsPosts.push({ id: uid(), memberId, text: b.text.trim(), emoji: b.emoji ?? null, photo: photo ? { id: photo.id, url: photo.url } : null, audience: b.audience ?? 'everyone', removed: false, at: new Date().toISOString() })
    bump()
    return mockNewscast({ days: 1 }).items.find(i => i.key === `post:${newsPosts[newsPosts.length - 1].id}`)!
  },
  giveKudos: async (b: { to: string; kudo: string; points?: number; memberId?: string }): Promise<NewscastItem> => {
    const memberId = b.memberId ?? demoOwner ?? 'm1'
    if (settings.newscastPostingPaused?.includes(memberId)) throw new Error(`${members.find(m => m.id === memberId)?.name} is taking a break from posting for now. A parent can turn it back on in Settings.`)
    const k = { help: '🤝', kindness: '💛', teamwork: '🙌', laugh: '😂', share: '🎁', tried: '💪', brave: '🦁', proud: '🌟' }[b.kudo] ?? '🙌'
    newsPosts.push({ id: uid(), memberId, text: `${k} ${members.find(m => m.id === b.to)?.name}`, emoji: k, photo: null, audience: 'everyone', removed: false, at: new Date().toISOString(), kudos: { to: b.to, kudo: b.kudo, points: b.points ?? null } })
    bump()
    return mockNewscast({ days: 1 }).items.find(i => i.key === `post:${newsPosts[newsPosts.length - 1].id}`)!
  },
  removeNewscastPost: async (id: string, alsoPhoto: boolean) => {
    const p = newsPosts.find(x => x.id === id)
    if (!p) throw new Error('not found')
    if (alsoPhoto && p.photo) { const i = photos.findIndex(x => x.id === p.photo!.id); if (i >= 0) photos.splice(i, 1); p.photo = null }
    // The demo is a parent's device: its own posts go, anyone else's show "Removed by a parent" to them.
    const mine = !!demoOwner && p.memberId === demoOwner
    if (mine) newsPosts.splice(newsPosts.indexOf(p), 1); else p.removed = true
    bump()
    return { ok: true as const, removed: mine ? 'deleted' as const : 'hidden' as const }
  },
  reactNewscast: async (b: { itemKey: string; emoji: NewscastReaction; on: boolean; memberId?: string }) => {
    const who = b.memberId ?? demoOwner
    if (!who) throw new Error("Pick who's reacting.")
    const byEmoji = newsReactions.get(b.itemKey) ?? new Map<NewscastReaction, string[]>()
    const ids = (byEmoji.get(b.emoji) ?? []).filter(id => id !== who)
    byEmoji.set(b.emoji, b.on ? [...ids, who] : ids)
    newsReactions.set(b.itemKey, byEmoji)
    bump()
    return { reactions: newsReactionsOf(b.itemKey) }
  },
  getNotifications: async () => [...notifications],
  // Like the server: ?before= is a cursor into the whole log, then ?kinds= and ?q= narrow it.
  getSecurityEvents: async ({ before, q = '', kinds = [] }: { before?: string; q?: string; kinds?: readonly string[] } = {}) => {
    const from = before ? securityEvents.findIndex(e => e.id === before) + 1 : 0
    return securityEvents.slice(from).filter(e => (!kinds.length || kinds.includes(e.kind)) && matchesSecurityQuery(e, q, members)).slice(0, SECURITY_PAGE)
  },
  deleteNotification: async (id: string) => { const i = notifications.findIndex(n => n.id === id); if (i >= 0) notifications.splice(i, 1); bump(); return { ok: true } },
  clearNotifications: async () => { const deleted = notifications.length; notifications.splice(0); bump(); return { ok: true as const, deleted } },
  sendNotification: async (b: { title: string; body: string; memberIds?: string[]; url?: string }) => {
    notifications.unshift({ id: uid(), at: new Date().toISOString(), kind: 'message', title: b.title, body: b.body, url: b.url ?? null, memberIds: b.memberIds ?? [], source: 'api' })
    bump()
    return { ok: true, sent: 0 }
  },

  getSettings: async (): Promise<Settings> => ({ ...settings }),
  updateSettings: async (patch: Partial<Settings>) => {
    Object.assign(settings, patch)
    if (patch.features) saveDemoFeatures()
    if (settings.darkWithNight && settings.quietFrom && settings.quietTo) Object.assign(settings, { darkFrom: settings.quietFrom, darkTo: settings.quietTo }) // like the server
    bump(); return { ...settings }
  },
  // Demo only: the PIN is kept in memory as typed; the real server keeps only a salted hash.
  setQuietPin: async (pin: string | null) => { quietPin = pin; settings.quietPin = !!pin; bump(); return { ok: true } },
  verifyQuietPin: async (pin: string) => ({ ok: !quietPin || pin === quietPin }),

  // Like the server for this one device: shown again until dismissed, once per birthday.
  claimBirthdayWelcome: async (id: string) => {
    const date = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
    const member = members.find(m => m.id === id)
    // Like the server: a parent's device greets only its owner.
    if (!demoWall && !mock.demoKid() && id !== demoOwner) throw new ApiError(403, "Birthday welcomes show on the person's own device or a shared family screen.")
    const receipt = demoWelcome(id)
    const show = !!member && birthdayToday(member.birthday, date) && (receipt?.date !== date || !receipt.dismissed)
    if (show && receipt?.date !== date) localStorage.setItem(`kinwall.demoBirthdayWelcome:${id}`, JSON.stringify({ date, dismissed: false }))
    return { show, date, message: show ? member?.birthdayMessage?.trim() || null : null }
  },
  dismissBirthdayWelcome: async (id: string, date: string) => {
    if (demoWelcome(id)?.date === date) localStorage.setItem(`kinwall.demoBirthdayWelcome:${id}`, JSON.stringify({ date, dismissed: true }))
    return { ok: true as const }
  },
  getMembers: async () => [...members].map(seesFamilyFromSession).sort((a, b) => a.sort - b.sort).map(m => {
    const tc = m.tempCheck ?? TEMP_CHECK_OFF
    return { ...m, rewardGoal: goalOf(m.id), tempCheck: tc, todayGoal: tc.on && tc.goal ? tempChecks.get(`${m.id}:${dateKey(new Date())}`)?.goal ?? null : null, privateJournal: privacyOf(m) }
  }),
  // The demo is a parent's device: it sees every answer.
  getTempCheck: async (memberId: string, date = dateKey(new Date())): Promise<TempCheck> => {
    const m = members.find(x => x.id === memberId); if (!m) throw new Error('member not found')
    const row = tempChecks.get(`${memberId}:${date}`) ?? { memberId, date, sleep: null, feelings: null, goal: null, goalSkipped: false, followup: null }
    const s = { ...TEMP_CHECK_OFF, ...m.tempCheck }
    // Last night's check-in (as the server): open until noon, a morning answer or a skip.
    const today = dateKey(new Date()), night = lastNightDate(new Date())
    const t = tempChecks.get(`${memberId}:${today}`)
    const nightRow = night ? tempChecks.get(`${memberId}:${night}`) : undefined
    const nightOpen = !!night && !lastNightSkips.has(`${memberId}:${night}`) && !(t && (t.sleep || t.feelings?.length || t.goal || t.goalSkipped))
    const asks = nightOpen && s.on && (!!s.battery || (s.goal && s.evening && !!nightRow?.goal && !nightRow.goalSkipped))
    const evening = (date === today && !asks) || (date === night && nightOpen) // any time of day in the demo, once last night's is done
    return {
      ...row, drained: row.drained ?? null, settings: s, private: false, custom: customFeelings.get(memberId) ?? [], answered: { sleep: !!row.sleep, feelings: !!row.feelings?.length, goal: !!row.goal || row.goalSkipped, followup: !!row.followup, drained: !!row.drained },
      followupOpen: s.on && s.goal && s.evening && !!row.goal && evening,
      drainedOpen: s.on && !!s.battery && evening,
      lastNight: date === today && asks ? { date: night!, pending: eveningPending(s, nightRow ?? { goal: null, goalSkipped: false, followup: null }) } : null,
    }
  },
  putTempCheck: async (memberId: string, body: TempCheckInput, date = dateKey(new Date())): Promise<TempCheck> => {
    const prev = await mock.getTempCheck(memberId, date)
    if (!prev.settings.on) throw new Error('Check-in questions are off for them (Settings → Family → Check-ins)')
    if (body.lastNightSkipped) { lastNightSkips.add(`${memberId}:${date}`); bump(); return mock.getTempCheck(memberId, date) }
    const goal = body.goalSkipped ? null : body.goal !== undefined ? body.goal?.trim() || null : prev.goal
    const feelings = body.feelings !== undefined ? (body.feelings?.length ? body.feelings : null) : prev.feelings
    const f = body.followup
    const followup = f ? (prev.settings.journal ? { outcome: f.outcome, helped: f.helped?.trim() || null, hindered: f.hindered?.trim() || null, next: f.next?.trim() || null } : { outcome: f.outcome, ...noNotes }) : prev.followup
    tempChecks.set(`${memberId}:${date}`, { memberId, date, sleep: body.sleep !== undefined ? body.sleep : prev.sleep, feelings, goal, goalSkipped: !goal && (body.goalSkipped ?? prev.goalSkipped), followup, drained: body.drained ?? prev.drained })
    const custom = body.custom ?? prev.custom ?? []
    customFeelings.set(memberId, [...custom, ...(body.feelings ?? []).filter(f => ![...FEELINGS, ...custom].some(k => k.toLowerCase() === f.toLowerCase()))])
    bump()
    return mock.getTempCheck(memberId, date)
  },
  // The demo is a parent's device: every journal opens.
  getJournal: async (memberId: string, opts: { to?: string; days?: number } = {}): Promise<Journal> => {
    const to = opts.to ?? dateKey(new Date())
    const from = dateKey(new Date(Date.parse(`${to}T12:00:00Z`) - ((opts.days ?? 60) - 1) * 86_400_000))
    const days = new Map<string, Journal['days'][number]>()
    const day = (date: string) => days.get(date) ?? days.set(date, { date, tempCheck: null, entries: [] }).get(date)!
    for (const t of tempChecks.values()) if (t.memberId === memberId && t.date >= from && t.date <= to) day(t.date).tempCheck = { sleep: t.sleep, feelings: t.feelings, goal: t.goal, goalSkipped: t.goalSkipped, followup: t.followup }
    const mine = demoOwner === memberId
    for (const e of [...journalEntries].reverse()) if (e.memberId === memberId && e.date >= from && e.date <= to) day(e.date).entries.push({ ...e, text: e.private && !mine ? null : e.text })
    const m = members.find(x => x.id === memberId)
    const p = m ? privacyOf(m) : { on: false, allowed: false }
    return { memberId, from, to, privacy: { ...p, mine, canChange: mine && p.allowed }, days: [...days.values()].sort((a, b) => b.date.localeCompare(a.date)) }
  },
  setJournalPrivacy: async (memberId: string, b: { private?: boolean; allowed?: boolean }) => {
    const m = members.find(x => x.id === memberId); if (!m) throw new Error('member not found')
    if (b.allowed !== undefined) { if (b.allowed) journalAllowed.add(memberId); else { journalAllowed.delete(memberId); journalPrivate.delete(memberId) } }
    if (b.private !== undefined) journalPrivate.set(memberId, b.private)
    bump()
    const mine = demoOwner === memberId
    const p = privacyOf(m)
    return { ...p, mine, canChange: mine && p.allowed }
  },
  myOwner: () => demoOwner,
  // Trips' away review (mock-trips.ts) reads the family and its chores as they are now.
  choresNow: () => chores.filter(c => !c.sourceId),
  membersNow: () => members,
  forecast: (dates: string[]) => mockWeather(dates), // Outings' ideas (mock-outings.ts)
  // Screenshots of someone's own everyday device: sessionStorage 'kinwall.demoKid' = a member id makes the demo that device (api.meStrict).
  demoWall: () => demoWall,
  demoKid: (): string | null => { try { return sessionStorage.getItem('kinwall.demoKid') } catch { return null } },
  /** That device shows the whole family when a parent turned it on for that person (the server's /api/me locked). */
  demoKidLocked: (): boolean => !members.map(seesFamilyFromSession).find(x => x.id === mock.demoKid())?.seesFamily,
  setMyOwner: async (owner: string) => { demoOwner = owner === 'shared' ? null : owner; bump(); return { owner } },
  // Insights: Maya's made-up history with the server's own analysis of it (mock-insights.ts); nothing yet for everyone else.
  getInsights: async (memberId: string, range: InsightRange): Promise<Insights> => {
    const n = INSIGHT_DAYS[range]
    const days = Array.from({ length: n }, (_, i) => {
      const ago = n - 1 - i
      const date = demoDay(-ago)
      const d = memberId === 'm3' ? MAYA_DAYS.find(x => x.ago === ago) : undefined
      if (!d) return blankInsightDay(date)
      const { ago: _ago, ...rest } = d
      return { ...rest, date, feelings: [...d.feelings], journalMoods: [...d.journalMoods] }
    })
    const analysis = memberId === 'm3' ? MAYA_ANALYSIS[lang()][range] : { summary: [{ id: 'checkins', text: `Checked in on 0 of ${n} days` }], topFeelings: [], connections: { ready: false, daysWithCheckIns: 0, needed: 21, list: [] } }
    return { memberId, range, from: days[0].date, to: days[n - 1].date, days, ...analysis }
  },
  // Energy battery: Maya's made-up week and a full day tomorrow (mock-insights.ts, the server's own model); off for everyone else.
  getBattery: async (memberId: string): Promise<Battery> => {
    const on = memberId === 'm3'
    return {
      memberId, on, today: demoDay(0),
      days: on ? MAYA_BATTERY[lang()].days.map(({ ago, ...d }) => ({ ...d, date: demoDay(-ago), reasons: d.reasons.map(r => ({ ...r })) })) : [],
      warnings: on ? MAYA_BATTERY[lang()].warnings.map(({ ago, ...w }) => ({ ...w, date: demoDay(-ago), suggestions: [...w.suggestions] })) : [],
    }
  },
  addJournalEntry: async (memberId: string, b: { date?: string; text: string; mood?: string | null }): Promise<JournalEntry> => {
    const now = new Date().toISOString()
    const m = members.find(x => x.id === memberId)
    const e: JournalEntry = { id: uid(), memberId, date: b.date ?? dateKey(new Date()), text: b.text.trim(), mood: b.mood ?? null, private: !!m && privacyOf(m).on, createdAt: now, updatedAt: now }
    journalEntries.push(e); bump(); return { ...e }
  },
  updateJournalEntry: async (memberId: string, id: string, b: { date?: string; text?: string; mood?: string | null }): Promise<JournalEntry> => {
    const e = journalEntries.find(x => x.id === id && x.memberId === memberId); if (!e) throw new Error('entry not found')
    Object.assign(e, { date: b.date ?? e.date, text: b.text?.trim() ?? e.text, mood: b.mood !== undefined ? b.mood : e.mood, updatedAt: new Date().toISOString() }); bump(); return { ...e }
  },
  deleteJournalEntry: async (memberId: string, id: string): Promise<void> => {
    const i = journalEntries.findIndex(x => x.id === id && x.memberId === memberId); if (i >= 0) journalEntries.splice(i, 1); bump()
  },
  getMedications: async (memberId?: string): Promise<Medication[]> => medications.filter(m => !memberId || m.memberId === memberId).map(m => ({ ...m })),
  addMedication: async (b: MedicationInput): Promise<Medication> => {
    const now = new Date().toISOString()
    const m: Medication = { id: uid(), endDate: null, totalDoses: null, lateWindow: '3h', ...b, refill: { ...NO_REFILL, ...b.refill }, refillRequest: null, dosesLeft: b.totalDoses ?? null, name: b.name.trim(), dose: b.dose.trim(), times: b.times, days: [...new Set(b.days)].sort(), createdAt: now, updatedAt: now }
    medications.push(m); bump(); return { ...m }
  },
  updateMedication: async (id: string, b: Partial<Omit<MedicationInput, 'memberId'>>): Promise<Medication> => {
    const m = medications.find(x => x.id === id); if (!m) throw new Error('not found')
    Object.assign(m, Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)), { refill: { ...m.refill, ...b.refill }, updatedAt: new Date().toISOString() }); if (b.totalDoses !== undefined) m.dosesLeft = b.totalDoses; bump(); return { ...m } // ponytail: the demo doesn't count doses taken
  },
  deleteMedication: async (id: string): Promise<void> => {
    const i = medications.findIndex(x => x.id === id); if (i >= 0) medications.splice(i, 1)
    for (const k of [...medLog.keys()]) if (k.startsWith(`${id}:`)) medLog.delete(k)
    bump()
  },
  deleteAllMedications: async (): Promise<{ deleted: number }> => { const deleted = medications.length; medications.length = 0; medLog.clear(); bump(); return { deleted } },
  getRefillCard: async (id: string): Promise<RefillCard> => { const m = medications.find(x => x.id === id); if (!m) throw new Error('not found'); return refillCard(m) },
  refillRequest: async (id: string, action: 'open' | 'done') => {
    const m = medications.find(x => x.id === id); if (!m) throw new Error('not found')
    if (action === 'done') { m.refillRequest = null; bump(); return { request: null, created: false } }
    if (m.refillRequest) return { request: m.refillRequest, created: false }
    m.refillRequest = { at: new Date().toISOString(), by: 'This device' }
    notifications.unshift({ id: uid(), at: m.refillRequest.at, kind: 'medication', title: `Request refill: ${m.name} for ${members.find(x => x.id === m.memberId)?.name ?? 'someone'}`, body: null, url: `/#/medications/${m.memberId}`, memberIds: [m.memberId], source: 'system' })
    bump(); return { request: m.refillRequest, created: true }
  },
  getMedicationsDue: async (): Promise<MedicationsDue> => {
    if (!settings.medications) throw new Error('Medications are turned off')
    const date = dateKey(new Date()), now = Date.now()
    const doses = medications.flatMap(m => m.days.includes(new Date().getDay()) ? m.times.flatMap(t => {
      const time = timeKey(t)
      const e = medLog.get(`${m.id}:${date}`)?.[time]
      if (doseStatus(date, e) !== 'due' || (e?.snoozedUntil && Date.parse(e.snoozedUntil) > now)) return []
      return [{ medicationId: m.id, memberId: m.memberId, date, time, dueAt: e?.startedAt ?? new Date().toISOString(), startedAt: e?.startedAt ?? null, until: new Date(now + 3 * 3_600_000).toISOString(), name: m.name, dose: m.dose }]
    }) : [])
    const order = (id: string) => members.findIndex(x => x.id === id)
    const recheckAt = new Date(Math.min(new Date().setHours(24, 0, 0, 0), ...doses.map(d => Date.parse(d.until)), ...[...medLog.values()].flatMap(log => Object.values(log).map(e => e.snoozedUntil ? Date.parse(e.snoozedUntil) : Infinity).filter(at => at > now))))
    return { checkedAt: new Date(now).toISOString(), recheckAt: recheckAt.toISOString(), names: true, doses: doses.sort((a, b) => order(a.memberId) - order(b.memberId) || a.time.localeCompare(b.time)) }
  },
  markDose: async (medicationId: string, b: { date: string; time: string; action: 'taken' | 'skipped' | 'snooze' | 'unmark'; at?: string }): Promise<MedicationDose> => {
    const log = medLog.get(`${medicationId}:${b.date}`) ?? {}
    const prev = log[b.time]
    const kept = { ...(prev?.startedAt ? { startedAt: prev.startedAt } : {}), ...(prev?.status || prev?.edited ? { edited: true } : {}) } // ponytail: the demo keeps only "edited", not the first mark
    log[b.time] = b.action === 'snooze' ? { ...kept, snoozedUntil: new Date(Date.now() + 10 * 60_000).toISOString() } : b.action === 'unmark' ? kept : { ...kept, status: b.action, at: b.at ?? new Date().toISOString(), by: 'This device' }
    medLog.set(`${medicationId}:${b.date}`, log); bump()
    const e = log[b.time]
    return { medicationId, date: b.date, time: b.time, status: doseStatus(b.date, e), startedAt: e.startedAt ?? null, at: e.at ?? null, late: false, by: e.by ?? null, edited: !!e.edited, snoozedUntil: e.snoozedUntil ?? null }
  },
  getMedicationHistory: async (memberId: string, n = 7): Promise<MedicationHistory> => {
    const mine = medications.filter(m => m.memberId === memberId)
    const days = Array.from({ length: n }, (_, i) => demoDay(i - n + 1)).map(date => ({
      date,
      doses: mine.flatMap(m => m.days.includes(new Date(`${date}T12:00:00`).getDay()) ? m.times.map(t => {
        const time = timeKey(t)
        const e = medLog.get(`${m.id}:${date}`)?.[time]
        const dueAt = e?.startedAt ?? new Date(`${date}T${typeof t === 'string' ? t : t.latest}:00`).toISOString()
        const late = e?.status === 'taken' && !!e.at && Date.parse(e.at) > Date.parse(dueAt) + 3 * 3_600_000 // ponytail: the demo's late window is always 3 hours
        return { snoozedUntil: e?.snoozedUntil ?? null, medicationId: m.id, time, dueAt, status: doseStatus(date, e), startedAt: e?.startedAt ?? null, at: e?.at ?? null, late, by: e?.by ?? null, edited: !!e?.edited }
      }) : []).sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    }))
    return { memberId, today: dateKey(new Date()), medications: mine.map(m => ({ ...m })), days }
  },
  createMember: async (m: Partial<Member>) => {
    // A helper is a grown-up looking after kids in the family, as on the server (family.ts).
    const helper = !!m.helper, kids = (ids?: string[]) => [...new Set(ids ?? [])].filter(id => members.some(x => x.id === id && !x.grownUp && !x.helper))
    const nm: Member = { kind: m.kind ?? 'person', petType: m.petType ?? null, caregiverIds: m.caregiverIds ?? [], id: uid(), name: m.name ?? 'New', color: m.color ?? '#FF9E7A', avatar: m.avatar ?? '🙂', birthday: m.birthday ?? null, birthdayMessage: m.birthdayMessage?.trim() || null, grownUp: !!m.grownUp || helper, needsApproval: !m.grownUp && !helper && !!m.needsApproval, seesFamily: m.seesFamily ?? (!!m.grownUp && !helper), helper, looksAfter: helper ? kids(m.looksAfter) : [], sort: members.length, pointsToday: 0, pointsWeek: 0, balance: 0 }
    members.push(nm); bump(); return nm
  },
  updateMember: async (id: string, patch: Partial<Member>) => {
    const m = members.find(x => x.id === id); if (!m) throw new Error('not found')
    const helper = patch.grownUp === false ? false : (patch.helper ?? !!m.helper)
    const flipped = (patch.grownUp !== undefined && patch.grownUp !== !!m.grownUp) || helper !== !!m.helper
    Object.assign(m, patch, { helper, grownUp: helper || (patch.grownUp ?? !!m.grownUp) }); if (m.grownUp) m.needsApproval = false
    m.looksAfter = helper ? (m.looksAfter ?? []).filter(id => members.some(x => x.id === id && !x.grownUp && !x.helper)) : []
    if (flipped && patch.seesFamily === undefined) m.seesFamily = !!m.grownUp && !helper // that side's default, as on the server
    // Kept in sessionStorage so switching the demo to that kid's device (demoKid) still knows.
    try { sessionStorage.setItem(SEES_FAMILY_KEY, JSON.stringify(members.filter(x => x.seesFamily).map(x => x.id))) } catch { /* forgets on reload */ }
    bump(); return m
  },
  deleteMember: async (id: string) => {
    const i = members.findIndex(x => x.id === id)
    for (const t of trackers) if (t.memberId === id) Object.assign(t, { memberId: null, formerMember: members[i]?.name ?? null }) // kept under their name
    if (i >= 0) members.splice(i, 1)
    for (const h of members) if (h.looksAfter?.includes(id)) h.looksAfter = h.looksAfter.filter(x => x !== id) // off every helper's list
    bump()
  },

  getSnapshot: async (memberId: string, range: 'day' | 'week'): Promise<Snapshot> => mockSnapshot(memberId, range),
  getBoard: async (days: number): Promise<Board> => { await loadMockSchool(); return mockBoard(days) },
  // The demo shows the online sources with a fixed sample (it never calls Wikipedia or Open Trivia DB).
  getTidbits: async (): Promise<OnlineTidbits> => ({
    date: new Date().toISOString().slice(0, 10),
    onThisDay: [
      { kind: 'holidays', text: 'European Day of Languages', year: null },
      { kind: 'births', text: 'George Gershwin, American composer and pianist', year: 1898 },
      { kind: 'births', text: 'Serena Williams, American tennis player', year: 1981 },
    ],
    trivia: [
      { question: 'Wombats are native to which country?', answer: 'Australia', choices: ['New Zealand', 'Australia', 'Papua New Guinea', 'Palau'], category: 'Animals' },
      { question: 'What is the closest planet to the Sun?', answer: 'Mercury', choices: ['Venus', 'Mars', 'Mercury', 'Earth'], category: 'Science & Nature' },
    ],
    ours: mockOnThisDay().items,
  }),
  geocode: async (q: string): Promise<GeocodeResult[]> => DEMO_PLACES.filter(p => p.label.toLowerCase().includes(q.trim().toLowerCase())),

  // Like the server's default-calendar.ts: the family's pick while it can take events, else the first local one.
  getCalendars: async () => {
    const open = calendars.filter(c => c.writable && c.enabled)
    const id = (open.find(c => c.id === settings.defaultCalendarId) ?? open.find(c => c.kind === 'local') ?? open[0])?.id
    return calendars.map(c => ({ ...c, default: c.id === id }))
  },
  createCalendar: async (c: Partial<CalendarEntry>) => {
    const memberIds = c.memberIds ?? (c.memberId ? [c.memberId] : [])
    const nc: CalendarEntry = {
      id: uid(), kind: c.kind ?? 'local', accountId: c.accountId ?? null, remoteId: c.remoteId ?? null,
      name: c.name ?? 'New Calendar', color: c.color ?? '#7AB8FF', memberId: memberIds[0] ?? null, memberIds, categoryId: c.categoryId ?? null,
      writable: c.writable ?? (c.kind === 'local' || c.kind === undefined), enabled: true, lastSyncedAt: null, lastError: null,
    }
    calendars.push(nc); bump(); return nc
  },
  updateCalendar: async (id: string, patch: Partial<CalendarEntry>) => {
    const c = calendars.find(x => x.id === id); if (!c) throw new Error('not found')
    Object.assign(c, patch); bump(); return c
  },
  deleteCalendar: async (id: string) => { const i = calendars.findIndex(x => x.id === id); if (i >= 0) calendars.splice(i, 1); bump() },
  syncCalendar: async (id: string) => { const c = calendars.find(x => x.id === id); if (c) c.lastSyncedAt = new Date().toISOString(); return { ok: true, count: events.filter(e => e.calendarId === id).length } },

  getProviders: async (): Promise<Providers> => ({
    publicUrl: { value: location.origin, source: null },
    redirectUris: { google: `${location.origin}/api/oauth/google/callback`, microsoft: `${location.origin}/api/oauth/microsoft/callback` },
    google: { configured: false, source: null, secretSet: false },
    microsoft: { configured: false, source: null, secretSet: false },
  }),
  saveProvider: async (_kind: 'google' | 'microsoft', _body: { clientId: string; clientSecret?: string; tenant?: string }): Promise<Providers['google']> => ({ configured: true, source: 'ui', clientId: _body.clientId, tenant: _body.tenant, secretSet: true }),
  deleteProvider: async (_kind: 'google' | 'microsoft') => { bump() },
  savePublicUrl: async (value: string): Promise<{ value: string; warning?: string }> => ({ value }),

  // Open the account calendar picker with #/settings?account=demo-google (or + CalDAV in Settings).
  getAccounts: async (): Promise<Account[]> => [...accounts],
  deleteAccount: async (_id: string) => { bump() },
  createCaldavAccount: async (_body: { name: string; serverUrl: string; username: string; password: string }): Promise<Account> => {
    const a: Account = { id: uid(), kind: 'caldav', name: _body.name, createdAt: new Date().toISOString() }
    accounts.push(a); return a
  },
  getTaskAccounts: async (): Promise<TaskAccount[]> => [...taskAccounts],
  connectTodoist: async (_token: string): Promise<TaskAccount> => {
    const a: TaskAccount = taskAccounts.find(x => x.kind === 'todoist') ?? { id: uid(), kind: 'todoist', name: 'alex@example.com', createdAt: iso(), alsoCalendar: false }
    if (!taskAccounts.includes(a)) taskAccounts.push(a)
    for (const l of taskLinks.filter(l => l.accountId === a.id)) Object.assign(l, { lastError: null, lastErrorCode: null, syncFailures: 0, lastSyncedAt: iso() })
    return a
  },
  deleteTaskAccount: async (id: string) => { taskAccounts.splice(0, taskAccounts.length, ...taskAccounts.filter(a => a.id !== id)); taskLinks.splice(0, taskLinks.length, ...taskLinks.filter(l => l.accountId !== id)); bump() },
  getTaskAppLists: async (_accountId: string): Promise<TaskAppList[]> => [...taskAppLists],
  getTaskLinks: async (): Promise<TaskLink[]> => taskLinks.map(l => ({ ...l })),
  linkTaskList: async (listId: string, body: { accountId: string; remoteId?: string; newListName?: string }): Promise<TaskLink> => {
    const account = taskAccounts.find(a => a.id === body.accountId)!
    const remote = body.remoteId ? taskAppLists.find(r => r.remoteId === body.remoteId)! : { remoteId: uid(), name: body.newListName ?? '' }
    if (!body.remoteId) taskAppLists.push(remote)
    const link: TaskLink = { listId, accountId: account.id, app: account.kind, accountName: account.name, needsReconnect: false, remoteId: remote.remoteId, remoteName: remote.name, lastSyncedAt: iso(), lastError: null, lastErrorCode: null, syncFailures: 0, retryAfter: null }
    taskLinks.splice(0, taskLinks.length, ...taskLinks.filter(l => l.listId !== listId), link)
    bump()
    return { ...link }
  },
  unlinkTaskList: async (listId: string) => { taskLinks.splice(0, taskLinks.length, ...taskLinks.filter(l => l.listId !== listId)); bump() },
  syncTaskList: async (listId: string): Promise<TaskLink> => { const l = taskLinks.find(x => x.listId === listId)!; l.lastSyncedAt = iso(); return { ...l } },
  getRemoteCalendars: async (_accountId: string): Promise<RemoteCalendar[]> => ([
    { remoteId: 'remote-1', name: 'Work', color: '#7AB8FF', writable: true },
    { remoteId: 'remote-2', name: 'Holidays', color: '#FFD166', writable: false },
    { remoteId: 'remote-3', name: 'Kids activities', color: '#7BD389', writable: true },
    { remoteId: 'remote-4', name: 'Birthdays', color: '#FF8FA3', writable: false },
  ]),

  getEvents: async (from: string, to: string, calendarId?: string, includeHidden?: boolean) => { const meals = (await import('./mock-meals.ts')).mockEventMeals(); return events
    .filter(e => e.start < to && e.end > from && (!calendarId || e.calendarId === calendarId))
    .map(e => ({ ...e, hidden: hiddenWhy(e) })).filter(e => includeHidden || !e.hidden)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(e => ({ ...withLeave(e), linkedItemCount: listItems.filter(i => i.eventId === e.id && !i.done).length, noteCount: noteCount('event', e.id), meal: meals.get(e.id) ?? null })) },
  getEventItems: async (eventId: string) => listItems.filter(i => i.eventId === eventId)
    .sort((a, b) => Number(a.done) - Number(b.done) || a.sort - b.sort)
    .map(i => ({ ...i, listName: lists.find(l => l.id === i.listId)?.name ?? '' })),
  getEvent: async (id: string) => { const e = events.find(x => x.id === id); if (!e) throw new ApiError(404, 'not found'); return e },
  createEvent: async (body: Partial<EventInstance>) => {
    const cal = calendars.find(c => c.id === body.calendarId)
    const ev: EventInstance = {
      id: uid(), calendarId: body.calendarId!, title: body.title ?? 'Untitled',
      start: body.start!, end: body.end!, allDay: !!body.allDay,
      location: body.location ?? null, description: body.description ?? null,
      memberIds: body.memberIds ?? [], color: (body.memberIds?.length && members.find(m => m.id === body.memberIds![0])?.color) || cal?.color || '#888',
      rrule: body.rrule ?? null, occurrenceStart: null, readOnly: false, seriesId: null, memberScope: 'none',
      categoryId: body.categoryId ?? null, categorySource: body.categoryId ? 'event' : null,
      reminders: body.reminders ?? null,
      travelMinutes: body.travelMinutes ?? null, leaveAt: null, remindBeforeLeave: !!body.remindBeforeLeave,
      busy: body.busy !== false,
    }
    events.push(ev); bump(); return withLeave(ev)
  },
  updateEvent: async (id: string, patch: Partial<EventInstance>) => {
    const e = events.find(x => x.id === id); if (!e) throw new Error('not found')
    Object.assign(e, patch); bump(); return withLeave(e)
  },
  deleteEvent: async (id: string) => { const i = events.findIndex(x => x.id === id); if (i >= 0) events.splice(i, 1); bump() },
  hideEvent: async (id: string, scope: 'occurrence' | 'series', occurrenceStart?: string | null): Promise<HiddenEvent> => {
    const e = events.find(x => x.id === id); if (!e) throw new Error('not found')
    const h = hideInMock({ ...e, occurrenceStart: occurrenceStart ?? e.occurrenceStart }, scope); bump(); return h
  },
  unhideEvent: async (id: string, scope: 'occurrence' | 'series', occurrenceStart?: string | null) => {
    const e = events.find(x => x.id === id); if (!e) throw new Error('not found')
    const keys = hideKeys({ ...e, occurrenceStart: occurrenceStart ?? e.occurrenceStart })
    const i = hiddenEvents.findIndex(h => h.calendarId === e.calendarId && h.scope === scope && h.key === (scope === 'series' ? keys.series : keys.occurrence))
    if (i >= 0) hiddenEvents.splice(i, 1)
    bump(); return { ok: true }
  },
  getHiddenEvents: async (calendarId: string): Promise<HiddenEvent[]> => hiddenEvents.filter(h => h.calendarId === calendarId).sort((a, b) => a.start.localeCompare(b.start)).map(({ key: _, ...h }) => h),
  showHiddenEvent: async (_calendarId: string, hiddenId: string) => { const i = hiddenEvents.findIndex(h => h.id === hiddenId); if (i >= 0) hiddenEvents.splice(i, 1); bump(); return { ok: true } },

  getRoutineChores: async (memberId: string) => chores.filter(chore => schoolworkVisible(chore) && chore.active && chore.memberId === memberId && (chore.rrule || chore.repeatGoal || ![...completions].some(([key, value]) => key.startsWith(`${chore.id}:`) && !value.pending))).map(chore => ({ id: chore.id, title: chore.title, oneTime: !chore.rrule && !chore.repeatGoal })),
  getChoreCounts: async (from: string, to: string): Promise<ChoreDateCount[]> => {
    await loadMockSchool()
    const counts: ChoreDateCount[] = []
    for (let date = from; date <= to; date = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) {
      const grouped = new Map<string | null, ChoreDateCount>()
      for (const c of chores.filter(c => schoolworkVisible(c) && c.active && (c.sourceId ? completions.has(`${c.id}:${date}`) : dueOn(c, date)))) {
        const comp = completions.get(`${c.id}:${date}`)
        if ((!comp && mockGoalProgress(c, date)?.full) || optionalOn(c, date)) continue
        const count = grouped.get(c.memberId) ?? { date, memberId: c.memberId, total: 0, remaining: 0, pending: 0, dismissed: 0 }
        count.total++
        if (!comp && choreDismissals.has(`${c.id}:${date}`)) count.dismissed!++
        else if (!comp || comp.pending) count.remaining++
        if (comp?.pending) count.pending++
        grouped.set(c.memberId, count)
      }
      counts.push(...grouped.values())
    }
    return counts
  },
  getChoresDay: async (date: string): Promise<ChoreDay[]> => {
    const plugins = await installedPlugins()
    await loadMockSchool()
    return chores.filter(c => schoolworkVisible(c) && c.active && (c.sourceId ? completions.has(`${c.id}:${date}`) : c.ongoing ? date >= (c.dueDate ?? dateKey(new Date())) : dueOn(c, date))).map(c => {
      const comp = completions.get(`${c.id}:${date}`)
      const list = c.listId ? lists.find(l => l.id === c.listId) : undefined
      const its = list ? listItems.filter(i => i.listId === list.id && (!c.memberId || !i.memberId || i.memberId === c.memberId)) : []
      const p = c.pluginId ? plugins.find(x => x.id === c.pluginId) : undefined
      const activity = c.pluginId ? { pluginId: c.pluginId, name: p?.name ?? null, emoji: p?.emoji ?? null, available: !!p?.enabled, needSeconds: (c.pluginMinutes ?? 5) * 60, doneSeconds: playtime.get(`${date}:${c.memberId}:${c.pluginId}`) ?? 0 } : null
      const rejection = comp ? null : choreRejections.get(`${c.id}:${date}`) ?? null
      return { ...c, rejection, goalProgress: mockGoalProgress(c, date), completed: !!comp && !comp.pending, pending: !!comp?.pending, dismissed: !comp && choreDismissals.has(`${c.id}:${date}`), ...(optionalOn(c, date) ? { optional: true } : settings.features.chores && date >= dateKey(new Date()) && freeTimeNeeds(c) ? { freeTime: true } : {}), completedAt: comp?.completedAt ?? null, completedBy: comp?.memberId ?? null, checklist: list ? { listId: list.id, name: list.name, total: its.length, done: its.filter(i => i.done).length } : null, activity }
    })
  },
  getChores: async () => chores.filter(c => schoolworkVisible(c) && !c.sourceId).map(c => ({ ...c })),
  createChore: async ({ memberIds, oneOf, ...body }: Partial<Chore>) => {
    const eligibleMemberIds = oneOf && (memberIds?.length ?? 0) > 1 ? memberIds! : null
    const owners = eligibleMemberIds ? [null] : memberIds ? (memberIds.length ? memberIds : [null]) : [body.memberId ?? null]
    const groupId = owners.length > 1 ? uid() : null
    const made = owners.map(memberId => ({ schoolDaysOnly: !!body.schoolDaysOnly && !body.schoolSubjectId && !body.ongoing && !body.repeatGoal, schoolSubjectId: body.schoolSubjectId ?? null, schoolKind: body.schoolSubjectId ? body.schoolKind ?? 'lesson' : null, schoolMinutes: body.schoolSubjectId ? body.schoolMinutes ?? null : null, category: body.category ?? null, ongoing: body.ongoing ?? false, id: uid(), title: body.title ?? 'New chore', emoji: body.emoji ?? '⭐', memberId, points: body.points ?? 5, repeatGoal: body.repeatGoal ?? null, rrule: body.rrule ?? null, dueDate: body.dueDate ?? null, dueTime: body.dueTime ?? null, active: true, sort: chores.length, listId: body.listId ?? null, pluginId: body.pluginId ?? null, pluginMinutes: body.pluginId ? body.pluginMinutes ?? 5 : null, needsApproval: body.needsApproval ?? null, libraryId: body.libraryId ?? null, timerMinutes: body.timerMinutes ?? null, groupId, eligibleMemberIds }))
    chores.push(...made); bump(); return made[0]
  },
  // Like the server: the copies of a chore for several people follow, and memberIds sets who has one.
  updateChore: async (id: string, { memberIds, oneOf, ...patch }: Partial<Chore>) => {
    const c = chores.find(x => x.id === id); if (!c) throw new Error('not found')
    if (memberIds) { c.eligibleMemberIds = oneOf && memberIds.length > 1 ? memberIds : null; if (c.eligibleMemberIds) memberIds = [] }
    else if (patch.memberId) c.eligibleMemberIds = null
    const { memberId: _m, sort: _s, ...shared } = patch
    for (const x of chores) if (x === c || (c.groupId && x.groupId === c.groupId)) Object.assign(x, x === c ? patch : shared)
    if (memberIds) {
      const owners = memberIds.length ? memberIds : [null]
      const group = chores.filter(x => x === c || (c.groupId && x.groupId === c.groupId)).sort((a, b) => Number(b === c) - Number(a === c))
      const groupId = owners.length > 1 ? c.groupId ?? uid() : null
      const kept = owners.map(m => group.find(x => x.memberId === m))
      const spare = group.filter(x => !kept.includes(x))
      owners.forEach((m, i) => {
        const x = kept[i] ?? spare.shift()
        if (x) Object.assign(x, { memberId: m, groupId })
        else chores.push({ ...c, id: uid(), memberId: m, groupId })
      })
      for (const x of spare) chores.splice(chores.indexOf(x), 1)
    }
    bump(); return c
  },
  orderChores: async (ids: string[]) => { ids.forEach((id, i) => { const c = chores.find(x => x.id === id); if (c) c.sort = i + 1 }); bump(); return { ok: true } },
  deleteChore: async (id: string) => {
    const c = chores.find(x => x.id === id)
    for (const x of chores.filter(x => x === c || (c?.groupId && x.groupId === c.groupId))) chores.splice(chores.indexOf(x), 1)
    bump()
  },
  getChoreLibrary: async () => library.map(libraryView).sort((a, b) => a.title.localeCompare(b.title)),
  createLibraryChore: async (body: LibraryChoreInput) => {
    const from = body.fromChoreId ? chores.find(c => c.id === body.fromChoreId) : undefined
    const row = libraryRow(body, from); library.push(row)
    if (from) from.libraryId = row.id
    bump(); return libraryView(row)
  },
  updateLibraryChore: async (id: string, body: LibraryChoreInput) => {
    const row = library.find(l => l.id === id); if (!row) throw new Error('not found')
    Object.assign(row, Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined))); bump(); return libraryView(row)
  },
  deleteLibraryChore: async (id: string) => {
    const i = library.findIndex(l => l.id === id); if (i >= 0) library.splice(i, 1)
    for (const c of chores) if (c.libraryId === id) c.libraryId = null
    bump(); return { ok: true }
  },
  assignLibraryChore: async (id: string, body: { date: string; memberId?: string | null; memberIds?: string[]; oneOf?: boolean; rrule?: string | null }) => {
    const l = library.find(x => x.id === id); if (!l) throw new Error('not found')
    const eligibleMemberIds = body.oneOf && (body.memberIds?.length ?? 0) > 1 ? body.memberIds! : null
    const owners = eligibleMemberIds ? [null] : body.memberIds ? (body.memberIds.length ? body.memberIds : [null]) : [body.memberId !== undefined ? body.memberId : l.memberId]
    const groupId = owners.length > 1 ? uid() : null
    const made: Chore[] = owners.map(memberId => ({ id: uid(), title: l.title, emoji: l.emoji ?? '⭐', memberId, points: l.points, rrule: body.rrule ?? null, dueDate: body.date, dueTime: null, active: true, sort: chores.length, listId: l.listId, pluginId: null, pluginMinutes: null, needsApproval: l.needsApproval, libraryId: l.id, groupId, eligibleMemberIds }))
    chores.push(...made); bump(); return made[0]
  },
  setChoreDismissed: async (id: string, date: string, dismissed: boolean) => {
    const key = `${id}:${date}`
    if (dismissed) choreDismissals.add(key); else choreDismissals.delete(key)
    rev++; return { ok: true }
  },
  completeChore: async (id: string, date: string, memberId?: string) => {
    let c = chores.find(x => x.id === id)
    if (c && !schoolworkVisible(c)) throw new ApiError(404, 'not found')
    if (c?.ongoing) {
      const record = { ...c, id: `${c.id}:${uid()}`, ongoing: false, sourceId: c.id, dueDate: date, dueTime: null, timerMinutes: null, rrule: null, groupId: null }
      chores.push(record); c = record; id = record.id
    }
    if (c && !completions.has(`${id}:${date}`) && mockGoalProgress(c, date)?.full) throw new Error('This goal is full for this interval.')
    if (c?.listId && (date >= todayISO() || c.sourceId)) {
      const mine = (i: ListItem) => i.listId === c.listId && (!c.memberId || !i.memberId || i.memberId === c.memberId)
      const open = listItems.filter(i => mine(i) && !i.done)
      if (open.length) throw new ApiError(409, `Checklist not finished (${open.length} left)`) // like the server
      if (lists.find(l => l.id === c.listId)?.kind === 'reusable') listItems = listItems.map(i => mine(i) ? { ...i, done: false, doneAt: null, doneBy: null } : i)
    }
    // Like the server: off a parent's device, an activity chore whose activity is gone waits for an OK.
    const gone = !!c?.pluginId && !(await installedPlugins()).some(p => p.id === c.pluginId && p.enabled)
    const key = `${id}:${date}`, prev = completions.get(key), who = memberId ?? c?.memberId ?? null
    const asks = c?.needsApproval ?? members.find(m => m.id === who)?.needsApproval
    const pending = (gone || !!asks) && !!mock.demoKid()
    // Like the server: a re-tick keeps the points it earned (moving them to whoever it names); a new
    // one earns the chore's points, the late share for a past day, or nothing while it waits.
    const points = pending ? 0 : prev && !prev.pending ? prev.points ?? 0 : date < dateKey(new Date()) ? Math.round((c?.points ?? 0) * settings.lateCompletionCredit / 100) : c?.points ?? 0
    if (prev && !prev.pending) credit(prev.memberId, -(prev.points ?? 0), date)
    credit(who, points, date)
    completions.set(key, { completedAt: new Date().toISOString(), memberId: who, pending, points }); choreDismissals.delete(key); choreRejections.delete(key); bump()
    if (c?.schoolSubjectId && !pending) (await import('./mock-school.ts')).logFromChore(c, date, who) // like the server: schoolwork logs its time
    return { ok: true, pending } // like the server's answer
  },
  // Like the server's /api/chores/pending, /approve and /reject: oldest first, paid once, "Not yet" leaves its note.
  getPendingApprovals: async (): Promise<PendingApproval[]> => [...completions].filter(([, v]) => v.pending).sort(([, a], [, b]) => a.completedAt.localeCompare(b.completedAt)).flatMap(([key, v]) => {
    const [id, date] = key.split(':'), c = chores.find(x => x.id === id)
    return c && schoolworkVisible(c) ? [{ choreId: id, schoolKind: c.schoolKind ?? null, title: c.title, emoji: c.emoji, date, memberId: v.memberId, completedAt: v.completedAt, points: date < dateKey(new Date(v.completedAt)) ? Math.round(c.points * settings.lateCompletionCredit / 100) : c.points }] : []
  }),
  approveChore: async (id: string, date: string) => {
    const p = (await mock.getPendingApprovals()).find(x => x.choreId === id && x.date === date)
    if (!p) throw new ApiError(404, 'nothing waiting for approval')
    completions.set(`${id}:${date}`, { completedAt: p.completedAt, memberId: p.memberId, points: p.points }); credit(p.memberId, p.points, date); bump()
    return { ok: true, points: p.points }
  },
  rejectChore: async (id: string, date: string, note?: string) => {
    const key = `${id}:${date}`
    if (!completions.get(key)?.pending) throw new ApiError(404, 'nothing waiting for approval')
    completions.delete(key); choreRejections.set(key, { note: note?.trim() || null, at: new Date().toISOString() }); bump()
    return { ok: true }
  },
  uncompleteChore: async (id: string, date: string) => {
    const chore = chores.find(c => c.id === id)
    if (chore && !schoolworkVisible(chore)) throw new ApiError(404, 'not found')
    const key = `${id}:${date}`, prev = completions.get(key)
    if (prev && !prev.pending) credit(prev.memberId, -(prev.points ?? 0), date)
    completions.delete(key); bump()
    if (chores.find(x => x.id === id)?.schoolSubjectId) (await import('./mock-school.ts')).unlogFromChore(id, date)
  },
  getChoreSuggestions: async (memberId?: string): Promise<ChoreSuggestion[]> => {
    const own = mock.demoKid()
    return suggestions.filter(s => (s.status === 'pending' || !s.seen) && (!(memberId ?? own) || s.memberId === (memberId ?? own)))
  },
  suggestChore: async (body: ChoreSuggestionInput): Promise<ChoreSuggestion> => {
    const today = todayISO()
    const s: ChoreSuggestion = { ...body, emoji: body.emoji ?? null, dueDate: body.done ? today : body.dueDate ?? today, id: uid(), status: 'pending', suggestedAt: new Date().toISOString(), decidedAt: null, decidedBy: null, decidedByName: null, pointsGiven: null, note: null, choreId: null }
    suggestions.push(s); saveSuggestions(); bump(); return s
  },
  answerSuggestion: async (id: string, action: 'approve' | 'decline', a: ChoreSuggestionAnswer): Promise<ChoreSuggestion> => {
    const s = suggestions.find(x => x.id === id && x.status === 'pending'); if (!s) throw new Error('nothing waiting with that id')
    // The demo is a parent's device with no owner set, so Sam answers unless "Whose device" says otherwise.
    const by = members.find(m => m.id === (demoOwner ?? 'm2'))
    Object.assign(s, { status: action === 'approve' ? 'approved' : 'declined', decidedAt: new Date().toISOString(), decidedBy: by?.id ?? null, decidedByName: by?.name ?? null, note: a.note || null })
    if (action === 'approve') {
      Object.assign(s, { pointsGiven: a.points ?? s.points, choreId: uid() })
      const c = suggestionChore(s, a)
      Object.assign(s, { rrule: c.rrule, dueTime: c.dueTime, timerMinutes: c.timerMinutes })
      chores.push(c)
      if (s.done) { completions.set(`${c.id}:${s.dueDate}`, { completedAt: s.suggestedAt, memberId: s.memberId, points: s.pointsGiven ?? 0 }); credit(s.memberId, s.pointsGiven ?? 0, s.dueDate) }
    }
    saveSuggestions(); bump(); return s
  },
  withdrawSuggestion: async (id: string) => {
    const i = suggestions.findIndex(x => x.id === id && x.status === 'pending'); if (i < 0) throw new Error('nothing waiting with that id')
    suggestions.splice(i, 1); saveSuggestions(); bump(); return { ok: true }
  },
  dismissSuggestion: async (id: string) => { const s = suggestions.find(x => x.id === id); if (s) s.seen = true; saveSuggestions(); bump(); return { ok: true } },

  // Dev fixture only - period filtering is approximate (day-count windows, no real tz/weekStart
  // math) and streak is derived from how many of the last few days have any completion for that
  // member, just enough to make the widget look alive in `npm run dev -- --mode mock`.
  getLeaderboard: async (period: LeaderboardPeriod): Promise<LeaderboardEntry[]> => {
    const days = period === 'today' ? 1 : period === 'week' ? 7 : 30
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - days + 1); cutoff.setHours(0, 0, 0, 0)
    const entries = members.filter(m => m.kind !== 'pet').map(m => {
      let points = 0, completed = 0, streak = 0
      for (const [k, v] of completions) {
        const [choreId, date] = k.split(':')
        if (v.memberId !== m.id || v.pending) continue
        if (new Date(date) < cutoff) continue
        const chore = chores.find(c => c.id === choreId)
        if (!chore) continue
        points += v.points ?? chore.points; completed++
      }
      for (const a of pointAwards) if (a.memberId === m.id && new Date(`${a.date}T00:00:00`) >= cutoff) points += a.points // bonus points: points, not chores
      for (let i = 0; i < 30; i++) {
        const d = new Date(); d.setDate(d.getDate() - i)
        const key = d.toISOString().slice(0, 10)
        const any = [...completions.entries()].some(([k, v]) => k.endsWith(`:${key}`) && v.memberId === m.id)
        if (any) streak++
        else if (i > 0) break
      }
      return { memberId: m.id, name: m.name, color: m.color, avatar: m.avatar, points, completed, streak }
    })
    entries.sort((a, b) => b.points - a.points || b.completed - a.completed || a.name.localeCompare(b.name))
    let rank = 1
    return entries.map((e, i) => {
      if (i > 0 && !(e.points === entries[i - 1].points && e.completed === entries[i - 1].completed)) rank = i + 1
      return { ...e, rank }
    })
  },

  getMilestones: async ({ memberId, archived }: { memberId?: string; archived?: boolean } = {}) => {
    const owner = demoOwner && demoOwner !== 'shared' ? demoOwner : memberId
    return milestones.filter(m => archived || m.active).map(m => ({ ...m, members: m.members.filter(p => !owner || p.memberId === owner).map(p => ({ ...p })) })).filter(m => m.members.length)
  },
  createMilestone: async (body: MilestoneInput) => {
    const { memberIds, ...definition } = body
    const now = new Date().toISOString()
    const m: Milestone = { ...definition, emoji: body.emoji ?? null, id: uid(), active: true, createdAt: now, members: memberIds.map(memberId => ({ memberId, startedAt: now, progress: 0, earnedAt: null, givenAt: null })) }
    for (const p of m.members) milestoneBaselines.set(`${m.id}:${p.memberId}`, { excluded: new Set(milestoneSources(p.memberId).keys()), initial: 0, paused: null })
    milestones.push(m); bump(); return m
  },
  updateMilestone: async (id: string, active: boolean) => {
    const m = milestones.find(m => m.id === id)
    if (m && m.active !== active) {
      for (const p of m.members) {
        const b = milestoneBaselines.get(`${id}:${p.memberId}`)!
        const current = new Set(milestoneSources(p.memberId).keys())
        if (!active) b.paused = current
        else if (b.paused) { for (const key of current) if (!b.paused.has(key)) b.excluded.add(key); b.paused = null }
      }
      m.active = active
    }
    bump(); return { ok: true }
  },
  giveMilestone: async (id: string, memberId: string) => { const p = milestones.find(m => m.id === id)?.members.find(p => p.memberId === memberId); if (p?.earnedAt && !p.givenAt) p.givenAt = new Date().toISOString(); rev++; return { ok: true } },
  getRewards: async ({ memberId, archived }: { memberId?: string; archived?: boolean } = {}) =>
    rewards.filter(r => (archived || r.active) && (!memberId || ((!r.memberIds.length || r.memberIds.includes(memberId)) && (!r.holiday || holidayShopNow().open))))
      .map(r => ({ ...r, used: memberId && r.limit ? usedOf(r, memberId) : 0 })),
  createReward: async (body: Partial<Reward>) => {
    const r: Reward = { id: uid(), title: body.title ?? 'Reward', emoji: body.emoji ?? null, cost: body.cost ?? 10, memberIds: body.memberIds ?? [], needsApproval: body.needsApproval ?? !body.freeMinutes, limit: body.limit ?? null, active: body.active ?? true, holiday: body.holiday ?? false, stock: body.stock ?? null, dropsAt: body.dropsAt ?? null, sort: rewards.length, createdAt: new Date().toISOString(), freeMinutes: body.freeMinutes ?? null, kind: body.freeMinutes ? 'freeTime' : 'item' }
    rewards.push(r); bump(); return r
  },
  updateReward: async (id: string, patch: Partial<Reward>) => {
    const r = rewards.find(x => x.id === id); if (!r) throw new Error('not found')
    Object.assign(r, patch, patch.freeMinutes !== undefined ? { kind: patch.freeMinutes ? 'freeTime' : 'item' } : {}); bump(); return { ...r }
  },
  deleteReward: async (id: string) => { rewards.splice(rewards.findIndex(r => r.id === id), 1); bump() },
  redeemReward: async (id: string, memberId: string, shares?: RewardShare[]) => {
    const r = rewards.find(x => x.id === id), m = members.find(x => x.id === memberId)
    if (!r || !m) throw new Error('not found')
    if (shares && r.freeMinutes) throw new Error("Free time goes to one person, so it can't be split.")
    // As the server: off a parent's device it waits when the reward needs an OK or it's split, and a
    // waiting split takes only the asker's share now (the rest when a grown-up says yes).
    const waits = (r.needsApproval || !!shares) && !!mock.demoKid()
    const pay = shares ?? [{ memberId, points: r.cost }]
    const now = waits && shares ? pay.filter(s => s.memberId === memberId) : pay
    if (now.some(s => members.find(x => x.id === s.memberId)!.balance < s.points)) throw new Error('Not enough points')
    if (r.limit && usedOf(r, memberId) >= r.limit.count) throw new Error(`That's all for ${r.limit.period === 'day' ? 'today' : r.limit.period === 'week' ? 'this week' : 'you'}`)
    if (r.dropsAt && Date.parse(r.dropsAt) > Date.now()) throw new Error("It isn't in the shop yet.")
    if (r.stock === 0) throw new Error('All gone. A grown-up can add more.')
    if (r.stock != null) r.stock -= 1
    const red = { ...redemption(r, memberId, waits ? 'pending' : 'approved', 0), shares: shares ?? null }
    charge(red, now)
    redemptions.unshift(red); bump()
    return { redemption: red, balance: m.balance }
  },
  getRedemptions: async ({ memberId, status }: { memberId?: string; status?: string } = {}) =>
    redemptions.filter(r => (!memberId || r.memberId === memberId || !!r.shares?.some(s => s.memberId === memberId)) && (!status || status.split(',').includes(r.status))),
  decideRedemption: async (id: string, action: 'approve' | 'decline' | 'given', note?: string) => {
    const r = redemptions.find(x => x.id === id); if (!r) throw new Error('not found')
    if (action === 'decline') {
      refund(r)
      const rw = rewards.find(x => x.id === r.rewardId); if (rw && rw.stock != null) rw.stock += 1
      Object.assign(r, { status: 'declined', note: note ?? null })
    } else if (action === 'approve') {
      // Saying yes takes the shares not paid yet, all or none.
      const unpaid = (r.shares ?? []).filter(s => !charged(r).some(e => e.memberId === s.memberId))
      const short = unpaid.find(s => members.find(m => m.id === s.memberId)!.balance < s.points)
      if (short) throw new Error(`${members.find(m => m.id === short.memberId)!.name} doesn't have ${short.points} points any more`)
      charge(r, unpaid)
      Object.assign(r, { status: 'approved' })
    } else Object.assign(r, { status: 'given' })
    bump(); return { ...r }
  },
  cancelRedemption: async (id: string) => {
    const i = redemptions.findIndex(x => x.id === id && x.status === 'pending'); if (i < 0) throw new Error('Not waiting any more')
    const m = members.find(x => x.id === redemptions[i].memberId)!
    refund(redemptions[i])
    const rw = rewards.find(x => x.id === redemptions[i].rewardId); if (rw && rw.stock != null) rw.stock += 1
    redemptions.splice(i, 1); bump()
    return { ok: true, balance: m.balance }
  },
  /** Free time rewards bought and not used yet, oldest first (mock-routine.ts starts them). */
  savedFreeTime: (memberId: string) => redemptions.filter(r => r.memberId === memberId && r.status === 'approved' && r.freeMinutes).reverse(),
  startSavedFreeTime: (id: string) => { const r = redemptions.find(x => x.id === id); if (r) Object.assign(r, { status: 'given', givenAt: new Date().toISOString() }); bump() },
  setRewardGoal: async (memberId: string, rewardId: string | null) => { goals.set(memberId, rewardId); bump(); return { rewardId } },

  // The ledger plus bonus points, newest first; earned is what the balance and spending add up to.
  getMemberPoints: async (memberId: string) => {
    const m = members.find(x => x.id === memberId); if (!m) throw new Error('not found')
    const bonus: PointEntry[] = pointAwards.filter(a => a.memberId === memberId).map(a => ({ id: a.id, memberId, amount: a.points, reason: 'bonus', ref: a.date, at: a.at, note: a.note }))
    const entries = [...ledger.filter(e => e.memberId === memberId), ...bonus].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)
    const spentTotal = -ledger.filter(e => e.memberId === memberId && (e.amount < 0 || e.reason === 'reward_refund')).reduce((n, e) => n + e.amount, 0)
    return { balance: m.balance, earnedTotal: m.balance + spentTotal, spentTotal, entries }
  },
  givePoints: async (body: { memberId: string; points: number; note?: string; date?: string }) => {
    const m = members.find(x => x.id === body.memberId); if (!m) throw new Error('member not found')
    const today = dateKey(new Date()), date = body.date ?? today
    const award: PointAward = { id: uid(), memberId: m.id, points: body.points, note: body.note?.trim() || null, date, at: new Date().toISOString() }
    pointAwards.unshift(award)
    m.balance += award.points
    if (date === today) m.pointsToday += award.points
    m.pointsWeek += award.points // ponytail: the demo doesn't check the week's start
    bump(); return { award, balance: m.balance }
  },
  deletePointAward: async (id: string) => {
    const i = pointAwards.findIndex(a => a.id === id); if (i < 0) throw new Error('no such bonus')
    const [a] = pointAwards.splice(i, 1), m = members.find(x => x.id === a.memberId)!
    m.balance -= a.points
    if (a.date === dateKey(new Date())) m.pointsToday -= a.points
    m.pointsWeek -= a.points
    bump(); return { ok: true, balance: m.balance }
  },
  getCountdown: async (): Promise<Countdown> => countdownOut(),
  askCountdown: async (memberId: string) => {
    const k = `${memberId}:${dateKey(new Date())}`
    countdownAsks.set(k, { approved: false, ...countdownAsks.get(k), asked: true }); bump()
    return { lock: countdownLockFor(memberId) }
  },
  approveCountdown: async (memberId: string) => {
    const k = `${memberId}:${dateKey(new Date())}`
    countdownAsks.set(k, { asked: false, ...countdownAsks.get(k), approved: true }); bump()
    return { ok: true }
  },
  saveCountdown: async (input: { title: string; start: string | null; days: CountdownDayInput[]; styles?: WrapStyle[]; styleOrder?: StyleOrder; gate?: CountdownGate }) => {
    countdown = { title: input.title, start: input.start, styles: input.styles ?? countdown.styles, styleOrder: input.styleOrder ?? countdown.styleOrder, gate: input.gate ?? countdown.gate, days: input.days.map(d => ({ kind: d.kind, points: d.points ?? 0, title: d.kind === 'gift' ? d.title || null : null, imageUrl: d.kind === 'gift' ? d.imageUrl || null : null, message: d.message || null })) }
    bump(); return countdownOut()
  },
  getHolidayShop: async (): Promise<HolidayShop> => holidayShopNow(),
  getCountdownWaiting: async (memberId: string): Promise<CountdownWaiting> => {
    const m = members.find(x => x.id === memberId)
    const title = countdown.title || 'Holiday Countdown'
    if (!m || m.grownUp || !countdown.start) return { title, waiting: [], days: [], lock: null }
    const openable = countdownOpenable()
    const days = dateKey(new Date()) < countdown.start ? [] : countdown.days.map((_, i) => ({ day: i + 1, date: countdownDate(i + 1), style: countdownStyles()[i],
      state: countdownOpens.has(`${memberId}:${i + 1}`) ? 'opened' as const : openable.includes(i + 1) ? 'waiting' as const : 'later' as const }))
    const waiting = days.filter(d => d.state === 'waiting').map(({ day, date, style }) => ({ day, date, style }))
    return { title, waiting, days, lock: waiting.length ? countdownLockFor(memberId) : null }
  },
  getCountdownDay: async (memberId: string, day: number): Promise<CountdownOpened> => {
    const m = members.find(x => x.id === memberId), d = countdown.days[day - 1]
    if (!m || !d || !countdownOpens.has(`${memberId}:${day}`)) throw new Error('not opened')
    return { day, date: countdownDate(day), kind: d.kind, points: d.points, title: d.title, message: d.message, image: d.imageUrl, awarded: 0, balance: m.balance }
  },
  openCountdownDay: async (memberId: string, day: number): Promise<CountdownOpened> => {
    const m = members.find(x => x.id === memberId), d = countdown.days[day - 1]
    if (!m || !d || !countdownOpenable().includes(day)) throw new Error("That day can't be opened yet.")
    if (!countdownOpens.has(`${memberId}:${day}`) && countdownLockFor(memberId)) throw new Error('Not yet.')
    const fresh = !countdownOpens.has(`${memberId}:${day}`)
    countdownOpens.add(`${memberId}:${day}`)
    const awarded = fresh ? d.points : 0 // a gift day can give points too
    if (awarded) { m.balance += awarded; ledger.unshift({ id: uid(), memberId, amount: awarded, reason: 'countdown', ref: countdownDate(day), at: new Date().toISOString() }); bump() }
    return { day, date: countdownDate(day), kind: d.kind, points: d.points, title: d.title, message: d.message, image: d.imageUrl, awarded, balance: m.balance }
  },
  getStickerPacks: async (memberId: string) => STICKER_PACKS.map(packFor(memberId)),
  checkIn: async (memberId: string) => {
    const m = members.find(x => x.id === memberId); if (!m) throw new Error('not found')
    if (!settings.checkInPoints) throw new Error('Daily check-ins are turned off')
    const date = dateKey(new Date()), key = `${memberId}:${date}`
    const awarded = checkIns.has(key) ? 0 : settings.checkInPoints
    if (awarded) { checkIns.add(key); m.balance += awarded; ledger.unshift({ id: uid(), memberId, amount: awarded, reason: 'check_in', ref: date, at: new Date().toISOString() }); bump() }
    return { date, points: settings.checkInPoints, awarded, balance: m.balance }
  },
  buyStickerPack: async (packId: string, memberId: string) => {
    const m = members.find(x => x.id === memberId)
    const base = STICKER_PACKS.find(p => p.id === packId)
    if (!m || !base) throw new Error('not found')
    const pack = packFor(memberId)(base)
    if (pack.unlocked) throw new Error('Already unlocked')
    if (m.balance < pack.price) throw new Error('Not enough points')
    m.balance -= pack.price
    if (pack.price) ledger.unshift({ id: uid(), memberId, amount: -pack.price, reason: 'sticker_pack', ref: packId, at: new Date().toISOString() })
    unlockedPacks.set(memberId, new Set([...unlockedPacks.get(memberId) ?? [], packId]))
    bump()
    return { pack: { ...pack, unlocked: true }, balance: m.balance }
  },
  getScrapbook: async (memberId: string) => scrapbook.filter(s => s.memberId === memberId).sort((a, b) => a.z - b.z).map(s => ({ ...s })),
  placeSticker: async (memberId: string, body: StickerPatch & { sticker: string }) => {
    const top = Math.max(0, ...scrapbook.filter(s => s.memberId === memberId).map(s => s.z))
    const s = { ...sticker(memberId, body.sticker, 0.5, 0.5, 1, 0, top + 1), ...body }
    scrapbook.push(s); bump(); return { ...s }
  },
  updateSticker: async (_memberId: string, id: string, body: StickerPatch) => {
    const s = scrapbook.find(x => x.id === id); if (!s) throw new Error('not found')
    Object.assign(s, body); bump(); return { ...s }
  },
  getGooglePhotos: async () => googleStatus(),
  connectGooglePhotos: async () => { googleAt = Date.now(); return googleStatus() },
  disconnectGooglePhotos: async () => { googleAt = 0; return googleStatus() },
  nextFolderPhoto: async () => ({ src: `https://picsum.photos/id/${DEMO_FOLDER[folderN++ % DEMO_FOLDER.length]}/1600/1000`, revoke: false, caption: 'Beach day' }),
  nextGooglePhoto: async (w: number, h: number) => {
    if (googleState() !== 'ready') throw new Error('Google Photos is not ready')
    return { src: `https://picsum.photos/id/${DEMO_GOOGLE[googleN++ % DEMO_GOOGLE.length]}/${w}/${h}`, revoke: false, caption: 'Demo Google Photos' }
  },
  getPhotos: async () => photos.filter(p => p.family !== false),
  photoUrl: (id: string) => photos.find(p => p.id === id)?.url ?? '',
  getPhotoQuota: async (): Promise<PhotoQuota> => ({ count: photos.length, bytes: photos.reduce((n, p) => n + p.bytes, 0), usedBytes: photos.reduce((n, p) => n + p.bytes, 0), memoryPhotos: photos.filter(p => p.family === false).length, ...PHOTO_LIMITS }),
  uploadPhoto: async (blob: Blob, width: number, height: number, caption?: string, family = true) => {
    const p: Photo = { id: uid(), caption: caption?.trim() || null, mime: blob.type, width, height, bytes: blob.size, memberId: null, createdAt: new Date().toISOString(), url: URL.createObjectURL(blob), family }
    photos.unshift(p); bump(); return p
  },
  setMemberPicture: async (id: string, blob: Blob) => {
    const m = members.find(x => x.id === id); if (!m) throw new Error('not found')
    m.picture = URL.createObjectURL(blob); bump(); return { picture: m.picture }
  },
  updatePhoto: async (id: string, body: { caption?: string | null; memberId?: string | null }) => {
    const p = photos.find(x => x.id === id); if (!p) throw new Error('not found')
    if (body.caption !== undefined) p.caption = body.caption?.trim() || null
    if (body.memberId !== undefined) p.memberId = body.memberId
    bump(); return { ...p }
  },
  importPhotos: async () => ({ imported: 0, skipped: 0 }),
  getColoringPages: async () => [...coloringPages],
  addColoringPage: async (png: Blob, width: number, height: number, name: string) => {
    const p: FamilyColoringPage = { id: uid(), name: name.trim() || 'Coloring page', width, height, createdAt: new Date().toISOString(), url: URL.createObjectURL(png) }
    coloringPages.unshift(p); bump(); return p
  },
  deleteColoringPage: async (id: string) => { const i = coloringPages.findIndex(x => x.id === id); if (i >= 0) coloringPages.splice(i, 1); bump(); return { ok: true } },
  deletePhoto: async (id: string) => { const i = photos.findIndex(x => x.id === id); if (i >= 0) photos.splice(i, 1); bump(); return { ok: true } },
  removeSticker: async (_memberId: string, id: string) => { const i = scrapbook.findIndex(x => x.id === id); if (i >= 0) scrapbook.splice(i, 1); bump() },

  getCategories: async () => [...categories].sort((a, b) => a.sort - b.sort),
  createCategory: async (body: Partial<Category>): Promise<Category> => {
    const nc: Category = { id: uid(), name: body.name ?? 'New category', emoji: body.emoji ?? null, color: body.color ?? '#FF9E7A', keywords: body.keywords ?? [], sort: categories.length, createdAt: new Date().toISOString() }
    categories.push(nc); bump(); return nc
  },
  updateCategory: async (id: string, patch: Partial<Category>) => {
    const c = categories.find(x => x.id === id); if (!c) throw new Error('not found')
    Object.assign(c, patch); bump(); return c
  },
  deleteCategory: async (id: string) => {
    const i = categories.findIndex(x => x.id === id); if (i >= 0) categories.splice(i, 1)
    events.forEach(e => { if (e.categoryId === id) { e.categoryId = null; e.categorySource = null } })
    calendars.forEach(c => { if (c.categoryId === id) c.categoryId = null })
    bump()
  },
  reorderCategories: async (ids: string[]) => {
    ids.forEach((id, idx) => { const c = categories.find(x => x.id === id); if (c) c.sort = idx })
    bump(); return { ok: true }
  },

  getKeys: async (): Promise<ApiKey[]> => mockKeys.map(k => ({ ...k })),
  createKey: async (name: string) => {
    const id = uid()
    const k: ApiKey = { id, name, prefix: 'kw_' + uid().slice(0, 4), scope: 'admin', createdAt: new Date().toISOString(), lastUsedAt: null, owner: 'shared', kind: null }
    mockKeys.push(k)
    return { id, name, key: 'kw_' + uid().replace(/-/g, '').slice(0, 24) }
  },
  renameKey: async (id: string, name: string): Promise<ApiKey> => {
    const k = mockKeys.find(x => x.id === id)
    if (k) k.name = name
    return k ? { ...k } : { id, name, prefix: 'kw_' + id.slice(0, 4), scope: 'display', createdAt: new Date().toISOString(), lastUsedAt: null, owner: 'shared' }
  },
  setKeyKind: async (id: string, device: { kind: NonNullable<ApiKey['kind']>; owner?: string }): Promise<ApiKey> => {
    const k = mockKeys.find(x => x.id === id)
    if (!k) throw new Error('not found')
    Object.assign(k, { kind: device.kind, owner: device.owner ?? 'shared' })
    for (const w of mockKeys) if (w.parentKeyId === id) w.owner = k.owner // widgets follow their device
    return { ...k }
  },
  deleteKey: async (id: string) => {
    mockKeys = mockKeys.filter(k => k.id !== id && k.parentKeyId !== id)
  },

  getLists: async (archived?: boolean) => lists.filter(l => archived ? true : !l.archived).sort(byListOrder),
  // Like the server: skip food already open there; reuse the last shelf life (got on to use-by) from today.
  stockPantry: async (listId: string, items: { title: string; quantity: string | null }[]) => {
    const today = dateKey(new Date()), pantry = new Set(lists.filter(l => l.purpose === 'pantry').map(l => l.id))
    const have = new Set(listItems.filter(i => i.listId === listId && !i.done).map(i => itemKey(i.title)))
    const skipped: string[] = [], adding: ListItemInput[] = []
    for (const { title, quantity } of items) {
      if (have.has(itemKey(title))) { skipped.push(title); continue }
      have.add(itemKey(title))
      const last = listItems.filter(i => pantry.has(i.listId) && i.gotOn && i.dueDate && i.dueDate >= i.gotOn && itemKey(i.title) === itemKey(title)).sort((a, b) => b.gotOn!.localeCompare(a.gotOn!))[0]
      const days = last ? (Date.parse(last.dueDate!) - Date.parse(last.gotOn!)) / 86_400_000 : null
      const due = days === null ? null : (() => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) })()
      adding.push({ title, quantity, gotOn: today, dueDate: due, category: null })
    }
    return { added: adding.length ? await mock.addListItems(listId, adding) : [], skipped }
  },
  pantryFood: (id: string) => {
    const item = listItems.find(i => i.id === id && !i.done)
    const list = item && lists.find(l => l.id === item.listId && l.purpose === 'pantry' && !l.archived)
    return item && list ? { id, listId: list.id, title: item.title, quantity: item.quantity, useBy: item.dueDate,
      memberId: item.memberId, listMemberIds: list.memberIds, occasion: !!list.startsOn } : null
  },
  pantryLinksOn: () => settings.features.lists && settings.features.meals,
  // Simple demo ingredient matches; the server handles food matching and recipe ranking.
  getPantrySuggestions: async (days = 7): Promise<PantrySuggestions> => {
    const today = dateKey(new Date())
    const { mockMealRequest, mockPantryPlannedFor } = await import('./mock-meals.ts')
    const pantry: PantryItem[] = (settings.features.lists ? listItems : []).flatMap(i => {
      const food = mock.pantryFood(i.id)
      if (!food) return []
      const when = expiryStatus(i.dueDate, today)
      return [{ ...food, listName: lists.find(l => l.id === i.listId)!.name, kept: i.category, gotOn: i.gotOn ?? null,
        daysLeft: when?.daysLeft ?? null, status: when?.status ?? null, plannedFor: mockPantryPlannedFor(i.id) }]
    }).sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.title.localeCompare(b.title))
    const expiring = pantry.filter(i => i.daysLeft !== null && i.daysLeft <= days)
    const available = expiring.filter(i => !i.plannedFor)
    const recipes = settings.features.meals ? await mockMealRequest('api/recipes', {}) as Recipe[] : []
    const exact = recipes.filter(r => !r.archived && (r.kind ?? 'meal') === 'meal').flatMap(recipe => {
      const kitOnHand = hasArrivedRecipeKit(recipe.kits, today)
      const uses = available.flatMap(item => {
        const ingredient = recipe.ingredients.find(i => (!kitOnHand || i.qualifier !== KIT_QUALIFIER) && i.name.toLowerCase().includes(item.title.toLowerCase()))
        return ingredient ? [{ ...item, ingredient: ingredient.name }] : []
      })
      return uses.length ? [{ recipe: { id: recipe.id, name: recipe.name, imageUrl: recipe.imageUrl ?? null, totalMinutes: recipe.totalMinutes ?? null, rating: recipe.rating?.average ?? null }, score: 1, uses, alsoHave: [], missing: [] }] : []
    })
    const suggestions = exact.slice(0, 10)
    const similar = similarRecipes(recipes, available, new Set(exact.map(s => s.recipe.id)), today)
    const used = new Set(suggestions.flatMap(s => s.uses.map(u => u.id)))
    return { today, days, expiring, suggestions, unmatched: available.filter(i => !used.has(i.id)), ...(similar.length ? { similar } : {}) }
  },
  reorderLists: async (ids: string[]) => {
    reorderWithin(lists, ids).forEach((id, i) => { lists.find(l => l.id === id)!.sort = i })
    bump(); return { ok: true }
  },
  createList: async (body: Partial<List>): Promise<List> => {
    const nl: List = {
      id: uid(), name: body.name ?? 'New list', emoji: body.emoji ?? '📝', color: body.color ?? '#FF9E7A',
      kind: body.kind ?? 'todo', purpose: body.kind === 'todo' || !body.kind ? body.purpose ?? null : null, restock: (body.kind === 'todo' || !body.kind) && body.purpose === 'pantry' && !!body.restock, catalog: body.kind === 'shopping' ? body.catalog ?? 'groceries' : null, memberIds: body.memberIds ?? [], groupBy: body.groupBy ?? (body.kind === 'shopping' ? 'aisle' : body.purpose === 'pantry' ? 'category' : 'none'), sortBy: body.sortBy ?? (body.kind === 'shopping' ? 'aisle' : body.purpose === 'pantry' ? 'due' : 'manual'),
      keepChecked: body.keepChecked ?? body.kind !== 'todo',
      sort: Math.max(-1, ...lists.map(l => l.sort)) + 1, archived: false, createdAt: new Date().toISOString(), itemCount: 0, openCount: 0,
      startsOn: body.purpose === 'pantry' ? body.startsOn ?? null : null, endsOn: body.purpose === 'pantry' ? body.endsOn ?? null : null,
    }
    lists.push(nl); bump(); return nl
  },
  getList: async (id: string, store?: string) => {
    const l = lists.find(x => x.id === id); if (!l) throw new Error('not found')
    const ownOrder = aisleOrder.filter(o => o.catalog === catalogOf(id)).map(({ store, aisles }) => ({ store, aisles })) // the list type's own
    const order = aisleOrderMap({ aisleOrder: ownOrder })
    const plannedFor = l.purpose === 'pantry' ? (await import('./mock-meals.ts')).mockPantryPlannedFor : undefined
    const items = listItems.filter(i => i.listId === id).sort(compareItems(l.sortBy, dateKey(new Date()), { keepChecked: l.keepChecked, aisleOrder: order }))
      .map(i => ({ ...i, plannedFor: plannedFor?.(i.id), noteCount: noteCount('list_item', i.id), ...(l.kind === 'shopping' ? { places: placesOf(i.title, catalogOf(id)) } : {}) }))
    const groups = listGroups.filter(g => g.name) // per-list groups aren't keyed by list in this fixture; kept simple for demo
    const known = [...listItems, ...remembered].filter(inCatalog(catalogOf(id)))
    const uniq = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))].sort()
    const defaultStore = settings[DEFAULT_STORE_KEY[catalogOf(id)]] ?? null
    const stores = uniq([...known.map(i => i.store), ...ownOrder.map(o => o.store)]).sort((a, b) => Number(b === defaultStore) - Number(a === defaultStore))
    const categories = uniq(known.map(i => i.category))
    const aisles = [...new Map([...known.filter(i => i.aisle).map(i => ({ store: i.store, aisle: i.aisle! })), ...ownOrder.flatMap(o => o.aisles.map(aisle => ({ store: o.store, aisle })))]
      .map(a => [`${a.store}|${a.aisle}`, a])).values()]
    // Like the server: suggestions only on shopping lists.
    const suggestions = l.kind === 'shopping' ? { stores, categories, aisles, items: nameSuggestions(catalogOf(id)), defaultStore: defaultStore && stores.includes(defaultStore) ? defaultStore : null } : { stores: [], categories: [], aisles: [] }
    // A one-store trip: the other type's lists' items for that store (the server's alsoAtStore, roughly).
    const alsoAtStore = !store || l.kind !== 'shopping' ? undefined : lists
      .filter(o => o.id !== id && o.kind === 'shopping' && !o.archived && catalogOf(o.id) !== catalogOf(id))
      .flatMap(o => listItems.filter(i => i.listId === o.id && (i.store === store || (!i.store && placesOf(i.title, catalogOf(o.id)).some(p => p.store === store))))
        .map(i => ({ ...i, listName: o.name, places: placesOf(i.title, catalogOf(o.id)).filter(p => p.store === store) })))
    return { list: l, items, groups, suggestions, aisleOrder: ownOrder, ...(alsoAtStore ? { alsoAtStore } : {}) }
  },
  updateList: async (id: string, patch: Partial<List>) => {
    const l = lists.find(x => x.id === id); if (!l) throw new Error('not found')
    // One default per shopping type, like the server.
    if (patch.isDefault) for (const o of lists) if (o.id !== id && o.kind === 'shopping' && (o.catalog ?? 'groceries') === (l.catalog ?? 'groceries')) o.isDefault = false
    // Like the server: becoming or leaving a pantry list takes that view; only a to-do list is one.
    const wasPantry = l.purpose === 'pantry'
    Object.assign(l, patch, patch.kind && patch.kind !== 'shopping' ? { catalog: null } : patch.kind === 'shopping' && !l.catalog ? { catalog: patch.catalog ?? 'groceries' } : {})
    if (l.kind !== 'todo') l.purpose = null
    if (l.purpose !== 'pantry') Object.assign(l, { restock: false, startsOn: null, endsOn: null })
    if (wasPantry && (l.archived || l.startsOn || l.purpose !== 'pantry')) {
      (await import('./mock-meals.ts')).releaseMockFood(listItems.filter(i => i.listId === id).map(i => i.id))
    }
    if ((l.purpose === 'pantry') !== wasPantry) {
      const view: Pick<List, 'groupBy' | 'sortBy'> = l.purpose === 'pantry' ? { groupBy: 'category', sortBy: 'due' } : l.kind === 'shopping' ? { groupBy: 'aisle', sortBy: 'aisle' } : { groupBy: 'none', sortBy: 'manual' }
      Object.assign(l, { groupBy: patch.groupBy ?? view.groupBy, sortBy: patch.sortBy ?? view.sortBy }) // unless the request sets them
    }
    bump(); return l
  },
  deleteList: async (id: string) => {
    const i = lists.findIndex(x => x.id === id); if (i >= 0) lists.splice(i, 1)
    listItems = listItems.filter(x => x.listId !== id); bump()
  },
  // Demo scanning: the family's names learned from adds, else a few products standing in for Open Food Facts.
  lookupBarcode: async (_listId: string, code: string): Promise<BarcodeLookup | null> =>
    demoBarcodes.has(code) ? { title: demoBarcodes.get(code)!, source: 'family' } : DEMO_PRODUCTS[code] ? { title: DEMO_PRODUCTS[code][0], source: DEMO_PRODUCTS[code][1] } : null,
  addListItems: async (listId: string, body: ListItemInput | ListItemInput[]): Promise<ListItem[]> => {
    const inputs = Array.isArray(body) ? body : [body]
    for (const input of inputs) if (input.barcode) demoBarcodes.set(input.barcode, input.title.trim())
    const maxSort = Math.max(-1, ...listItems.filter(i => i.listId === listId).map(i => i.sort))
    const created = inputs.map((input, idx) => {
      // "remembers where things go" (shopping lists): omitted store/category/aisle (undefined) come
      // from the most recently updated same-name item, even a checked-out one; null means "none".
      const shopping = lists.find(l => l.id === listId)?.kind === 'shopping'
      const known = shopping ? [...listItems, ...remembered].filter(inCatalog(catalogOf(listId))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).filter(i => sameName(i.title, input.title)) : []
      const store = input.store !== undefined ? input.store : (known[0]?.store ?? null)
      const item: ListItem = {
        id: input.id ?? uid(), listId, title: input.title.trim(), notes: input.notes ?? null,
        quantity: input.quantity ?? null,
        store,
        category: input.category !== undefined ? input.category : (known[0]?.category ?? null),
        aisle: input.aisle !== undefined ? input.aisle : (known.find(i => i.store === store)?.aisle ?? null),
        gotOn: input.gotOn ?? null, memberId: input.memberId ?? null, forMemberIds: input.forMemberIds ?? [], onSale: !!input.onSale, dueDate: input.dueDate ?? null, eventId: input.eventId ?? null,
        priority: input.priority ?? 'normal',
        done: false, doneAt: null, doneBy: null, sort: maxSort + 1 + idx,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        steps: (input.steps ?? []).map((title, sort) => ({ id: uid(), title: title.trim(), done: false, sort })), stepsDone: 0, stepsTotal: 0,
      }
      return withStepCounts(item)
    })
    listItems.push(...created); recomputeListCounts(listId); bump(); return created
  },
  updateListItem: async (listId: string, itemId: string, { aisleStore, pantryAction, ...patch }: ListItemPatch) => {
    const i = listItems.find(x => x.id === itemId && x.listId === listId); if (!i) throw new Error('not found')
    // A trip's aisle: remembered for that store; the item takes it only if planned there or anywhere.
    if (aisleStore && patch.aisle !== undefined) {
      if (patch.aisle) { seenAt(i.title, aisleStore, patch.aisle, listId); remembered.at(-1)!.updatedAt = iso() }
      const planned = patch.store !== undefined ? patch.store : i.store
      if (planned && planned !== aisleStore) delete patch.aisle
    }
    // Like the server: a pantry list with restock on puts used-up food on the grocery list (default,
    // else first), unless it's open there already; unticking takes back the one it added, if not bought.
    const from = lists.find(l => l.id === listId)
    const pantry = from?.purpose === 'pantry'
    const mealLinks = pantry && (pantryAction || patch.done === true) ? await import('./mock-meals.ts') : null
    const stale = () => new ApiError(409, t('This food changed. Refresh and try again.'))
    if (pantryAction) {
      if (!pantry || from.archived || !settings.features.lists) throw stale()
      if (pantryAction.action === 'undo') {
        if (!i.done || i.pantryUndoId !== pantryAction.undoId) throw stale()
        patch.done = false
      } else {
        if (i.done) throw stale()
        if (pantryAction.action === 'used' && pantryAction.reviewId && !mealLinks?.canReviewMockFood(pantryAction.reviewId, itemId)) throw stale()
        if (pantryAction.action === 'date') patch.dueDate = pantryAction.useBy
        else patch.done = true
      }
    }
    if (patch.done && !i.done) mealLinks?.releaseMockFood([itemId])
    if (patch.done && !i.done && from?.startsOn && from.endsOn) i.hadAt ??= iso()
    if (patch.done !== undefined && !!patch.done !== i.done && pantry && (patch.done ? from.restock && pantryAction?.action !== 'tossed' : restocked.has(i.id))) {
      if (patch.done) {
        const target = lists.filter(l => l.kind === 'shopping' && (l.catalog ?? 'groceries') === 'groceries' && !l.archived).sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || byListOrder(a, b))[0]
        if (target && !listItems.some(x => x.listId === target.id && !x.done && itemKey(x.title) === itemKey(i.title))) {
          const [added] = await mock.addListItems(target.id, { title: i.title })
          restocked.set(i.id, added.id)
        }
      } else if (restocked.has(i.id)) {
        const back = listItems.find(x => x.id === restocked.get(i.id) && !x.done)
        if (back) { listItems = listItems.filter(x => x !== back); recomputeListCounts(back.listId) }
        restocked.delete(i.id)
      }
    }
    if (patch.done !== undefined) {
      i.doneAt = patch.done ? new Date().toISOString() : null
      i.doneBy = patch.done ? (patch.doneBy ?? null) : null
      i.checkedBy = patch.done && patch.doneBy ? { memberId: patch.doneBy } : null // the demo doesn't know whose device this is
    }
    if (pantry && (patch.done !== undefined || patch.title !== undefined || patch.quantity !== undefined || patch.dueDate !== undefined)) {
      i.pantryUndoId = patch.done && pantryAction ? uid() : undefined
    }
    Object.assign(i, patch, { updatedAt: new Date().toISOString() })
    if (i.done) i.onSale = false // a sale ends at check-off
    if (patch.done !== undefined) { i.steps.forEach(st => { st.done = !!patch.done }); withStepCounts(i) }
    recomputeListCounts(listId); bump(); return i
  },
  // Demo lookup: a few classics, no network. picsum stands in for the covers (the demo CSP allows it).
  searchBooks: async (q: string): Promise<BookResult[]> => DEMO_BOOKS.filter(b => `${b.title} ${b.author} ${b.isbn ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())).map(({ isbn: _isbn, ...b }) => b),
  getTrackers: async (kind: TrackerKind) => trackers.filter(t => t.kind === kind).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
  addTracker: async (body: TrackerInput & { kind: TrackerKind }) => {
    const t = tracker(body.kind, body.memberId ?? null, body.date ?? todayISO(), body.title?.trim() || null, trackerData(body.kind, body.data ?? {}), body.photoId ?? null)
    t.createdAt = t.updatedAt = new Date().toISOString()
    shelveMock(t); trackers.push(t); settleMockPhoto(t, body.photoFamily); bump(); return t
  },
  updateTracker: async (id: string, body: TrackerInput) => {
    const t = trackers.find(x => x.id === id)
    if (!t) throw new Error('not found')
    Object.assign(t, {
      ...(body.memberId !== undefined && { memberId: body.memberId }), ...(body.date && { date: body.date }),
      ...(body.title !== undefined && { title: body.title?.trim() || null }), ...(body.photoId !== undefined && { photoId: body.photoId }),
      ...(body.memberId !== undefined && { formerMember: null }),
      data: body.logDay && t.kind === 'reading'
        ? (() => { const d = t.data as ReadingData; const r = setLogDay(d, body.logDay.date, body.logDay.amount); return { ...d, ...body.data, [d.format === 'audiobook' ? 'minutesListened' : 'pagesRead']: r.at, log: r.log } })()
        : demoLog(t.kind, t.data as unknown as Record<string, unknown>, trackerData(t.kind, { ...t.data, ...body.data })), updatedAt: new Date().toISOString(),
    })
    shelveMock(t); settleMockPhoto(t, body.photoFamily); bump(); return { ...t }
  },
  getLibrary: async (q?: { q?: string; unread?: boolean; lent?: boolean; borrowed?: boolean; returned?: boolean; wanted?: boolean; location?: string }): Promise<LibraryBook[]> => {
    const needle = q?.q?.trim().toLowerCase()
    const books = bookLibrary.map(withReaders)
      .filter(b => (q?.returned ? !!b.returnedOn : !b.returnedOn) && (q?.wanted ? !!b.wanted : !b.wanted) && (!q?.borrowed || !!b.borrowedFrom))
      .filter(b => !needle || [b.title, b.author, b.series, b.location, b.lentTo, b.borrowedFrom, ...b.genres].some(v => v?.toLowerCase().includes(needle)))
      .filter(b => (!q?.unread || !b.readers.length) && (!q?.lent || b.lentTo) && (!q?.location || b.location === q.location))
      .sort((a, b) => (a.series ?? a.title).localeCompare(b.series ?? b.title, undefined, { sensitivity: 'base' }) || Number(a.seriesNumber ?? 0) - Number(b.seriesNumber ?? 0) || a.title.localeCompare(b.title))
    return q?.borrowed ? books.sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999')) : books
  },
  // Demo lookups by ISBN come from the demo book search's ISBNs.
  addToLibrary: async (input: LibraryBookInput): Promise<LibraryBook> => {
    const have = input.isbn ? bookLibrary.find(b => b.isbn === input.isbn) : undefined
    if (have) throw new Error(`Already in the library: ${have.title}`)
    const found = !input.title && input.isbn ? DEMO_BOOKS.find(b => b.isbn === input.isbn) : undefined
    if (!input.title && !found) throw new Error("Couldn't find that book")
    const { workKey: _w, ...fields } = input
    const book = libraryBook(uid(), (input.title ?? found!.title).trim(), input.author ?? found?.author ?? '', { ...(found && { pages: found.pages ?? null, coverUrl: found.coverUrl ?? null, year: found.year ?? null }), ...fields, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    bookLibrary.push(book); bump(); return withReaders(book)
  },
  updateLibraryBook: async (id: string, changes: LibraryBookInput): Promise<LibraryBook> => {
    const b = bookLibrary.find(x => x.id === id); if (!b) throw new Error('not found')
    const { workKey: _w, ...fields } = changes
    // Lent: dated today unless given; back home clears the date, like the server.
    const lentOn = changes.lentTo === null || changes.lentTo === '' ? null : changes.lentOn ?? (changes.lentTo && changes.lentTo !== b.lentTo ? todayISO() : b.lentOn)
    Object.assign(b, fields, { lentTo: changes.lentTo !== undefined ? changes.lentTo || null : b.lentTo, lentOn, updatedAt: new Date().toISOString() })
    if (changes.borrowedFrom === null || changes.borrowedFrom === '') Object.assign(b, { borrowedFrom: null, dueOn: null, returnedOn: null }) // made our own
    if (changes.borrowedFrom) b.wanted = false // borrowing it: had, for now
    bump(); return withReaders(b)
  },
  // Demo lookups fill empty details from the demo book search, like the server (book-details.ts).
  lookUpLibraryBook: async (id: string): Promise<LibraryBook> => {
    const b = bookLibrary.find(x => x.id === id); if (!b) throw new Error('not found')
    const found = DEMO_BOOKS.find(d => d.title.toLowerCase() === b.title.toLowerCase())
    b.lookedUpAt = new Date().toISOString()
    if (!found) throw new Error("Open Library doesn't know this book")
    Object.assign(b, { isbn: b.isbn ?? found.isbn ?? null, pages: b.pages ?? found.pages ?? null, year: b.year ?? found.year ?? null, coverUrl: b.coverUrl ?? found.coverUrl ?? null, lexile: b.lexile ?? found.lexile ?? null, genres: b.genres.length ? b.genres : found.genres ?? [], workKey: found.workKey ?? null, updatedAt: new Date().toISOString() })
    bump(); return withReaders(b)
  },
  deleteLibraryBook: async (id: string) => { const i = bookLibrary.findIndex(x => x.id === id); if (i >= 0) bookLibrary.splice(i, 1); bump() },
  deleteTracker: async (id: string) => { const i = trackers.findIndex(x => x.id === id); if (i >= 0) trackers.splice(i, 1); bump() },
  getNotes: async (target: NoteTarget) => notes.filter(n => `${n.targetType}:${n.targetId}` === target),
  addNote: async (target: NoteTarget, body: string, memberId: string | null): Promise<Note> => {
    const [targetType, targetId] = target.split(/:(.*)/) as [Note['targetType'], string]
    const n: Note = { id: uid(), targetType, targetId, memberId, body: body.trim(), createdAt: iso(), updatedAt: iso() }
    notes.push(n); bump(); return n
  },
  updateNote: async (id: string, body: string) => {
    const n = notes.find(x => x.id === id); if (!n) throw new Error('not found')
    Object.assign(n, { body: body.trim(), updatedAt: iso() }); bump(); return n
  },
  deleteNote: async (id: string) => { notes = notes.filter(n => n.id !== id); bump() },
  moveListItems: async (listId: string, itemIds: string[], toListId: string) => {
    const moved = listItems.filter(i => i.listId === listId && itemIds.includes(i.id))
    const top = Math.max(-1, ...listItems.filter(i => i.listId === toListId).map(i => i.sort))
    const occasion = (id: string) => !!lists.find(l => l.id === id)?.endsOn
    // Like the server: into an occasion remembers where it came from; out of one forgets it.
    if (moved.length && listId !== toListId) (await import('./mock-meals.ts')).releaseMockFood(moved.map(i => i.id))
    moved.forEach((i, n) => Object.assign(i, { listId: toListId, sort: top + 1 + n, updatedAt: iso(), fromListId: !occasion(toListId) ? null : occasion(listId) ? i.fromListId ?? null : listId }))
    recomputeListCounts(listId); recomputeListCounts(toListId); bump(); return moved
  },
  getPantryRecent: async (days = 14) => {
    const today = dateKey(new Date()), since = dateKey(new Date(Date.now() - (days - 1) * 86_400_000))
    const open = lists.filter(l => l.purpose === 'pantry' && !l.archived).map(l => l.id)
    const items = listItems.filter(i => open.includes(i.listId) && !i.done && i.gotOn && i.gotOn >= since && i.gotOn <= today)
      .sort((a, b) => b.gotOn!.localeCompare(a.gotOn!) || a.title.localeCompare(b.title))
    const receipts: PantryReceipt[] = []
    for (const i of items) {
      const who = i.addedBy ?? null
      let r = receipts.find(x => x.gotOn === i.gotOn && JSON.stringify(x.addedBy) === JSON.stringify(who))
      if (!r) receipts.push(r = { gotOn: i.gotOn!, addedBy: who, items: [] })
      const when = expiryStatus(i.dueDate, today)
      r.items.push({ id: i.id, listId: i.listId, listName: lists.find(l => l.id === i.listId)!.name, title: i.title, quantity: i.quantity, kept: i.category, useBy: i.dueDate, gotOn: i.gotOn, daysLeft: when?.daysLeft ?? null, status: when?.status ?? null, fromListId: i.fromListId ?? null })
    }
    return { today, receipts }
  },
  // Like the server: counts down while it's still what this screen showed; the last one ticks it.
  hadOne: async (listId: string, itemId: string, quantity: string | null) => {
    const i = listItems.find(x => x.id === itemId && x.listId === listId); if (!i) throw new Error('not found')
    if (!i.done && (i.quantity?.trim() || null) === (quantity?.trim() || null)) {
      i.hadAt ??= iso()
      const m = quantity?.trim().match(/^(x\s*)?(\d{1,6})$/i), n = m ? Number(m[2]) : 0
      if (n > 1) Object.assign(i, { quantity: `${m![1] ?? ''}${n - 1}`, updatedAt: iso() })
      else Object.assign(i, { done: true, doneAt: iso(), checkedBy: { memberId: 'm1' }, updatedAt: iso() })
      recomputeListCounts(listId); bump()
    }
    return { ...i }
  },
  finishLeftovers: async (listId: string, gone: string[], keep: string[]) => {
    const homes = lists.filter(l => l.purpose === 'pantry' && !l.archived && !l.endsOn).sort(byListOrder)
    const open = listItems.filter(i => i.listId === listId && !i.done)
    let g = 0, k = 0
    for (const i of open) {
      if (gone.includes(i.id)) { Object.assign(i, { done: true, doneAt: iso(), checkedBy: { memberId: 'm1' } }); g++ }
      else if (keep.includes(i.id) && homes.length) { Object.assign(i, { listId: homes.find(h => h.id === i.fromListId)?.id ?? homes[0].id, fromListId: null }); k++ }
    }
    const l = lists.find(x => x.id === listId)!
    l.archived = !listItems.some(i => i.listId === listId && !i.done)
    for (const id of new Set([listId, ...homes.map(h => h.id)])) recomputeListCounts(id)
    bump(); return { gone: g, kept: k, archived: l.archived }
  },
  deleteListItem: async (listId: string, itemId: string) => {
    const i = listItems.findIndex(x => x.id === itemId && x.listId === listId)
    if (i >= 0) { (await import('./mock-meals.ts')).releaseMockFood([itemId]); listItems.splice(i, 1) }
    recomputeListCounts(listId); bump()
  },
  clearListCompleted: async (listId: string, itemIds?: string[], store?: string) => {
    const before = listItems.length
    const gone = (i: ListItem) => i.listId === listId && i.done && (!itemIds || itemIds.includes(i.id))
    // Bought on a trip: remembered at that store, keeping the aisle known there.
    remembered.push(...listItems.filter(gone).map(i => ({ ...i, updatedAt: iso(), ...(store ? { store, aisle: placesOf(i.title, catalogOf(listId)).find(p => p.store === store)?.aisle ?? null } : {}) })))
    listItems = listItems.filter(i => !gone(i))
    recomputeListCounts(listId); bump()
    return { deleted: before - listItems.length }
  },
  renameListValue: async ({ field, from, to, store, catalog }: { field: 'store' | 'category' | 'aisle'; from: string; to: string | null; store?: string | null; catalog?: ListCatalog }) => {
    let updated = 0
    for (const i of [...listItems, ...remembered].filter(i => !catalog || inCatalog(catalog)(i))) {
      if (i[field] !== from || (field === 'aisle' && i.store !== (store ?? null))) continue
      i[field] = to; if (listItems.includes(i)) updated++
    }
    const mine = (o: { catalog: ListCatalog }) => !catalog || o.catalog === catalog
    if (field === 'store') {
      aisleOrder = to ? aisleOrder.map(o => o.store === from && mine(o) ? { ...o, store: to } : o) : aisleOrder.filter(o => o.store !== from || !mine(o))
      for (const c of catalog ? [catalog] : (['groceries', 'shopping'] as const)) if (settings[DEFAULT_STORE_KEY[c]] === from) settings[DEFAULT_STORE_KEY[c]] = to
    }
    if (field === 'aisle') aisleOrder = aisleOrder.map(o => o.store !== (store ?? null) || !mine(o) ? o : { ...o, aisles: to ? o.aisles.map(a => a === from ? to : a) : o.aisles.filter(a => a !== from) })
    bump(); return { updated }
  },
  // The catalogs (one per shopping list type): seeded from what's remembered above, then edited on their own (roughly the server's).
  getRemembered: async (catalog: ListCatalog) => [...mockCatalog(catalog).values()].sort((a, b) => a.title.localeCompare(b.title)).map(i => ({ ...i, places: [...i.places] })),
  addRemembered: async (catalog: ListCatalog, body: RememberedItemInput & { title: string }) => {
    const key = itemKey(body.title), cat = mockCatalog(catalog)
    if (cat.has(key)) throw new Error(`Already in the catalog as ${cat.get(key)!.title}`)
    cat.set(key, { key, title: body.title.trim(), uses: 0, lastUsed: iso(), category: null, places: [], lastStore: null, tags: [] })
    return mock.updateRemembered(catalog, key, body)
  },
  updateRemembered: async (catalog: ListCatalog, key: string, body: RememberedItemInput) => {
    const cat = mockCatalog(catalog), was = cat.get(key)
    if (!was) throw new Error('not found')
    const to = body.title ? itemKey(body.title) : key
    if (to !== key && cat.has(to)) throw new Error(`Already in the catalog as ${cat.get(to)!.title}`)
    const places = body.places ? body.places.map(p => ({ ...p, updatedAt: was.places.find(w => w.store === p.store)?.updatedAt ?? iso() })).sort((a, b) => a.store.localeCompare(b.store)) : was.places
    const item: RememberedItem = { ...was, key: to, title: body.title?.trim() ?? was.title, category: body.category !== undefined ? body.category : was.category, places,
      tags: body.tags ? tagsInput(body.tags, [...cat.values()].filter(i => i.key !== key).flatMap(i => i.tags)) : was.tags,
      lastStore: places.some(p => p.store === was.lastStore) ? was.lastStore : places[0]?.store ?? null }
    cat.delete(key); cat.set(to, item)
    const listId = lists.find(l => l.kind === 'shopping' && catalogOf(l.id) === catalog)?.id ?? 'l1'
    for (const p of item.places) seenAt(item.title, p.store, p.aisle, listId) // so adds and the aisle pickers use it
    remembered.forEach(r => { if (itemKey(r.title) === to && item.category && inCatalog(catalog)(r)) r.category = item.category })
    bump(); return item
  },
  renameCatalogTag: async (catalog: ListCatalog, from: string, to: string | null) => {
    let updated = 0
    for (const i of mockCatalog(catalog).values()) {
      if (!i.tags.some(t => t.toLowerCase() === from.toLowerCase())) continue
      updated++
      i.tags = tagsInput(i.tags.map(t => (t.toLowerCase() === from.toLowerCase() ? to ?? '' : t)), [])
    }
    bump(); return { updated }
  },
  forgetItemName: async (catalog: ListCatalog, key: string) => {
    forgotten.add(`${catalog}:${key}`); mockCatalog(catalog).delete(key); remembered = remembered.filter(i => itemKey(i.title) !== key || !inCatalog(catalog)(i)); bump(); return { ok: true }
  },
  setStoreAisles: async (store: string | null, aisles: string[], catalog: ListCatalog) => {
    aisleOrder = [...aisleOrder.filter(o => o.store !== store || o.catalog !== catalog), ...(aisles.length ? [{ catalog, store, aisles }] : [])]
    bump(); return { store, aisles }
  },
  getListStores: async () => {
    const of = (c: ListCatalog) => [...new Set([...[...listItems, ...remembered].filter(inCatalog(c)).map(i => i.store), ...aisleOrder.filter(o => o.catalog === c).map(o => o.store)].filter((x): x is string => !!x))].sort()
    return { groceries: of('groceries'), shopping: of('shopping') }
  },
  resetList: async (listId: string, itemIds?: string[]) => {
    const items = listItems.filter(i => i.listId === listId && i.done && (!itemIds || itemIds.includes(i.id)))
    items.forEach(i => { i.done = false; i.doneAt = null; i.doneBy = null; i.checkedBy = null })
    const list = lists.find(l => l.id === listId)
    if (list?.kind === 'reusable' && !itemIds && items.length) Object.assign(list, { lastDoneAt: new Date().toISOString(), lastDoneBy: null })
    ;(itemIds ? items : listItems.filter(i => i.listId === listId)).forEach(i => { i.steps.forEach(st => { st.done = false }); withStepCounts(i) })
    recomputeListCounts(listId); bump()
    return { reset: items.length }
  },
  reorderListItems: async (_listId: string, itemIds: string[]) => {
    itemIds.forEach((id, idx) => { const i = listItems.find(x => x.id === id); if (i) i.sort = idx })
    bump(); return { ok: true }
  },
  addListItemStep: async (listId: string, itemId: string, title: string) => {
    const i = findItem(listId, itemId)
    i.steps.push({ id: uid(), title: title.trim(), done: false, sort: Math.max(-1, ...i.steps.map(st => st.sort)) + 1 })
    syncFromSteps(i); bump(); return { ...i } // a copy, so React sees a new item
  },
  updateListItemStep: async (listId: string, itemId: string, stepId: string, patch: { title?: string; done?: boolean }) => {
    const i = findItem(listId, itemId)
    const st = i.steps.find(x => x.id === stepId); if (!st) throw new Error('not found')
    Object.assign(st, patch)
    syncFromSteps(i); bump(); return { ...i } // a copy, so React sees a new item
  },
  deleteListItemStep: async (listId: string, itemId: string, stepId: string) => {
    const i = findItem(listId, itemId)
    i.steps = i.steps.filter(st => st.id !== stepId)
    syncFromSteps(i); bump(); return { ...i } // a copy, so React sees a new item
  },
  reorderListItemSteps: async (listId: string, itemId: string, stepIds: string[]) => {
    const i = findItem(listId, itemId)
    stepIds.forEach((id, sort) => { const st = i.steps.find(x => x.id === id); if (st) st.sort = sort })
    i.steps.sort((a, b) => a.sort - b.sort); bump(); return { ...i }
  },
  setListGroups: async (_listId: string, groups: { kind: 'store' | 'category'; name: string }[]) => {
    listGroups = groups.map((g, idx) => ({ ...g, sort: idx }))
    bump(); return listGroups
  },

  getWebhooks: async (): Promise<Webhook[]> => webhooks.map(h => ({ ...h })),
  createWebhook: async (url: string, evs: string[]) => { const h = { id: uid(), url, events: evs, enabled: true, createdAt: new Date().toISOString() }; webhooks.push(h); return { ...h, secret: crypto.randomUUID() } },
  rotateWebhookSecret: async (id: string) => ({ ...webhooks.find(h => h.id === id)!, secret: crypto.randomUUID() }),
  updateWebhook: async (id: string, patch: Partial<Webhook>) => { webhooks = webhooks.map(h => h.id === id ? { ...h, ...patch } : h); return webhooks.find(h => h.id === id)! },
  deleteWebhook: async (id: string) => { webhooks = webhooks.filter(h => h.id !== id) },
}

const DEMO_PRODUCTS: Record<string, [string, BarcodeLookup['source']]> = { '0016000275287': ['Honey Nut Cheerios', 'openfoodfacts'], '0041196910759': ['Organic Whole Milk', 'openfoodfacts'], '0037000862246': ['Bounty Paper Towels', 'openproductsfacts'] }
const demoBarcodes = new Map<string, string>()

const DEMO_BOOKS: (BookResult & { isbn?: string })[] = [
  { title: "Charlotte's Web", author: 'E. B. White', year: 1952, pages: 184, isbn: '9780064400558', coverUrl: 'https://picsum.photos/seed/kinwall-charlotte/120/180' },
  { title: 'Matilda', author: 'Roald Dahl', year: 1988, pages: 240, coverUrl: 'https://picsum.photos/seed/kinwall-matilda/120/180' },
  { title: 'The Wild Robot', author: 'Peter Brown', year: 2016, pages: 288, isbn: '9780316381994', coverUrl: 'https://picsum.photos/seed/kinwall-robot/120/180' },
  { title: 'Holes', author: 'Louis Sachar', year: 1998, pages: 233 },
]

const DEMO_PLACES: GeocodeResult[] = [
  { name: 'Portland', label: 'Portland, Oregon, United States', lat: 45.5152, lon: -122.6784, countryCode: 'US' },
  { name: 'Portland', label: 'Portland, Maine, United States', lat: 43.6591, lon: -70.2568, countryCode: 'US' },
  { name: 'Springfield', label: 'Springfield, Illinois, United States', lat: 39.8017, lon: -89.6437, countryCode: 'US' },
  { name: 'London', label: 'London, England, United Kingdom', lat: 51.5085, lon: -0.1257, countryCode: 'GB' },
  { name: 'Toronto', label: 'Toronto, Ontario, Canada', lat: 43.7001, lon: -79.4163, countryCode: 'CA' },
]

// Mirrors GET /api/snapshot over the fixtures above (browser-local days); the forecast is fixed.
function mockSnapshot(memberId: string, range: 'day' | 'week'): Snapshot {
  const m = members.find(x => x.id === memberId)
  if (!m) throw new Error('not found')
  const today = inDays(0), tomorrow = inDays(1)
  const dates = Array.from({ length: range === 'week' ? 7 : 2 }, (_, i) => inDays(i))
  const last = dates[dates.length - 1], to = range === 'week' ? last : today
  const all = eventsThrough(last)
  const mine = all.filter(e => !isBday(e) && (e.memberIds.length === 0 || e.memberIds.includes(memberId)))
  const birthdays = birthdaysOn(dates, all)
  const choreRows = (range === 'week' ? dates : [today]).flatMap(date => chores.filter(c => schoolworkVisible(c) && c.active && (c.memberId === memberId || !c.memberId) && dueOn(c, date) && (!mockGoalProgress(c, date)?.full || completions.has(`${c.id}:${date}`)))
    .map(c => ({ id: c.id, title: c.title, emoji: c.emoji, points: c.points, dueTime: c.dueTime, date, done: completions.has(`${c.id}:${date}`), doneBy: completions.get(`${c.id}:${date}`)?.memberId ?? null, shared: !c.memberId })))
  const open = settings.features.lists ? openItems(today, i => i.memberId === memberId) : []
  const items = open.filter(i => (i.dueDate && i.dueDate <= to) || i.priority === 'high' || i.priority === 'urgent')
  const h = new Date().getHours()
  return {
    greeting: birthdays.some(b => b.memberId === memberId && b.date === today) ? `Happy birthday, ${m.name}! 🎉`
      : `${h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening'}, ${m.name}`,
    member: { id: m.id, name: m.name, color: m.color, avatar: m.avatar, birthday: m.birthday },
    range, from: today, to, generatedAt: new Date().toISOString(),
    weather: mockWeather(dates),
    events: mine.filter(e => e.date <= to),
    chores: settings.features.chores ? choreRows : [], items,
    birthdays: birthdays.filter(b => b.date <= to),
    meals: [], // api.ts adds the demo menu (mock-meals.ts)
    tomorrow: range === 'day' ? { date: tomorrow, events: mine.filter(e => e.date === tomorrow), items: open.filter(i => i.dueDate === tomorrow), birthdays: birthdays.filter(b => b.date === tomorrow), meals: [] } : null,
    checkedIn: checkIns.has(`${memberId}:${today}`), checkInPoints: settings.features.chores && settings.features.checkIns ? settings.checkInPoints : 0,
  }
}

const isBday = (e: EventInstance) => e.categoryId === 'cat1'

/** Members' birthdays on `dates`, plus birthday-category events, by date. */
function birthdaysOn(dates: string[], all: (EventInstance & { date: string })[]): SnapshotBirthday[] {
  const birthdays: SnapshotBirthday[] = []
  for (const x of members) {
    const md = x.birthday?.slice(-5)
    const date = md && dates.find(d => d.slice(5) === md)
    if (date) birthdays.push({ memberId: x.id, eventId: null, name: x.name, avatar: x.avatar, date, age: x.birthday!.startsWith('--') ? null : Number(date.slice(0, 4)) - Number(x.birthday!.slice(0, 4)) })
  }
  for (const e of all.filter(isBday)) birthdays.push({ memberId: null, eventId: e.id, name: e.title, avatar: null, date: e.date, age: null })
  birthdays.sort((a, b) => a.date.localeCompare(b.date))
  return birthdays
}

/** Every event from today through `last` (browser-local days), listed under its start day (or today). */
function eventsThrough(last: string) {
  const today = inDays(0)
  const dayOf = (e: EventInstance) => { const d = e.allDay ? e.start.slice(0, 10) : dateKey(new Date(e.start)); return d < today ? today : d }
  return events.filter(e => !hiddenWhy(e)).map(e => ({ ...withLeave(e), date: dayOf(e) }))
    .filter(e => e.date <= last && (e.allDay ? e.end.slice(0, 10) > today : dateKey(new Date(e.end)) >= today))
    .sort((a, b) => a.start.localeCompare(b.start))
}

function mockGoalProgress(c: Chore, date: string) {
  if (!c.repeatGoal || !c.dueDate) return null
  const period = goalPeriod(c.repeatGoal, c.dueDate, date)
  let done = 0, pending = 0
  for (const [key, completion] of completions) if (key.startsWith(`${c.id}:`)) {
    const day = key.slice(c.id.length + 1)
    if (day >= period.from && day >= c.dueDate && day <= period.to) { if (completion.pending) pending++; else done++ }
  }
  return { ...period, done, pending, target: c.repeatGoal.times, full: done + pending >= c.repeatGoal.times }
}

function dueOn(c: Chore, d: string) {
  if (c.ongoing || c.sourceId) return false
  if (!c.rrule) return c.dueDate === d
  return scheduleDates(c.rrule, c.dueDate ?? dateOnly(-28), d, 1)[0] === d
}

/** Open, unarchived list items, soonest due first (so overdue leads), undated last. */
function openItems(today: string, keep: (i: ListItem) => boolean) {
  const rank = { urgent: 0, high: 1, normal: 2, low: 3 }
  // Like the server: food on a pantry list isn't a to-do, so its use-by date stays off the Board and snapshots.
  return listItems.filter(i => { const l = lists.find(x => x.id === i.listId); return keep(i) && !i.done && !l?.archived && l?.purpose !== 'pantry' })
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || rank[a.priority] - rank[b.priority])
    .map(i => { const l = lists.find(x => x.id === i.listId)!; return { ...i, listName: l.name, listEmoji: l.emoji ?? null, overdue: !!i.dueDate && i.dueDate < today } })
}

/** A fixed week of forecast, starting today. */
function mockWeather(dates: string[]) {
  if (!settings.location) return null
  const f = settings.temperatureUnit === 'fahrenheit', c = (n: number) => (n - 32) * 5 / 9
  const temperature = (n: number) => f ? n : Math.round(c(n))
  const forecast: [number, number, number, number][] = [[2, 68, 52, 10], [61, 61, 50, 80], [0, 72, 54, 0], [3, 66, 51, 5], [80, 63, 49, 60], [0, 70, 53, 0], [1, 71, 55, 5]]
  const WX: Record<number, [string, string]> = { 0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Cloudy'], 61: ['🌧️', 'Light rain'], 80: ['🌦️', 'Showers'] }
  return {
    location: settings.location.name, unit: settings.temperatureUnit,
    now: { temp: temperature(64), code: 2, emoji: '⛅', text: 'Partly cloudy', rainChance: 10 },
    days: dates.slice(0, forecast.length).map((date, i) => { const [code, hi, lo, rain] = forecast[i]; return { date, code, emoji: WX[code][0], text: WX[code][1], high: temperature(hi), low: temperature(lo), celsius: { high: c(hi), low: c(lo) }, rainChance: rain } }),
  }
}

// Mirrors GET /api/board: everyone's week, from the same fixtures as the snapshot.
function mockBoard(days: number): Board {
  const today = inDays(0)
  const dates = Array.from({ length: Math.max(1, days) }, (_, i) => inDays(i))
  const to = dates[dates.length - 1]
  const all = eventsThrough(to)
  const birthdays = birthdaysOn(dates, all)
  const todays = chores.filter(c => schoolworkVisible(c) && c.active && dueOn(c, today) && (!mockGoalProgress(c, today)?.full || completions.has(`${c.id}:${today}`)))
  const owners = [...members.map(m => m.id), null]
  return {
    today, to, generatedAt: new Date().toISOString(),
    weather: mockWeather(dates),
    events: all.filter(e => !isBday(e)),
    items: !settings.features.lists ? [] : openItems(today, () => true).filter(i => (i.dueDate && i.dueDate <= to) || i.priority === 'high' || i.priority === 'urgent'),
    // Like the server: today's other open chores and schoolwork, schoolwork first, for Today's spare room.
    otherChores: !settings.features.chores ? [] : todays.filter(c => !c.dueTime && !c.timerMinutes && !c.ongoing && !completions.has(`${c.id}:${today}`))
      .map(c => ({ id: c.id, title: c.title, emoji: c.emoji, memberId: c.memberId, dueTime: null, timerMinutes: null, done: false, pending: false, school: !!c.schoolKind, ...(optionalOn(c, today) ? { optional: true } : {}) }))
      .sort((a, b) => Number(b.school) - Number(a.school)),
    // Like the server: chores and schoolwork counted apart.
    chores: !settings.features.chores ? [] : boardCounts(todays.filter(c => !c.schoolKind && !optionalOn(c, today)), owners, today),
    schoolwork: !settings.features.chores ? [] : boardCounts(todays.filter(c => !!c.schoolKind), owners, today),
    timedChores: !settings.features.chores ? [] : todays.filter(c => c.dueTime || c.timerMinutes).map(c => {
      const comp = completions.get(`${c.id}:${today}`)
      return { id: c.id, title: c.title, emoji: c.emoji, memberId: c.memberId, dueTime: c.dueTime, timerMinutes: c.timerMinutes ?? null, done: !!comp && !comp.pending, pending: !!comp?.pending, school: !!c.schoolKind, ...(optionalOn(c, today) ? { optional: true } : {}) }
    }),
    // Like the server: a one-off past its day, or a repeating chore's last time before today (not a goal), in the last 7 days.
    overdueChores: !settings.features.chores ? [] : chores.filter(c => !c.schoolKind && c.active).flatMap(c => {
      const date = !c.rrule ? c.dueDate : c.repeatGoal ? null : [1, 2, 3, 4, 5, 6, 7].map(n => inDays(-n)).find(d => dueOn(c, d))
      return date && date >= inDays(-7) && date < today && !optionalOn(c, date) && !completions.has(`${c.id}:${date}`) && !choreDismissals.has(`${c.id}:${date}`) ? [{ id: c.id, title: c.title, emoji: c.emoji, memberId: c.memberId, eligibleMemberIds: c.eligibleMemberIds ?? null, points: c.points, date }] : []
    }).sort((a, b) => a.date.localeCompare(b.date)),
    birthdays,
    meals: [], // api.ts adds the demo menu (mock-meals.ts)
    booksDue: bookLibrary.filter(b => b.borrowedFrom && b.dueOn && !b.returnedOn && b.dueOn <= to)
      .map(b => ({ id: b.id, title: b.title, borrowedFrom: b.borrowedFrom!, dueOn: b.dueOn!, date: b.dueOn! < today ? today : b.dueOn!, overdue: b.dueOn! < today })),
  }
}

// Activity plugins: the reviewed ones baked into the demo build (scripts/demo-plugins.mjs), all
// installed at first; install/remove/on-off and saved progress live in memory like everything else.
type DemoPlugin = PluginCatalogEntry & { entry: string }
let pluginCatalog: Promise<DemoPlugin[]> | null = null
let installed: Map<string, boolean> | null = null // id -> on
const pluginData = new Map<string, Record<string, unknown>>() // `${id}:${member}`
const catalog = () => (pluginCatalog ??= fetch('plugins/catalog.json').then(r => (r.ok ? r.json() : { plugins: [] })).then(c => c.plugins as DemoPlugin[]).catch(() => []))
const asPlugin = (e: DemoPlugin, enabled: boolean): Plugin => ({
  id: e.id, name: e.name, version: e.version, description: e.description, entry: e.entry, emoji: e.emoji, color: e.color, categories: e.categories, ages: e.ages,
  source: e.repo, enabled, reviewed: true, installedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), url: `/plugins/${e.id}/${e.entry}`,
})
async function installedPlugins() {
  const list = await catalog()
  installed ??= new Map(list.map(e => [e.id, true]))
  return list.filter(e => installed!.has(e.id)).map(e => asPlugin(e, installed!.get(e.id)!))
}
export const mockPlugins = {
  catalog: async () => ({ catalogOnly: true, plugins: await catalog() as PluginCatalogEntry[] }), // the demo adds reviewed ones only
  list: installedPlugins,
  install: async (url: string) => {
    const e = (await catalog()).find(p => url.toLowerCase().endsWith(p.repo.toLowerCase()))
    if (!e) throw new Error('The demo can add Kinwall\'s reviewed activities only.')
    await installedPlugins(); installed!.set(e.id, true); rev++
    return asPlugin(e, true)
  },
  setEnabled: async (id: string, on: boolean) => { await installedPlugins(); installed!.set(id, on); rev++; return (await installedPlugins()).find(p => p.id === id)! },
  remove: async (id: string) => { await installedPlugins(); installed!.delete(id); for (const k of pluginData.keys()) if (k.startsWith(`${id}:`)) pluginData.delete(k); rev++ },
  load: async (id: string, member: string) => ({ ...pluginData.get(`${id}:${member}`) }),
  // POST /api/plugins/{id}/playtime: add the seconds, tick the person's chores for it once they're reached.
  playtime: async (id: string, member: string, seconds: number): Promise<ActivityChoreProgress[]> => {
    const date = dateKey(new Date()), key = `${date}:${member}:${id}`
    const total = Math.min((playtime.get(key) ?? 0) + Math.min(Math.floor(seconds), 60), 4 * 3600)
    playtime.set(key, total)
    return chores.filter(c => schoolworkVisible(c) && c.active && c.pluginId === id && (c.memberId === member || !c.memberId)).map(c => {
      const needSeconds = (c.pluginMinutes ?? 5) * 60
      let completed = completions.has(`${c.id}:${date}`), justCompleted = false
      if (!completed && total >= needSeconds) { completions.set(`${c.id}:${date}`, { completedAt: new Date().toISOString(), memberId: member, points: c.points }); credit(member, c.points, date); bump(); completed = justCompleted = true }
      return { choreId: c.id, title: c.title, emoji: c.emoji, needSeconds, doneSeconds: Math.min(total, needSeconds), completed, justCompleted }
    })
  },
  resetPlaytime: async (id: string, member: string): Promise<ActivityChoreProgress[]> => {
    playtime.delete(`${dateKey(new Date())}:${member}:${id}`); bump()
    return mockPlugins.playtime(id, member, 0)
  },
  save: async (id: string, member: string, key: string, value: unknown) => {
    const d = pluginData.get(`${id}:${member}`) ?? {}
    if (value === null || value === undefined) delete d[key]; else d[key] = value
    pluginData.set(`${id}:${member}`, d)
  },
}
