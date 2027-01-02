// Shared zod-openapi schemas, reused across route files.
import { z } from '@hono/zod-openapi';
import { MealSchema } from './meal-schemas.ts';
import { isSingleEmoji, isValidAvatar } from './emoji.ts';
import { pushEndpointAllowed } from './webpush.ts';
import { isPublicHttpsUrl } from './outbound.ts';
import { APP_TRIP_DETAILS } from './trip-details-access.ts';

export const ErrorSchema = z.object({ error: z.string(), ref: z.string().optional().describe('For unexpected 500s: a short code that matches a line in the server log') }).openapi('Error');

// Contacts keep repeatable details as typed JSON arrays. A display key can read household
// contacts, with fields named in privateFields removed from its response.
export const ContactKindSchema = z.enum(['person', 'service', 'organization', 'place']);
export const ContactValueSchema = z.object({
  label: z.string().trim().max(50).default(''),
  value: z.string().trim().min(1).max(500),
  originalValue: z.string().trim().max(500).optional(),
  normalizedValue: z.string().trim().max(500).nullable().optional(),
  primary: z.boolean().default(false),
  emergency: z.boolean().default(false),
  wallVisible: z.boolean().default(false),
}).strict();
// A phone number's menu (dial-steps.ts): wait some seconds, press keys, or wait until the caller is ready.
const DialLabel = z.string().trim().max(40).optional();
export const DialStepSchema = z.union([
  z.object({ kind: z.literal('wait'), seconds: z.number().int().min(1).max(60), label: DialLabel }).strict(),
  z.object({ kind: z.literal('press'), digits: z.string().regex(/^[0-9*#]{1,20}$/, 'press: digits, * and # only'), label: DialLabel }).strict(),
  z.object({ kind: z.literal('confirm'), label: DialLabel }).strict(),
]).openapi('DialStep');
export const ContactPhoneSchema = ContactValueSchema.extend({
  menu: z.array(DialStepSchema).max(20).optional().openapi({ description: 'The phone menu after this number, step by step: wait some seconds, press keys, or wait until the caller is ready; each may have a short label ("Prescriptions"). Call dials through it.' }),
}).strict();
export const ContactAddressSchema = z.object({
  label: z.string().trim().max(50).default(''), street: z.string().max(500).default(''), city: z.string().max(200).default(''),
  region: z.string().max(200).default(''), postalCode: z.string().max(50).default(''), country: z.string().max(200).default(''),
}).strict();
export const ContactDateSchema = z.object({ label: z.string().trim().max(50).default(''), date: z.string().regex(/^(?:\d{4}-\d{2}-\d{2}|--\d{2}-\d{2})$/) }).strict();
export const ContactPrivateFieldSchema = z.enum(['organization', 'relationship', 'title', 'phones', 'emails', 'addresses', 'websites', 'dates', 'notes', 'tags', 'members']);
export const ContactInputSchema = z.object({
  kind: ContactKindSchema.default('person'),
  name: z.string().trim().min(1).max(200),
  organization: z.string().trim().max(200).nullable().optional(),
  relationship: z.string().trim().max(200).nullable().optional(),
  title: z.string().trim().max(200).nullable().optional(),
  givenName: z.string().trim().max(200).nullable().optional(),
  familyName: z.string().trim().max(200).nullable().optional(),
  nickname: z.string().trim().max(200).nullable().optional(),
  favorite: z.boolean().default(false), emergency: z.boolean().default(false),
  phones: z.array(ContactPhoneSchema).max(30).default([]),
  emails: z.array(ContactValueSchema).max(30).default([]),
  addresses: z.array(ContactAddressSchema).max(20).default([]),
  websites: z.array(ContactValueSchema).max(30).default([]),
  dates: z.array(ContactDateSchema).max(30).default([]),
  notes: z.string().max(10000).nullable().optional(),
  categoryIds: z.array(z.string().uuid()).max(30).default([]),
  tags: z.array(z.string().trim().min(1).max(50)).max(50).default([]),
  memberIds: z.array(z.string()).max(50).default([]),
  serviceHours: z.string().max(500).nullable().optional(),
  serviceArea: z.string().max(500).nullable().optional(),
  alwaysOpen: z.boolean().default(false),
  wallVisible: z.boolean().default(false),
  emergencyVisible: z.boolean().default(false),
  phoneVisibleOnWall: z.boolean().default(false),
  addressVisibleOnWall: z.boolean().default(false),
  visibility: z.enum(['household', 'adults', 'selected_members', 'private']).default('household'),
  selectedMemberIds: z.array(z.string()).max(50).default([]),
  sourceMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
  privateFields: z.array(ContactPrivateFieldSchema).default([]),
}).strict().openapi('ContactInput');
export const ContactPatchSchema = z.object({
  kind: ContactKindSchema.optional(), name: z.string().trim().min(1).max(200).optional(),
  organization: z.string().trim().max(200).nullable().optional(), relationship: z.string().trim().max(200).nullable().optional(), title: z.string().trim().max(200).nullable().optional(), givenName: z.string().trim().max(200).nullable().optional(), familyName: z.string().trim().max(200).nullable().optional(), nickname: z.string().trim().max(200).nullable().optional(),
  favorite: z.boolean().optional(), emergency: z.boolean().optional(),
  phones: z.array(ContactPhoneSchema).max(30).optional(), emails: z.array(ContactValueSchema).max(30).optional(),
  addresses: z.array(ContactAddressSchema).max(20).optional(), websites: z.array(ContactValueSchema).max(30).optional(),
  dates: z.array(ContactDateSchema).max(30).optional(), notes: z.string().max(10000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(50).optional(), memberIds: z.array(z.string()).max(50).optional(), serviceHours: z.string().max(500).nullable().optional(), serviceArea: z.string().max(500).nullable().optional(), alwaysOpen: z.boolean().optional(), wallVisible: z.boolean().optional(), emergencyVisible: z.boolean().optional(), phoneVisibleOnWall: z.boolean().optional(), addressVisibleOnWall: z.boolean().optional(),
  categoryIds: z.array(z.string().uuid()).max(30).optional(), visibility: z.enum(['household', 'adults', 'selected_members', 'private']).optional(), selectedMemberIds: z.array(z.string()).max(50).optional(), sourceMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
  privateFields: z.array(ContactPrivateFieldSchema).optional(),
}).strict().openapi('ContactPatch');
export const ContactSchema = ContactInputSchema.extend({ id: z.string(), createdAt: z.string(), updatedAt: z.string() }).openapi('Contact');
export const ContactCategoryInputSchema = z.object({ name: z.string().trim().min(1).max(100), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(), sort: z.number().int().optional() }).strict().openapi('ContactCategoryInput');
export const ContactCategorySchema = ContactCategoryInputSchema.extend({ id: z.string(), color: z.string().nullable(), sort: z.number(), createdAt: z.string(), updatedAt: z.string() }).openapi('ContactCategory');

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// The web app's color schemes (web/src/skins.ts), plus 'seasonal' (the scheme follows the date).
// 'peacock' is the default; 'meadow' is shown as Peach (the first default) and 'field' as Meadow.
export const COLOR_SCHEMES = ['meadow', 'field', 'autumn', 'winter', 'spring', 'summer', 'ocean', 'midnight', 'lavender', 'harvest', 'festive', 'slate', 'ink', 'sage', 'graphite', 'berry', 'eucalyptus', 'peacock', 'seasonal'] as const;
const hex = () => z.string().regex(HEX_COLOR_RE, 'must be a hex color like #RRGGBB');
// Household custom colors layered on the scheme. The accent lives in `accent` (its default means
// "use the scheme's accent"), so only the surfaces are here.
const CustomColorsSchema = z.object({ bg: hex().optional(), card: hex().optional(), text: hex().optional() }).strict();
// A family's own saved color scheme: four picked colors per mode (the app derives the rest and
// checks contrast before it lets one be saved). Ids are 'custom-…' so they never clash with a skin.
export const CUSTOM_SCHEME_ID_RE = /^custom-[a-z0-9]{4,16}$/;
const PaletteSchema = z.object({ bg: hex(), card: hex(), text: hex(), accent: hex() }).strict();
export const CustomSchemeSchema = z
  .object({
    id: z.string().regex(CUSTOM_SCHEME_ID_RE),
    name: z.string().trim().min(1).max(30),
    emoji: z.string().max(16),
    light: PaletteSchema,
    dark: PaletteSchema,
  })
  .strict()
  .openapi('CustomScheme');
export const MAX_CUSTOM_SCHEMES = 10;
const ColorSchemeIdSchema = z.union([z.enum(COLOR_SCHEMES), z.string().regex(CUSTOM_SCHEME_ID_RE)]);
// The web app's typefaces (web/src/typeface.ts); 'default' is Nunito.
export const TYPEFACES = ['default', 'hyperlegible', 'dyslexia', 'modern', 'playful', 'storybook', 'handwritten'] as const;
// 12- or 24-hour clock times; 'auto' follows each device's locale (the server: the location's country, timeFormat.ts).
export const TIME_FORMATS = ['auto', '12', '24'] as const;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const AvatarSchema = z.string().refine(isValidAvatar, 'must be a single emoji or a 1-2 letter initial');
export const EmojiSchema = z.string().refine(isSingleEmoji, 'must be a single emoji');

// YYYY-MM-DD, or --MM-DD when the year isn't known. Must be a real date (--02-29 is fine) and not in the future.
export function isValidBirthday(s: string): boolean {
  const m = /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [m[1] === '-' ? 2000 : Number(m[1]), Number(m[2]), Number(m[3])]; // 2000: a leap year
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && (m[1] === '-' || (y >= 1900 && s <= new Date().toISOString().slice(0, 10)));
}
export const BirthdaySchema = z.string().refine(isValidBirthday, 'must be YYYY-MM-DD or --MM-DD (year unknown)');

// Per-person transition reminders: pushes to that person's own devices before their events.
// Times = `minutes` plus every `repeat.every` min during the last `repeat.within` (deduped).
export const TransitionRemindersSchema = z
  .object({
    on: z.boolean(),
    minutes: z.array(z.number().int().min(1).max(120)).max(8).default([]).openapi({ description: 'Minutes before the event (or its leave-by time), 1-120, up to 8' }),
    repeat: z
      .object({ every: z.number().int().min(5).max(60), within: z.number().int().min(1).max(120) })
      .refine((r) => r.every <= r.within, { message: 'every must be at most within', path: ['every'] })
      .nullable()
      .default(null)
      .openapi({ description: 'Also remind every `every` minutes during the last `within` minutes' }),
    leaveBy: z.boolean().default(true).openapi({ description: 'Count to the leave-by time when the event has travel time' }),
  })
  .openapi('TransitionReminders');
export const TRANSITIONS_OFF = { on: false, minutes: [] as number[], repeat: null, leaveBy: true };

// Temp check (routes/temp-check.ts): which daily questions a person gets. Off by default.
export const TempCheckSettingsSchema = z
  .object({
    on: z.boolean(),
    sleep: z.boolean().default(true).openapi({ description: '"How did you sleep last night?"' }),
    feelings: z.boolean().default(true).openapi({ description: '"How are you feeling today?"' }),
    goal: z.boolean().default(true).openapi({ description: '"Goal for today"' }),
    showGoal: z.boolean().default(true).openapi({ description: "Show today's goal on the Board" }),
    evening: z.boolean().default(false).openapi({ description: 'Evening goal check: "Did you finish your goal?" at eveningTime on a day they set one' }),
    eveningTime: z.string().regex(/^([01]\d|2[0-3]):[03]0$/, 'eveningTime: HH:MM on the hour or half hour').default('21:00').openapi({ description: 'Household time, HH:00 or HH:30' }),
    journal: z.boolean().default(true).openapi({ description: 'Keep follow-up notes in their journal. Off: only yes / partly / no is kept.' }),
    battery: z.boolean().default(false).openapi({ description: 'Energy battery: a rough daily guess from sleep, feelings and how full their days are, with a heads-up before heavy days (GET /api/members/{id}/battery), and an evening "How drained do you feel?" (temp-check drained) that calibrates it. Private to them and parents.' }),
  })
  .openapi('TempCheckSettings');
export const TEMP_CHECK_OFF = { on: false, sleep: true, feelings: true, goal: true, showGoal: true, evening: false, eveningTime: '21:00', journal: true, battery: false };
export const FOLLOWUP_OUTCOMES = ['yes', 'partly', 'no'] as const;
export const SLEEP_ANSWERS = ['great', 'good', 'ok', 'poorly', 'terrible'] as const;
export const FEELINGS = ['great', 'good', 'fine', 'ok', 'bad', 'awful', 'tired', 'sore'] as const; // built in; "Other" adds the person's own


// The languages the app comes in (web/src/i18n.ts LANGUAGES). The family picks one (settings
// 'language'); a member may pick their own, used on their own devices and in activities.
export const LANGUAGES = ['en', 'de', 'fr', 'es'] as const;
export const LanguageSchema = z.enum(LANGUAGES).openapi({ description: "A display language: 'en' (English), 'de' (Deutsch), 'fr' (Français), or 'es' (Español)" });

/** Up to 200 characters after trimming, counted as the Settings field counts them (UTF-16 units, so an
 * emoji like 🎉 counts as 2), the same for REST, MCP and imports. zod's max() counts code points. */
export const BirthdayMessageSchema = z.string().trim().refine((s) => s.length <= 200, 'Birthday messages can be up to 200 characters.');

export const PetTypeSchema = z.enum(['dog', 'cat', 'fish', 'bird', 'smallAnimal', 'reptile', 'other']);
export const PetSubjectsSchema = z.array(z.string()).max(100);

export const MemberSchema = z
  .object({
    kind: z.enum(['person', 'pet']).default('person'),
    petType: PetTypeSchema.nullable().default(null),
    caregiverIds: z.array(z.string()).default([]),
    id: z.string(),
    name: z.string(),
    color: z.string(),
    avatar: z.string().nullable(),
    picture: z.string().nullable().openapi({ description: "Their profile picture's image url (GET it like a photo), or null. The avatar and color stay as the fallback and ring. Set with PUT /api/members/{id}/picture." }),
    birthday: z.string().nullable(), // YYYY-MM-DD, or --MM-DD when the year isn't known
    birthdayMessage: BirthdayMessageSchema.nullable().default(null).openapi({ description: "Optional birthday welcome message. Empty or null uses the default greeting. Changed with full-access member writes." }),
    sort: z.number(),
    pointsToday: z.number(),
    pointsWeek: z.number(),
    balance: z.number(), // points left to spend: everything earned from chores, minus sticker purchases (+/- other ledger entries)
    grownUp: z.boolean().openapi({ description: "A parent or other adult. Their chores never wait for a parent's OK (needsApproval is always false)." }),
    needsApproval: z.boolean().openapi({ description: "Their chores need a parent's OK by default (a chore's own setting wins). Always false for a grown-up." }),
    seesFamily: z.boolean().openapi({ description: "Their own everyday devices (a paired device or everyday-access sign-in that belongs to them) show the whole family's calendar, chores and lists instead of only theirs. They still act only for themselves. Full-access devices always show everyone." }),
    helper: z.boolean().default(false).openapi({ description: "Helps the family (a nanny, a sitter, a housekeeper) but isn't part of it: never in \"everyone\" (no one picked), never sees grown-ups-only things, no points or rewards, and only everyday-access devices. Always a grown-up." }),
    looksAfter: z.array(z.string()).default([]).openapi({ description: "A helper's kids: member ids whose events, chores, lists, meals and school runs also show on the helper's own devices, and whose event and school reminders reach them. Always empty for anyone else." }),
    transitionReminders: TransitionRemindersSchema,
    rewardGoal: z
      .object({ rewardId: z.string(), title: z.string(), emoji: z.string().nullable(), cost: z.number(), surprise: z.boolean().optional().openapi({ description: "true: it hasn't dropped yet, so its title is empty and emoji null for everyone (the Board shows goals)" }) })
      .nullable()
      .openapi({ description: 'The reward they are saving for (progress = balance / cost), or null.' }),
    tempCheck: TempCheckSettingsSchema,
    todayGoal: z.string().nullable().openapi({ description: "Their Temp check goal for today (household day), or null. Family content: the Board shows it when tempCheck.showGoal is on." }),
    privateJournal: z
      .object({ on: z.boolean(), allowed: z.boolean() })
      .openapi({ description: "Private journal: on = new entries are private (only their own devices read the words); allowed = always for a grown-up, for a kid when a parent allows it. Changed with PUT /api/members/{id}/journal/privacy." }),
    language: LanguageSchema.nullable().openapi({ description: "The app's language on their own devices and in activities they play; null follows the device, then the family's language (settings.language). Their own device sets it with PUT /api/members/{id}/language." }),
  })
  .openapi('Member');

export const MemberInputSchema = z
  .object({
    kind: z.enum(['person', 'pet']).optional(),
    petType: PetTypeSchema.nullable().optional(),
    caregiverIds: z.array(z.string()).max(100).optional(),
    name: z.string().min(1),
    color: z.string().min(1),
    avatar: AvatarSchema.nullable().optional(),
    birthday: BirthdaySchema.nullable().optional(),
    birthdayMessage: BirthdayMessageSchema.nullable().optional(),
    sort: z.number().optional(),
    grownUp: z.boolean().optional().openapi({ description: 'Default false. true also turns needsApproval off.' }),
    needsApproval: z.boolean().optional().openapi({ description: 'Ignored for a grown-up (stays false).' }),
    seesFamily: z.boolean().optional().openapi({ description: "Default true for a grown-up, false for a kid or a helper. Changing grownUp without it moves to the new side's default." }),
    helper: z.boolean().optional().openapi({ description: "Default false. true also makes them a grown-up, turns needsApproval off and starts seesFamily off; false keeps them a grown-up. grownUp false turns it off. Not for connected apps, nor for someone who signs in with full access." }),
    looksAfter: z.array(z.string()).optional().openapi({ description: "A helper's kids (member ids). Only kids in the family are kept; ignored for anyone who isn't a helper. Not for connected apps." }),
    transitionReminders: TransitionRemindersSchema.optional(),
    tempCheck: TempCheckSettingsSchema.optional(),
    language: LanguageSchema.nullable().optional().openapi({ description: "Default null (follow the device, then the family's language)." }),
  })
  .openapi('MemberInput');

export const CategorySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    color: z.string(),
    keywords: z.array(z.string()),
    sort: z.number(),
    createdAt: z.string(),
  })
  .openapi('Category');

export const CategoryInputSchema = z
  .object({
    name: z.string().min(1),
    emoji: EmojiSchema.nullable().optional(),
    color: z.string().min(1),
    keywords: z.array(z.string()).optional(),
    sort: z.number().optional(),
  })
  .openapi('CategoryInput');

export const CategoryReorderSchema = z.object({ ids: z.array(z.string()) }).openapi('CategoryReorder');

export const LocationSchema = z
  .object({
    name: z.string().min(1).max(200),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    countryCode: z.string().length(2).optional(),
  })
  .openapi('Location');

// The Board's quote / fact card (Settings -> For the whole family -> Quotes & facts).
export const TIDBIT_SOURCES = ['quotes', 'facts', 'tips', 'onthisday', 'trivia', 'ours'] as const; // ours: the family's own On this day (routes/on-this-day.ts)
export const TIP_CATEGORIES = ['routines', 'focus', 'organizing', 'feelings', 'sensory', 'communication'] as const;
export const FACT_CATEGORIES = ['animals', 'space', 'science', 'body', 'plants', 'words'] as const;
export const ON_THIS_DAY_KINDS = ['holidays', 'births', 'events'] as const;
// School days (school-days.ts): the words that make a school calendar's event a day off, a half day or
// the last day, and how long before the bus or a pickup its reminder goes out (null: none).
export const SchoolSettingsSchema = z
  .object({
    rules: z.array(z.object({ words: z.string().trim().min(1).max(60), kind: z.enum(['off', 'half', 'last']) })).max(60),
    busMinutes: z.number().int().min(1).max(120).nullable(),
    pickupMinutes: z.number().int().min(1).max(120).nullable(),
    lunchPackerId: z.string().nullable().optional().openapi({ description: "Who packs lunches (a member's id): the packing chore is theirs, except for kids who pack their own. null: anyone." }),
  })
  .openapi('SchoolSettings', { description: "School's day rules (an event whose title holds the words makes its days a day off, a half day or the last day), reminder lead times before the bus and a grown-up's pickup or drop-off (null: no reminder), and who packs lunches." });

export const TidbitSettingsSchema = z
  .object({
    sources: z.array(z.enum(TIDBIT_SOURCES)).max(TIDBIT_SOURCES.length), // [] = no card on the Board
    factCategories: z.array(z.enum(FACT_CATEGORIES)).max(FACT_CATEGORIES.length), // built-in facts; [] = every category
    tipCategories: z.array(z.enum(TIP_CATEGORIES)).max(TIP_CATEGORIES.length).default([]), // neurodivergent-friendly tips; [] = every category
    onThisDay: z.array(z.enum(ON_THIS_DAY_KINDS)).min(1).max(ON_THIS_DAY_KINDS.length), // Wikipedia's On this day
    birthsAfter: z.number().int().min(0).max(2100).nullable(), // birthdays only for people born in or after this year; null = any
    triviaCategories: z.array(z.number().int().min(9).max(32)).min(1).max(24), // Open Trivia DB category ids
    triviaDifficulties: z.array(z.enum(['easy', 'medium', 'hard'])).min(1).max(3), // any mix of the three
  })
  .openapi('TidbitSettings');

// The Board's layouts (web/src/boardLayout.ts): columns of cards, each with how much of its column's
// height it takes (s/m/l) and how big its text is. A family preset is one a parent saved for every
// screen to pick; a screen's own layout stays on the device.
export const BOARD_CARDS = ['clock', 'today', 'meals', 'photo', 'coming', 'due', 'chores', 'tidbit', 'tidbit2', 'tidbit3', 'checklist', 'wear'] as const;
export const MAX_BOARD_PRESETS = 10;
export const BoardLayoutSchema = z
  .object({
    tiles: z.boolean().openapi({ description: 'The row of count tiles across the top' }),
    columns: z
      .array(z.array(z.object({
        id: z.enum(BOARD_CARDS), size: z.enum(['s', 'm', 'l']), density: z.enum(['big', 'normal', 'small']),
        listId: z.string().min(1).max(100).optional().openapi({ description: 'The Checklist card: the list it shows (absent: the first reusable list)' }),
      })).max(6))
      .min(1)
      .max(4),
  })
  .refine((l) => { const ids = l.columns.flat().map((c) => c.id); return new Set(ids).size === ids.length; }, 'a card can be on the Board once')
  .openapi('BoardLayout');
export const BoardPresetSchema = z
  .object({ id: z.string().regex(/^p_[a-z0-9_-]{1,40}$/), name: z.string().trim().min(1).max(40), layout: BoardLayoutSchema })
  .openapi('BoardPreset');

// Household feature switches (Settings -> For the whole family -> Features). Off hides the feature
// on every screen and stops its notifications; its data is kept and its API keeps answering.
export const FeaturesSchema = z
  .object({
    chores: z.boolean(), // Chores tab, points, rewards, sticker book (the leaderboard, sticker shop and rewards also have their own switches)
    lists: z.boolean(), // Lists tab, "Due soon", an event's linked items
    contacts: z.boolean().default(true), // Contacts tab and household contacts directory; older clients omit it
    paint: z.boolean(), // Activities -> Paint
    photos: z.boolean(), // Activities -> Photos and the Board's picture card
    notes: z.boolean(), // notes threads on events and list items
    messages: z.boolean(), // family messages: POST /api/notify answers 403 while off
    // Trackers, one switch per kind (the tab goes when all three are off). Defaults: clients from before they existed.
    trackersReading: z.boolean().default(true),
    trackersMemories: z.boolean().default(true),
    trackersHealth: z.boolean().default(true),
    meals: z.boolean().default(true), // Meals tab, the Board's meals card, meals in the daily summary
    newscast: z.boolean().default(true), // Home's Newscast tab: GET /api/newscast and its routes answer 404 while off
    announcements: z.boolean().default(true), // Scheduled family messages on the Board
    inbox: z.boolean().default(true), // The quick-capture inbox (parents): /api/inbox and its routes answer 404 while off
    polls: z.boolean().default(true), // Family polls: /api/polls and its routes answer 404 while off, no poll notifications
    outings: z.boolean().default(true), // Outings: /api/outings and its routes answer 404 while off, no outing reminders
    trips: z.boolean().default(false), // Trips starts off; standalone and already-active away days remain available independently
    upkeep: z.boolean().default(true), // Home upkeep: /api/upkeep and its routes answer 404 while off, no upkeep notes, chores or supplies
    school: z.boolean().default(false), // School: /api/school and its routes answer 404 while off. The one switch that starts off: most families don't need it
    village: z.boolean().default(false), // Village: linking with other families to share events with groups of them. Off until a family turns it on; /api/village* answers 404 while off
    checkIns: z.boolean().default(true), // Temp check, goal checks, the energy battery, journals, Insights: no check-in, goal or battery notifications and no check-in points while off
  })
  .openapi('Features');

// The family's Night screen (Settings -> For the whole family -> Night screen): what wall screens
// show during night hours unless a screen picks its own (a device setting in the app).
export const NIGHT_SOURCES = ['drawings', 'photos', 'folder', 'google', 'art', 'nature'] as const;
export const TogetherGoalSchema = z
  .object({
    on: z.boolean(),
    chores: z.number().int().min(1).max(500).openapi({ description: 'Chores the whole family does together in a week.' }),
    reward: z.string().trim().max(80).nullable().openapi({ description: 'What the family does when it gets there ("Pizza and a movie"), or none. Kinwall never gives points for it.' }),
  })
  .openapi('TogetherGoal', { description: 'One weekly goal for the whole family (routes/together.ts). Counts approved chores by people, never pets.' });

export const NightLookSchema = z
  .object({
    sources: z.array(z.enum(NIGHT_SOURCES)).max(NIGHT_SOURCES.length).refine((l) => new Set(l).size === l.length, 'a source can be picked once')
      .openapi({ description: 'Pictures to take turns through, in order; empty = the plain clock' }),
    every: z.union([z.literal(2), z.literal(5), z.literal(10), z.literal(20)]).openapi({ description: 'Minutes between pictures' }),
    brightness: z.enum(['low', 'medium']),
    clock: z.boolean().openapi({ description: 'The small clock over the pictures' }),
    clockPosition: z.enum(['center', 'top-left', 'top-right', 'bottom-left', 'bottom-right']).nullable().openapi({ description: 'Where the clock stays; null = it moves around (guards against burn-in)' }),
  })
  .openapi('NightLook');

export const MealTimesSchema = z
  .object({ breakfast: z.string().regex(HHMM_RE, 'must be HH:MM'), brunch: z.string().regex(HHMM_RE, 'must be HH:MM'), lunch: z.string().regex(HHMM_RE, 'must be HH:MM'), dinner: z.string().regex(HHMM_RE, 'must be HH:MM'), snack: z.string().regex(HHMM_RE, 'must be HH:MM') })
  .openapi('MealTimes');

export const SettingsSchema = z
  .object({
    familyName: z.string(),
    timezone: z.string().nullable(),
    weekStart: z.union([z.literal(0), z.literal(1)]),
    themeMode: z.enum(['light', 'dark', 'auto', 'scheduled']),
    darkFrom: z.string(),
    darkTo: z.string(),
    // Night hours (once called quiet hours): HH:MM, household-local. Both null = off.
    quietFrom: z.string().nullable().openapi({ description: 'Night hours start (HH:MM, household time); null = no night hours' }),
    quietTo: z.string().nullable().openapi({ description: 'Night hours end (HH:MM, household time)' }),
    nightRest: z.boolean().openapi({ description: 'Wall screens show the Night screen during night hours (on unless turned off)' }),
    nightHoldReminders: z.boolean().openapi({ description: 'Transition reminders, time cues, Live Activities, battery alerts and the morning check-in reminder wait out the night hours (on unless turned off). Event and medicine reminders and the evening goal check always come through.' }),
    darkWithNight: z.boolean().openapi({ description: "Scheduled dark mode uses the night hours; darkFrom / darkTo then read as the night hours (while they're set)" }),
    quietPin: z.boolean().openapi({ description: 'A PIN is needed to wake a wall screen during night hours (set with PUT /api/quiet-pin). Never the PIN itself.' }),
    accent: z.string(), // '#FF9E7A' (the default) = the color scheme's own accent; anything else is a custom accent
    colorScheme: ColorSchemeIdSchema, // a built-in scheme, 'seasonal', or a customSchemes id
    customColors: CustomColorsSchema.nullable(), // legacy: surfaces layered on the scheme (no longer set by the app)
    customSchemes: z.array(CustomSchemeSchema),
    // Legacy background presets: still applied under the Meadow scheme, no longer offered in the app.
    backgroundLight: z.enum(['warm', 'white', 'gray', 'sage']),
    backgroundDark: z.enum(['cocoa', 'charcoal', 'midnight']),
    textScale: z.enum(['s', 'm', 'l', 'xl']),
    density: z.enum(['comfortable', 'compact']),
    typeface: z.enum(TYPEFACES).openapi({ description: "The family's typeface; a device can pick its own. 'default' is Nunito." }),
    language: LanguageSchema.openapi({ description: "The family's language ('en' until a parent picks one): shared screens and walls show it, and so does anyone who hasn't picked their own. A device can pick its own; a member's own pick wins on their own devices." }),
    currency: z.string().openapi({ description: "The ISO 4217 code prices are shown in (restaurant menus); 'USD' until a parent picks one." }),
    timeFormat: z.enum(TIME_FORMATS).openapi({ description: "Clock times as 12-hour ('3:40 PM') or 24-hour ('15:40'). 'auto' follows each device's locale; server-written text (notifications) goes by the location's country. A device can pick its own." }),
    defaultCalendarId: z.string().nullable().openapi({ description: "The calendar new events go on when none is named (a parent's pick). null: Kinwall picks (the family's own Kinwall calendar first). GET /api/calendars marks the one in use with default: true." }),
    defaultEventMinutes: z.number().openapi({ description: "How long a new event lasts when only its start is picked, in minutes (15, 30, 45, 60, 90, 120 or 180; 60 unless changed). The app's event sheet, a shared event saved without an end and a meal without a recipe time use it." }),
    defaultReminderMinutes: z.array(z.number()),
    lateCompletionCredit: z.number(), // percent of a chore's points earned when it's completed for a past day
    streakGraceDays: z.number(), // missed days per rolling 7 a streak survives (see computeStreak)
    pantryAtCheckout: z.boolean().openapi({ description: 'Clearing ticked items on a Groceries list offers to put them on a pantry list (on unless turned off). Used when no store was picked for the trip, and for stores without their own choice in pantryAtCheckoutStores. Off: no offer; POST /api/pantry/stock still works.' }),
    pantryAtCheckoutStores: z.record(z.string(), z.boolean()).openapi({ description: "Grocery stores with their own pantry offer choice: store name to true (offer after a trip there) or false (don't). A store not listed follows pantryAtCheckout. Follows a store's rename and drops it on remove (POST /api/lists/values)." }),
    clearCheckedAfterDays: z.number().openapi({ description: 'Days a ticked item stays on a grocery or shopping list before Kinwall clears it (1-30, 7 unless changed). Other list types keep ticked items.' }),
    checkInPoints: z.number(), // points for the daily check-in (reading your day to the end); 0 = off
    leaderboardEnabled: z.boolean(), // false: clients hide the leaderboard and rank badges (the API still answers). Off for new families (migration 0184 keeps it on for families from before)
    togetherGoal: TogetherGoalSchema,
    personalBest: z.boolean().openapi({ description: 'Each person sees their chores this week beside their own best week (the last 12), never anyone else’s. On for new families; families from before keep it off until a grown-up turns it on.' }),
    questionOfTheDay: z.boolean().openapi({ description: 'Question of the day at the top of Newscast (on unless a grown-up turns it off). Off: GET /api/questions/today has no question and answering answers 404.' }),
    familyTrivia: z.boolean().openapi({ description: 'A family trivia question under the question of the day, built from what Newscast shows (finished books, dinners cooked). On unless a grown-up turns it off. No scores.' }),
    stickersEnabled: z.boolean(), // false: clients hide the sticker book and the shop refuses purchases
    wrappedEnabled: z.boolean().openapi({ description: 'Kinwall Wrapped, the year in review (on unless a grown-up turns it off). Off: clients hide its banner, Newscast item and profile link, and GET /api/wrapped/{year} answers 404.' }),
    rewardsEnabled: z.boolean().openapi({ description: 'Kids spend points on rewards (on unless turned off; needs features.chores). Off: clients hide Rewards and reward goals, Newscast leaves rewards out, and a reward request answers 403. Rewards and past requests are kept.' }),
    kidChoreSuggestions: z.boolean().openapi({ description: 'Kids suggest their own chores for a parent to approve (on unless turned off; needs features.chores). Off: clients hide "Suggest a chore" and a new suggestion answers 403; ones already waiting can still be answered.' }),
    stickerPriceScale: z.number(), // percent applied to every sticker pack's price; 0 = all free
    location: LocationSchema.nullable(), // for the snapshot's weather; null = no weather
    temperatureUnit: z.enum(['celsius', 'fahrenheit']), // default: fahrenheit for a US location (or US timezone), else celsius
    tidbits: TidbitSettingsSchema,
    school: SchoolSettingsSchema,
    nightLook: NightLookSchema.openapi({ description: "What wall screens show during night hours, unless a screen picks its own on the device." }),
    boardPresets: z.array(BoardPresetSchema).openapi({ description: "Board layouts a parent saved for the family; each screen picks one (or a built-in one, or its own) on the device." }),
    features: FeaturesSchema,
    defaultGroceryStore: z.string().nullable().openapi({ description: 'The store Shop starts at on Groceries lists (no store step), listed first in their store pickers. null: none (Shop asks).' }),
    defaultShoppingStore: z.string().nullable().openapi({ description: 'The same for Shopping lists (hardware store, department store...).' }),
    mealKitDays: z.number().int().min(1).max(14).default(7),
    mealTimes: MealTimesSchema, // when each meal slot usually is; a meal without its own time uses it for its calendar event
    stepAmounts: z.boolean().openapi({ description: "Recipe steps show each ingredient's amount for the servings picked (off unless turned on): the step's own amounts scaled, and the amount added where a step only names the ingredient." }),
    appTripDetails: z.enum(APP_TRIP_DETAILS).openapi({ description: "What full-access connected apps (and MCP) may do with trips' booking details: off (default, nothing), write (save them and see which are filled in), read (also read them, except door codes and arrival notes)." }),
    aiHealthAccess: z.boolean(), // false (default): MCP and connected apps' OAuth tokens never see or change the Health tracker
    medications: z.boolean().openapi({ description: 'Medication reminders (off by default). Off: the medication routes answer 404; the data is kept.' }),
    medicationNamesOnWalls: z.boolean().openapi({ description: 'Show medicine names and doses on shared wall screens (off by default: "Meds").' }),
    newscastNotFeatured: z.array(z.string()).openapi({ description: "Members whose chores, rewards, photos, books, memories and birthday stay out of Newscast (their own announcements still show)." }),
    newscastPostingPaused: z.array(z.string()).openapi({ description: 'Members who can\'t post announcements for now (a parent turns it back on). They still react.' }),
    photoFolder: z.boolean().optional().openapi({ description: 'The server has a photo folder (PHOTO_FOLDER, self-hosted) for the Night screen and the Board: GET /api/photo-folder/next. Read-only.' }),
    googlePhotos: z.enum(['off', 'signing-in', 'choosing', 'ready', 'reconnect', 'refused']).optional().openapi({ description: "Google Photos for the Night screen and the Board (GET /api/google-photos). Read-only; not in the export." }),
  })
  .openapi('Settings');

export const SettingsPatchSchema = z
  .object({
    familyName: z.string().min(1).optional(),
    timezone: z.string().min(1).optional(),
    weekStart: z.union([z.literal(0), z.literal(1)]).optional(),
    theme: z.enum(['light', 'dark']).optional(), // legacy - mapped into themeMode
    themeMode: z.enum(['light', 'dark', 'auto', 'scheduled']).optional(),
    darkFrom: z.string().regex(HHMM_RE, 'must be HH:MM').optional(),
    darkTo: z.string().regex(HHMM_RE, 'must be HH:MM').optional(),
    quietFrom: z.union([z.string().regex(HHMM_RE, 'must be HH:MM'), z.literal(''), z.null()]).optional(),
    quietTo: z.union([z.string().regex(HHMM_RE, 'must be HH:MM'), z.literal(''), z.null()]).optional(),
    nightRest: z.boolean().optional(),
    nightHoldReminders: z.boolean().optional(),
    darkWithNight: z.boolean().optional(),
    accent: z.string().regex(HEX_COLOR_RE, 'must be a hex color like #RRGGBB').optional(),
    colorScheme: ColorSchemeIdSchema.optional(),
    customColors: CustomColorsSchema.nullable().optional(),
    customSchemes: z
      .array(CustomSchemeSchema)
      .max(MAX_CUSTOM_SCHEMES)
      .refine((l) => new Set(l.map((x) => x.id)).size === l.length, 'scheme ids must be unique')
      .optional(),
    backgroundLight: z.enum(['warm', 'white', 'gray', 'sage']).optional(),
    backgroundDark: z.enum(['cocoa', 'charcoal', 'midnight']).optional(),
    textScale: z.enum(['s', 'm', 'l', 'xl']).optional(),
    density: z.enum(['comfortable', 'compact']).optional(),
    typeface: z.enum(TYPEFACES).optional(),
    timeFormat: z.enum(TIME_FORMATS).optional(),
    language: LanguageSchema.optional(),
    currency: z.string().regex(/^[A-Z]{3}$/, 'an ISO 4217 code like USD or EUR').optional(),
    defaultCalendarId: z.string().max(200).nullable().optional(), // null clears it
    defaultEventMinutes: z.union([z.literal(15), z.literal(30), z.literal(45), z.literal(60), z.literal(90), z.literal(120), z.literal(180)]).optional(),
    defaultReminderMinutes: z.array(z.number()).optional(),
    lateCompletionCredit: z.number().int().min(0).max(100).optional(),
    streakGraceDays: z.number().int().min(0).max(3).optional(),
    clearCheckedAfterDays: z.number().int().min(1).max(30).optional(),
    pantryAtCheckout: z.boolean().optional(),
    pantryAtCheckoutStores: z.record(z.string().trim().min(1).max(60), z.boolean()).refine((r) => Object.keys(r).length <= 200, 'at most 200 stores').optional(), // the whole set
    checkInPoints: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(10)]).optional(),
    leaderboardEnabled: z.boolean().optional(),
    togetherGoal: TogetherGoalSchema.optional(),
    personalBest: z.boolean().optional(),
    questionOfTheDay: z.boolean().optional(),
    familyTrivia: z.boolean().optional(),
    stickersEnabled: z.boolean().optional(),
    rewardsEnabled: z.boolean().optional(),
    wrappedEnabled: z.boolean().optional(),
    kidChoreSuggestions: z.boolean().optional(),
    stickerPriceScale: z.number().int().min(0).max(200).optional(),
    location: LocationSchema.nullable().optional(),
    temperatureUnit: z.enum(['celsius', 'fahrenheit']).optional(),
    tidbits: TidbitSettingsSchema.optional(),
    school: SchoolSettingsSchema.optional(),
    nightLook: NightLookSchema.optional(),
    boardPresets: z
      .array(BoardPresetSchema)
      .max(MAX_BOARD_PRESETS)
      .refine((l) => new Set(l.map((x) => x.id)).size === l.length, 'preset ids must be unique')
      .optional(), // the whole list
    // admin keys only (a display key gets 403). School and Trips have no default here: a client from
    // before them leaves them out, and the saved switch stays (settings.ts settingsWrites merges over what's saved).
    features: FeaturesSchema.extend({ school: z.boolean().optional(), trips: z.boolean().optional() }).optional(),
    defaultGroceryStore: z.string().trim().max(60).nullable().optional(), // null clears it
    defaultShoppingStore: z.string().trim().max(60).nullable().optional(),
    mealKitDays: z.number().int().min(1).max(14).optional(),
    mealTimes: MealTimesSchema.partial({ brunch: true }).optional(), // older apps don't send brunch: it reads as 10:30
    stepAmounts: z.boolean().optional(),
    appTripDetails: z.enum(APP_TRIP_DETAILS).optional(), // a parent's own device only: a connected app gets 403
    aiHealthAccess: z.boolean().optional(), // the family's own devices only: a connected app gets 403
    medications: z.boolean().optional(), // likewise
    medicationNamesOnWalls: z.boolean().optional(), // likewise
    newscastNotFeatured: z.array(z.string()).max(100).optional(), // the whole list
    newscastPostingPaused: z.array(z.string()).max(100).optional(), // the whole list
  })
  // Night hours are a pair: send both, and either both set or both cleared ('' / null).
  .refine((p) => (p.quietFrom === undefined) === (p.quietTo === undefined) && !p.quietFrom === !p.quietTo, {
    message: 'quietFrom and quietTo must be set (or cleared) together',
    path: ['quietTo'],
  })
  .openapi('SettingsPatch');

// Subset of Settings safe to expose with no auth, for the pre-pairing screen / setup wizard
// (which have no API key yet) — no familyName or anything else household-identifying.
export const AppearanceSchema = SettingsSchema.pick({
  themeMode: true,
  darkFrom: true,
  darkTo: true,
  accent: true,
  colorScheme: true,
  customColors: true,
  customSchemes: true,
  backgroundLight: true,
  backgroundDark: true,
  textScale: true,
  density: true,
  typeface: true,
}).openapi('Appearance');

export const AccountSchema = z
  .object({
    id: z.string(),
    kind: z.enum(['google', 'microsoft', 'caldav']),
    name: z.string(),
    createdAt: z.string(),
  })
  .openapi('Account');

export const CalendarFilterSchema = z
  .object({
    mode: z.enum(['all', 'only', 'except']).openapi({ description: "'only': just the events that match; 'except': everything but them; 'all': no filter" }),
    keywords: z.array(z.string().trim().min(1).max(200)).max(200).openapi({ description: 'Words or phrases, matched as whole words in the title, ignoring case (like category keywords). An event matches with any of them' }),
    allDay: z.enum(['any', 'allDay', 'timed']).openapi({ description: 'An event matches only if it is all-day (allDay) or timed (timed)' }),
    categoryIds: z.array(z.string()).max(100).openapi({ description: 'An event matches only if it has one of these categories' }),
  })
  .openapi('CalendarFilter', { description: 'Which of a calendar\'s events the family sees. An event matches when every condition that is set holds; a filter with no conditions does nothing' });

export const CalendarSchema = z
  .object({
    id: z.string(),
    kind: z.enum(['local', 'ics', 'google', 'microsoft', 'caldav', 'village']).openapi({ description: "'village': a village group's calendar, holding the events other families shared with it (read-only)" }),
    accountId: z.string().nullable(),
    remoteId: z.string().nullable(),
    name: z.string(),
    color: z.string().nullable(),
    memberId: z.string().nullable(),
    memberIds: z.array(z.string()),
    categoryId: z.string().nullable(), // default category for events with no override/keyword match
    writable: z.boolean(),
    enabled: z.boolean(),
    displayEdit: z.boolean(), // wall screens and kids' devices may change its events (admins always can)
    canEditEvents: z.boolean(), // whether the key asking may change its events (see auth.ts canChangeEvents)
    default: z.boolean().openapi({ description: "New events go here when no calendar is named: the family's pick (settings.defaultCalendarId), or Kinwall's while that's unset or can't take events. At most one is true." }),
    lastSyncedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    lastErrorCode: z.string().nullable().openapi({ description: "Why the last sync failed, when it's known: 'revoked' means Google or Microsoft turned down the sign-in and only reconnecting the account fixes it. null otherwise." }),
    syncFailures: z.number().int().openapi({ description: 'Failed syncs in a row; 0 after a good one.' }),
    needsReconnect: z.boolean(), // imported placeholder: settings kept, not syncing until reconnected
    filter: CalendarFilterSchema,
  })
  .openapi('Calendar');

export const CalendarInputSchema = z
  .object({
    kind: z.enum(['local', 'ics', 'google', 'microsoft', 'caldav']),
    name: z.string().min(1),
    color: z.string().nullable().optional(),
    memberId: z.string().nullable().optional(), // legacy - use memberIds
    memberIds: z.array(z.string()).optional(),
    categoryId: z.string().nullable().optional(),
    accountId: z.string().nullable().optional(),
    remoteId: z.string().nullable().optional(),
    url: z.string().url().optional(),
    writable: z.boolean().optional(), // false marks a provider calendar read-only (can only lower access)
  })
  .openapi('CalendarInput');

export const EventInstanceSchema = z
  .object({
    id: z.string(),
    calendarId: z.string(),
    title: z.string(),
    start: z.string(),
    end: z.string(),
    allDay: z.boolean(),
    location: z.string().nullable(),
    description: z.string().nullable().openapi({ description: "The event's notes, plain text with line breaks. Synced two-way with Google (description), Outlook (body) and CalDAV (DESCRIPTION); HTML from a provider arrives as text" }),
    memberIds: z.array(z.string()),
    color: z.string(),
    rrule: z.string().nullable(),
    occurrenceStart: z.string().nullable(),
    readOnly: z.boolean(),
    seriesId: z.string().nullable(),
    memberScope: z.enum(['occurrence', 'series', 'calendar', 'none']),
    categoryId: z.string().nullable(),
    categorySource: z.enum(['event', 'series', 'keyword', 'calendar']).nullable(),
    reminders: z.array(z.number()).nullable(), // minutes-before in effect: the event's own, else the household default
    reminderSource: z.enum(['event', 'default']).nullable(), // where `reminders` came from; null = no reminders at all
    travelMinutes: z.number().nullable(), // Kinwall-only travel time; never sent to the provider
    leaveAt: z.string().nullable(), // start - travelMinutes; null when no travel time or all-day
    remindBeforeLeave: z.boolean(), // reminders count back from leaveAt instead of start
    busy: z.boolean().openapi({ description: "Show as busy (true, the default) or free (false). A free event isn't Now/Next, gets no transition warnings or leave-by and doesn't count as a busy hour; its own reminders still fire. Synced from Google (transparency), Outlook (showAs) and ICS (TRANSP)" }),
    linkedItemCount: z.number().optional(), // open list items linked to this event (GET /api/events only)
    noteCount: z.number().optional(), // notes in this event's thread (GET /api/events only)
    prepAt: z.string().nullable().optional().openapi({ description: "A meal's event: when to start prep (the meal time minus the recipe's total or prep time, 30 minutes when it has none). GET /api/events only" }),
    cookId: z.string().nullable().optional().openapi({ description: "A meal's event: the first cook (cookIds[0]). GET /api/events only" }),
    cookIds: z.array(z.string()).optional().openapi({ description: "A meal's event: who's cooking, the people its prep countdown is for. GET /api/events only" }),
    meal: z.object({
      id: z.string(),
      status: z.enum(['planned', 'prepared']).openapi({ description: 'planned, or prepared (shown as Cooked; Ordered for eating out)' }),
      mealKind: z.enum(['recipe', 'freeform', 'dining_out']),
      restaurantId: z.string().nullable().openapi({ description: 'Set for an order night (eating out from a restaurant in the binder)' }),
      orderType: z.enum(['dine_in', 'pickup', 'delivery']).nullable().openapi({ description: "How the family's getting it, eating out (null when not set). Eating there (dine_in) with no orders in isn't waiting on anyone's order" }),
      eaterCount: z.number().openapi({ description: "Who's eating (0 when nobody is picked)" }),
      orderCount: z.number().openapi({ description: 'Orders in so far, each with at least one item (order nights)' }),
    }).nullable().optional().openapi({ description: "The planned meal this event is linked to, so the calendar can mark it without a request per event (the whole meal is GET /api/events/{id}/meal). GET /api/events only; null for other events" }),
    cancelled: z.boolean().optional().openapi({ description: 'This occurrence of a repeating event shared with a village group was called off by the family that shared it (still listed, never reminded). Left out otherwise' }),
    hidden: z.enum(['event', 'series', 'filter']).nullable().optional().openapi({ description: "Why the family doesn't see it: hidden on its own ('event'), with its series ('series'), or by its calendar's filter ('filter'). Set with includeHidden=true; null = shown" }),
  })
  .openapi('EventInstance');

export const EventInputSchema = z
  .object({
    calendarId: z.string().optional().openapi({ description: 'Left out: the default calendar (GET /api/calendars default: true)' }),
    title: z.string().min(1),
    start: z.string(),
    end: z.string(),
    allDay: z.boolean(),
    location: z.string().optional(),
    description: z.string().optional().openapi({ description: 'Notes, plain text (line breaks kept); "" clears them. Written through to Google, Outlook and CalDAV only when sent' }),
    memberIds: z.array(z.string()).optional(),
    rrule: z.string().nullable().optional(),
    categoryId: z.string().nullable().optional(),
    reminders: z.array(z.number().int().min(0).max(40320)).nullable().optional(), // [] = none; null = default (household, or the Google calendar's own). Written through to Google/Outlook
    travelMinutes: z.number().int().min(0).max(600).nullable().optional(), // Kinwall-only, works on any calendar (even read-only)
    remindBeforeLeave: z.boolean().optional(),
    busy: z.boolean().optional().openapi({ description: 'Show as: true = busy (default), false = free. Written through to Google, Outlook and CalDAV' }),
  })
  .openapi('EventInput');

export const ChoreGoalSchema = z.object({
  times: z.number().int().min(1).max(9999),
  every: z.number().int().min(1).max(365),
  unit: z.enum(['day', 'week', 'month']),
  weekStart: z.number().int().min(0).max(6).default(1),
}).openapi('ChoreGoal', { description: 'Complete on any times distinct days per every calendar days/weeks/months. At most once per day. Weeks use weekStart; months begin on the first. dueDate anchors the first interval.' });
export const ChoreGoalProgressSchema = z.object({ done: z.number(), pending: z.number(), target: z.number(), from: z.string(), to: z.string(), full: z.boolean() });

export const ChoreSchema = z
  .object({
    petIds: PetSubjectsSchema.default([]),
    id: z.string(),
    title: z.string(),
    emoji: z.string().nullable(),
    memberId: z.string().nullable(),
    points: z.number(),
    repeatGoal: ChoreGoalSchema.nullable().default(null),
    rrule: z.string().nullable(),
    dueDate: z.string().nullable(),
    dueTime: z.string().nullable().openapi({ description: 'Start time, "HH:MM" (24-hour, household time): when the chore should start each day it is due. It shows on the chore and as its own row on the Board\'s Today card.' }),
    active: z.boolean(),
    sort: z.number(),
    listId: z.string().nullable().openapi({ description: 'Checklist: a list that must be fully ticked before the chore can be completed.' }),
    pluginId: z.string().nullable().openapi({ description: 'Activity: an installed plugin whose play counts toward this chore; it completes once pluginMinutes of play are in for the day.' }),
    pluginMinutes: z.number().nullable().openapi({ description: 'Minutes of active play the activity needs (1-60), when pluginId is set.' }),
    needsApproval: z.boolean().nullable().openapi({ description: "Ticks from wall screens and kids' devices wait for a parent's OK. null follows the person's default (Member.needsApproval)." }),
    approveTimedPlay: z.boolean().openapi({ description: "Activity chores: completion by timed play also waits for a parent's OK (it auto-approves otherwise)." }),
    libraryId: z.string().nullable().openapi({ description: 'The chore library item it was made from (see /api/chore-library), if any. Its completions count as that item\'s "last done".' }),
    timerMinutes: z.number().nullable().openapi({ description: 'Timer length in minutes ("Practice piano - 20 min"): Start on the chore runs the app\'s timer this long, and when it rings it offers to mark the chore done. null = no timer.' }),
    category: z.string().nullable().default(null),
    ongoing: z.boolean().default(false).openapi({ description: 'An optional shared responsibility that stays available after each completion. Each tick creates a separate history chore (sourceId), with its own points and approval.' }),
    sourceId: z.string().nullable().default(null).openapi({ description: 'Ongoing responsibility this completion record belongs to. Read only.' }),
    schoolSubjectId: z.string().nullable().default(null).openapi({ description: 'Schoolwork: the School subject. Ticking it off (once approved) logs schoolMinutes of school time under it.' }),
    schoolKind: z.enum(['lesson', 'homework', 'test', 'project']).nullable().default(null).openapi({ description: 'Schoolwork: what kind; null for an ordinary chore.' }),
    schoolMinutes: z.number().int().nullable().default(null).openapi({ description: 'Schoolwork: minutes logged when it is ticked off (default the timer, else 30).' }),
    schoolDaysOff: z.boolean().default(false).openapi({ description: "Schoolwork: still due on the kid's days off and in summer (homework over a break). Otherwise it's left out on days with no school." }),
    schoolDaysOnly: z.boolean().default(false).openapi({ description: "An ordinary chore (not schoolwork, ongoing or a repeat goal) only required on school days and half days. On a weekend, day off or in summer for its kid (School on, the person a kid in School) it still shows, marked optional (ChoreDay.optional): ticking it earns its points, but it's never late or missed, sends no reminders, doesn't count toward totals or streaks and doesn't hold Free time. A one-of chore is optional only when none of its people have school; an Anyone chore is always required. Copies for several people share it, each following its own kid's days." }),
    eligibleMemberIds: z.array(z.string()).nullable().default(null).openapi({ description: '"Just one of them": an Anyone chore (memberId null) only these people can do. The first of them to tick it finishes it for the day and gets the points. null = anyone.' }),
    groupId: z.string().nullable().default(null).openapi({ description: 'Set on a chore for several people: each has their own copy, and the copies share this id. Editing one changes them all (except memberId and sort); deleting one deletes them all.' }),
  })
  .openapi('Chore');

export const ChoreInputSchema = z
  .object({
    petIds: PetSubjectsSchema.optional(),
    category: z.string().trim().min(1).max(80).nullable().optional(),
    ongoing: z.boolean().optional(),
    title: z.string().min(1),
    emoji: EmojiSchema.nullable().optional(),
    memberId: z.string().nullable().optional(),
    memberIds: z.array(z.string()).max(100).optional().openapi({ description: 'Several people, each with their own copy to tick off (linked by groupId); [] for Anyone. Replaces memberId. On an update, the chore\'s whole group becomes exactly these people: copies are kept, added or deleted.' }),
    oneOf: z.boolean().optional().openapi({ description: 'With memberIds of two or more: one shared chore that any one of them does (eligibleMemberIds) instead of a copy each.' }),
    points: z.number().optional(),
    repeatGoal: ChoreGoalSchema.nullable().optional(),
    rrule: z.string().nullable().optional(),
    dueDate: z.string().nullable().optional(),
    dueTime: z.string().regex(HHMM_RE, 'Use a time like 16:00.').nullable().optional().openapi({ description: 'Start time, "HH:MM" (24-hour, household time); null for none.' }),
    active: z.boolean().optional(),
    sort: z.number().optional(),
    listId: z.string().nullable().optional().openapi({ description: 'Checklist list id; null to unlink. A reusable list resets when the chore is completed.' }),
    pluginId: z.string().nullable().optional().openapi({ description: "Activity plugin id (see GET /api/plugins); null to unlink. Kinwall's player completes the chore once the day's play reaches pluginMinutes." }),
    pluginMinutes: z.number().int().min(1).max(60).optional().openapi({ description: 'Minutes of active play needed, 1-60 (default 5).' }),
    needsApproval: z.boolean().nullable().optional().openapi({ description: "true/false overrides the person's default; null follows it." }),
    approveTimedPlay: z.boolean().optional(),
    libraryId: z.string().nullable().optional().openapi({ description: 'Create only: the chore library item this chore is made from (e.g. a repeating version of it).' }),
    timerMinutes: z.number().int().min(1).max(240).nullable().optional().openapi({ description: 'Timer length in minutes, 1-240; null for no timer.' }),
    schoolSubjectId: z.string().nullable().optional().openapi({ description: 'Schoolwork: a School subject id; null makes it an ordinary chore again.' }),
    schoolKind: z.enum(['lesson', 'homework', 'test', 'project']).nullable().optional(),
    schoolMinutes: z.number().int().min(1).max(1440).nullable().optional(),
    schoolDaysOff: z.boolean().optional(),
    schoolDaysOnly: z.boolean().optional().openapi({ description: 'Only required on school days (see Chore.schoolDaysOnly). Ignored, and saved false, for schoolwork, ongoing chores and repeat goals.' }),
  })
  .openapi('ChoreInput');

// Progress on an activity-linked chore for one day. doneSeconds is the assignee's play; for an
// Anyone chore, whoever has played most.
export const ActivityProgressSchema = z.object({
  pluginId: z.string(),
  name: z.string().nullable(),
  emoji: z.string().nullable(),
  available: z.boolean(),
  needSeconds: z.number(),
  doneSeconds: z.number(),
});

export const ChoreDateCountSchema = z.object({ date: z.string(), memberId: z.string().nullable(), total: z.number().int(), remaining: z.number().int(), pending: z.number().int(), dismissed: z.number().int().openapi({ description: 'Missed and marked not done by a parent: part of total, not of remaining.' }) }).openapi('ChoreDateCount');

export const ChoreDaySchema = ChoreSchema.extend({
  handoff: z.object({fromMemberId:z.string(),until:z.string()}).nullable().optional().openapi({description:'Temporary dated duty; the underlying chore assignee stays unchanged.'}),
  goalProgress: ChoreGoalProgressSchema.nullable().optional(),
  completed: z.boolean().openapi({ description: "Done and counted (a completion waiting for a parent's OK is pending instead)." }),
  pending: z.boolean().openapi({ description: "Ticked from a wall screen or kid's device, waiting for a parent's OK: no points yet." }),
  rejection: z.object({ note: z.string().nullable(), at: z.string() }).nullable().openapi({ description: "A parent's \"Not yet\" for this day, until it's ticked again." }),
  dismissed: z.boolean().openapi({ description: 'A parent marked this missed day not done (PUT /api/chores/{id}/dismissal): no points, and not counted as left. Ticking it off clears it.' }),
  optional: z.boolean().optional().openapi({ description: "Only required on school days, and there's no school today for its kid (schoolDaysOnly): shown, and tickable for its points, but not late, not left and not counted in totals. Left out: false." }),
  freeTime: z.boolean().optional().openapi({ description: "Free time (routine mode) needs this chore: the same chores GET /api/routine-mode/{memberId} counts in total and remaining. Only for kids with routine mode on and for today or later; a kid's own device sees it only on its own chores. Left out: false." }),
  completedAt: z.string().nullable(),
  completedBy: z.string().nullable(),
  checklist: z.object({ listId: z.string(), name: z.string(), total: z.number(), done: z.number() }).nullable().openapi({ description: 'Progress on the linked checklist, when the chore has one.' }),
  activity: ActivityProgressSchema.nullable().openapi({ description: "The linked activity and the day's play, when the chore has one. available is false when the plugin was removed or turned off (the chore is then a plain one)." }),
}).openapi('ChoreDay');

// manual: open items by priority (urgent, high, normal, low), overdue first within each, then the
// hand-set order. priority: the same, then soonest due. added: newest first. due: soonest first,
// undated last. alpha: A-Z, case-insensitive. aisle (shopping lists): by store, then aisle - the
// store's own aisle order when set, else natural order ("Aisle 2" before "Aisle 10") - items with
// no aisle last, then A-Z. The default for new shopping lists.
export const ListSortBySchema = z.enum(['manual', 'added', 'due', 'priority', 'alpha', 'aisle']);
export const ListGroupBySchema = z.enum(['store', 'category', 'aisle', 'none']);
const KeepCheckedDoc = 'Checked items stay in place, crossed off, until Checkout (or Reset on a reusable list). Default: on for shopping and reusable lists, off for to-do lists (which move checked items to a Done section).';
export const ListItemPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);
// A shopping list's type (0076): groceries or other shopping, each with its own catalog. kind stays 'shopping' for both.
export const ListCatalogSchema = z.enum(['groceries', 'shopping']).openapi({
  description: "A shopping list's type: groceries (food and household groceries; meals add ingredients here) or shopping (hardware store, department store...). Each has its own catalog of remembered items, places and categories. Given on shopping lists only (null on others); a new shopping list without one is groceries when its name looks like groceries (Groceries, Grocery, Food, Supermarket, Market, Produce, Pantry), else shopping.",
});

export const ListKindSchema = z.enum(['todo', 'shopping', 'reusable']);
// What a to-do list is for (0143). pantry: food at home. kind stays 'todo' (as groceries and shopping
// both stay kind 'shopping') so apps that only know three kinds keep working and show it as a to-do list.
export const ListPurposeSchema = z.enum(['pantry']).openapi({
  description: "What a to-do list is for. pantry: food the family has at home. An item's dueDate is its use-by date and its category is where it's kept (e.g. Fridge, Freezer, Pantry); checking it off means it's used up. kind stays todo, so a client that doesn't know purpose shows it as a to-do list. null on every other list.",
});

/** Who did something on a list: a family member (memberId), or a device or app that is nobody's
 * (label: a wall screen's name such as "Kitchen wall", an automation key's name, or "Assistant" for a
 * connected app). Exactly one of the two is set; the field is null when nobody is known. */
export const ActorSchema = z
  .object({ memberId: z.string().optional(), label: z.string().optional() })
  .openapi('Actor', { description: 'Who did it: a family member (memberId) or a named device or app (label, e.g. "Kitchen wall", "Assistant"). Exactly one is set.' });

export const ListSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    emoji: z.string().nullable(),
    color: z.string().nullable(),
    kind: ListKindSchema,
    purpose: ListPurposeSchema.nullable(),
    restock: z.boolean().openapi({ description: "Pantry lists: checking an item off (used up) adds it to the family's default Groceries list (else the first one), unless an item of that name is already open there; unticking it takes that grocery item back off while it isn't ticked. false on every other list." }),
    memberIds: z.array(z.string()),
    groupBy: ListGroupBySchema,
    sortBy: ListSortBySchema, // item order within each group
    keepChecked: z.boolean().openapi({ description: KeepCheckedDoc }),
    catalog: ListCatalogSchema.nullable(),
    isDefault: z.boolean().openapi({ description: "The family's default list for its shopping type (catalog): what barcode scans, meal ingredients, widgets, Siri and tiles use. At most one per type; false on other lists." }),
    sort: z.number(),
    archived: z.boolean(),
    createdAt: z.string(),
    itemCount: z.number(),
    openCount: z.number(),
    overdueCount: z.number().openapi({ description: 'Items not done whose due date is before today (household timezone).' }),
    itemsRev: z.number().openapi({ description: "Goes up whenever this list's items or their steps change. Sync clients compare it to skip refetching an unchanged list's detail." }),
    lastDoneAt: z.string().nullable().openapi({ description: 'Reusable lists: when it was last reset with something checked (Reset, or its chore done). Null until then.' }),
    lastDoneBy: ActorSchema.nullable().openapi({ description: 'Reusable lists: who last did it (whoever reset it, or did its chore). Null when unknown.' }),
    startsOn: z.string().nullable().openapi({ description: "Occasions (a pantry list holding food set aside for a holiday, a party or a trip): its first day, YYYY-MM-DD in the household's calendar. Null on every other list." }),
    endsOn: z.string().nullable().openapi({ description: "Occasions: its last day, roughly (YYYY-MM-DD, household). On it a grown-up's phone gets one reminder while food is left; the day after, the app asks what to do with the leftovers (POST /api/lists/{id}/leftovers). Null on every other list." }),
  })
  .openapi('List');

export const ListInputSchema = z
  .object({
    name: z.string().min(1).max(200),
    kind: ListKindSchema,
    purpose: ListPurposeSchema.nullable().optional().openapi({ description: 'pantry (with kind todo) makes a pantry list. Left out or null: none.' }),
    restock: z.boolean().optional().openapi({ description: 'Pantry lists: add used-up food to the grocery list (see List.restock). Default false; ignored on other lists.' }),
    emoji: EmojiSchema.nullable().optional(),
    color: z.string().max(50).nullable().optional(),
    memberIds: z.array(z.string()).max(100).optional(),
    groupBy: ListGroupBySchema.optional(),
    sortBy: ListSortBySchema.optional(),
    keepChecked: z.boolean().optional().openapi({ description: KeepCheckedDoc }),
    catalog: ListCatalogSchema.optional(),
    startsOn: z.iso.date().nullable().optional().openapi({ description: 'Pantry lists: makes it an occasion from this day (YYYY-MM-DD, household). Send endsOn with it; null (both) makes it a plain pantry list. Not on a kid\'s own device.' }),
    endsOn: z.iso.date().nullable().optional().openapi({ description: 'Occasions: its last day, on or after startsOn (the same day for one party).' }),
  })
  .openapi('ListInput');

export const ListPatchSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    emoji: EmojiSchema.nullable().optional(),
    color: z.string().max(50).nullable().optional(),
    kind: ListKindSchema.optional(),
    purpose: ListPurposeSchema.nullable().optional().openapi({ description: 'pantry makes a to-do list a pantry list; null makes it a plain to-do list. Left out: kept while the list stays a to-do list.' }),
    restock: z.boolean().optional().openapi({ description: 'Pantry lists: add used-up food to the grocery list (see List.restock). A list that stops being a pantry list turns it off.' }),
    memberIds: z.array(z.string()).max(100).optional(),
    groupBy: ListGroupBySchema.optional(),
    sortBy: ListSortBySchema.optional(),
    keepChecked: z.boolean().optional().openapi({ description: KeepCheckedDoc }),
    catalog: ListCatalogSchema.optional(),
    sort: z.number().optional(),
    archived: z.boolean().optional(),
    isDefault: z.boolean().optional().openapi({ description: "true makes this shopping list its type's default (the previous one stops being it); false clears it. Parent devices only." }),
    startsOn: z.iso.date().nullable().optional().openapi({ description: 'Pantry lists: makes it an occasion from this day (YYYY-MM-DD, household). With endsOn, or either alone to move one end; null (both) makes it a plain pantry list. Parent devices only.' }),
    endsOn: z.iso.date().nullable().optional().openapi({ description: 'Occasions: its last day, on or after startsOn (the same day for one party).' }),
  })
  .openapi('ListPatch');


export const ListItemStepSchema = z
  .object({
    id: z.string(), title: z.string(), done: z.boolean(), sort: z.number(),
    addedBy: ActorSchema.nullable().openapi({ description: 'Who added the step; null when unknown.' }),
    checkedBy: ActorSchema.nullable().openapi({ description: 'Who ticked the step; null when not done or unknown.' }),
  })
  .openapi('ListItemStep');

const StepTitleSchema = z.string().min(1).max(500).refine((s) => s.trim().length > 0, 'must not be empty');

export const ListItemStepInputSchema = z.object({ title: StepTitleSchema }).openapi('ListItemStepInput');

export const ListItemStepPatchSchema = z
  .object({ title: StepTitleSchema.optional(), done: z.boolean().optional(), sort: z.number().optional() })
  .openapi('ListItemStepPatch');

export const ListItemStepReorderSchema = z.object({ stepIds: z.array(z.string()).max(500) }).openapi('ListItemStepReorder');

export const ListItemSchema = z
  .object({
    id: z.string(),
    listId: z.string(),
    title: z.string(),
    notes: z.string().nullable(),
    quantity: z.string().nullable(),
    store: z.string().nullable(),
    category: z.string().nullable().openapi({ description: 'Shopping lists: the department (e.g. "Dairy"). Pantry lists (purpose pantry): where it is kept (e.g. "Fridge", "Freezer", "Pantry").' }),
    aisle: z.string().nullable().openapi({ description: 'Where in the store, e.g. "Aisle 4" or "Back wall".' }),
    memberId: z.string().nullable(),
    forMemberIds: z.array(z.string()).openapi({ description: 'Who the item is for (member ids), e.g. a gift or a watch band for Maya; [] = for everyone. Separate from memberId, who it is assigned to.' }),
    onSale: z.boolean().openapi({ description: 'On sale this trip (shopping lists). Cleared when the item is checked off.' }),
    dueDate: z.string().nullable().openapi({ description: 'YYYY-MM-DD. On a pantry list (purpose pantry), the use-by (or best-by) date: before today (household timezone) it counts as overdue, i.e. expired.' }),
    gotOn: z.iso.date().nullable().optional().openapi({ description: 'YYYY-MM-DD food was bought or received (pantry lists). null when unknown; omitted by older exports.' }),
    fromListId: z.string().nullable().optional().openapi({ description: 'On an occasion: the pantry list it was set aside from, where it goes back as a leftover. Null elsewhere.' }),
    hadAt: z.string().nullable().optional().openapi({ description: 'When food on an occasion was first tasted (Had one or used up). Null while untouched.' }),
    eventId: z.string().nullable(), // linked calendar event (series id for a recurring local event)
    priority: ListItemPrioritySchema, // open urgent/high items sort first, low last (see ListSortBySchema)
    done: z.boolean(),
    doneAt: z.string().nullable(),
    doneBy: z.string().nullable().openapi({ description: 'The member who checked it off (checkedBy.memberId); null when not done, unknown or not a person. Kept for older clients: checkedBy also names wall screens and apps.' }),
    addedBy: ActorSchema.nullable().openapi({ description: 'Who added the item; null when unknown (items from before this was kept).' }),
    checkedBy: ActorSchema.nullable().openapi({ description: 'Who checked it off; null when not done or unknown. Cleared by untick and Reset.' }),
    sort: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
    // Ordered sub-steps. An item with steps is done exactly when all of them are.
    steps: z.array(ListItemStepSchema),
    stepsDone: z.number(),
    stepsTotal: z.number(),
    noteCount: z.number().optional(), // notes in this item's thread (GET /api/lists/{id} only)
    plannedFor: z.iso.date().optional().describe('On a pantry list, the day this food is linked to a planned meal.'),
    pantryUndoId: z.string().optional().describe('Returned when a pantry action checks off food. Use with the undo action.'),
    meals: z.array(z.string()).optional().openapi({ description: 'Planned meals this item was added for (GET /api/lists/{id} only).' }),
    places: z
      .array(z.object({ store: z.string().nullable(), aisle: z.string().nullable() }))
      .optional()
      .openapi({ description: 'Where the family has kept this item, newest first: one entry per store with its aisle there (GET /api/lists/{id} only). The first store is where it was last bought.' }),
  })
  .openapi('ListItem');

export const BarcodeSchema = z.string().regex(/^\d{8,14}$/, 'must be 8 to 14 digits (EAN or UPC)');
const ListItemInputSchema = z.object({
  // Optional client-made id (a UUID): an app that adds items offline replays the add without duplicating it.
  id: z.string().uuid().optional(),
  title: z.string().min(1).max(500).refine((s) => s.trim().length > 0, 'must not be empty'),
  notes: z.string().max(5000).nullable().optional(),
  quantity: z.string().max(200).nullable().optional(),
  store: z.string().max(200).nullable().optional(),
  category: z.string().max(200).nullable().optional(),
  aisle: z.string().max(60).nullable().optional(),
  memberId: z.string().nullable().optional(),
  forMemberIds: z.array(z.string()).max(50).optional().openapi({ description: 'Who the item is for (member ids); [] or left out = for everyone. An unknown id is a 400.' }),
  onSale: z.boolean().optional().openapi({ description: 'On sale (shopping lists); left out = not on sale.' }),
  gotOn: z.iso.date().nullable().optional().openapi({ description: 'YYYY-MM-DD food was bought or received (pantry lists). Left out or null = unknown.' }),
  dueDate: z.string().nullable().optional(),
  eventId: z.string().nullable().optional(),
  priority: ListItemPrioritySchema.optional(),
  steps: z.array(StepTitleSchema).max(100).optional(), // step titles, in order
  // Scanned (shopping and pantry lists): remembered as this item's name for the barcode, not stored on the item.
  barcode: BarcodeSchema.optional(),
});

// POST /api/lists/:id/items accepts a single item or an array (always returns an array).
export const ListItemInputBodySchema = z.union([ListItemInputSchema, z.array(ListItemInputSchema).max(1000)]).openapi('ListItemInputBody');

export const PantryActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('used'), reviewId: z.string().min(1).optional() }).strict(),
  z.object({ action: z.literal('tossed') }).strict(),
  z.object({ action: z.literal('date'), useBy: z.iso.date().nullable() }).strict(),
  z.object({ action: z.literal('undo'), undoId: z.string().min(1) }).strict(),
]).describe('Pantry only, sent by itself. Used checks off the whole row and honors restock. Tossed checks it off without restocking. Date edits its use-by date. Undo reverses the matching check-off. reviewId limits a used action to a still-eligible item in that cooked meal’s review.');
export const ListItemPatchSchema = z
  .object({
    pantryAction: PantryActionSchema.optional(),
    gotOn: z.iso.date().nullable().optional().openapi({ description: 'YYYY-MM-DD food was bought or received (pantry lists). null clears it; omitted keeps it.' }),
    title: z
      .string()
      .min(1)
      .max(500)
      .refine((s) => s.trim().length > 0, 'must not be empty')
      .optional(),
    notes: z.string().max(5000).nullable().optional(),
    quantity: z.string().max(200).nullable().optional(),
    store: z.string().max(200).nullable().optional(),
    category: z.string().max(200).nullable().optional(),
    aisle: z.string().max(60).nullable().optional(),
    aisleStore: z.string().min(1).optional().openapi({
      description: 'Shopping trip: the store `aisle` is at, when that is not (or not yet) the item\'s store. The aisle is remembered for that store; the item takes it only if its store is that one or empty (its store is left as is).',
    }),
    memberId: z.string().nullable().optional(),
    forMemberIds: z.array(z.string()).max(50).optional().openapi({ description: 'Who the item is for (member ids); [] = for everyone. Replaces the whole set. An unknown id is a 400.' }),
    onSale: z.boolean().optional().openapi({ description: 'On sale. Checking the item off clears it.' }),
    dueDate: z.string().nullable().optional(),
    eventId: z.string().nullable().optional(),
    priority: ListItemPrioritySchema.optional(),
    done: z.boolean().optional(), // also ticks (or unticks) every step
    doneBy: z.string().nullable().optional(),
  })
  .openapi('ListItemPatch');

export const ListGroupSchema = z
  .object({
    kind: z.enum(['store', 'category']),
    name: z.string(),
    sort: z.number(),
  })
  .openapi('ListGroup');

// Pantry (routes/pantry.ts, pantry.ts): open items on pantry lists and recipes that use up what's expiring.
export const UseByStatusSchema = z.enum(['expired', 'today', 'soon', 'later']).openapi({
  description: 'expired: its use-by date has passed; today; soon: within 3 days; later. Days are in the household timezone.',
});
export const PantryItemSchema = z
  .object({
    id: z.string().openapi({ description: 'The list item id (PATCH /api/lists/{listId}/items/{id} with done: true marks it used up).' }),
    listId: z.string(),
    listName: z.string(),
    memberId: z.string().nullable().optional(),
    listMemberIds: z.array(z.string()).optional(),
    occasion: z.boolean().optional().describe('Food set aside for an occasion cannot be linked to meals.'),
    plannedFor: z.iso.date().optional().describe('The day this food is linked to a planned meal, if any.'),
    title: z.string(),
    quantity: z.string().nullable(),
    kept: z.string().nullable().openapi({ description: "Where it's kept (the item's category), e.g. Fridge." }),
    useBy: z.string().nullable().openapi({ description: 'YYYY-MM-DD (the item\'s dueDate), or null when none is set.' }),
    gotOn: z.string().nullable().openapi({ description: 'YYYY-MM-DD food was bought or received; null when unknown.' }),
    daysLeft: z.number().int().nullable().openapi({ description: 'Days until the use-by date: 0 today, negative once past it; null without a date.' }),
    status: UseByStatusSchema.nullable(),
  })
  .openapi('PantryItem');
export const PantryQuerySchema = z.object({
  days: z.string().regex(/^\d{1,3}$/, 'a whole number of days').transform(Number).refine((n) => n <= 365, 'at most 365').optional()
    .openapi({ type: 'integer', description: 'Expiring means a use-by date within this many days of today (0: today and anything past it). Default 7, at most 365.' }),
  listId: z.string().optional().openapi({ description: 'Only this pantry list (default: every unarchived pantry list). 404 when it is not a pantry list, or is archived.' }),
});
export const PantryStockSchema = z.object({
  listId: z.string().openapi({ description: 'The pantry list to add to. 404 when it is not a pantry list, or is archived.' }),
  items: z.array(z.object({
    title: z.string().min(1).max(500).refine((s) => s.trim().length > 0, 'must not be empty'),
    quantity: z.string().max(200).nullable().optional(),
  })).min(1).max(500),
});
export const PantryStockedSchema = z
  .object({
    added: z.array(ListItemSchema).openapi({ description: 'The new pantry items: got on today, with no place kept and a use-by date only when the same food had both dates on a pantry list before (that shelf life again, from today).' }),
    skipped: z.array(z.string()).openapi({ description: 'Titles left out because the same food is already open on that list.' }),
  })
  .openapi('PantryStocked');
export const PantryRecentQuerySchema = z.object({
  days: z.string().regex(/^\d{1,2}$/, 'a whole number of days').transform(Number).refine((n) => n >= 1 && n <= 60, 'between 1 and 60').optional()
    .openapi({ type: 'integer', description: 'Food got on within this many days, today included. Default 14, 1 to 60.' }),
});
export const PantryReceiptSchema = z
  .object({
    gotOn: z.string().openapi({ description: 'YYYY-MM-DD the food was got on.' }),
    addedBy: ActorSchema.nullable().openapi({ description: 'Who put it on the pantry list: a member, or a device or app by its name (a store sync\'s key). Null when unknown.' }),
    items: z.array(PantryItemSchema.extend({ fromListId: z.string().nullable().openapi({ description: 'Set aside for an occasion (listId is the occasion): the pantry list it came from.' }) })),
  })
  .openapi('PantryReceipt');
export const PantryRecentSchema = z
  .object({
    today: z.string(),
    receipts: z.array(PantryReceiptSchema).openapi({ description: 'Open food on unarchived pantry lists (occasions too) got on in the last `days`, one receipt per day and who added it, newest first; items A-Z.' }),
  })
  .openapi('PantryRecent');
export const PantryExpiringSchema = z
  .object({
    today: z.string().openapi({ description: "The household's today, YYYY-MM-DD." }),
    days: z.number().int(),
    items: z.array(PantryItemSchema).openapi({ description: 'Open pantry items with a use-by date within `days`, soonest (and expired) first.' }),
  })
  .openapi('PantryExpiring');
const PantryUseSchema = PantryItemSchema.extend({ ingredient: z.string().openapi({ description: "The recipe's ingredient it matched." }) }).openapi('PantryUse');
export const PantrySuggestionsQuerySchema = PantryQuerySchema.extend({
  limit: z.string().regex(/^\d{1,2}$/, 'a whole number').transform(Number).refine((n) => n >= 1 && n <= 50, 'between 1 and 50').optional()
    .openapi({ type: 'integer', description: 'How many recipes, 1-50. Default 10.' }),
});
export const PantrySuggestionsSchema = z
  .object({
    today: z.string(),
    days: z.number().int(),
    expiring: z.array(PantryItemSchema).openapi({ description: 'What to use within `days`, soonest first.' }),
    suggestions: z.array(z.object({
      recipe: z.object({ id: z.string(), name: z.string(), imageUrl: z.string().nullable(), totalMinutes: z.number().nullable(), rating: z.number().nullable().openapi({ description: 'Family average stars, 1-5.' }) }),
      score: z.number().openapi({ description: 'Higher is better: each expiring item it uses counts 1 / (1 + days left) (today or past: 1), plus 0.1 per other pantry item, minus 0.02 per missing ingredient.' }),
      uses: z.array(PantryUseSchema).openapi({ description: 'The expiring items it uses, soonest first.' }),
      alsoHave: z.array(PantryUseSchema).openapi({ description: 'Other pantry items it uses (not expiring within `days`).' }),
      missing: z.array(z.string()).openapi({ description: "Its ingredients the pantry doesn't have (salt, pepper, oil and water are assumed)." }),
    })).openapi({ description: "The family's meal recipes (not basics or archived ones) that use at least one expiring item, best first." }),
    unmatched: z.array(PantryItemSchema).openapi({ description: 'Expiring items none of the suggested recipes use: ideas wanted.' }),
    similar: z.array(z.object({
      recipe: z.object({ id: z.string(), name: z.string() }),
      item: PantryItemSchema,
      ingredient: z.string().openapi({ description: 'The recipe ingredient with the same main food as the pantry item.' }),
    })).optional().openapi({ description: 'Up to five other saved meal recipes with a similar main food, soonest use-by first. These are ideas only. Do not count or link the pantry item as an ingredient used by the recipe.' }),
  })
  .openapi('PantrySuggestions');

// GET /api/lists/{id}?store=X: the list as shopped at that store.
export const ListTripSchema = z
  .object({
    store: z.string(),
    items: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        quantity: z.string().nullable(),
        done: z.boolean(),
        store: z.string().nullable(),
        aisle: z.string().nullable(),
        section: z.enum(['aisle', 'unknown', 'other']),
        listId: z.string().optional().openapi({ description: 'Set on an item from another list (alsoAtStore): tick it there.' }),
        listName: z.string().optional(),
      }),
    ),
  })
  .openapi({ description: "Items in walking order at `store`: those planned for it or for anywhere by that store's aisles (its custom order, else natural), each with its aisle there; then 'unknown' (no aisle known there); then 'other' (planned for a different store)." })
  .openapi('ListTrip');

export const ListDetailSchema = z
  .object({
    list: ListSchema,
    items: z.array(ListItemSchema),
    groups: z.array(ListGroupSchema),
    // The list type's values (items on its lists, its remembered places and aisle orders) for the item pickers.
    suggestions: z.object({
      stores: z.array(z.string()).openapi({ description: "The list type's stores, the family's default store for it (defaultStore) first, then A-Z." }),
      defaultStore: z.string().nullable().optional().openapi({ description: "The family's default store for this list type (settings defaultGroceryStore / defaultShoppingStore), when it's one of stores: Shop starts there. null: none." }),
      categories: z.array(z.string()),
      aisles: z.array(z.object({ store: z.string().nullable(), aisle: z.string() })),
      // Shopping lists: names to autocomplete, most used first (up to 300) - remembered from past adds
      // on lists of the same type (catalog), then, on Groceries, recipe ingredients (uses 0). key is the matching key; place is
      // where it goes at ?store=, else its newest store.
      items: z
        .array(
          z.object({
            title: z.string(),
            key: z.string(),
            uses: z.number(),
            category: z.string().optional(),
            place: z.object({ store: z.string(), aisle: z.string().nullable() }).optional(),
          }),
        )
        .optional(),
    }),
    // Stores whose aisles have a custom walking order (aisle sort and grouping follow it).
    aisleOrder: z.array(z.object({ store: z.string().nullable(), aisles: z.array(z.string()) })),
    trip: ListTripSchema.optional(),
    alsoAtStore: z
      .array(ListItemSchema.extend({ listName: z.string(), places: z.array(z.object({ store: z.string().nullable(), aisle: z.string().nullable() })) }))
      .optional()
      .openapi({
        description:
          "With ?store= on a shopping list: items on the other type's shopping lists (a Groceries trip gets Shopping lists' items, and the other way round) planned for that store, or for anywhere and found there before, with the place there. Each has its listId and listName: tick and check them out on that list. Archived lists are left out.",
      }),
  })
  .openapi('ListDetail');

// Rename (to: a name) or remove (to: null) a store, category or aisle everywhere: items on every
// list, remembered places, group and aisle orders. An aisle is per store (store: null = no store).
export const ListValueRenameSchema = z
  .object({
    field: z.enum(['store', 'category', 'aisle']),
    from: z.string().min(1),
    to: z.string().trim().min(1).max(60).nullable(),
    store: z.string().nullable().optional(),
    catalog: ListCatalogSchema.optional().openapi({ description: 'Rename or remove it in this list type only: items on its lists, its catalog (remembered places), its aisle orders and its default store. Without it, every list type.' }),
  })
  .openapi('ListValueRename');

// A catalog (groceries or shopping): a remembered item, where it's found per store, and edits to it.
export const RememberedItemSchema = z
  .object({
    key: z.string().openapi({ description: 'Matching key (case, spacing and simple plurals ignored); use it in /api/lists/remembered/{key}.' }),
    title: z.string(),
    uses: z.number().openapi({ description: 'Times added to a shopping list (0: added to the catalog only).' }),
    lastUsed: z.string().nullable(),
    category: z.string().nullable().openapi({ description: 'Department, e.g. "Produce".' }),
    places: z.array(z.object({ store: z.string(), aisle: z.string().nullable(), updatedAt: z.string() })).openapi({ description: 'Stores it is found at (by name), each with its aisle there.' }),
    lastStore: z.string().nullable().openapi({ description: 'Where it was last bought or planned: a new add goes there.' }),
    tags: z.array(z.string()).openapi({ description: 'The family\'s own categories for it, e.g. "Breakfast", "Lunchbox" (not its store department).' }),
  })
  .openapi('RememberedItem');

const CatalogValue = z.string().trim().min(1).max(60);
const CatalogTag = z.string().trim().min(1).max(40);
export const RememberedTagRenameSchema = z
  .object({ from: z.string().min(1), to: CatalogTag.nullable().openapi({ description: 'New name, or null to remove it from every item.' }) })
  .openapi('RememberedTagRename');
export const RememberedItemPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional().openapi({ description: 'New spelling. A different name moves it (409 if that name is already in the catalog).' }),
    category: CatalogValue.nullable().optional(),
    places: z
      .array(z.object({ store: CatalogValue, aisle: CatalogValue.nullable().optional() }))
      .max(50)
      .refine((ps) => new Set(ps.map((p) => p.store)).size === ps.length, 'each store once')
      .optional()
      .openapi({ description: 'Replaces its stores: each with its aisle there (null = not known). Stores left out are forgotten.' }),
    tags: z
      .array(CatalogTag)
      .max(10)
      .optional()
      .openapi({ description: 'Replaces its categories (up to 10, 40 characters each). Trimmed and deduped ignoring case; a category the family already has keeps its spelling. [] clears them.' }),
  })
  .openapi('RememberedItemPatch');
export const RememberedItemInputSchema = RememberedItemPatchSchema.extend({ title: z.string().trim().min(1).max(200) }).openapi('RememberedItemInput');

export const StoreAislesSchema = z
  .object({
    store: z.string().nullable(),
    aisles: z.array(z.string().min(1).max(60)).max(200),
    catalog: ListCatalogSchema.optional().openapi({ description: 'The list type whose order this is (groceries, the default, or shopping): a store used by both has one in each.' }),
  })
  .openapi('StoreAisles');

// Checkout / Reset: only these items (still checked) when given, else every checked item.
// store (Checkout at the end of a shopping trip): remembered as where these items were last bought.
export const ListCheckedSchema = z.object({ itemIds: z.array(z.string()).max(1000).optional(), store: z.string().min(1).optional() }).openapi('ListChecked');

export const ListItemMoveSchema = z
  .object({ itemIds: z.array(z.string()).min(1).max(1000), toListId: z.string().min(1).openapi({ description: 'Another list of the same type.' }) })
  .openapi('ListItemMove');

export const HadOneSchema = z
  .object({ quantity: z.string().max(200).nullable().openapi({ description: "The quantity this device showed when someone tapped Had one. When the item's quantity is no longer that (another device just counted one), nothing changes and the item comes back as it is now." }) })
  .openapi('HadOne');
export const LeftoversSchema = z
  .object({
    gone: z.array(z.string()).max(1000).openapi({ description: 'Items eaten or thrown out: ticked (used up).' }),
    keep: z.array(z.string()).max(1000).openapi({ description: 'Items still good: back to the pantry list each came from (fromListId), or the first pantry list when that one is gone or archived.' }),
  })
  .openapi('Leftovers');
export const LeftoversDoneSchema = z
  .object({
    gone: z.number().int().openapi({ description: 'How many were ticked now (ones already done or not on the occasion any more are skipped, so a retry is safe).' }),
    kept: z.number().int().openapi({ description: 'How many went back to a pantry list now.' }),
    archived: z.boolean().openapi({ description: 'The occasion is archived: nothing is left open on it.' }),
  })
  .openapi('LeftoversDone');

export const ListReorderSchema = z.object({ itemIds: z.array(z.string()).max(1000) }).openapi('ListReorder');

export const ListOrderSchema = z
  .object({ ids: z.array(z.string()).max(1000).openapi({ description: 'List ids in the order to show them. Lists left out keep their order, after these.' }) })
  .openapi('ListOrder');

export const ListGroupsInputSchema = z
  .object({ groups: z.array(z.object({ kind: z.enum(['store', 'category']), name: z.string().max(200) })).max(500) })
  .openapi('ListGroupsInput');

export const LeaderboardEntrySchema = z
  .object({
    memberId: z.string(),
    name: z.string(),
    color: z.string(),
    avatar: z.string().nullable(),
    points: z.number(),
    completed: z.number(),
    streak: z.number(),
    rank: z.number(),
  })
  .openapi('LeaderboardEntry');

export const ApiKeySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    scope: z.enum(['admin', 'display']),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
    owner: z.string().nullable().openapi({ description: "Who the device belongs to: 'shared' (the whole family), a member id it's pinned to, or null (paired before owners; the device picks)" }),
    kind: z.enum(['wall', 'kid', 'grownup', 'widgets']).nullable().openapi({ description: "What the device is: 'wall' (a wall screen), 'kid' (a kid's own device), 'grownup' (a grown-up's own device), 'widgets' (the Kinwall app's widgets or Watch, made with POST /api/device-keys), or null (not said: a shared full-access key)" }),
    parentKeyId: z.string().nullable().openapi({ description: "Widgets: the key that made them (a phone's key, or the widgets' key for a Watch). Removing it removes them. Null when made by the Kinwall app's sign-in (parentGrantId) or before Kinwall linked them" }),
    parentGrantId: z.string().nullable().openapi({ description: "Widgets: the Kinwall app's sign-in (GET /api/authorizations id) that made them. Disconnecting it removes them" }),
  })
  .openapi('ApiKey');

export const ApiKeyCreatedSchema = z
  .object({ id: z.string(), name: z.string(), scope: z.enum(['admin', 'display']), key: z.string() })
  .openapi('ApiKeyCreated');

export const MeSchema = z
  .object({
    householdId: z.string().openapi({ description: 'A stable, non-secret id for this household, the same for every key: tells a device whether two keys open the same family' }),
    scope: z.enum(['admin', 'display']),
    keyName: z.string(),
    kind: z.enum(['api', 'session', 'oauth']),
    owner: z.string().nullable().optional().openapi({ description: "Whose device this is: 'shared', a member id, or null. On a full-access key it's only for personal defaults" }),
    deviceKind: z.enum(['wall', 'kid', 'grownup', 'widgets']).nullable().optional().openapi({ description: "What this device is, when an admin said so (see ApiKey.kind)" }),
    locked: z.boolean().openapi({ description: "The owner locks this device's family filter (everyday-access keys with an owner: a member id pins it, 'shared' shows everyone). False when a parent lets the owner see the whole family (their seesFamily). Never true for full access" }),
    version: z.string(),
    hostPortalUrl: z.string().optional(),
  })
  .openapi('Me');

export const WebhookSchema = z
  .object({ id: z.string(), url: z.string(), events: z.array(z.string()), enabled: z.boolean(), createdAt: z.string() })
  .openapi('Webhook');

export const WebhookInputSchema = z
  .object({ url: z.string().url(), events: z.array(z.string()), secret: z.string().optional(), enabled: z.boolean().optional() })
  .openapi('WebhookInput');

// Only returned by create and rotate: the plain signing secret, shown once.
export const WebhookCreatedSchema = WebhookSchema.extend({ secret: z.string() }).openapi('WebhookCreated');

const SourceSchema = z.enum(['env', 'ui']).nullable();

export const ProviderStatusSchema = z
  .object({ configured: z.boolean(), source: SourceSchema, clientId: z.string().optional(), tenant: z.string().optional(), secretSet: z.boolean() })
  .openapi('ProviderStatus');

export const ProvidersSchema = z
  .object({
    publicUrl: z.object({ value: z.string().optional(), source: SourceSchema }),
    redirectUris: z.object({ google: z.string(), microsoft: z.string() }),
    google: ProviderStatusSchema,
    microsoft: ProviderStatusSchema,
  })
  .openapi('Providers');

export const ProviderInputSchema = z
  .object({ clientId: z.string().min(1), clientSecret: z.string().min(1).optional(), tenant: z.string().min(1).optional() })
  .openapi('ProviderInput');

export const PublicUrlInputSchema = z.object({ value: z.string().min(1) }).openapi('PublicUrlInput');
export const PublicUrlResultSchema = z.object({ value: z.string(), warning: z.string().optional() }).openapi('PublicUrlResult');

export const PushSubscriptionPrefsSchema = z
  .object({
    eventReminders: z.boolean(),
    dailySummary: z.boolean(),
    summaryTime: z.string().regex(HHMM_RE),
    morningCheckIn: z.boolean().openapi({ description: "Morning Temp check reminder on this person's own device, when their check-ins are enabled and unanswered." }),
    morningCheckInTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).refine(value => value < '12:00', 'Choose a time before noon').openapi({ description: 'Household time, before noon; held during night hours until noon.' }),
    choreNudge: z.boolean(),
    choreNudgeTime: z.string().regex(HHMM_RE),
    choreNudgeAnyone: z.boolean().optional().openapi({ description: 'Include Anyone chores in this device’s daily chore reminder; off by default. Does not filter the household feed.' }),
    newChores: z.boolean().optional().openapi({ description: 'Push when a new active chore is assigned to a followed member or Anyone, including library assignments. Off by default. Excludes the person and device that created it.' }),
    listUpdates: z.boolean(),
    schoolReminders: z.boolean().default(true).openapi({ description: "School: before the bus and a grown-up's drop-off or pickup, on school days, and on a kid's own device the question about tomorrow's lunch." }),
    outingReminders: z.boolean().default(true).openapi({ description: 'Outings: heads-ups for ⭐ outings, ticket dates and last chances.' }),
    upkeepReminders: z.boolean().default(true).openapi({ description: 'Home upkeep: jobs coming up, due and late, and warranties ending.' }),
    occasionReminders: z.boolean().default(true).openapi({ description: "Set-aside food: on an occasion's last day, one reminder of what's left. Grown-ups' full-access devices only." }),
    weeklyRecap: z.boolean().optional().openapi({ description: "Our week: a short recap of the family's last week, once a week on its first day at 9:00. Grown-ups' full-access devices only; off by default." }),
    sharedRecipes: z.boolean().default(true).openapi({ description: 'A recipe someone in the family sent to the person this device belongs to.' }),
    medicationNames: z.boolean().openapi({ description: 'Medicine names and doses in medication reminders on this device (off: "Time for Leo\'s medicine" only; push text shows on lock screens).' }),
  })
  .openapi('PushSubscriptionPrefs');

export const NativePushStatusSchema = z.object({
  encryptionKeyId: z.string().nullable().optional(),
  push: z.boolean(),
  delivery: z.enum(['direct', 'gateway', 'unavailable']),
  gatewayExpiresAt: z.number().int().optional(),
});

export const PushSubscriptionSchema = z
  .object({
    id: z.string(),
    deviceName: z.string(),
    encrypted: z.boolean().openapi({ description: 'True for browser push or when the server stores an alert encryption key for this phone.' }),
    memberIds: z.array(z.string()),
    prefs: PushSubscriptionPrefsSchema,
    createdAt: z.string(),
    lastSuccessAt: z.string().nullable(),
  })
  .openapi('PushSubscription');

export const PushSubscriptionInputSchema = z
  .object({
    subscription: z.object({
      endpoint: z.string().url().refine(pushEndpointAllowed, 'must be an https address on a browser push service (Apple, Google, Microsoft or Mozilla)').openapi({ description: "The browser's push endpoint, from pushManager.subscribe(): https on Apple's, Google's, Microsoft's or Mozilla's push service only." }),
      keys: z.object({ p256dh: z.string(), auth: z.string() }),
    }),
    deviceName: z.string().min(1),
    memberIds: z.array(z.string()).optional(),
    prefs: PushSubscriptionPrefsSchema.partial().optional(),
  })
  .openapi('PushSubscriptionInput');

export const PushSubscriptionPatchSchema = z
  .object({
    deviceName: z.string().min(1).optional(),
    memberIds: z.array(z.string()).optional(),
    prefs: PushSubscriptionPrefsSchema.partial().optional(),
  })
  .openapi('PushSubscriptionPatch');

export const NotifyInputSchema = z
  .object({
    title: z.string().min(1),
    body: z.string().min(1),
    memberIds: z.array(z.string()).optional(),
    url: z.string().optional(),
  })
  .openapi('NotifyInput');

export const NotificationSchema = z
  .object({
    id: z.string(),
    at: z.string(),
    kind: z.enum(['reminder', 'summary', 'chore', 'list', 'message', 'goal', 'medication', 'privacy', 'meal', 'poll', 'outing', 'upkeep', 'village']),
    title: z.string(),
    body: z.string().nullable(),
    url: z.string().nullable(),
    memberIds: z.array(z.string()),
    source: z.string().nullable(),
    removable: z.boolean().openapi({ description: "Whether the key making this request may remove the note (DELETE /api/notifications/{id}): admin keys for ordinary notes; for a privacy note only a device of the person it's about that was theirs before the note." }),
  })
  .openapi('Notification');

// Notes threads on an event or a list item. `target` is "event:<id>" or "list_item:<id>".
export const NoteTargetSchema = z.string().regex(/^(event|list_item):.+$/, 'must be event:<id> or list_item:<id>');
const NoteBodySchema = z.string().max(2000).refine((s) => s.trim().length > 0, 'must not be empty');

export const NoteSchema = z
  .object({
    id: z.string(),
    targetType: z.enum(['event', 'list_item']),
    targetId: z.string(),
    memberId: z.string().nullable(), // who posted; null = "Someone"
    body: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Note');

export const NoteInputSchema = z
  .object({ target: NoteTargetSchema, body: NoteBodySchema, memberId: z.string().nullable().optional() })
  .openapi('NoteInput');

export const NotePatchSchema = z.object({ body: NoteBodySchema }).openapi('NotePatch');

// Trackers (routes/trackers.ts): one table, three kinds. `date` is the entry's day (a book's start
// date, a memory's day, a visit's day); `title` is the book, a memory's headline or a visit's reason.
export const TRACKER_KINDS = ['reading', 'memory', 'health'] as const;
export const TrackerKindSchema = z.enum(TRACKER_KINDS);
const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
const Text = (max: number) => z.string().max(max);
const Measure = <U extends [string, ...string[]]>(units: U) => z.object({ value: z.number().positive().max(1000), unit: z.enum(units) });
export const ReadingDataSchema = z
  .object({
    format: z.enum(['book', 'audiobook']).default('book'), // entries from before audiobooks have none: a book
    author: Text(200).nullable().optional(),
    narrator: Text(200).nullable().optional(), // audiobooks
    status: z.enum(['want', 'reading', 'finished']).default('reading'),
    pagesRead: z.number().int().min(0).max(100000).nullable().optional(), // books
    totalPages: z.number().int().min(1).max(100000).nullable().optional(),
    minutesListened: z.number().int().min(0).max(100000).nullable().optional(), // audiobooks
    totalMinutes: z.number().int().min(1).max(100000).nullable().optional(),
    finishedOn: DateOnly.nullable().optional(),
    rating: z.number().int().min(1).max(5).nullable().optional(), // stars
    notes: Text(4000).nullable().optional(),
    bookId: z.string().max(100).nullable().optional(), // started from a library book (routes/library.ts)
    // Read each day, kept by the server as progress changes (server/src/reading.ts logReading); a client's copy is ignored.
    log: z.array(z.object({ date: DateOnly, amount: z.number().int().min(0).max(100000) })).max(400).optional(),
    // A cover photo's address (public https), served through GET /api/trackers/{id}/cover
    coverUrl: z.string().max(2000).refine(isPublicHttpsUrl, 'must be a public https address').nullable().optional(),
  })
  .strict()
  .openapi('ReadingData');
export const MemoryDataSchema = z
  .object({
    text: Text(4000).default(''),
    mood: Text(16).nullable().optional(), // one emoji
  })
  .strict()
  .openapi('MemoryData');
export const HEALTH_TYPES = ['checkup', 'dentist', 'specialist', 'vaccine', 'sick', 'other'] as const;
export const HealthDataSchema = z
  .object({
    time: z.string().regex(/^\d{2}:\d{2}$/, 'must be HH:MM').nullable().optional(),
    type: z.enum(HEALTH_TYPES).default('checkup'),
    provider: Text(200).nullable().optional(),
    notes: Text(4000).nullable().optional(),
    height: Measure(['in', 'cm']).nullable().optional(),
    weight: Measure(['lb', 'kg']).nullable().optional(),
    temperature: Measure(['F', 'C']).nullable().optional(),
    followUp: DateOnly.nullable().optional(),
    eventId: z.string().nullable().optional(), // the linked calendar event: made by "Add to calendar", or the one made into this visit
  })
  .strict()
  .openapi('HealthData');
export const TRACKER_DATA = { reading: ReadingDataSchema, memory: MemoryDataSchema, health: HealthDataSchema } as const;

export const TrackerEntrySchema = z
  .object({
    id: z.string(),
    kind: TrackerKindSchema,
    memberId: z.string().nullable(), // null = the whole family, or a removed member (formerMember)
    formerMember: z.string().nullable(), // the name of the member this belonged to, after they were removed
    date: z.string(),
    title: z.string().nullable(),
    photoId: z.string().nullable(), // a memory's one photo (routes/photos.ts)
    photoOwned: z.boolean(), // the photo was added for this memory (not picked from the family photos)
    photoFamily: z.boolean().nullable(), // the photo is also a family photo; null = no photo
    data: z.record(z.string(), z.unknown()), // ReadingData | MemoryData | HealthData, by kind
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('TrackerEntry');

export const TrackerInputSchema = z
  .object({
    kind: TrackerKindSchema,
    memberId: z.string().nullable().optional(),
    date: DateOnly.optional(), // default: today in the household's timezone
    title: Text(200).nullable().optional(), // required for reading (the book)
    photoId: z.string().nullable().optional(), // one photo, memories only
    photoFamily: z.boolean().optional(), // a memory's own photo: also show it in the family photos
    data: z.record(z.string(), z.unknown()).default({}),
  })
  .openapi('TrackerInput');

export const TrackerPatchSchema = z
  .object({
    memberId: z.string().nullable().optional(),
    date: DateOnly.optional(),
    title: Text(200).nullable().optional(),
    photoId: z.string().nullable().optional(),
    photoFamily: z.boolean().optional(),
    data: z.record(z.string(), z.unknown()).optional(), // merged over the entry's data; null clears a field
    logDay: z.object({ date: DateOnly, amount: z.number().int().min(0).max(100000) }).optional().openapi({
      description: "A book's reading on an earlier day (today back to about a year): pages, or minutes for an audiobook. It replaces that day's amount (0 takes the day out) and moves the place in the book by the difference; progress sent in data alongside it is ignored.",
    }),
  })
  .openapi('TrackerPatch');

export const ReadingSummarySchema = z
  .object({
    year: z.number(),
    members: z.array(
      z.object({
        memberId: z.string().nullable(),
        formerMember: z.string().nullable(),
        finished: z.number(), // books and audiobooks finished this year
        pages: z.number(), // pages of those books, plus pages read so far in books in progress
        minutes: z.number(), // the same for audiobooks: their length, plus minutes so far in ones in progress
        reading: z.array(z.object({ id: z.string(), title: z.string().nullable(), percent: z.number().nullable() })),
      }),
    ),
  })
  .openapi('ReadingSummary');

export const PointEntrySchema = z
  .object({
    id: z.string(), memberId: z.string(), amount: z.number(), reason: z.string(), ref: z.string().nullable(), at: z.string(),
    note: z.string().max(80).nullable().optional().openapi({ description: "A bonus's note (reason 'bonus', ref = the day it counts on)." }),
  })
  .openapi('PointEntry');

export const PointsSchema = z
  .object({
    balance: z.number(),
    earnedTotal: z.number(), // chore points + positive ledger entries, all time
    spentTotal: z.number(), // sticker purchases (and other negative entries), as a positive number
    entries: z.array(PointEntrySchema), // newest first, last 50
  })
  .openapi('Points');

export const BONUS_MAX = 500;
export const BONUS_NOTE_MAX = 80;
export const PointAwardInputSchema = z
  .object({
    memberId: z.string(),
    points: z.number().int().min(1).max(BONUS_MAX),
    note: z.string().max(BONUS_NOTE_MAX).optional().openapi({ description: 'e.g. "Helped carry groceries". Blank is none.' }),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().openapi({ description: 'The household day it counts on (YYYY-MM-DD, not in the future). Default: today.' }),
  })
  .openapi('PointAwardInput');
export const PointAwardSchema = z
  .object({ id: z.string(), memberId: z.string(), points: z.number(), note: z.string().nullable(), date: z.string(), at: z.string() })
  .openapi('PointAward');

export const REWARD_PERIODS = ['day', 'week', 'total'] as const;
export const RewardLimitSchema = z
  .object({ count: z.number().int().min(1).max(20), period: z.enum(REWARD_PERIODS) })
  .nullable()
  .openapi('RewardLimit', { description: "Up to `count` per member per household day, week or in total (all time; for a holiday shop reward, this holiday season, from the countdown's first day). Declined and taken-back ones don't count; null = no limit." });
export const REDEMPTION_STATUSES = ['pending', 'approved', 'declined', 'given'] as const;

export const RewardSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    emoji: z.string().nullable(),
    cost: z.number().openapi({ description: 'Points it costs.' }),
    memberIds: z.array(z.string()).openapi({ description: 'Who can redeem it; empty = everyone.' }),
    needsApproval: z.boolean().openapi({ description: "Redeeming waits for a parent's OK (points are held meanwhile). A parent's own device is approved at once." }),
    limit: RewardLimitSchema,
    active: z.boolean().openapi({ description: 'false = archived: hidden from kids, kept for history.' }),
    holiday: z.boolean().openapi({ description: 'Holiday shop: shown to kids (and redeemable) only while the holiday countdown is on, in its own section.' }),
    stock: z.number().int().nullable().openapi({ description: 'How many are left for the whole family; null = no limit. A request waiting for an OK holds one; declining or taking it back returns it.' }),
    dropsAt: z.string().nullable().openapi({ description: "When it comes into the shop (ISO time); null = it's in. Before then kids see it as a surprise (see surprise) and can save for it, but not get it; at the time, the kids it's for are told." }),
    surprise: z.boolean().optional().openapi({ description: "true: it hasn't dropped yet and this is a wall screen or a kid's device, so what it is stays hidden (title empty, emoji and freeMinutes null, no kind). Cost, dropsAt, stock and limits are still there." }),
    sort: z.number(),
    createdAt: z.string(),
    used: z.number().optional().openapi({ description: "With ?memberId=: how many of this reward's limit they've used this day/week (not declined)." }),
    freeMinutes: z.number().int().nullable().optional().openapi({ description: 'Free time reward: minutes of routine-mode Free time it buys (saved until the child taps Use). null = an ordinary reward.' }),
    kind: z.enum(['item', 'freeTime']).optional().openapi({ description: 'freeTime when freeMinutes is set.' }),
  })
  .openapi('Reward');

export const RewardInputSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    emoji: EmojiSchema.nullable().optional(),
    cost: z.number().int().min(1).max(100000),
    memberIds: z.array(z.string()).optional(),
    needsApproval: z.boolean().optional(),
    limit: RewardLimitSchema.optional(),
    active: z.boolean().optional(),
    holiday: z.boolean().optional(),
    stock: z.number().int().min(0).max(9999).nullable().optional(),
    dropsAt: z.string().datetime({ offset: true }).nullable().optional(),
    sort: z.number().optional(),
    freeMinutes: z.number().int().min(5).max(240).nullable().optional().openapi({ description: "Make it a Free time reward worth this many minutes (5-240); null makes it ordinary. A new Free time reward doesn't need approval unless needsApproval says so. It can't be split." }),
  })
  .openapi('RewardInput');

export const RewardShareSchema = z.object({ memberId: z.string(), points: z.number().int().min(1) }).openapi('RewardShare');

export const RedemptionSchema = z
  .object({
    id: z.string(),
    rewardId: z.string().nullable().openapi({ description: 'null once the reward is deleted (title/emoji/cost are kept).' }),
    memberId: z.string(),
    title: z.string(),
    emoji: z.string().nullable(),
    cost: z.number(),
    shares: z
      .array(RewardShareSchema)
      .nullable()
      .optional()
      .openapi({ description: 'When several people split it: who chips in how many points, adding up to cost, memberId (who asked) first. null = memberId pays it all.' }),
    status: z.enum(REDEMPTION_STATUSES),
    note: z.string().nullable().openapi({ description: "A parent's note when declining." }),
    date: z.string().openapi({ description: 'Household day it was redeemed (YYYY-MM-DD).' }),
    requestedAt: z.string(),
    decidedAt: z.string().nullable(),
    givenAt: z.string().nullable(),
    freeMinutes: z.number().nullable().optional().openapi({ description: 'Free time reward minutes. Approved = saved for later; given = started (POST /api/routine-mode/{memberId}/bonus/use).' }),
  })
  .openapi('Redemption');

export const StickerPackSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    cover: z.string(),
    stickers: z.array(z.string()),
    basePrice: z.number(),
    price: z.number(), // after the household's stickerPriceScale
    unlocked: z.boolean(), // for ?memberId= (free-from-the-start packs are always unlocked)
  })
  .openapi('StickerPack');

export const StickerPlacementSchema = z
  .object({
    id: z.string(),
    memberId: z.string(),
    sticker: z.string(),
    x: z.number(),
    y: z.number(),
    scale: z.number(),
    rotation: z.number(),
    z: z.number(),
    placedAt: z.string(),
  })
  .openapi('StickerPlacement');

const Fraction = z.number().min(0).max(1);
export const StickerPlacementPatchSchema = z
  .object({ x: Fraction, y: Fraction, scale: z.number().min(0.3).max(4), rotation: z.number().min(-360).max(360), z: z.number().int() })
  .partial()
  .openapi('StickerPlacementPatch');

export const StickerPlacementInputSchema = StickerPlacementPatchSchema.extend({ sticker: z.string().min(1).max(32) }).openapi('StickerPlacementInput');

const WeatherDaySchema = z.object({
  date: z.string(), // YYYY-MM-DD, household-local
  code: z.number(), // WMO weather code
  emoji: z.string(),
  text: z.string(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  celsius: z.object({ high: z.number().nullable(), low: z.number().nullable() }), // unrounded
  rainChance: z.number().nullable(), // percent
});

export const WeatherSchema = z
  .object({
    location: z.string(),
    unit: z.enum(['celsius', 'fahrenheit']),
    now: z.object({ temp: z.number(), code: z.number(), emoji: z.string(), text: z.string(), rainChance: z.number().nullable() }).nullable(),
    days: z.array(WeatherDaySchema),
  })
  .openapi('Weather');

export const BookResultSchema = z
  .object({
    title: z.string(), author: z.string().optional(), year: z.number().optional(), pages: z.number().optional(),
    coverId: z.number().optional(), // the thumbnail: GET /api/books/covers/{coverId}
    coverUrl: z.string().optional(), // what to save as the entry's coverUrl
    isbn: z.string().optional(), // an ISBN-13 when there is one (else ISBN-10)
    series: z.string().optional(), seriesNumber: z.string().optional(), // "Warriors", "1"
    lexile: z.number().optional(), // reading level, e.g. 660 (660L)
    genres: z.array(z.string()).optional(), // up to five, picked out of Open Library's subjects (books.ts genresFrom)
    workKey: z.string().optional(), // Open Library's work, e.g. /works/OL116250W: adding it to the library fetches its description
    ratingsAverage: z.number().optional(), ratingsCount: z.number().optional(), // Open Library readers' ratings: 4.2 of 5, from 120
  })
  .openapi('BookResult');

// The family's library (routes/library.ts): books owned, with who has read them (reading entries
// started from the book carry data.bookId).
const LibraryIsbn = z.string().regex(/^(\d{9}[\dXx]|\d{13})$/, 'an ISBN-10 or ISBN-13, digits only');
const LibraryFormat = z.enum(['book', 'audiobook']);
const LibraryShelf = z.enum(['kids', 'grownups', 'everyone']);
const LibraryCover = z.string().max(2000).refine(isPublicHttpsUrl, 'must be a public https address');
export const LibraryBookSchema = z
  .object({
    id: z.string(), title: z.string(), author: z.string().nullable(), isbn: z.string().nullable(), pages: z.number().nullable(),
    format: LibraryFormat.default('book').openapi({ description: 'A book or an audiobook: each its own item, so a paper copy and an audiobook of one title are two.' }),
    coverUrl: z.string().nullable(), year: z.number().nullable(), series: z.string().nullable(), seriesNumber: z.string().nullable(),
    lexile: z.number().nullable().openapi({ description: 'Reading level (Lexile), e.g. 660 for 660L.' }), description: z.string().nullable(),
    genres: z.array(z.string()).openapi({ description: 'Up to five, e.g. Fantasy, Animals.' }),
    workKey: z.string().nullable().openapi({ description: 'The Open Library work its details came from, e.g. /works/OL116250W (https://openlibrary.org + workKey).' }),
    ratingsAverage: z.number().nullable().openapi({ description: "Open Library readers' average rating, of 5." }), ratingsCount: z.number().nullable(),
    lookedUpAt: z.string().nullable().openapi({ description: 'When its details were last looked up on Open Library (found or not); null when never.' }),
    location: z.string().nullable().openapi({ description: 'Where it lives, e.g. "Maya\'s room".' }),
    lentTo: z.string().nullable().openapi({ description: 'Who has it on loan (free text); null when it\'s home.' }),
    lentOn: z.string().nullable().openapi({ description: 'YYYY-MM-DD it was lent; null when home.' }),
    borrowedFrom: z.string().nullable().openapi({ description: 'Borrowed, not owned: who from (e.g. "Town library"); null for the family\'s own books.' }),
    dueOn: z.string().nullable().openapi({ description: 'YYYY-MM-DD a borrowed book is due back.' }),
    returnedOn: z.string().nullable().openapi({ description: 'YYYY-MM-DD a borrowed book went back; kept as history.' }),
    wanted: z.boolean().openapi({ description: "On the wishlist: wanted, not had yet. Left out of the library unless asked for (wanted=1)." }),
    shelf: LibraryShelf.nullable().default(null).openapi({ description: "Who it's for, as a parent picked: kids, grownups or everyone (on both shelves); null is Auto (effectiveShelf)." }),
    effectiveShelf: LibraryShelf.default('grownups').openapi({ description: "The shelf it's on: its shelf, else Auto: kids when its genres say children's, young adult or picture book, its reading level is under 1000L, it has 48 pages or fewer, or only kids have read it; otherwise grownups." }),
    addedBy: ActorSchema.nullable(),
    readers: z.array(z.object({
      entryId: z.string(), memberId: z.string().nullable(), status: z.enum(['want', 'reading', 'finished']),
      readAt: z.string().nullable().openapi({ description: 'YYYY-MM-DD of their latest reading: the day they finished, else the last day logged, else when the entry last changed; null for want to read with nothing logged.' }),
      narrator: z.string().nullable().optional(), minutesListened: z.number().nullable().optional(), totalMinutes: z.number().nullable().optional(),
    })).openapi({ description: "Reading entries started from this book (data.bookId), newest first. An audiobook entry's narrator, minutesListened and totalMinutes come along." }),
    createdAt: z.string(), updatedAt: z.string(),
  })
  .openapi('LibraryBook');
export const LibraryBookInputSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional().openapi({ description: 'Leave out with an isbn to look the book up (Open Library).' }),
    format: LibraryFormat.optional().openapi({ description: 'book (the default) or audiobook.' }),
    author: z.string().max(200).nullable().optional(), isbn: LibraryIsbn.nullable().optional(), pages: z.number().int().min(1).max(100000).nullable().optional(),
    coverUrl: LibraryCover.nullable().optional(), year: z.number().int().min(0).max(3000).nullable().optional(),
    series: z.string().max(200).nullable().optional(), seriesNumber: z.string().max(20).nullable().optional(),
    lexile: z.number().int().min(-500).max(2500).nullable().optional(), description: z.string().max(4000).nullable().optional(),
    genres: z.array(z.string().trim().min(1).max(40)).max(5).optional(),
    location: z.string().trim().max(80).nullable().optional(),
    lentTo: z.string().trim().max(80).nullable().optional().openapi({ description: 'Lend it (who has it); null when it comes back.' }),
    lentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().openapi({ description: 'When it was lent; today (household timezone) when left out.' }),
    borrowedFrom: z.string().trim().max(80).nullable().optional().openapi({ description: 'Borrowed from (e.g. "Town library"); null makes it the family\'s own.' }),
    dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().openapi({ description: 'When a borrowed book is due back.' }),
    returnedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().openapi({ description: 'Returned (a borrowed book), kept as history; null to borrow it again.' }),
    wanted: z.boolean().optional().openapi({ description: 'On the wishlist (not had yet); false when you get it. Borrowing it (borrowedFrom) takes it off.' }),
    shelf: LibraryShelf.nullable().optional().openapi({ description: "Who it's for: kids, grownups or everyone; null for Auto. Parent devices only." }),
    workKey: z.string().regex(/^\/works\/OL\d+W$/).optional().openapi({ description: "A search result's workKey: its description is fetched (once)." }),
  })
  .openapi('LibraryBookInput');
export const LibraryBookPatchSchema = LibraryBookInputSchema.omit({ workKey: true }).extend({ title: z.string().trim().min(1).max(300).optional() }).openapi('LibraryBookPatch');

export const GeocodeResultSchema = z
  .object({ name: z.string(), label: z.string(), lat: z.number(), lon: z.number(), countryCode: z.string().optional() })
  .openapi('GeocodeResult');

const SnapshotEventSchema = EventInstanceSchema.extend({ date: z.string() }); // the household-local day it's listed under
const SnapshotItemSchema = ListItemSchema.extend({ listName: z.string(), listEmoji: z.string().nullable(), overdue: z.boolean() });
const SnapshotBirthdaySchema = z.object({
  memberId: z.string().nullable(), // null: from a Birthdays-category calendar event
  eventId: z.string().nullable(),
  name: z.string(),
  avatar: z.string().nullable(),
  date: z.string(),
  age: z.number().nullable(), // the age they turn; null when the year isn't known
});

export const SnapshotSchema = z
  .object({
    greeting: z.string(),
    member: z.object({ id: z.string(), name: z.string(), color: z.string(), avatar: z.string().nullable(), birthday: z.string().nullable() }),
    range: z.enum(['day', 'week']),
    from: z.string(), // first day (today), YYYY-MM-DD
    to: z.string(), // last day, inclusive
    generatedAt: z.string(),
    weather: WeatherSchema.nullable(), // null: no location set, or the forecast couldn't be fetched
    events: z.array(SnapshotEventSchema), // theirs + everyone's (untagged), sorted by start
    chores: z.array(
      z.object({ id: z.string(), title: z.string(), emoji: z.string().nullable(), points: z.number(), dueTime: z.string().nullable(), date: z.string(), done: z.boolean(), pending: z.boolean(), doneBy: z.string().nullable(), shared: z.boolean() }), // pending: ticked, waiting for a parent's OK (not done). doneBy: member credited (null = nobody, or not done)
    ),
    items: z.array(SnapshotItemSchema), // assigned to them, open, due by `to` or high/urgent
    birthdays: z.array(SnapshotBirthdaySchema),
    meals: z.array(MealSchema),
    tomorrow: z
      .object({ date: z.string(), events: z.array(SnapshotEventSchema), items: z.array(SnapshotItemSchema), birthdays: z.array(SnapshotBirthdaySchema), meals: z.array(MealSchema) })
      .nullable(), // day range only
    checkedIn: z.boolean(), // the member checked in today (household day)
    checkInPoints: z.number(), // what checking in earns now; 0 = check-ins are off
  })
  .openapi('Snapshot');

export const BoardSchema = z
  .object({
    mealKitCount: z.number().int().nonnegative().optional(),
    today: z.string(), // YYYY-MM-DD, household tz
    to: z.string(), // last day, inclusive
    generatedAt: z.string(),
    weather: WeatherSchema.nullable(),
    events: z.array(SnapshotEventSchema), // every member's events + untagged, today..to, sorted by start
    items: z.array(SnapshotItemSchema), // anyone's open items due by `to` (incl. overdue), plus undated urgent/high
    chores: z.array(
      z.object({ memberId: z.string().nullable(), name: z.string().nullable(), avatar: z.string().nullable(), color: z.string().nullable(), remaining: z.number(), total: z.number(), pending: z.number() }), // pending: of remaining, ticked and waiting for a parent's OK
    ).openapi({ description: "Each person's chores today, not counting schoolwork or chores that are optional today (timedChores/otherChores optional)." }),
    schoolwork: z.array(
      z.object({ memberId: z.string().nullable(), name: z.string().nullable(), avatar: z.string().nullable(), color: z.string().nullable(), remaining: z.number(), total: z.number(), pending: z.number() }),
    ).openapi({ description: "Each kid's schoolwork today (School), counted like chores. Empty while School is off." }),
    // Today's chores with a start time or a timer, each on its own: the Board's Today card shows them as rows among the day's events.
    timedChores: z.array(
      z.object({ id: z.string(), title: z.string(), emoji: z.string().nullable(), memberId: z.string().nullable(), dueTime: z.string().nullable(), timerMinutes: z.number().nullable(), done: z.boolean(), pending: z.boolean(), school: z.boolean().openapi({ description: 'Schoolwork (opens School).' }), optional: z.boolean().optional().openapi({ description: 'Only required on school days, and there is no school today (Chore.schoolDaysOnly): shown, never late, not in chores counts. Left out: false.' }) }),
    ),
    // Today's other open chores and schoolwork (no start time or timer), schoolwork first: the Board's Today card fills spare room with them.
    otherChores: z.array(
      z.object({ id: z.string(), title: z.string(), emoji: z.string().nullable(), memberId: z.string().nullable(), dueTime: z.string().nullable(), timerMinutes: z.number().nullable(), done: z.boolean(), pending: z.boolean(), school: z.boolean(), optional: z.boolean().optional() }),
    ),
    // Late chores from the last 7 days, not ticked, oldest first: a one-off's day, or a repeating chore's last time before today (not a goal chore). Tick one off for its `date`.
    overdueChores: z.array(
      z.object({ id: z.string(), title: z.string(), emoji: z.string().nullable(), memberId: z.string().nullable(), eligibleMemberIds: z.array(z.string()).nullable().openapi({ description: "Eligible people for a shared chore on that date. Null means no shared assignment restriction." }), points: z.number(), date: z.string() }),
    ),
    birthdays: z.array(SnapshotBirthdaySchema),
    meals: z.array(MealSchema),
    booksDue: z.array(z.object({ id: z.string(), title: z.string(), borrowedFrom: z.string(), dueOn: z.string(), date: z.string(), overdue: z.boolean() })), // borrowed library books due by `to`; date: the board day (an overdue one shows today)
  })
  .openapi('Board');

export const TidbitsSchema = z
  .object({
    date: z.string(), // household-local YYYY-MM-DD these are for
    onThisDay: z.array(z.object({ kind: z.enum(ON_THIS_DAY_KINDS), text: z.string(), year: z.number().nullable() })),
    trivia: z.array(z.object({ question: z.string(), answer: z.string(), choices: z.array(z.string()), category: z.string() })),
    ours: z.array(z.object({ key: z.string(), kind: z.enum(['memory', 'photos', 'drawings', 'book']), date: z.string(), yearsAgo: z.number(), memberId: z.string().nullable(), emoji: z.string(), title: z.string(), detail: z.string().nullable(), count: z.number(), photos: z.array(z.object({ id: z.string(), url: z.string() })) }))
      .optional().openapi({ description: "With the ours source: the family's own On this day (GET /api/on-this-day's items)." }),
  })
  .openapi('Tidbits');


// GET /api/members/{id}/stats: a member profile's numbers. Periods are household days
// (timezone, week start). previous is the same stretch just before, for "vs your own last week".
export const StatsPeriodSchema = z.enum(['today', 'week', 'month', 'year', 'all']);
export const MemberStatsSchema = z
  .object({
    memberId: z.string(),
    period: StatsPeriodSchema,
    from: z.string(), // YYYY-MM-DD, inclusive; for all, the earlier of joining and the first chore done
    to: z.string(), // today
    joined: z.string(), // the day the member was added
    choresDone: z.number(), // approved completions, including chores deleted since
    pointsEarned: z.number(), // chores plus daily check-ins and bonus points
    checkIns: z.number(), // daily check-ins in the period
    previous: z.object({ from: z.string(), to: z.string(), choresDone: z.number(), pointsEarned: z.number() }).nullable(), // null for all
    pointsSpent: z.object({ stickers: z.number(), rewards: z.number() }), // rewards net of refunds
    streak: z.object({ current: z.number(), best: z.number() }), // the leaderboard's rule, grace days included
    chart: z.array(z.object({ key: z.string(), count: z.number() })).openapi({ description: 'Chores done per day for the whole week or month (YYYY-MM-DD), or per month (year: January to December, all: from the first month; YYYY-MM). Days and months still ahead are 0. Empty for today.' }),
    busiestWeekday: z.number().int().min(0).max(6).nullable(), // 0 = Sunday
    favoriteChore: z.object({ choreId: z.string(), title: z.string(), emoji: z.string().nullable(), count: z.number() }).nullable(),
    books: z.object({
      finished: z.number(), // in the period, books and audiobooks
      pages: z.number(), // of those books
      minutesListened: z.number(), // of those audiobooks
      shelfScope: z.enum(['year', 'all']), // the shelf is this year's books, or every book for all
      shelf: z.array(z.object({ id: z.string(), title: z.string(), pages: z.number().nullable(), minutes: z.number().nullable(), rating: z.number().nullable(), finishedOn: z.string() })),
      reading: z.array(z.object({ id: z.string(), title: z.string(), percent: z.number().nullable() })),
    }),
    stickers: z.object({ packsOwned: z.number(), packsTotal: z.number(), placed: z.number() }),
    activities: z.array(z.object({ pluginId: z.string(), name: z.string(), emoji: z.string().nullable(), seconds: z.number() })), // in the period, most first
    badges: z.array(z.object({ id: z.string(), emoji: z.string(), title: z.string(), earned: z.boolean() })),
    birthday: z.object({ date: z.string(), daysUntil: z.number(), turning: z.number().nullable() }).nullable(), // turning is null without a birth year
  })
  .openapi('MemberStats');

// Reward milestones are separate from purchased rewards: earning never charges points.
export const MilestoneMemberSchema = z.object({ memberId: z.string(), startedAt: z.string(), progress: z.number(), earnedAt: z.string().nullable(), givenAt: z.string().nullable() });
export const MilestoneInputSchema = z.object({
  title: z.string().trim().min(1).max(80), emoji: EmojiSchema.nullable().optional(), reward: z.string().trim().min(1).max(300),
  metric: z.enum(['points', 'chores']), target: z.number().int().min(1).max(1000000), memberIds: z.array(z.string()).min(1).max(100),
}).strict();
export const MilestoneSchema = MilestoneInputSchema.omit({ memberIds: true }).extend({ id: z.string(), emoji: z.string().nullable(), active: z.boolean(), createdAt: z.string(), members: z.array(MilestoneMemberSchema) });

// Kinwall Wrapped (routes/wrapped.ts): a year in review. Each part is null when its feature is off,
// there's nothing to show, or the one asking may not see it (grown-up-only and own-device-only
// parts are left out on the server). Counts only, in the family's member order: never a ranking.
const MemberCountSchema = z.object({ memberId: z.string(), count: z.number().int() });
export const WrappedSchema = z
  .object({
    year: z.number().int(),
    memberId: z.string().nullable().openapi({ description: "Whose year this is; null for the family's." }),
    computedAt: z.string(),
    chores: z.object({ done: z.number().int(), points: z.number().int(), members: z.array(MemberCountSchema) }).nullable(),
    topChore: z.object({ title: z.string(), emoji: z.string().nullable(), count: z.number().int() }).nullable().openapi({ description: "A person's year: the chore they did most." }),
    streak: z.object({ days: z.number().int(), from: z.string(), to: z.string() }).nullable().openapi({ description: 'The longest run of days in a row with a chore done: by anyone in the family, or by the person. Never whose run it was.' }),
    dinners: z.object({
      cooked: z.number().int().openapi({ description: 'Dinners made at home on days gone by (planned, whether or not Mark cooked was tapped).' }),
      newRecipes: z.number().int().openapi({ description: 'Recipes first on a dinner this year.' }),
      top: z.array(z.object({ title: z.string(), recipeId: z.string().nullable(), count: z.number().int() })).openapi({ description: 'The dinners made most (a tie goes to the latest); empty unless one was made 3 times or more.' }),
      flavor: z.object({ name: z.string(), dinners: z.number().int() }).nullable().openapi({ description: 'The recipe tag (or takeout cuisine) on the most dinners, when on 3 or more.' }),
      bestNew: z.object({ title: z.string(), recipeId: z.string(), stars: z.number() }).nullable().openapi({ description: 'The best-rated main dish added this year (average stars, 4 or more).' }),
      kits: z.number().int().openapi({ description: 'Home dinners from a meal kit.' }),
      takeout: z.number().int().openapi({ description: 'Takeout and eating-out dinners.' }),
    }).nullable(),
    favoriteDinner: z.object({ title: z.string(), recipeId: z.string(), count: z.number().int() }).nullable().openapi({ description: "A person's year: their five-star recipe cooked most." }),
    books: z.object({ finished: z.number().int(), pages: z.number().int(), members: z.array(MemberCountSchema) }).nullable(),
    rewards: z.object({ picked: z.number().int(), top: z.object({ title: z.string(), emoji: z.string().nullable(), count: z.number().int() }).nullable() }).nullable(),
    freeTimeMinutes: z.number().int().nullable(),
    trips: z.object({ trips: z.number().int(), nights: z.number().int(), outings: z.number().int() }).nullable().openapi({ description: 'Trips the whole family can see (counts only, no places) and outings visited.' }),
    calendar: z.object({ events: z.number().int(), months: z.array(z.number().int()).length(12), busiestDay: z.object({ date: z.string(), events: z.number().int() }).nullable() }).nullable().openapi({ description: "The family's year: one-off events by month (repeating ones are not counted)." }),
    pets: z.array(z.object({ memberId: z.string(), tasks: z.number().int() })).nullable().openapi({ description: "The family's year: care tasks done for each pet. Pets are thanked, never ranked, and never get their own year." }),
    home: z.object({ jobs: z.number().int(), spentCents: z.number().int() }).nullable().openapi({ description: 'Home upkeep jobs and what they cost. Grown-ups only: never on a wall screen or a kid\'s device.' }),
    checkIns: z.object({ days: z.number().int() }).nullable().openapi({ description: "A person's year: days they checked in (a count, never what they said). Only on their own device." }),
  })
  .openapi('Wrapped');
