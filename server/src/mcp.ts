import { PetCareSchema } from './routes/pets.ts';
import { PlanningApplySchema, PlanningSaveSchema, PlanningParamsSchema, PlanningQuerySchema, WeeklyPlanningSchema } from './weekly-planning-schemas.ts';
import { EventFollowChoiceSchema, EventFollowSchema } from './routes/event-follows.ts';
import { AnnouncementInputSchema, AnnouncementPatchSchema, AnnouncementSchema, AnnouncementsSchema } from './announcements.ts';
import { InboxItemSchema, InboxSchema } from './inbox.ts';
import { suggestTags, suggestNewTags, type SuggestionRecipe } from './recipe-tag-suggestions.ts';
// MCP (Model Context Protocol) endpoint: POST/DELETE /mcp, stateless Streamable HTTP (GET answers 405: no SSE stream).
//
// Library: @modelcontextprotocol/sdk's WebStandardStreamableHTTPServerTransport - it's built on
// Request/Response/ReadableStream (no node:* imports), so the same code runs on Workers and Node.
// Confirmed Workers-compatible via `wrangler deploy --dry-run` (see README).
//
// Every tool is a thin wrapper around the existing REST routes, called in-process via
// `app.request()` with the caller's own Authorization header forwarded unchanged - so auth,
// scope enforcement (display vs admin), bus events/webhooks and rev bumps all happen exactly as
// they would for a real HTTP request. No route logic is duplicated here.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { hostTimezone } from './env.ts';
import { zonedTimeToUtc } from './recurrence.ts';
import { effectivePublicUrl } from './providers/config.ts';
import { ChoreGoalSchema, BoardSchema, ChoreDateCountSchema, BookResultSchema, CalendarSchema, LibraryBookSchema, CategorySchema, ContactCategoryInputSchema, ContactCategorySchema, ContactInputSchema, ContactPatchSchema, ContactSchema, ChoreDaySchema, ChoreSchema, EventInstanceSchema, LeaderboardEntrySchema, ListDetailSchema, ListItemSchema, ListSchema, PantryExpiringSchema, PantrySuggestionsSchema, PantryRecentSchema, MemberSchema, BirthdayMessageSchema, LanguageSchema, NoteSchema, RememberedItemSchema, StoreAislesSchema, TrackerEntrySchema, TRACKER_KINDS, NotificationSchema, PointsSchema, SettingsSchema, SnapshotSchema, CustomSchemeSchema, MAX_CUSTOM_SCHEMES, TransitionRemindersSchema, MilestoneSchema, MilestoneInputSchema, RewardSchema, RewardInputSchema, RedemptionSchema, RewardLimitSchema, MemberStatsSchema, StatsPeriodSchema, PointAwardSchema, BONUS_MAX, BONUS_NOTE_MAX } from './schemas.ts';
import type { Env } from './env.ts';
import { ReadyInputSchema, MealKitDetailSchema, MealKitDoneSchema, RecipeSchema, RecipeTagSchema, RecipeTagIdsSchema, RecipeTypeSchema, RecipeTagNameSchema, RecipeInputSchema, RecipeKindSchema, RecipeImportSchema, RecipeImportResultSchema, RecipePreviewResultSchema, RecipeUrlImportSchema, MealSchema, MealInputSchema, MealPatchSchema, ProjectionSchema, ProjectionApplySchema, ProjectionQuerySchema, MealRangeSchema, RestaurantSchema, RestaurantInputSchema, MealOrderInputSchema } from './meal-schemas.ts';
import { KUDOS, NewscastItemSchema, NewscastSchema } from './routes/newscast.ts';
import { OnThisDaySchema } from './routes/on-this-day.ts';
import { TogetherSchema } from './routes/together.ts';
import { OurWeekSchema } from './routes/our-week.ts';
import { QuestionsTodaySchema } from './routes/questions.ts';
import { PollSchema } from './routes/polls.ts';
import { CountdownSchema } from './routes/countdown.ts';
import { BonusSchema } from './routes/routine-mode.ts';
import { registerTravelTools, TRAVEL_TOOL_OUTPUT, TRAVEL_TOOL_HINTS } from './travel-mcp.ts';
import { OutingCategorySchema, OutingCalendarInputSchema, OutingIdeasSchema, OutingPatchSchema, OutingSchema } from './routes/outings.ts';
import { ShareResultSchema } from './routes/share.ts';
import { SchoolDaySchema, SchoolGradeSchema, SchoolKidSchema, SchoolLogSchema, SchoolLunchSchema, SchoolSummarySchema, schoolYearOf } from './routes/school.ts';
import { shiftDay } from './school-lunch.ts';
import { UpkeepAreaSchema, UpkeepDoneResultSchema, UpkeepEntrySchema, UpkeepJobPatchSchema, UpkeepJobSchema, UpkeepThingPatchSchema, UpkeepThingSchema } from './routes/upkeep.ts';
import { RestaurantImportResultSchema, RestaurantImportSchema } from './routes/restaurants.ts';
import { MealSlotSchema } from './meal-schemas.ts';
import { ChoreSuggestionSchema } from './routes/chore-suggestions.ts';
import { LibraryChoreSchema } from './routes/chore-library.ts';
import { VERSION } from './version.ts';

/** "1 chore", "2 chores": counts read aloud by an assistant need real plurals. */
const plural = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
import { resolveKey } from './auth.ts';
import { itemKey } from './item-memory.ts';
import { NightScreenSchema } from './routes/night-screen.ts';
import { RefillCardSchema, RefillRequestResultSchema } from './routes/medication-refills.ts';
import { ActivityChoreProgressSchema, PluginActionSchema, PluginActionItemSchema } from './routes/plugins.ts';
import { visitFromEvent, type EventFacts } from './visit-from-event.ts';

type App = OpenAPIHono<{ Bindings: Env }>;

// Who is calling. Tool definitions are built once per app and shared by every request (see
// toolDefs), so they hold these stand-ins, and call() swaps in the request's own key and bindings
// from `caller`. Outside a request there is no caller, and a tool fails rather than run as anyone.
const caller = new AsyncLocalStorage<{ env: Env; auth: string }>();
const CALLER_AUTH = '\0mcp-caller';
function currentCaller() {
  const current = caller.getStore();
  if (!current) throw new Error('MCP tool ran outside a request');
  return current;
}
const callerEnv = new Proxy({} as Env, {
  get: (_, key) => Reflect.get(currentCaller().env, key),
  has: (_, key) => Reflect.has(currentCaller().env, key),
  ownKeys: () => Reflect.ownKeys(currentCaller().env),
  getOwnPropertyDescriptor: (_, key) => {
    const desc = Reflect.getOwnPropertyDescriptor(currentCaller().env, key);
    return desc && { ...desc, configurable: true };
  },
});

async function call(app: App, env: Env, auth: string, method: string, path: string, body?: unknown) {
  if (auth === CALLER_AUTH) ({ env, auth } = currentCaller());
  const init: RequestInit = { method, headers: { Authorization: auth, 'X-Kinwall-Source': 'mcp', 'Accept-Language': 'en' } }; // an assistant reads it: English (i18n.ts)
  if (body !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await app.request(path, init, env);
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  return { status: res.status, json };
}

// REST errors (4xx/5xx) become MCP tool results with isError: true and the route's `{error}`
// text - never a thrown McpError, so the client always gets a readable message.
function errorResult(json: unknown, fallback: string): CallToolResult {
  const message = json && typeof json === 'object' && 'error' in json ? String((json as { error: unknown }).error) : plainError(fallback);
  return { content: [{ type: 'text', text: message }], isError: true };
}

function okResult(summary: string, structuredContent: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: summary }, { type: 'text', text: '```json\n' + JSON.stringify(structuredContent, null, 2) + '\n```' }],
    structuredContent,
  };
}

/** Our own fallback wording ("failed to list members") as a sentence an assistant can read to a family. */
function plainError(message: string): string {
  const failed = message.startsWith('failed to ');
  let text = failed ? `Couldn't ${message.slice('failed to '.length)}` : message;
  if (/^[a-z]+(\s|$)/.test(text)) text = text.charAt(0).toUpperCase() + text.slice(1); // not "listId"
  if (!/[.!?]$/.test(text)) text += '.';
  return failed ? `${text} Try again.` : text;
}

class MemberResolutionError extends Error {
  constructor(message: string) {
    super(plainError(message));
  }
}

// Members may be referenced by name (case-insensitive) instead of id, per SPEC - this makes
// the tools usable from a chat window without the caller ever seeing a member id.
/** A member's id from a name or id. `notPets`: what to say instead when it's a pet (points, profiles). */
async function resolveMember(app: App, env: Env, auth: string, ref: string, notPets?: string): Promise<string> {
  const { status, json } = await call(app, env, auth, 'GET', '/api/members');
  if (status >= 400) throw new MemberResolutionError('failed to list members');
  const members = json as { id: string; name: string; kind?: string }[];
  const found = (m: { id: string; name: string; kind?: string }) => {
    if (notPets && m.kind === 'pet') throw new MemberResolutionError(`${m.name} is a pet. ${notPets}`);
    return m.id;
  };
  const byId = members.find((m) => m.id === ref);
  if (byId) return found(byId);
  const exact = members.filter((m) => m.name.toLowerCase() === ref.toLowerCase());
  if (exact.length === 1) return found(exact[0]);
  const partial = members.filter((m) => m.name.toLowerCase().includes(ref.toLowerCase()));
  if (partial.length === 1) return found(partial[0]);
  if (partial.length > 1) throw new MemberResolutionError(`"${ref}" matches multiple members: ${partial.map((m) => m.name).join(', ')}`);
  throw new MemberResolutionError(`no member found matching "${ref}". Try the name as it appears in Kinwall`);
}

async function resolveMemberIds(app: App, env: Env, auth: string, refs: string[] | undefined): Promise<string[]> {
  if (!refs || refs.length === 0) return [];
  const out: string[] = [];
  for (const ref of refs) out.push(await resolveMember(app, env, auth, ref));
  return out;
}

// Lists may be referenced by name (case-insensitive) instead of id, same convention as members.
async function resolveList(app: App, env: Env, auth: string, ref: string): Promise<{ id: string; name: string }> {
  const { status, json } = await call(app, env, auth, 'GET', '/api/lists?archived=true');
  if (status >= 400) throw new MemberResolutionError('failed to list lists');
  const lists = json as { id: string; name: string }[];
  const byId = lists.find((l) => l.id === ref);
  if (byId) return byId;
  const exact = lists.filter((l) => l.name.toLowerCase() === ref.toLowerCase());
  if (exact.length === 1) return exact[0];
  const partial = lists.filter((l) => l.name.toLowerCase().includes(ref.toLowerCase()));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new MemberResolutionError(`"${ref}" matches multiple lists: ${partial.map((l) => l.name).join(', ')}`);
  throw new MemberResolutionError(`no list found matching "${ref}"`);
}

// An activity (installed plugin) by id or name, case-insensitive.
async function resolvePlugin(app: App, env: Env, auth: string, ref: string): Promise<string> {
  return (await findPlugin(app, env, auth, ref)).id;
}
async function findPlugin(app: App, env: Env, auth: string, ref: string): Promise<{ id: string; name: string }> {
  const { status, json } = await call(app, env, auth, 'GET', '/api/plugins');
  if (status >= 400) throw new MemberResolutionError('failed to list activities');
  const found = (json as { id: string; name: string }[]).find((p) => p.id === ref || p.name.toLowerCase() === ref.toLowerCase());
  if (!found) throw new MemberResolutionError(`no installed activity matching "${ref}"`);
  return found;
}

// Categories may be referenced by name (case-insensitive) instead of id, same convention as
// members/lists.
async function resolveCategory(app: App, env: Env, auth: string, ref: string): Promise<{ id: string; name: string }> {
  const { status, json } = await call(app, env, auth, 'GET', '/api/categories');
  if (status >= 400) throw new MemberResolutionError('failed to list categories');
  const categories = json as { id: string; name: string }[];
  const byId = categories.find((cat) => cat.id === ref);
  if (byId) return byId;
  const exact = categories.filter((cat) => cat.name.toLowerCase() === ref.toLowerCase());
  if (exact.length === 1) return exact[0];
  const partial = categories.filter((cat) => cat.name.toLowerCase().includes(ref.toLowerCase()));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new MemberResolutionError(`"${ref}" matches multiple categories: ${partial.map((cat) => cat.name).join(', ')}`);
  throw new MemberResolutionError(`no category found matching "${ref}"`);
}

// Delete tools take an id or the exact name (any case), never a partial match: "tacos" must not
// delete "Fish tacos".
async function resolveExact(app: App, env: Env, auth: string, path: string, ref: string, what: string, pick = (json: unknown) => json): Promise<{ id: string; name: string }> {
  const { status, json } = await call(app, env, auth, 'GET', path);
  if (status >= 400) throw new MemberResolutionError(`failed to look up the ${what}`);
  const rows = (pick(json) as { id: string; name?: string; title?: string }[]).map((r) => ({ id: r.id, name: r.name ?? r.title ?? '' }));
  const hits = rows.filter((r) => r.id === ref || r.name.toLowerCase() === ref.trim().toLowerCase());
  if (hits.length === 1) return hits[0];
  throw new MemberResolutionError(hits.length ? `"${ref}" matches ${hits.length} ${what}s; use the id` : `no ${what} with id or exact name "${ref}"`);
}

// "Today" for defaults means the household's day, not UTC's - in the evening west of UTC those differ.
async function householdTz(env: Env): Promise<string> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>();
  return row?.value || hostTimezone();
}

async function todayInHousehold(env: Env): Promise<string> {
  return new Intl.DateTimeFormat('en-CA', { timeZone: await householdTz(env) }).format(new Date());
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** list_events bounds: a bare date is the start of that day in the household's timezone (GET
 * /api/events reads it as UTC midnight), a date-time stays as it is. */
function eventBound(value: string, tz: string): { at: number; date: string | null } {
  if (!DATE_ONLY.test(value)) return { at: Date.parse(value), date: null };
  const [y, mo, d] = value.split('-').map(Number);
  return { at: zonedTimeToUtc({ y, mo: mo - 1, d, h: 0, mi: 0, s: 0 }, tz).getTime(), date: value };
}

// Lists given as JSON text ("[15]") are parsed rather than rejected: clients holding a stale tool list,
// and some model-driven clients generally, send arrays that way.
function jsonList<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((v) => {
    if (typeof v !== 'string') return v;
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : v;
    } catch {
      return v;
    }
  }, schema);
}

// Booleans given as text ("true"/"false") are read as booleans, for the same clients. Applied to
// every argument that takes a boolean but not the string "true", so string arguments are untouched.
function lenientBooleans(shape: z.ZodRawShape): z.ZodRawShape {
  const asBool = (v: unknown) => (v === 'true' ? true : v === 'false' ? false : v);
  return Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, z.safeParse(s, true).success && !z.safeParse(s, 'true').success ? z.preprocess(asBool, s) : s]));
}

// Permission groups. readOnly: only reads. destructive: removes something. openWorld: reaches
// outside Kinwall (writes to Google/Outlook, or pushes to phones). idempotent: repeating the same
// call changes nothing more.
const PaletteOut = z.object({ bg: z.string(), card: z.string(), text: z.string(), accent: z.string() });

// Built-in color schemes as people see them in Settings (web/src/skins.ts). The ids are what the
// settings store; note 'meadow' is shown as Peach and 'field' as Meadow.
const BUILTIN_SCHEMES: { id: string; name: string; emoji: string }[] = [
  { id: 'meadow', name: 'Peach', emoji: '🍑' }, { id: 'field', name: 'Meadow', emoji: '🌿' }, { id: 'ocean', name: 'Ocean', emoji: '🌊' },
  { id: 'lavender', name: 'Lavender', emoji: '💜' }, { id: 'midnight', name: 'Midnight', emoji: '🌌' }, { id: 'spring', name: 'Spring', emoji: '🌸' },
  { id: 'summer', name: 'Summer', emoji: '☀️' }, { id: 'autumn', name: 'Autumn', emoji: '🍂' }, { id: 'winter', name: 'Winter', emoji: '❄️' },
  { id: 'harvest', name: 'Harvest', emoji: '🎃' }, { id: 'festive', name: 'Festive', emoji: '🎄' },
  { id: 'slate', name: 'Slate', emoji: '🩶' }, { id: 'ink', name: 'Ink', emoji: '🖋️' }, { id: 'sage', name: 'Sage', emoji: '🪴' },
  { id: 'graphite', name: 'Graphite', emoji: '✏️' }, { id: 'berry', name: 'Berry', emoji: '🫐' }, { id: 'eucalyptus', name: 'Eucalyptus', emoji: '🍃' },
  { id: 'peacock', name: 'Peacock', emoji: '🦚' },
];

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const SET = { ...WRITE, idempotentHint: true };
const DELETE = { ...WRITE, destructiveHint: true, idempotentHint: true };
const OK = { ok: z.boolean() };
const EVENT_ID_DOC = 'Link this task to a calendar event; use list_events to find ids.';
const PRIORITY_DOC = 'low | normal | high | urgent. Open urgent items sort first, then high (important, starred), normal, low.';
const BIRTHDAY_DOC = 'YYYY-MM-DD, or --MM-DD when the year is unknown (age is then not shown).';
const NOTE_TARGET_DOC = 'event:<eventId> (from list_events) or list_item:<itemId> (from get_list).';
const SORT_BY_DOC = 'Item order: manual (priority first, overdue first, then hand-set order), added (newest first), due (soonest first, undated last), priority (priority, then soonest due), alpha (A-Z), aisle (shopping lists: by store, then the store\'s aisle order - custom when set, else natural - no aisle last, then A-Z; the default for new shopping lists).';
const AISLE_DOC = 'Where in the store, e.g. "Aisle 4", "Produce" or "Back wall" (per store).';
const CATEGORY_DOC = 'On a shopping list this is the department (e.g. "Produce"): with no aisle known at a store, the item shows in that store\'s aisle of the same name. On a pantry list, where it\'s kept (e.g. "Fridge", "Freezer", "Pantry").';
const REMEMBER_DOC = 'On a shopping list, an omitted store/category/aisle is filled from what the family used last time for that item name on lists of the same type (Groceries or Shopping).';
const KIND_DOC = 'groceries (food and household groceries; meals add ingredients here), shopping (other shopping, e.g. a hardware store; both are grouped by aisle or store, an item\'s category is its department, and each type has its own catalog), todo (items can have an assignee and due date), reusable (packing lists, routines - can be reset), pantry (food the family has at home: an item\'s dueDate is its use-by date and its category is where it\'s kept, e.g. Fridge, Freezer or Pantry; checking it off means it\'s used up; sorted soonest use-by first). groceries and shopping both come back as kind shopping, with catalog groceries or shopping; pantry comes back as kind todo with purpose pantry.';
const CATALOG_ARG = z.enum(['groceries', 'shopping']).optional().describe('Which catalog: groceries (Groceries lists; the default) or shopping (other shopping lists).');
/** An MCP list kind as the REST fields: groceries/shopping are shopping lists of that type. On create,
 * plain shopping lets a grocery-named list be Groceries (older callers made "Groceries" as shopping). */
function listKind(kind: 'groceries' | 'shopping' | 'todo' | 'reusable' | 'pantry', explicit: boolean) {
  if (kind === 'groceries') return { kind: 'shopping', catalog: 'groceries' };
  // A pantry list is a to-do list with purpose pantry (REST); naming todo on a change makes it a plain one.
  if (kind === 'pantry') return { kind: 'todo', purpose: 'pantry' };
  if (kind === 'todo' && explicit) return { kind, purpose: null };
  if (kind === 'shopping') return explicit ? { kind, catalog: 'shopping' } : { kind };
  return { kind };
}
const FREE_TIME = { member: z.string(), locked: z.boolean(), reason: z.string(), validUntil: z.string(), bonus: BonusSchema };
const SchoolRideSchema = z.object({ by: z.string().describe('"bus", or the member id of the grown-up who drops off or picks up.'), name: z.string().nullable().describe("The grown-up's name; null for the bus."), time: z.string().nullable() }).nullable();
const SchoolDayOutSchema = z.object({ date: z.string(), kids: z.array(z.object({
  memberId: z.string(), name: z.string().nullable(), day: SchoolDaySchema.shape.kind, reason: z.string().nullable(), marked: z.boolean(), last: z.boolean(),
  start: z.string().nullable(), end: z.string().nullable().describe('When school ends: the half-day end on a half day.'),
  toSchool: SchoolRideSchema, home: SchoolRideSchema.describe('On a half day, at the half-day pickup time.'),
  lunch: z.object({ setting: z.enum(['school', 'packed', 'ask']), choice: z.enum(['school', 'packed']) }).optional().describe('Kids who go to a school, while Meals is on.'),
  away: z.boolean(),
})) });
const TOOL_OUTPUT: Record<string, z.ZodRawShape> = {
  get_pet_care: PetCareSchema.shape,
  ...TRAVEL_TOOL_OUTPUT,
  add_ready_item: MealKitDetailSchema.shape, list_meal_kits: { kits: z.array(MealKitDetailSchema) }, mark_meal_kit_done: { ok: z.boolean() },
  suggest_recipe_tags: { suggestions: z.array(z.object({ tag: RecipeTagSchema, reason: z.string() })), newTagIdeas: z.array(z.object({ name: z.string(), count: z.number(), examples: z.array(z.string()) })) },
  list_recipe_tags: { tags: z.array(RecipeTagSchema) }, list_recipe_types: { types: z.array(RecipeTypeSchema) }, create_recipe_type: { type: RecipeTypeSchema }, list_recipes: { recipes: z.array(RecipeSchema) }, get_recipe: { recipe: RecipeSchema }, create_recipe: { recipe: RecipeSchema }, update_recipe: { recipe: RecipeSchema }, rate_recipe: { recipe: RecipeSchema }, favorite_recipe: { recipe: RecipeSchema }, import_recipe: RecipeImportResultSchema.shape, import_recipe_from_url: RecipePreviewResultSchema.shape,
  list_restaurants: { restaurants: z.array(RestaurantSchema) }, get_restaurant: { restaurant: RestaurantSchema }, create_restaurant: { restaurant: RestaurantSchema }, update_restaurant: { restaurant: RestaurantSchema }, import_restaurant: RestaurantImportResultSchema.shape, set_meal_order: { meal: MealSchema }, ask_for_orders: { ok: z.boolean(), sent: z.number() },
  list_meals: { meals: z.array(MealSchema) }, create_meal: { meal: MealSchema }, update_meal: { meal: MealSchema },
  get_expiring_food: PantryExpiringSchema.shape, suggest_meals_from_pantry: PantrySuggestionsSchema.shape, get_recent_pantry: PantryRecentSchema.shape,
  get_meal_projection: ProjectionSchema.shape, apply_meal_projection: { added: z.number(), itemIds: z.array(z.string()), projection: ProjectionSchema },
  get_household: { settings: SettingsSchema, members: z.array(MemberSchema), calendars: z.array(CalendarSchema) },
  list_events: { events: z.array(EventInstanceSchema) },
  get_event: { event: EventInstanceSchema },
  get_event_follow: {follow: EventFollowSchema},
  set_event_follow: {follow: EventFollowSchema},
  create_event: { event: EventInstanceSchema },
  update_event: { event: EventInstanceSchema },
  set_event_category: { event: EventInstanceSchema },
  delete_event: OK,
  list_chores: { date: z.string(), chores: z.array(ChoreDaySchema) },
  create_chore: { chore: ChoreSchema },
  update_chore: { chore: ChoreSchema },
  complete_chore: { ...OK, completionId: z.string().optional() },
  uncomplete_chore: OK,
  set_chore_dismissed: OK,
  list_pending_approvals: { approvals: z.array(z.object({ choreId: z.string(), title: z.string(), emoji: z.string().nullable(), date: z.string(), memberId: z.string().nullable(), completedAt: z.string(), points: z.number() })) },
  approve_chore: { ok: z.boolean(), points: z.number() },
  reject_chore: OK,
  list_chore_suggestions: { suggestions: z.array(ChoreSuggestionSchema) },
  approve_chore_suggestion: { suggestion: ChoreSuggestionSchema },
  reject_chore_suggestion: { suggestion: ChoreSuggestionSchema },
  list_chore_library: { library: z.array(LibraryChoreSchema) },
  assign_chore_from_library: { chore: ChoreSchema },
  get_countdown: CountdownSchema.shape,
  set_countdown: CountdownSchema.shape,
  list_reward_milestones: { milestones: z.array(MilestoneSchema) },
  create_reward_milestone: { milestone: MilestoneSchema },
  update_reward_milestone: OK,
  mark_milestone_given: OK,
  list_rewards: { rewards: z.array(RewardSchema) },
  create_reward: { reward: RewardSchema },
  update_reward: { reward: RewardSchema },
  redeem_reward: { redemption: RedemptionSchema, balance: z.number() },
  list_reward_requests: { requests: z.array(RedemptionSchema) },
  approve_reward: { redemption: RedemptionSchema },
  decline_reward: { redemption: RedemptionSchema },
  mark_reward_given: { redemption: RedemptionSchema },
  get_free_time: FREE_TIME, grant_free_time: FREE_TIME, revoke_free_time: FREE_TIME, use_free_time: FREE_TIME,
  get_leaderboard: { period: z.string(), leaderboard: z.array(LeaderboardEntrySchema) },
  get_points: { member: z.string(), ...PointsSchema.shape },
  award_points: { award: PointAwardSchema, balance: z.number() },
  delete_point_award: { ok: z.boolean(), balance: z.number() },
  get_member_profile: { member: z.string(), stats: MemberStatsSchema },
  add_member: { member: MemberSchema },
  update_member: { member: MemberSchema },
  list_lists: { lists: z.array(ListSchema) },
  list_activity_actions: { activities: z.array(z.object({ id: z.string(), name: z.string(), emoji: z.string(), enabled: z.boolean(), actions: z.record(z.string(), PluginActionSchema) })) },
  run_activity_action: { item: PluginActionItemSchema },
  reset_activity_time: { chores: z.array(ActivityChoreProgressSchema) },
  get_activity_data: { data: z.record(z.string(), z.unknown()) },
  search_books: { books: z.array(BookResultSchema) },
  list_library: { books: z.array(LibraryBookSchema) }, add_to_library: { book: LibraryBookSchema }, update_library_book: { book: LibraryBookSchema }, refresh_library_book_details: { book: LibraryBookSchema },
  create_list: { list: ListSchema },
  update_list: { list: ListSchema },
  get_list: ListDetailSchema.shape,
  add_list_items: { items: z.array(ListItemSchema) },
  update_list_item: { item: ListItemSchema },
  set_store_aisle_order: { order: StoreAislesSchema },
  list_remembered_items: { items: z.array(RememberedItemSchema) },
  update_remembered_item: { item: RememberedItemSchema },
  set_list_item_done: { item: ListItemSchema },
  set_step_done: { item: ListItemSchema },
  move_list_items: { items: z.array(ListItemSchema) },
  get_event_items: { items: z.array(ListItemSchema.extend({ listName: z.string() })) },
  list_categories: { categories: z.array(CategorySchema) },
  update_category: { category: CategorySchema },
  list_contacts: { contacts: z.array(ContactSchema) },
  get_contact: { contact: ContactSchema },
  create_contact: { contact: ContactSchema },
  update_contact: { contact: ContactSchema },
  list_contact_categories: { categories: z.array(ContactCategorySchema) },
  create_contact_category: { category: ContactCategorySchema },
  update_contact_category: { category: ContactCategorySchema },
  send_notification: { result: z.object({ ok: z.boolean(), sent: z.number() }) },
  send_recipe: { to: z.array(z.string()) },
  set_night_screen: NightScreenSchema.shape,
  list_notifications: { notifications: z.array(NotificationSchema) },
  get_weekly_plan: WeeklyPlanningSchema.shape, save_weekly_plan_draft: WeeklyPlanningSchema.shape, apply_weekly_plan: WeeklyPlanningSchema.shape,
  list_newscast: NewscastSchema.shape,
  get_on_this_day: OnThisDaySchema.shape,
  give_kudos: { item: NewscastItemSchema },
  get_together_goal: TogetherSchema.shape,
  get_our_week: OurWeekSchema.shape,
  get_question_of_the_day: QuestionsTodaySchema.shape,
  list_outings: { outings: z.array(OutingSchema) }, get_outing: { outing: OutingSchema }, create_outing: { outing: OutingSchema }, update_outing: { outing: OutingSchema }, delete_outing: { ok: z.boolean(), outing: OutingSchema.optional() },
  mark_outing_interest: { outing: OutingSchema }, add_outing_to_calendar: { outing: OutingSchema }, list_outing_categories: { categories: z.array(OutingCategorySchema) }, suggest_outings: OutingIdeasSchema.shape, import_outing: ShareResultSchema.shape,
  list_upkeep_jobs: { jobs: z.array(UpkeepJobSchema) }, get_upkeep_job: { job: UpkeepJobSchema }, create_upkeep_job: { job: UpkeepJobSchema }, update_upkeep_job: { job: UpkeepJobSchema }, delete_upkeep_job: { ok: z.boolean(), job: UpkeepJobSchema.optional() },
  log_upkeep_done: UpkeepDoneResultSchema.shape, list_upkeep_history: { entries: z.array(UpkeepEntrySchema) }, list_upkeep_things: { things: z.array(UpkeepThingSchema), areas: z.array(UpkeepAreaSchema) }, create_upkeep_thing: { thing: UpkeepThingSchema }, update_upkeep_thing: { thing: UpkeepThingSchema },
  log_school: { logs: z.array(SchoolLogSchema) }, get_school_summary: SchoolSummarySchema.shape, get_school_lunch: SchoolLunchSchema.shape, get_school_day: SchoolDayOutSchema.shape, set_school_lunch: SchoolLunchSchema.shape, get_school_grades: { grades: z.array(SchoolGradeSchema) },
  list_inbox: InboxSchema.shape, add_to_inbox: { item: InboxItemSchema },
  list_announcements: AnnouncementsSchema.shape, create_announcement: { announcement: AnnouncementSchema }, update_announcement: { announcement: AnnouncementSchema }, delete_announcement: OK,
  list_polls: { polls: z.array(PollSchema) }, create_poll: { poll: PollSchema }, vote_poll: { poll: PollSchema }, close_poll: { poll: PollSchema },
  list_notes: { notes: z.array(NoteSchema) },
  add_note: { note: NoteSchema },
  update_note: { note: NoteSchema },
  list_tracker_entries: { entries: z.array(TrackerEntrySchema) },
  add_tracker_entry: { entry: TrackerEntrySchema },
  update_tracker_entry: { entry: TrackerEntrySchema },
  get_snapshot: SnapshotSchema.shape,
  get_board: { board: BoardSchema },
  get_chore_counts: { counts: z.array(ChoreDateCountSchema) },
  list_color_schemes: {
    current: z.string(),
    schemes: z.array(z.object({ id: z.string(), name: z.string(), emoji: z.string(), kind: z.enum(['built-in', 'seasonal', 'custom']), light: PaletteOut.optional(), dark: PaletteOut.optional() })),
  },
  set_color_scheme: { settings: SettingsSchema },
  save_color_scheme: { scheme: CustomSchemeSchema, settings: SettingsSchema },
  delete_color_scheme: { settings: SettingsSchema },
  delete_list: OK, delete_list_item: OK, delete_list_step: { item: ListItemSchema }, delete_note: OK, delete_chore: OK,
  preview_contact_import: { entries: z.array(z.object({ contact: ContactInputSchema, duplicateIds: z.array(z.string()) })) },
  import_contacts: { created: z.number(), merged: z.number(), skipped: z.number(), ids: z.array(z.string()) },
  merge_contacts: { contact: ContactSchema },
  get_medication_refill: { refill: RefillCardSchema }, request_medication_refill: RefillRequestResultSchema.shape, set_medication_pharmacy: { pharmacy: z.object({ contactId: z.string().nullable(), name: z.string() }) }, set_medication_refill_contact: { contact: z.object({ id: z.string(), name: z.string() }).nullable() },
  delete_tracker_entry: OK, delete_meal: OK, delete_recipe: OK, delete_reward: OK, delete_contact: OK, delete_contact_category: OK,
};

const TOOL_HINTS: Record<string, { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }> = {
  ...TRAVEL_TOOL_HINTS,
  list_inbox: READ, add_to_inbox: WRITE,
  list_announcements: READ, create_announcement: WRITE, update_announcement: SET, delete_announcement: DELETE,
  add_ready_item: WRITE, list_meal_kits: READ, mark_meal_kit_done: WRITE,
  suggest_recipe_tags: READ, list_recipe_tags: READ, list_recipe_types: READ, create_recipe_type: WRITE, list_recipes: READ, get_recipe: READ, create_recipe: WRITE, update_recipe: SET, rate_recipe: SET, favorite_recipe: SET, import_recipe: SET, import_recipe_from_url: { ...SET, openWorldHint: true }, list_restaurants: READ, get_restaurant: READ, create_restaurant: WRITE, update_restaurant: SET, import_restaurant: { ...SET, openWorldHint: true }, set_meal_order: SET, ask_for_orders: { ...WRITE, openWorldHint: true }, list_meals: READ, create_meal: WRITE, update_meal: SET, get_meal_projection: READ, apply_meal_projection: SET,
  get_chore_counts: READ,
  get_weekly_plan: READ, save_weekly_plan_draft: SET, apply_weekly_plan: SET,
  get_household: READ, list_events: READ, get_event: READ, get_event_follow: READ, set_event_follow: SET, list_chores: READ, get_leaderboard: READ, get_together_goal: READ, get_points: READ, award_points: WRITE, delete_point_award: DELETE, get_member_profile: READ, list_lists: READ, get_list: READ, search_books: { ...READ, openWorldHint: true }, list_library: READ, add_to_library: { ...WRITE, openWorldHint: true }, update_library_book: SET, refresh_library_book_details: { ...SET, openWorldHint: true }, list_categories: READ, get_event_items: READ, list_notifications: READ, list_newscast: READ, get_on_this_day: READ, get_question_of_the_day: READ, get_our_week: READ, give_kudos: WRITE, list_outings: READ, get_outing: READ, create_outing: WRITE, update_outing: SET, delete_outing: DELETE, mark_outing_interest: SET, add_outing_to_calendar: { ...WRITE, openWorldHint: true }, list_outing_categories: READ, suggest_outings: READ, import_outing: { ...SET, openWorldHint: true }, list_upkeep_jobs: READ, get_upkeep_job: READ, create_upkeep_job: WRITE, update_upkeep_job: SET, delete_upkeep_job: DELETE, log_upkeep_done: WRITE, list_upkeep_history: READ, list_upkeep_things: READ, create_upkeep_thing: WRITE, update_upkeep_thing: SET, log_school: WRITE, get_school_summary: READ, get_school_lunch: READ, get_school_day: READ, set_school_lunch: SET, get_school_grades: READ, list_polls: READ, create_poll: { ...WRITE, openWorldHint: true }, vote_poll: SET, close_poll: SET, list_notes: READ, get_snapshot: READ, get_board: READ, list_tracker_entries: READ, get_medication_refill: READ, request_medication_refill: SET, set_medication_pharmacy: SET, set_medication_refill_contact: SET, add_tracker_entry: WRITE, update_tracker_entry: SET, list_color_schemes: READ, set_color_scheme: SET, save_color_scheme: WRITE,
  list_contacts: READ, get_contact: READ, list_contact_categories: READ, preview_contact_import: READ,
  delete_color_scheme: { ...WRITE, destructiveHint: true, idempotentHint: true },
  create_event: { ...WRITE, openWorldHint: true }, update_event: { ...SET, openWorldHint: true }, set_event_category: SET,
  create_chore: WRITE, update_chore: SET, complete_chore: WRITE, uncomplete_chore: SET, set_chore_dismissed: SET, list_pending_approvals: READ, approve_chore: SET, reject_chore: SET, list_chore_suggestions: READ, approve_chore_suggestion: WRITE, reject_chore_suggestion: SET, list_chore_library: READ, assign_chore_from_library: WRITE,
  get_countdown: READ, set_countdown: SET,
  list_reward_milestones: READ, create_reward_milestone: WRITE, update_reward_milestone: SET, mark_milestone_given: SET,
  list_rewards: READ, create_reward: WRITE, update_reward: SET, redeem_reward: WRITE, list_reward_requests: READ, approve_reward: SET, decline_reward: SET, mark_reward_given: SET,
  get_free_time: READ, grant_free_time: WRITE, revoke_free_time: SET, use_free_time: WRITE,
  add_member: WRITE, update_member: SET, get_pet_care: READ,
  get_expiring_food: READ, suggest_meals_from_pantry: READ, get_recent_pantry: READ,
  create_list: WRITE, update_list: SET, add_list_items: WRITE, update_list_item: SET, set_store_aisle_order: SET, list_remembered_items: READ, update_remembered_item: WRITE, set_list_item_done: SET, set_step_done: SET, move_list_items: SET, update_category: SET, add_note: WRITE, update_note: SET,
  create_contact: WRITE, update_contact: SET, create_contact_category: WRITE, update_contact_category: SET,
  send_notification: { ...WRITE, openWorldHint: true },
  send_recipe: WRITE,
  set_night_screen: SET,
  delete_event: { ...WRITE, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  delete_list: DELETE, delete_list_item: DELETE, delete_list_step: DELETE, delete_note: DELETE, delete_chore: DELETE,
  delete_tracker_entry: DELETE, delete_meal: DELETE, delete_recipe: DELETE, delete_reward: DELETE, delete_contact: DELETE, delete_contact_category: DELETE, import_contacts: WRITE, merge_contacts: WRITE,
  list_activity_actions: READ, run_activity_action: WRITE, reset_activity_time: { ...SET, destructiveHint: true }, get_activity_data: READ,
};

function registerTools(server: McpServer, app: App, env: Env, auth: string) {
  // Every tool gets its MCP annotations from TOOL_HINTS, so clients (e.g. their connector
  // settings) can group them into read-only / write / delete for permissions.
  const tool: typeof server.registerTool = (name, config, cb) => {
    const hints = TOOL_HINTS[name];
    if (!hints) throw new Error(`MCP tool ${name} has no entry in TOOL_HINTS`);
    // Output schemas (shapes the REST routes already declare) tell the model what comes back; the
    // SDK validates successful results against them, and tests exercise every tool.
    const inputSchema = config.inputSchema && lenientBooleans(config.inputSchema as z.ZodRawShape);
    return server.registerTool(name, { ...config, inputSchema, outputSchema: TOOL_OUTPUT[name], annotations: { title: config.title, ...hints } } as typeof config, cb);
  };

  tool('get_pet_care', { title: 'Read pet care', description: 'Nonmedical care for one pet on a household day, with human completion credit. Tasks covering multiple pets keep a single completion identity. Medicines and health details are never included.', inputSchema: { pet: z.string(), date: z.string().optional() } }, async ({ pet, date }) => {
    try {
      const id = await resolveMember(app, env, auth, pet);
      const response = await call(app, env, auth, 'GET', `/api/pets/${encodeURIComponent(id)}/care${date ? '?date=' + encodeURIComponent(date) : ''}`);
      return response.status >= 400 ? errorResult(response.json, 'failed to read pet care') : okResult('Pet care.', response.json as Record<string, unknown>);
    } catch (error) { return errorResult(null, error instanceof Error ? error.message : 'pet not found'); }
  });

  registerTravelTools(tool, (method, path, body) => call(app, env, auth, method, path, body));

  tool('get_weekly_plan', {
    title: 'Review a family week', description: 'Full access required. Calendar events, meals, due to-dos, upkeep and recipe suggestions for a complete family week (default next week), with the saved shared draft. Hidden events and disabled features are omitted. Keep the sourceVersion and revision from this review; saving and applying send them back so nothing changes unnoticed. No medical tracker or medication data.', inputSchema: PlanningQuerySchema.shape,
  }, async ({ weekStart }) => {
    const res = await call(app, env, auth, 'GET', '/api/weekly-plan' + (weekStart ? `?weekStart=${encodeURIComponent(weekStart)}` : ''));
    return res.status >= 400 ? errorResult(res.json, 'failed to read the week') : okResult('Week ready for review.', res.json as Record<string, unknown>);
  });
  tool('save_weekly_plan_draft', {
    title: 'Save weekly planning draft', description: 'Full access required. Save shared dinner and preparation choices without creating meals, to-dos or notifications. revision must match get_weekly_plan. An open dinner is intentional, not undecided. Does not assign or request pickups.', inputSchema: { ...PlanningParamsSchema.shape, ...PlanningSaveSchema.shape },
  }, async ({ weekStart, ...body }) => {
    const res = await call(app, env, auth, 'PUT', `/api/weekly-plan/${encodeURIComponent(weekStart)}`, body);
    return res.status >= 400 ? errorResult(res.json, 'failed to save the draft') : okResult('Draft saved; nothing added to the week.', res.json as Record<string, unknown>);
  });
  tool('apply_weekly_plan', {
    title: 'Apply reviewed weekly plan', description: 'Full access required. Only after the family approves the exact review: atomically add dinner meals and event-linked preparation to-dos, and remember intentionally open dinners. Existing dinners change only with an explicit replaceMealId for a reviewed dinner that can be swapped; show the family both current and replacement names. Cooked meals, order nights and calendar-managed meals are changed through Meals. Acknowledged choices never overwrite later edits or recreate deleted items on retry. Send sourceVersion and revision from the review, and a new UUID requestId retained unchanged on retries. If the week changed since the review, review it again. Recipe dinners use saved recipe snapshots. Preparation is due-date-only: no timed alerts or pickup requests.', inputSchema: { ...PlanningParamsSchema.shape, ...PlanningApplySchema.shape },
  }, async ({ weekStart, ...body }) => {
    const res = await call(app, env, auth, 'POST', `/api/weekly-plan/${encodeURIComponent(weekStart)}/apply`, body);
    return res.status >= 400 ? errorResult(res.json, 'failed to apply the plan') : okResult('Reviewed choices added to the week.', res.json as Record<string, unknown>);
  });

  tool('add_ready_item', { title: 'Add ready to cook food', description: 'Full access: record a meal kit, prepped food or frozen food. Choose a recipe or name leftovers. For kits, servings is the number of servings per box; omit it when unknown. Dates default to 4 days for prepped food, 90 days for frozen food and the family window for kits; cookBy overrides it.', inputSchema: ReadyInputSchema.shape }, async input => {
    const result = await call(app, env, auth, 'POST', '/api/meal-kits', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to add ready food') : okResult('Ready to cook', result.json as Record<string, unknown>);
  });
  tool('list_meal_kits', { title: 'List ready to cook food', description: 'List all ready to cook food (kit, prepped and frozen), oldest first, including named leftovers. Items past their dates stay listed until eaten or marked done. A receivedOn after today is a box on its way that hasn’t arrived yet.', inputSchema: {} }, async () => {
    const result = await call(app, env, auth, 'GET', '/api/meal-kits');
    return result.status >= 400 ? errorResult(result.json, 'failed to list meal kits') : okResult('Meal kits', { kits: result.json });
  });
  tool('mark_meal_kit_done', { title: 'Mark meal kit done', description: 'Full access: mark meal kits used or tossed without cooking. Omit count to mark all remaining units done.', inputSchema: { id: z.string(), ...MealKitDoneSchema.shape } }, async ({ id, ...input }) => {
    const result = await call(app, env, auth, 'POST', '/api/meal-kits/' + encodeURIComponent(id) + '/done', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to mark meal kit done') : okResult('Meal kit done', result.json as Record<string, unknown>);
  });
  tool('suggest_recipe_tags', { title: 'Suggest recipe tags', description: 'Suggest existing family tags for a recipe using words, ingredients and recipe facts. Also list common words that could make useful new tags. Nothing is saved.', inputSchema: { id: z.string() } }, async ({ id }) => {
    const recipe = await call(app, env, auth, 'GET', `/api/recipes/${encodeURIComponent(id)}`);
    if (recipe.status >= 400) return errorResult(recipe.json, 'recipe not found');
    const library = await call(app, env, auth, 'GET', '/api/recipes?archived=true');
    if (library.status >= 400) return errorResult(library.json, 'failed to read recipes');
    const catalog = await call(app, env, auth, 'GET', '/api/recipe-tags');
    if (catalog.status >= 400) return errorResult(catalog.json, 'failed to read recipe tags');
    const tags = catalog.json as { id: string; name: string }[];
    const recipes = library.json as SuggestionRecipe[];
    return okResult('Recipe tag suggestions', {
      suggestions: suggestTags(recipe.json as SuggestionRecipe, tags, recipes).map(s => ({ tag: tags.find(t => t.id === s.tagId)!, reason: s.reason })),
      newTagIdeas: suggestNewTags(recipes, tags),
    });
  });
  tool('list_recipe_tags', { title: 'List recipe tags', description: 'Find the household’s recipe tag IDs to filter or edit recipes.', inputSchema: {} }, async () => {
    const result = await call(app, env, auth, 'GET', '/api/recipe-tags');
    return result.status >= 400 ? errorResult(result.json, 'failed to list recipe tags') : okResult('Recipe tags', { tags: result.json });
  });
  tool('list_recipe_types', { title: 'List recipe types', description: "The family's own recipe types (like Breakfast or Soup), beside the built-in kinds. Use an id as customTypeId to filter or set a recipe's type. A recipe with its own type is never a main dish.", inputSchema: {} }, async () => {
    const result = await call(app, env, auth, 'GET', '/api/recipe-types');
    return result.status >= 400 ? errorResult(result.json, 'failed to list recipe types') : okResult('Recipe types', { types: result.json });
  });
  tool('create_recipe_type', { title: 'Add recipe type', description: "Full access: add one of the family's own recipe types (like Breakfast or Soup). Then set it on recipes with customTypeId.", inputSchema: { name: RecipeTagNameSchema } }, async (input) => {
    const result = await call(app, env, auth, 'POST', '/api/recipe-types', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to add recipe type') : okResult('Recipe type added', { type: result.json });
  });
  tool('list_recipes', { title: 'Find recipes', description: "Search the recipe library; archived=true includes archived recipes. kind: basic lists only basics (seasoning blends, sauces, doughs used inside other recipes), meal lists only main dishes; side and dessert list those types (kind leaves out recipes with the family's own type); customTypeId lists one of the family's own types (list_recipe_types). Only main dishes appear in swap and pantry suggestions. favoriteOf: only that person's favorites (\"Sam's favorites\"); each recipe's favoritedBy lists who loves it. tagIds matches every selected tag. Get IDs with list_recipe_tags.", inputSchema: { search: z.string().optional(), category: z.string().optional(), archived: z.boolean().optional(), kind: RecipeKindSchema.optional(), customTypeId: z.string().uuid().optional(), favoriteOf: z.string().optional().describe('Member name (case-insensitive) or id.'), tagIds: jsonList(RecipeTagIdsSchema.optional()) } }, async ({ search, category, archived, kind, customTypeId, favoriteOf, tagIds }) => {
    const query = new URLSearchParams();
    if (search) query.set('search', search); if (category) query.set('category', category); if (archived) query.set('archived', 'true'); if (kind) query.set('kind', kind); if (customTypeId) query.set('customTypeId', customTypeId);
    if (tagIds?.length) query.set('tagIds', tagIds.join(','));
    if (favoriteOf) { try { query.set('favoriteOf', await resolveMember(app, env, auth, favoriteOf)); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); } }
    const result = await call(app, env, auth, 'GET', `/api/recipes?${query}`);
    return result.status >= 400 ? errorResult(result.json, 'failed to find recipes') : okResult('Recipes', { recipes: result.json });
  });
  tool('get_recipe', { title: 'Get recipe', description: 'Read a recipe and its ingredients.', inputSchema: { id: z.string() } }, async ({ id }) => {
    const result = await call(app, env, auth, 'GET', `/api/recipes/${encodeURIComponent(id)}`);
    return result.status >= 400 ? errorResult(result.json, 'recipe not found') : okResult('Recipe', { recipe: result.json });
  });
  tool('create_recipe', { title: 'Create recipe', description: 'Full access: create a manual recipe. Its sourceUrl is only stored; to read a recipe off a web page use import_recipe_from_url.', inputSchema: { ...RecipeInputSchema.shape, ingredients: jsonList(RecipeInputSchema.shape.ingredients), steps: jsonList(RecipeInputSchema.shape.steps), tagIds: jsonList(RecipeInputSchema.shape.tagIds) } }, async (input) => {
    const result = await call(app, env, auth, 'POST', '/api/recipes', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to create recipe') : okResult('Recipe created', { recipe: result.json });
  });
  tool('import_recipe', { title: 'Import recipe', description: 'Full access: import a recipe from another app (e.g. a meal kit), keyed by source + externalId so importing again updates it. Optional kit records an arrived box (receivedOn, quantity default 1, provider default source); reimporting the same recipe/provider/date updates quantity. cookBy follows the family mealKitDays setting (default 7). The recipe type is detected from its name when kind is omitted; an explicit kind wins. Ingredient lines like "1.5 tablespoon Sour Cream" are parsed; pantry: false marks one that ships in the kit (left off grocery lists by default). steps are text (several lines become bullets) or { text, bullets, imageUrl, title, timers: [{ name, minutes }] }; instructions keeps them as numbered text. plan also plans it on that date/slot unless the slot already has a meal (planned: false, with reason); a meal it planned before for that slot within the week is reused. plan.calendarId (a Kinwall calendar id, any writable one) also puts the planned meal on that calendar unless it already has an event; plan.eventStart "cooking" starts it when cooking starts. Only a calendar named here is written to.', inputSchema: { ...RecipeImportSchema.shape, ingredients: jsonList(RecipeImportSchema.shape.ingredients), steps: jsonList(RecipeImportSchema.shape.steps), tagIds: jsonList(RecipeImportSchema.shape.tagIds) } }, async (input) => {
    const result = await call(app, env, auth, 'POST', '/api/recipes/import', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to import recipe') : okResult((result.json as { planned?: boolean }).planned ? 'Recipe imported and planned' : 'Recipe imported', result.json as Record<string, unknown>);
  });
  tool(
    'list_library',
    {
      title: 'List the library',
      description: "The family's library: books they own (apart from who's reading what), A-Z, each with author, series, reading level (lexile), genres, description, year, ISBN, Open Library's ratings and work (workKey), where it lives (location), who has it on loan (lentTo, lentOn), borrowed books (borrowedFrom, dueOn; returned ones are left out unless returned: true), the wishlist (wanted; left out unless wanted: true), format (book or audiobook: each its own item, so a paper copy and an audiobook of one title are two), shelf (who it's for as a parent picked: kids, grownups or everyone; null is Auto) and effectiveShelf (the shelf it's on: its shelf, else Auto from its genres, reading level, length and readers), and readers (reading entries started from it: memberId, status and readAt, the day of their latest reading; an audiobook's narrator, minutesListened and totalMinutes). q searches titles, authors, series, genres, locations, borrowers and lenders; unread: only books nobody has started; lent: only books on loan; borrowed: only borrowed books still out, soonest due first; returned: only borrowed books that went back; wanted: only the wishlist; location: one place; format: only books or only audiobooks; shelf: only the kids' or the grown-ups' shelf (everyone's books are on both). Start reading one with add_tracker_entry (kind reading, data.bookId = the book's id); if they're already tracking it (an unfinished reading entry with that title), set data.bookId on that entry with update_tracker_entry instead of adding another.",
      inputSchema: {
        q: z.string().max(100).optional(), format: z.enum(['book', 'audiobook']).optional().describe('Only books, or only audiobooks.'), unread: z.boolean().optional().describe('Only books nobody has started reading.'),
        lent: z.boolean().optional().describe('Only books lent out.'),
        borrowed: z.boolean().optional().describe('Only borrowed books not yet returned (soonest due first).'), returned: z.boolean().optional().describe('Only borrowed books that went back.'), wanted: z.boolean().optional().describe('Only the wishlist: books wanted, not had yet.'), location: z.string().max(80).optional().describe('Only books that live here, e.g. "Living room shelf".'),
        shelf: z.enum(['kids', 'grownups']).optional().describe("Only the kids' shelf or the grown-ups' (by effectiveShelf)."),
      },
    },
    async ({ q, format, unread, lent, borrowed, returned, wanted, location, shelf }) => {
      const params = new URLSearchParams({ ...(q ? { q } : {}), ...(shelf ? { shelf } : {}), ...(format ? { format } : {}), ...(unread ? { unread: '1' } : {}), ...(lent ? { lent: '1' } : {}), ...(borrowed ? { borrowed: '1' } : {}), ...(returned ? { returned: '1' } : {}), ...(wanted ? { wanted: '1' } : {}), ...(location ? { location } : {}) });
      const res = await call(app, env, auth, 'GET', `/api/library${params.size ? `?${params}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list the library');
      const books = res.json as { title: string; author: string | null; format: string; readers: unknown[] }[];
      const top = books.slice(0, 15).map((b) => `${b.title}${b.format === 'audiobook' ? ' (audiobook)' : ''}${b.author ? ` by ${b.author}` : ''}${b.readers.length ? '' : ' (unread)'}`).join('; ');
      return okResult(books.length ? `${plural(books.length, 'book')}: ${top}${books.length > 15 ? '…' : ''}.` : 'No books in the library.', { books: books as unknown as Record<string, unknown>[] });
    },
  );

  tool(
    'add_to_library',
    {
      title: 'Add to the library',
      description: "Add a book the family owns, has borrowed (borrowedFrom, dueOn) or wants (wanted: true, the wishlist) to its library; an audiobook is format: audiobook (its own item, apart from a paper copy). Give an isbn alone to look it up (Open Library: title, author, pages, cover, series, reading level, description), or a title (use search_books first for details; pass its workKey to fetch the description). A book already in the library (same ISBN) isn't added twice. To save a book someone's reading to the library, add it, then set that reading entry's data.bookId to the new book's id with update_tracker_entry.",
      inputSchema: {
        title: z.string().optional(), author: z.string().optional(), isbn: z.string().optional().describe('ISBN-10 or ISBN-13, digits only.'),
        format: z.enum(['book', 'audiobook']).optional().describe('book (default) or audiobook.'),
        pages: z.number().int().optional(), coverUrl: z.string().optional(), year: z.number().int().optional(),
        series: z.string().optional(), seriesNumber: z.string().optional(), lexile: z.number().int().optional(), workKey: z.string().optional().describe("From search_books."),
        location: z.string().max(80).optional().describe('Where it lives, e.g. "Maya\'s room".'),
        borrowedFrom: z.string().max(80).optional().describe('Borrowed, not owned: who from, e.g. "Town library".'),
        dueOn: z.string().optional().describe('YYYY-MM-DD a borrowed book is due back.'),
        wanted: z.boolean().optional().describe("On the wishlist: wanted, not had yet."),
      },
    },
    async (input) => {
      const res = await call(app, env, auth, 'POST', '/api/library', input);
      if (res.status === 409) { const book = (res.json as { book: { title: string } }).book; return okResult(`"${book.title}" is already in the library.`, { book: book as unknown as Record<string, unknown> }); }
      if (res.status >= 400) return errorResult(res.json, 'failed to add the book');
      const book = res.json as { title: string; author: string | null };
      return okResult(`Added "${book.title}"${book.author ? ` by ${book.author}` : ''} to the library.`, { book: book as unknown as Record<string, unknown> });
    },
  );

  // A library book by id or title (returned and wishlist books too): its id (the given one when nothing matches) and the candidates.
  const libraryBook = async (book: string) => {
    const found = await Promise.all(['', '&returned=1', '&wanted=1'].map((more) => call(app, env, auth, 'GET', `/api/library?q=${encodeURIComponent(book)}${more}`)));
    const books = found.flatMap((list) => (list.status < 400 ? list.json : []) as { id: string; title: string }[]);
    const match = books.find((b) => b.id === book) ?? books.find((b) => b.title.toLowerCase() === book.trim().toLowerCase()) ?? (books.length === 1 ? books[0] : undefined);
    return { id: match?.id ?? book, books };
  };
  tool(
    'refresh_library_book_details',
    {
      title: "Look up a library book's details",
      description: "Look a library book up on Open Library now, by its ISBN or else its title and author, and fill in what it's missing (description, year, series, genres, reading level, pages, cover, ISBN) plus Open Library's ratings. Never changes details a person set. Books are looked up on their own after they're added; use this when one still shows little. book is its id or title.",
      inputSchema: { book: z.string().describe('Library book id or title.') },
    },
    async ({ book }) => {
      const { id, books } = await libraryBook(book);
      const res = await call(app, env, auth, 'POST', `/api/library/${encodeURIComponent(id)}/details`);
      if (res.status >= 400) return errorResult(res.json, books.length > 1 ? `"${book}" matches several books: ${books.map((b) => b.title).join(', ')}` : 'book not found in the library');
      const b = res.json as { title: string };
      return okResult(`Looked up "${b.title}" on Open Library.`, { book: b as unknown as Record<string, unknown> });
    },
  );
  const SHELF_WORD = { kids: "kids'", grownups: "grown-ups'", everyone: "everyone's" };
  tool(
    'update_library_book',
    {
      title: 'Update a library book',
      description: "Lend a library book out (lentTo: who has it; dated today), bring it back (lentTo: null), say where it lives (location), or fix its details. For a borrowed book: change its due date (dueOn), return it (returnedOn: today's date; it stays as history), or borrow it again (returnedOn: null with a new dueOn). A wishlist book: got it (wanted: false), or put a book on the wishlist (wanted: true). Put it on the kids', grown-ups' or everyone's shelf (shelf; null for Auto). book is its id or title (case-insensitive). Only given fields change.",
      inputSchema: {
        book: z.string().describe('Library book id or title.'),
        lentTo: z.string().max(80).nullable().optional().describe('Who has it on loan, e.g. "Grandma"; null when it comes back.'),
        lentOn: z.string().optional().describe('YYYY-MM-DD it was lent; default today.'),
        location: z.string().max(80).nullable().optional().describe('Where it lives; null to clear.'),
        borrowedFrom: z.string().max(80).nullable().optional().describe('Borrowed from; null makes it the family\'s own.'),
        dueOn: z.string().nullable().optional().describe('YYYY-MM-DD a borrowed book is due back.'),
        returnedOn: z.string().nullable().optional().describe('YYYY-MM-DD it went back; null to borrow it again.'),
        wanted: z.boolean().optional().describe('On the wishlist; false once you have it.'),
        format: z.enum(['book', 'audiobook']).optional().describe('A book or an audiobook.'),
        shelf: z.enum(['kids', 'grownups', 'everyone']).nullable().optional().describe("Who it's for: kids, grownups or everyone (on both shelves); null lets Kinwall decide (Auto)."),
        title: z.string().optional(), author: z.string().nullable().optional(), pages: z.number().int().nullable().optional(),
        series: z.string().nullable().optional(), seriesNumber: z.string().nullable().optional(),
      },
    },
    async ({ book, ...changes }) => {
      const { id, books } = await libraryBook(book);
      const res = await call(app, env, auth, 'PATCH', `/api/library/${encodeURIComponent(id)}`, changes);
      if (res.status >= 400) return errorResult(res.json, books.length > 1 ? `"${book}" matches several books: ${books.map((b) => b.title).join(', ')}` : 'book not found in the library');
      const b = res.json as { title: string; lentTo: string | null; location: string | null; borrowedFrom: string | null; dueOn: string | null; effectiveShelf: keyof typeof SHELF_WORD };
      const said = changes.returnedOn ? `returned to ${b.borrowedFrom}` : changes.dueOn || changes.returnedOn === null ? `due back ${b.dueOn ?? 'whenever'}` : changes.lentTo ? `lent to ${b.lentTo}` : changes.lentTo === null ? 'back home' : changes.shelf !== undefined ? `on the ${SHELF_WORD[b.effectiveShelf]} shelf${changes.shelf === null ? ' (Auto)' : ''}` : 'updated';
      return okResult(`"${b.title}" ${said}${b.location ? ` (it lives at: ${b.location})` : ''}.`, { book: b as unknown as Record<string, unknown> });
    },
  );

  tool(
    'search_books',
    {
      title: 'Search books',
      description: 'Look up a book by title, author or ISBN (Open Library, through the family\'s server). Results give title, author, year, pages and coverUrl: use them with add_tracker_entry (kind reading: data.author, data.totalPages, data.coverUrl).',
      inputSchema: { q: z.string().min(2).max(200).describe('Title, author or ISBN, e.g. "Charlotte\'s Web" or 9780064400558.') },
    },
    async ({ q }) => {
      const res = await call(app, env, auth, 'GET', `/api/books/search?q=${encodeURIComponent(q)}`);
      if (res.status >= 400) return errorResult(res.json, 'book search failed');
      const books = res.json as { title: string; author?: string; year?: number; pages?: number }[];
      const top = books.slice(0, 5).map((b) => `${b.title}${b.author ? ` by ${b.author}` : ''}${b.year ? ` (${b.year})` : ''}${b.pages ? `, ${b.pages} pages` : ''}`).join('; ');
      return okResult(books.length ? `${plural(books.length, 'book')}: ${top}.` : 'No books found.', { books: books as Record<string, unknown>[] });
    },
  );

  tool('import_recipe_from_url', { title: 'Import recipe from a link', description: 'Full access: read a recipe from a web page (its schema.org Recipe data: name, photo, servings, times, ingredients, steps). The type is detected from category, keywords, then name (Kinwall share data keeps its type); an explicit kind wins. Without save it only previews; save: true also saves it, keyed by the page address so importing the same page again updates that recipe. A page without recipe data fails: then ask for the recipe text and use create_recipe.', inputSchema: RecipeUrlImportSchema.omit({ photo: true }).shape }, async (input) => {
    const result = await call(app, env, auth, 'POST', '/api/recipes/import-url', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to read the recipe page') : okResult(input.save ? 'Recipe imported' : 'Recipe preview (not saved)', result.json as Record<string, unknown>);
  });
  tool('update_recipe', { title: 'Edit recipe', description: 'Full access: edit a recipe; archived=true archives it, false restores it. Supplying ingredients replaces the ingredient list. Supplying tagIds replaces tags; an empty list clears them. steps (structured, instructions follows them) or instructions alone (clears steps). Existing planned meals keep their snapshots.', inputSchema: { id: z.string(), ...RecipeInputSchema.partial().shape, ingredients: jsonList(RecipeInputSchema.shape.ingredients), steps: jsonList(RecipeInputSchema.shape.steps), tagIds: jsonList(RecipeInputSchema.shape.tagIds) } }, async ({ id, ...input }) => {
    const result = await call(app, env, auth, 'PATCH', `/api/recipes/${encodeURIComponent(id)}`, input);
    return result.status >= 400 ? errorResult(result.json, 'failed to edit recipe') : okResult('Recipe updated', { recipe: result.json });
  });
  tool('rate_recipe', { title: 'Rate recipe', description: "Set a family member's 1-5 star rating of a recipe (0 or null clears it). Recipes carry rating: { average, count, byMember }.", inputSchema: { recipeId: z.string(), memberId: z.string().describe('Member name (case-insensitive) or id.'), stars: z.number().int().min(0).max(5).nullable().describe('1-5; 0 or null clears the rating.') } }, async ({ recipeId, memberId, stars }) => {
    let member: string;
    try { member = await resolveMember(app, env, auth, memberId); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const result = await call(app, env, auth, 'PUT', `/api/recipes/${encodeURIComponent(recipeId)}/rating`, { memberId: member, stars });
    return result.status >= 400 ? errorResult(result.json, 'failed to rate recipe') : okResult(stars ? `Rated ${stars} star${stars === 1 ? '' : 's'}` : 'Rating cleared', { recipe: result.json });
  });
  tool('favorite_recipe', { title: 'Favorite recipe', description: "Mark a recipe as a family member's favorite (a heart), or take it off with favorite: false. Recipes carry favoritedBy: member ids.", inputSchema: { recipeId: z.string(), memberId: z.string().describe('Member name (case-insensitive) or id.'), favorite: z.boolean().default(true) } }, async ({ recipeId, memberId, favorite }) => {
    let member: string;
    try { member = await resolveMember(app, env, auth, memberId); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const result = await call(app, env, auth, 'PUT', `/api/recipes/${encodeURIComponent(recipeId)}/favorite`, { memberId: member, favorite });
    return result.status >= 400 ? errorResult(result.json, 'failed to save the favorite') : okResult(favorite ? 'Marked as a favorite' : 'Favorite removed', { recipe: result.json });
  });
  tool('send_recipe', { title: 'Send recipe to family', description: "Send a recipe to people in the family: a note in their bell and a push on their own devices (\"Alex shared a recipe: Tuesday Tacos\"), opening the recipe. No reply thread. memberId says who's sending (required unless this is that person's own device).", inputSchema: { recipeId: z.string(), to: z.array(z.string()).default([]).describe('Member names (case-insensitive) or ids; empty: everyone but the sender. Never pets.'), note: z.string().max(140).optional().describe('A short note, no links.'), memberId: z.string().optional().describe("Who's sending: a member name or id.") } }, async ({ recipeId, to, note, memberId }) => {
    let ids: string[], from: string | undefined;
    try {
      ids = await Promise.all(to.map((m) => resolveMember(app, env, auth, m)));
      from = memberId ? await resolveMember(app, env, auth, memberId) : undefined;
    } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const result = await call(app, env, auth, 'POST', `/api/recipes/${encodeURIComponent(recipeId)}/send`, { to: ids, ...(note && { note }), ...(from && { memberId: from }) });
    return result.status >= 400 ? errorResult(result.json, 'failed to send the recipe') : okResult('Sent', result.json as Record<string, unknown>);
  });
  // The restaurant binder: a restaurant by id or exact name (case-insensitive), archived ones included.
  const findRestaurant = async (ref: string) => {
    const res = await call(app, env, auth, 'GET', '/api/restaurants?archived=true');
    if (res.status >= 400) return null;
    const all = res.json as { id: string; name: string }[];
    return all.find((r) => r.id === ref) ?? all.find((r) => r.name.toLowerCase() === ref.trim().toLowerCase()) ?? null;
  };
  const MENU_DOC = 'The whole menu in order, replacing the one it has: { section, name, description, priceCents, favorite }. Keep an item\'s id (from get_restaurant) to keep it, its star and its past orders. From a photo of a paper menu: read the items off it and send them here.';
  tool('list_restaurants', { title: 'Find restaurants', description: "The family's restaurant binder (Meals → Restaurants), A-Z, each with phone, address, website, online ordering link, notes and menu (favorite: the family's star). search matches name, cuisine or a menu item; archived=true includes archived places.", inputSchema: { search: z.string().optional(), archived: z.boolean().optional() } }, async ({ search, archived }) => {
    const query = new URLSearchParams();
    if (search) query.set('search', search); if (archived) query.set('archived', 'true');
    const result = await call(app, env, auth, 'GET', `/api/restaurants?${query}`);
    return result.status >= 400 ? errorResult(result.json, 'failed to read restaurants') : okResult('Restaurants', { restaurants: result.json });
  });
  tool('get_restaurant', { title: 'Get restaurant', description: 'One restaurant with its menu by section, favorites marked.', inputSchema: { restaurant: z.string().describe('Restaurant id or exact name.') } }, async ({ restaurant }) => {
    const found = await findRestaurant(restaurant);
    if (!found) return errorResult(null, 'restaurant not found');
    const result = await call(app, env, auth, 'GET', `/api/restaurants/${encodeURIComponent(found.id)}`);
    return result.status >= 400 ? errorResult(result.json, 'restaurant not found') : okResult('Restaurant', { restaurant: result.json });
  });
  tool('create_restaurant', { title: 'Add restaurant', description: 'Full access: add a restaurant to the binder, optionally with its menu.', inputSchema: { ...RestaurantInputSchema.shape, menu: jsonList(RestaurantInputSchema.shape.menu).describe(MENU_DOC) } }, async (input) => {
    const result = await call(app, env, auth, 'POST', '/api/restaurants', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to add restaurant') : okResult('Restaurant added', { restaurant: result.json });
  });
  tool('update_restaurant', { title: 'Edit restaurant', description: 'Full access: edit a restaurant; archived=true archives it, false restores it. Sending menu replaces the menu.', inputSchema: { restaurant: z.string().describe('Restaurant id or exact name.'), ...RestaurantInputSchema.partial().shape, menu: jsonList(RestaurantInputSchema.shape.menu).describe(MENU_DOC) } }, async ({ restaurant, ...input }) => {
    const found = await findRestaurant(restaurant);
    if (!found) return errorResult(null, 'restaurant not found');
    const result = await call(app, env, auth, 'PATCH', `/api/restaurants/${encodeURIComponent(found.id)}`, input);
    return result.status >= 400 ? errorResult(result.json, 'failed to edit restaurant') : okResult('Restaurant updated', { restaurant: result.json });
  });
  tool('import_restaurant', { title: 'Add restaurant from a photo or link', description: "Full access: add a restaurant, or add to one already in the binder (matched by name, case and punctuation ignored). Only empty fields are filled, so nothing a parent typed is changed. Menu items (menu, and/or menuText: one item per line with its prices at the end and its description after \" — \", under \"Section: …\" lines) are added into their sections (a section's items stay together), skipping items already there by name in the same section, so a menu can come in page by page (several photos' text joined by \"--- Page 2 ---\" lines works too); existing items and stars are never changed. url: the restaurant's web page (its details are read) or an Apple Maps link (its name is read). From a photo of a paper menu: read the name, cuisine, phone, address and items off it and send them here. Returns a one-line summary.", inputSchema: { ...RestaurantImportSchema.shape, menu: jsonList(RestaurantImportSchema.shape.menu.unwrap()).optional() } }, async (input) => {
    const result = await call(app, env, auth, 'POST', '/api/restaurants/import', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to add restaurant') : okResult((result.json as { summary: string }).summary, result.json as Record<string, unknown>);
  });
  tool('set_meal_order', { title: "Set someone's order", description: "Set a family member's order for a dining-out meal (meal ids from list_meals; menu item ids from get_restaurant on the meal's restaurantId). Items replace their order; no items and no note clears it. Once a parent marks the meal ordered (status prepared), only full access can change it. Meals carry orders: [{ memberId, items, note }].", inputSchema: {
    mealId: z.string(), member: z.string().describe('Member name (case-insensitive) or id.'), items: jsonList(MealOrderInputSchema.shape.items), note: MealOrderInputSchema.shape.note,
  } }, async ({ mealId, member, items, note }) => {
    let memberId: string;
    try { memberId = await resolveMember(app, env, auth, member); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const result = await call(app, env, auth, 'PUT', `/api/meals/${encodeURIComponent(mealId)}/orders/${encodeURIComponent(memberId)}`, { items, ...(note !== undefined && { note }) });
    return result.status >= 400 ? errorResult(result.json, 'failed to set the order') : okResult(items.length || note ? 'Order saved' : 'Order cleared', { meal: result.json });
  });
  tool('ask_for_orders', { title: 'Ask for orders', description: "Full access: ask who's eating a dining-out meal (everyone when nobody is picked) and hasn't ordered yet what they want: a notification in the bell and on their phones that opens the order sheet.", inputSchema: { mealId: z.string() } }, async ({ mealId }) => {
    const result = await call(app, env, auth, 'POST', `/api/meals/${encodeURIComponent(mealId)}/ask-orders`);
    return result.status >= 400 ? errorResult(result.json, 'failed to ask for orders') : okResult('Asked for orders', result.json as Record<string, unknown>);
  });
  tool('list_meals', { title: 'Get meal plan', description: 'Read dated meals in an inclusive range. Start from on the household week start (weekStart from get_household: 0 Sunday, 1 Monday); omit to for that seven-day week.', inputSchema: { from: MealRangeSchema.shape.from, to: MealRangeSchema.shape.to.optional().describe('Inclusive end date; defaults to six days after from.') } }, async ({ from, to }) => {
    const end = to ?? new Date(Date.parse(`${from}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
    const result = await call(app, env, auth, 'GET', `/api/meals?${new URLSearchParams({ from, to: end })}`);
    return result.status >= 400 ? errorResult(result.json, 'failed to read meals') : okResult('Meal plan', { meals: result.json });
  });
  const MEAL_COOKS = z.array(z.string()).max(20).optional().describe('Who is cooking, one or more: names (case-insensitive) or ids; [] for nobody yet. Overrides member and cookIds.');
  tool('create_meal', { title: 'Plan meal', description: 'Full access: plan a recipe, freeform meal, or dining out on a date. Does not create calendar events.', inputSchema: { ...MealInputSchema.shape, member: z.string().nullable().optional().describe('Who is cooking, one person: name (case-insensitive) or id; null leaves unassigned. eaterIds is who is eating. Overrides assigneeMemberId when provided.'), cooks: MEAL_COOKS } }, async ({ member, cooks, ...input }) => {
    try {
      if (member !== undefined) input.assigneeMemberId = member === null ? null : await resolveMember(app, env, auth, member);
      if (cooks) input.cookIds = await Promise.all(cooks.map((who) => resolveMember(app, env, auth, who)));
    } catch (err) {
      return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
    }
    const result = await call(app, env, auth, 'POST', '/api/meals', input);
    return result.status >= 400 ? errorResult(result.json, 'failed to plan meal') : okResult('Meal planned', { meal: result.json });
  });
  tool('update_meal', { title: 'Update meal', description: 'Full access: edit/assign a meal; refreshRecipe explicitly replaces its ingredient snapshot. Assigned devices may update notes/status only. A calendar event Kinwall created for the meal follows its date, slot, time, title, notes and people (eaters and cook), on whichever calendar it is on; a linked event of your own is never changed.', inputSchema: { id: z.string(), ...MealPatchSchema.omit({ reviewPantry: true }).shape, member: z.string().nullable().optional().describe('Who is cooking: assignee name (case-insensitive) or id; null clears assignment. eaterIds is who is eating. Overrides assigneeMemberId when provided.') , cooks: MEAL_COOKS } }, async ({ id, member, cooks, ...input }) => {
    try {
      if (member !== undefined) input.assigneeMemberId = member === null ? null : await resolveMember(app, env, auth, member);
      if (cooks) input.cookIds = await Promise.all(cooks.map((who) => resolveMember(app, env, auth, who)));
    } catch (err) {
      return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
    }
    const result = await call(app, env, auth, 'PATCH', `/api/meals/${encodeURIComponent(id)}`, input);
    return result.status >= 400 ? errorResult(result.json, 'failed to update meal') : okResult('Meal updated', { meal: result.json });
  });
  tool('get_meal_projection', { title: 'Preview meal groceries', description: 'Full access: preview the groceries for a date range before adding them: each ingredient scaled to the servings, which meals need it, what is already on the list, and what was added before or has changed since. Ambiguous amounts need a look. Pick a Groceries list to include what is already on it; with no list this is a general preview.', inputSchema: { ...ProjectionQuerySchema.shape, listName: z.string().optional().describe('Groceries list name, case-insensitive; use this or listId. listId takes precedence.') } }, async ({ from, to, listId, listName }) => {
    try {
      if (!listId && listName) listId = (await resolveList(app, env, auth, listName)).id;
    } catch (err) {
      return errorResult(null, err instanceof Error ? err.message : 'list lookup failed');
    }
    const query = new URLSearchParams({ from, to }); if (listId !== undefined) query.set('listId', listId);
    const result = await call(app, env, auth, 'GET', `/api/meals/projection?${query}`);
    return result.status >= 400 ? errorResult(result.json, 'failed to preview the groceries') : okResult('Grocery preview', result.json as Record<string, unknown>);
  });
  tool('apply_meal_projection', { title: 'Apply meal groceries', description: 'Full access: after the family reviews the grocery preview (get_meal_projection) and chooses a Groceries list (meals add to Groceries lists only), add unclaimed ingredients. Repeated or overlapping applications to the same list do not duplicate groceries. Existing items are never rewritten, including changed amounts already applied. Items with a basicId are made from a basic (a seasoning blend, sauce or dough): ask once per basic whether it is made already, then pass basics: { [basicId]: "made" } to skip it or "ingredients" to add the basic\'s own ingredients instead (as written, once).', inputSchema: {
    ...ProjectionApplySchema.shape,
    listId: ProjectionApplySchema.shape.listId.optional().describe('Target Groceries list id; use this or listName. Takes precedence over listName.'),
    listName: z.string().optional().describe('Target Groceries list name, case-insensitive; use this or listId.'),
    omitKeys: jsonList(ProjectionApplySchema.shape.omitKeys).describe('Exact item keys from get_meal_projection to omit (for example, pantry ingredients).'),
    includeNotes: ProjectionApplySchema.shape.includeNotes.describe('Include meal/date/recipe source notes on added shopping items. Default: false.'),
    includeKitItems: ProjectionApplySchema.shape.includeKitItems.describe('Also add imported meal-kit ingredients that ship in the box (qualifier "in the kit"). Default: false.'),
  } }, async ({ listId, listName, ...input }) => {
    try {
      if (!listId && listName) listId = (await resolveList(app, env, auth, listName)).id;
    } catch (err) {
      return errorResult(null, err instanceof Error ? err.message : 'list lookup failed');
    }
    if (!listId) return errorResult(null, 'listId or listName is required');
    const result = await call(app, env, auth, 'POST', '/api/meals/projection/apply', { ...input, listId });
    return result.status >= 400 ? errorResult(result.json, 'failed to apply groceries') : okResult('Groceries added to the list.', result.json as Record<string, unknown>);
  });

  tool(
    'get_household',
    {
      title: 'Get household',
      description:
        'Household settings (family name, timezone, week start, language), members, and a summary of calendars. Members marked helper ' +
        '(a nanny, a sitter) aren\'t part of the family: "everyone" and "the whole family" never include them, so name them to include them. ' +
        'A helper\'s looksAfter lists the kids they look after. Always check the ' +
        'returned timezone before interpreting or producing dates/times for this household.',
      inputSchema: {},
    },
    async () => {
      const [settingsRes, membersRes, calendarsRes] = await Promise.all([
        call(app, env, auth, 'GET', '/api/settings'),
        call(app, env, auth, 'GET', '/api/members'),
        call(app, env, auth, 'GET', '/api/calendars'),
      ]);
      for (const [res, what] of [[settingsRes, 'settings'], [membersRes, 'members'], [calendarsRes, 'calendars']] as const) {
        if (res.status >= 400) return errorResult(res.json, `failed to load ${what}`);
      }
      const settings = settingsRes.json as { familyName: string; timezone: string | null };
      return okResult(
        `${settings.familyName}, timezone ${settings.timezone ?? '(not set - server default applies)'}, ` +
          `${plural((membersRes.json as unknown[]).length, 'member')}, ${plural((calendarsRes.json as unknown[]).length, 'calendar')}.`,
        { settings: settingsRes.json, members: membersRes.json, calendars: calendarsRes.json },
      );
    },
  );

  tool(
    'list_events',
    {
      title: 'List events',
      description: 'List calendar events (merged across all calendars) overlapping a date range. Defaults to today through +7 days.',
      inputSchema: {
        from: z.string().optional().describe('ISO date/datetime, inclusive; a date is the start of that day in the household timezone. Default: today.'),
        to: z.string().optional().describe('ISO date/datetime, exclusive; a date is the start of that day in the household timezone. Default: 7 days after `from`.'),
        member: z.string().optional().describe('Member name (case-insensitive) or id to filter by.'),
        calendarId: z.string().optional(),
      },
    },
    async ({ from, to, member, calendarId }) => {
      const fromDate = from ?? await todayInHousehold(env);
      const toDate = to ?? new Date(Date.parse(`${fromDate}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
      let memberId: string | undefined;
      try {
        if (member) memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      // Dates are household days: read the range covering both those days' instants and their UTC
      // dates (how all-day events are kept), then keep timed events overlapping the household's
      // days and all-day events on those dates.
      const tz = await householdTz(env);
      const lo = eventBound(fromDate, tz), hi = eventBound(toDate, tz);
      const span = (b: { at: number; date: string | null }, pick: typeof Math.min) =>
        Number.isNaN(b.at) || !b.date ? null : new Date(pick(b.at, Date.parse(`${b.date}T00:00:00Z`))).toISOString();
      const query = new URLSearchParams({ from: span(lo, Math.min) ?? fromDate, to: span(hi, Math.max) ?? toDate });
      if (memberId) query.set('memberId', memberId);
      if (calendarId) query.set('calendarId', calendarId);
      const res = await call(app, env, auth, 'GET', `/api/events?${query}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list events');
      const events = (res.json as { start: string; end: string; allDay: boolean }[]).filter((ev) => {
        if (!lo.date && !hi.date) return true;
        if (ev.allDay) return (!hi.date || ev.start < hi.date) && (!lo.date || ev.end > lo.date);
        return Date.parse(ev.end) > lo.at && Date.parse(ev.start) < hi.at;
      });
      return okResult(`${plural(events.length, 'event')} from ${fromDate} to ${toDate}.`, { events });
    },
  );

  tool('get_event_follow', {
    title: 'Get event follow', description: 'Read the caller’s own event countdown choice. Requires a personally owned device key; connected apps and shared screens cannot access personal follows.',
    inputSchema: {id:z.string(),occurrenceStart:z.string().optional()},
  }, async ({id,occurrenceStart}) => {
    const q=new URLSearchParams(occurrenceStart?{occurrenceStart}:{});
    const res=await call(app,env,auth,'GET',`/api/events/${encodeURIComponent(id)}/follow?${q}`);
    return res.status>=400?errorResult(res.json,'failed to read event follow'):okResult('Event follow choice.',{follow:res.json});
  });
  tool('set_event_follow', {
    title:'Set event follow',description:'Follow or stop following a timed event on the caller’s own phones. Requires a personally owned device key; connected apps cannot opt people into Lock Screen notifications.',
    inputSchema:{id:z.string(),...EventFollowChoiceSchema.shape},
  },async ({id,...choice})=>{
    const res=await call(app,env,auth,'PUT',`/api/events/${encodeURIComponent(id)}/follow`,choice);
    return res.status>=400?errorResult(res.json,'failed to save event follow'):okResult('Event follow choice saved.',{follow:res.json});
  });

  tool(
    'get_event',
    {
      title: 'Get event',
      description: 'Get a single event by id (the series row itself for a recurring local event).',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      const res = await call(app, env, auth, 'GET', `/api/events/${encodeURIComponent(id)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to get event');
      const event = res.json as { title: string };
      return okResult(`"${event.title}".`, { event: res.json as Record<string, unknown> });
    },
  );

  tool(
    'get_event_items',
    {
      title: 'Get event tasks',
      description: 'List items (tasks) linked to a calendar event, across all lists, open first. Each carries listId and listName.',
      inputSchema: { id: z.string().describe('Event id (from list_events).') },
    },
    async ({ id }) => {
      const res = await call(app, env, auth, 'GET', `/api/events/${encodeURIComponent(id)}/items`);
      if (res.status >= 400) return errorResult(res.json, 'failed to get event items');
      const items = res.json as { done: boolean }[];
      return okResult(`${items.filter((i) => !i.done).length} open of ${plural(items.length, 'linked item')}.`, { items });
    },
  );

  tool(
    'create_event',
    {
      title: 'Create event',
      description: 'Create a calendar event. Writes through to the provider for remote (Google/Microsoft/CalDAV) calendars.',
      inputSchema: {
        calendarId: z.string().optional().describe("Target calendar id (see get_household for writable calendars). Leave it out for the family's default calendar (default: true)."),
        title: z.string(),
        start: z.string().describe('ISO datetime (UTC), or YYYY-MM-DD for an all-day event.'),
        end: z.string().describe('ISO datetime (UTC), exclusive, or YYYY-MM-DD for an all-day event.'),
        allDay: z.boolean().default(false),
        location: z.string().optional(),
        description: z.string().optional().describe('Notes: plain text, line breaks kept. "" clears them. Written to Google/Outlook/CalDAV for synced events.'),
        members: jsonList(z.array(z.string())).optional().describe('Member names or ids to attach to this event.'),
        rrule: z.string().nullable().optional().describe('Recurrence rule, e.g. FREQ=WEEKLY;BYDAY=TU. Local calendars only.'),
        reminders: jsonList(z.array(z.number().int().min(0)).nullable()).optional().describe('Reminder minutes before start, e.g. [30] or [10, 1440]. [] = no reminders, null = default. Written to Google/Outlook for synced events.'),
        travelMinutes: z.number().int().min(0).max(600).nullable().optional().describe('Travel time in minutes: the event gets a leave-by time (start minus this). Kinwall-only, never sent to Google/Outlook. null clears it.'),
        remindBeforeLeave: z.boolean().optional().describe('When true (and travelMinutes is set), reminders count back from the leave-by time instead of the start.'),
        busy: z.boolean().optional().describe("Show as: true = busy (default), false = free, e.g. a delivery window. A free event isn't shown as Now/Next and gets no leave-by or transition warnings. Written to Google/Outlook/CalDAV for synced events."),
      },
    },
    async ({ members, ...input }) => {
      let memberIds: string[] = [];
      try {
        memberIds = await resolveMemberIds(app, env, auth, members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/events', { ...input, memberIds });
      if (res.status >= 400) return errorResult(res.json, 'failed to create event');
      const event = res.json as { title: string; start: string };
      return okResult(`Created "${event.title}" starting ${event.start}.`, { event: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_event',
    {
      title: 'Update event',
      description: 'Update an event (whole series for recurring local events). Only provided fields change.',
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        start: z.string().optional(),
        end: z.string().optional(),
        allDay: z.boolean().optional(),
        location: z.string().optional(),
        description: z.string().optional().describe('Notes: plain text, line breaks kept. "" clears them. Written to Google/Outlook/CalDAV for synced events.'),
        members: jsonList(z.array(z.string())).optional().describe('Member names or ids; replaces the current list.'),
        rrule: z.string().nullable().optional(),
        reminders: jsonList(z.array(z.number().int().min(0)).nullable()).optional().describe('Reminder minutes before start, e.g. [30] or [10, 1440]. [] = no reminders, null = default. Written to Google/Outlook for synced events.'),
        travelMinutes: z.number().int().min(0).max(600).nullable().optional().describe('Travel time in minutes: the event gets a leave-by time (start minus this). Kinwall-only, never sent to Google/Outlook. null clears it.'),
        remindBeforeLeave: z.boolean().optional().describe('When true (and travelMinutes is set), reminders count back from the leave-by time instead of the start.'),
        busy: z.boolean().optional().describe("Show as: true = busy (default), false = free, e.g. a delivery window. A free event isn't shown as Now/Next and gets no leave-by or transition warnings. Written to Google/Outlook/CalDAV for synced events."),
        scope: z
          .enum(['occurrence', 'series'])
          .optional()
          .describe('For a member-only update on a recurring synced event: tag just this occurrence, or every occurrence in the series. Default: occurrence.'),
      },
    },
    async ({ id, members, ...input }) => {
      let memberIds: string[] | undefined;
      try {
        if (members) memberIds = await resolveMemberIds(app, env, auth, members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'PATCH', `/api/events/${encodeURIComponent(id)}`, { ...input, memberIds });
      if (res.status >= 400) return errorResult(res.json, 'failed to update event');
      const event = res.json as { title: string };
      return okResult(`Updated "${event.title}".`, { event: res.json as Record<string, unknown> });
    },
  );

  tool(
    'delete_event',
    {
      title: 'Delete event',
      description: 'Delete an event (whole series for recurring local events).',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      const res = await call(app, env, auth, 'DELETE', `/api/events/${encodeURIComponent(id)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to delete event');
      return okResult('Event deleted.', { ok: true });
    },
  );

  tool('get_chore_counts', { title: 'Count chores by date', description: 'Counts of scheduled chores by date and assignee for up to 31 inclusive dates. remaining includes ticks waiting for parent approval; pending counts those ticks. Dates with no chores are omitted. Full flexible goals add no extra daily work, but actual ticks keep their own dates. Child devices see their own and Anyone counts. Chores off returns an empty list.', inputSchema: { from: z.string().describe('First date, YYYY-MM-DD.'), to: z.string().describe('Last date, YYYY-MM-DD (inclusive, at most 31 dates).') } }, async ({ from, to }) => {
    const res = await call(app, env, auth, 'GET', '/api/chores/counts?' + new URLSearchParams({ from, to }));
    return res.status >= 400 ? errorResult(res.json, 'Could not count chores') : okResult('Chore counts.', { counts: res.json });
  });

  tool(
    'list_chores',
    {
      title: 'List chores for a day',
      description: 'List chores due on a date (household timezone), with each chore\'s completion state. A chore with optional: true is only required on school days and has no school that day: it can still be done for its points but is not counted. Defaults to today.',
      inputSchema: { date: z.string().optional().describe('YYYY-MM-DD, household timezone. Default: today.') },
    },
    async ({ date }) => {
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'GET', `/api/chores/day?date=${encodeURIComponent(day)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list chores');
      const chores = res.json as { completed: boolean; optional?: boolean }[];
      // Optional today (only required on school days): listed, but not in the count.
      const required = chores.filter((c) => !c.optional), extra = chores.length - required.length;
      const done = required.filter((c) => c.completed).length;
      return okResult(`${day}: ${done}/${plural(required.length, 'chore')} complete${extra ? `, ${extra} optional` : ''}.`, { date: day, chores });
    },
  );

  tool(
    'create_chore',
    {
      title: 'Create chore',
      description: 'Create a recurring or one-off chore, optionally with a start time and a timer. With subject it is schoolwork (a lesson, homework, a test or a project, e.g. "Maya has a spelling test Friday"): ticking it off logs schoolMinutes of School time under that subject; points default to 0.',
      inputSchema: {
        petIds: z.array(z.string()).optional().describe('Pet member IDs this task cares for, separate from human assignees. A shared task is completed once for all its pets.'),
        title: z.string(),
        emoji: z.string().optional(),
        member: z.string().optional().describe('Assign to a member by name or id; omit for "anyone".'),
        members: z.array(z.string()).optional().describe('Assign to several members by name or id instead: each gets their own linked copy to tick off.'),
        oneOf: z.boolean().optional().describe('With members: one shared chore that any one of them does (the first tick finishes it) instead of a copy each.'),
        points: z.number().optional(),
        category: z.string().nullable().optional().describe('Shared chore category, such as Kitchen or Garden; null clears it.'),
        ongoing: z.boolean().optional().describe('Optional Anyone responsibility, available repeatedly. Cannot have an assignee, repeat schedule, goal or activity.'),
        sort: z.number().optional().describe('Manual order, ascending before start time. Each linked copy keeps its own order.'),
        repeatGoal: ChoreGoalSchema.nullable().optional().describe('Flexible target: times on distinct days every N days/weeks/months; dueDate required. Omit rrule or use FREQ=DAILY with optional UNTIL. null removes the goal.'),
        rrule: z.string().optional().describe('Recurrence, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,WE,FR. Omit for a one-off chore.'),
        dueDate: z.string().optional().describe('YYYY-MM-DD. Required if rrule is omitted (one-off); anchors the recurrence otherwise.'),
        dueTime: z.string().optional().describe('Start time, HH:MM 24-hour household time, e.g. 16:00 for "practice at 4 PM". It shows on the chore and as its own row on the Board\'s Today card.'),
        timerMinutes: z.number().int().min(1).max(240).optional().describe('Timer length in minutes, e.g. 20 for "Practice piano - 20 min": the chore gets a Start button that runs a timer, which offers to mark it done when it rings.'),
        list: z.string().optional().describe('Checklist: a list (name or id) that must be fully ticked before the chore can be completed. A reusable list resets on completion.'),
        activity: z.string().optional().describe('Activity: an installed activity plugin (name or id). Playing it in Kinwall for `minutes` in a day completes the chore, e.g. "5 min of Sight words".'),
        minutes: z.number().int().min(1).max(60).optional().describe('Minutes of play the activity needs, 1-60. Default 5.'),
        needsApproval: z.boolean().nullable().optional().describe("Ticks from wall screens and kids' devices wait for a parent's OK: true/false overrides the person's default, null follows it."),
        approveTimedPlay: z.boolean().optional().describe("Activity chores: also wait for a parent's OK when timed play completes it (default: auto-approve)."),
        subject: z.string().optional().describe('Schoolwork: a School subject by name (Math, Reading…) or id. Needs School turned on to see it there.'),
        schoolKind: z.enum(['lesson', 'homework', 'test', 'project']).optional().describe('Schoolwork: what kind. Default lesson.'),
        schoolMinutes: z.number().int().min(1).max(1440).optional().describe('Schoolwork: minutes of School time logged when it is ticked off. Default the timer, else 30.'),
        schoolDaysOnly: z.boolean().optional().describe("Only required on school days: on a kid's weekends, days off and summer (School on) the chore still shows, marked optional, earning its points if done but never late, nagged or counted. Not for schoolwork, ongoing chores or repeat goals; an Anyone chore stays required."),
      },
    },
    async ({ member, members, list, activity, minutes, subject, ...input }) => {
      let memberId: string | undefined;
      let memberIds: string[] | undefined;
      let listId: string | undefined;
      let pluginId: string | undefined;
      let schoolSubjectId: string | undefined;
      try {
        if (member) memberId = await resolveMember(app, env, auth, member);
        if (members) memberIds = await Promise.all(members.map((m) => resolveMember(app, env, auth, m)));
        if (list) listId = (await resolveList(app, env, auth, list)).id;
        if (activity) pluginId = await resolvePlugin(app, env, auth, activity);
        if (subject) schoolSubjectId = (await resolveExact(app, env, auth, '/api/school/subjects?archived=all', subject, 'subject')).id;
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/chores', { ...input, memberId, memberIds, listId, pluginId, pluginMinutes: minutes, schoolSubjectId });
      if (res.status >= 400) return errorResult(res.json, 'failed to create chore');
      const chore = res.json as { title: string };
      return okResult(`Created chore "${chore.title}".`, { chore: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_chore',
    {
      title: 'Update chore',
      description:
        "Change a chore: title, emoji, assignee, points, recurrence, due date, start time, timer, checklist, linked activity, whether it needs a parent's OK, or active state. Only provided fields change; pass member: null to unassign (anyone). " +
        'A chore with a groupId is one linked copy per person: changes apply to every copy, and members sets who has one. ' +
        'rrule uses standard RRULE syntax, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,WE,FR, optionally ending with ;UNTIL=YYYYMMDD to stop the recurrence on a date; pass rrule: null to make it one-off (requires dueDate).',
      inputSchema: {
        petIds: z.array(z.string()).optional().describe('Pet member IDs this task cares for, separate from human assignees. A shared task is completed once for all its pets.'),
        choreId: z.string(),
        title: z.string().optional(),
        emoji: z.string().optional(),
        member: z.string().nullable().optional().describe('Assign to a member by name or id; null for "anyone".'),
        members: z.array(z.string()).optional().describe('Assign to exactly these members by name or id, each with their own linked copy (copies are added or removed); [] for "anyone".'),
        oneOf: z.boolean().optional().describe('With members: one shared chore any one of them does instead of a copy each.'),
        points: z.number().optional(),
        category: z.string().nullable().optional().describe('Shared chore category, such as Kitchen or Garden; null clears it.'),
        ongoing: z.boolean().optional().describe('Optional Anyone responsibility, available repeatedly. Cannot have an assignee, repeat schedule, goal or activity.'),
        sort: z.number().optional().describe('Manual order, ascending before start time. Each linked copy keeps its own order.'),
        repeatGoal: ChoreGoalSchema.nullable().optional().describe('Flexible target: times on distinct days every N days/weeks/months; dueDate required. Omit rrule or use FREQ=DAILY with optional UNTIL. null removes the goal.'),
        rrule: z.string().nullable().optional().describe('Recurrence, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,WE,FR, optionally with ;UNTIL=YYYYMMDD. null to clear (one-off).'),
        dueDate: z.string().nullable().optional().describe('YYYY-MM-DD.'),
        dueTime: z.string().nullable().optional().describe('Start time, HH:MM 24-hour household time; null to clear.'),
        timerMinutes: z.number().int().min(1).max(240).nullable().optional().describe('Timer length in minutes; null to remove the timer.'),
        active: z.boolean().optional(),
        list: z.string().nullable().optional().describe('Checklist list (name or id); null to unlink.'),
        activity: z.string().nullable().optional().describe('Activity plugin (name or id) whose play completes the chore; null to unlink.'),
        minutes: z.number().int().min(1).max(60).optional().describe('Minutes of play the activity needs, 1-60.'),
        needsApproval: z.boolean().nullable().optional().describe("Ticks from wall screens and kids' devices wait for a parent's OK: true/false overrides the person's default, null follows it."),
        approveTimedPlay: z.boolean().optional().describe("Activity chores: also wait for a parent's OK when timed play completes it (default: auto-approve)."),
        schoolDaysOnly: z.boolean().optional().describe("Only required on school days: on a kid's weekends, days off and summer (School on) the chore still shows, marked optional, earning its points if done but never late, nagged or counted. Not for schoolwork, ongoing chores or repeat goals; an Anyone chore stays required."),
      },
    },
    async ({ choreId, member, members, list, activity, minutes, ...input }) => {
      let memberId: string | null | undefined;
      let memberIds: string[] | undefined;
      let listId: string | null | undefined;
      let pluginId: string | null | undefined;
      try {
        if (member !== undefined) memberId = member === null ? null : await resolveMember(app, env, auth, member);
        if (members) memberIds = await Promise.all(members.map((m) => resolveMember(app, env, auth, m)));
        if (list !== undefined) listId = list === null ? null : (await resolveList(app, env, auth, list)).id;
        if (activity !== undefined) pluginId = activity === null ? null : await resolvePlugin(app, env, auth, activity);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const body = { ...input, ...(memberId !== undefined ? { memberId } : {}), ...(memberIds ? { memberIds } : {}), ...(listId !== undefined ? { listId } : {}), ...(pluginId !== undefined ? { pluginId } : {}), ...(minutes !== undefined ? { pluginMinutes: minutes } : {}) };
      const res = await call(app, env, auth, 'PATCH', `/api/chores/${encodeURIComponent(choreId)}`, body);
      if (res.status >= 400) return errorResult(res.json, 'failed to update chore');
      const chore = res.json as { title: string };
      return okResult(`Updated chore "${chore.title}".`, { chore: res.json as Record<string, unknown> });
    },
  );

  tool(
    'complete_chore',
    {
      title: 'Complete chore',
      description: 'Mark a chore complete for a date. Defaults to today. An ongoing responsibility stays available and returns a separate completionId for approval or undo. Reuse operationId when retrying the same tick.',
      inputSchema: {
        operationId: z.string().min(1).max(100).optional().describe('Stable token for retrying one ongoing tick without awarding twice.'),
        choreId: z.string(),
        date: z.string().optional().describe('YYYY-MM-DD. Default: today.'),
        member: z.string().optional().describe('Who completed it, by name or id; defaults to the chore\'s assigned member.'),
      },
    },
    async ({ choreId, date, member, operationId }) => {
      let memberId: string | undefined;
      try {
        if (member) memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'POST', `/api/chores/${encodeURIComponent(choreId)}/complete`, { date: day, memberId, operationId });
      if (res.status >= 400) return errorResult(res.json, 'failed to complete chore');
      const completionId = (res.json as { completionId?: string }).completionId;
      if ((res.json as { pending?: boolean }).pending) return okResult(`Ticked for ${day}; it's waiting for a parent's OK.`, { ok: true, ...(completionId ? { completionId } : {}) });
      return okResult(`Marked chore complete for ${day}.`, { ok: true, ...(completionId ? { completionId } : {}) });
    },
  );

  tool(
    'set_chore_dismissed',
    {
      title: 'Dismiss a late chore as not done',
      description: 'Parent only. Remove one missed chore date from the late list without completing it, awarding points, or changing future repeats. Set dismissed to false to undo. The date must be a late occurrence from the last seven days when dismissing.',
      inputSchema: { choreId: z.string(), date: z.string().describe('The missed date, YYYY-MM-DD.'), dismissed: z.boolean().default(true) },
    },
    async ({ choreId, date, dismissed }) => {
      const res = await call(app, env, auth, 'PUT', `/api/chores/${encodeURIComponent(choreId)}/dismissal`, { date, dismissed });
      if (res.status >= 400) return errorResult(res.json, 'failed to change chore dismissal');
      return okResult(dismissed ? `Dismissed the chore for ${date} as not done. No points awarded.` : `Restored the late chore for ${date}.`, { ok: true });
    },
  );

  tool(
    'uncomplete_chore',
    {
      title: 'Uncomplete chore',
      description: 'Undo a chore completion for a date. Defaults to today.',
      inputSchema: { choreId: z.string(), date: z.string().optional().describe('YYYY-MM-DD. Default: today.') },
    },
    async ({ choreId, date }) => {
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'DELETE', `/api/chores/${encodeURIComponent(choreId)}/complete?date=${encodeURIComponent(day)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to uncomplete chore');
      return okResult(`Undid completion for ${day}.`, { ok: true });
    },
  );

  tool(
    'list_chore_library',
    {
      title: 'List the chore library',
      description:
        'Full access: the chore library - saved chores that are not on a schedule (clean out the car, wash the windows) for a parent to hand out. Each has its points, checklist, suggested person, an optional "about every N day/week/month" (a soft interval, not a schedule), when a chore made from it was last done and by whom, and any still to do (open). Hand one out with assign_chore_from_library.',
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/chore-library');
      if (res.status >= 400) return errorResult(res.json, 'failed to read the chore library');
      const library = res.json as { title: string }[];
      return okResult(`${plural(library.length, 'chore')} in the library.`, { library });
    },
  );

  tool(
    'assign_chore_from_library',
    {
      title: 'Assign a chore from the library',
      description:
        "Full access: hand out a library chore (from list_chore_library). Makes a normal chore - title, emoji, points, checklist and parent-approval rule carried over - due on date, for member (or the item's suggested person), or for several members (each gets their own linked copy). rrule makes it repeat from that date instead of a one-off.",
      inputSchema: {
        libraryId: z.string(),
        member: z.string().nullable().optional().describe('Who does it, by name or id; null for "anyone". Omit for the suggested person.'),
        members: z.array(z.string()).optional().describe('Several people instead, by name or id: each gets their own linked copy to tick off.'),
        oneOf: z.boolean().optional().describe('With members: one chore any one of them does instead of a copy each.'),
        date: z.string().optional().describe('YYYY-MM-DD, household timezone. Default: today.'),
        dueTime: z.string().optional(),
        rrule: z.string().optional().describe('Make it repeat, e.g. FREQ=WEEKLY;INTERVAL=4 or FREQ=MONTHLY. Omit for a one-off.'),
      },
    },
    async ({ libraryId, member, members, date, ...input }) => {
      let memberId: string | null | undefined;
      let memberIds: string[] | undefined;
      try {
        if (member !== undefined) memberId = member === null ? null : await resolveMember(app, env, auth, member);
        if (members) memberIds = await Promise.all(members.map((m) => resolveMember(app, env, auth, m)));
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'POST', `/api/chore-library/${encodeURIComponent(libraryId)}/assign`, { ...input, date: day, ...(memberId !== undefined ? { memberId } : {}), ...(memberIds ? { memberIds } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to assign the chore');
      const chore = res.json as { title: string };
      return okResult(`Assigned "${chore.title}" for ${day}.`, { chore: res.json as Record<string, unknown> });
    },
  );

  tool(
    'list_pending_approvals',
    {
      title: 'List chores to approve',
      description: "Chores ticked on a wall screen or kid's device that are waiting for a parent's OK (no points until approved), oldest first. Full access only.",
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/chores/pending');
      if (res.status >= 400) return errorResult(res.json, 'failed to list approvals');
      const approvals = res.json as { title: string; date: string }[];
      return okResult(approvals.length ? `${approvals.length} to approve: ${approvals.map((a) => `${a.title} (${a.date})`).join(', ')}.` : 'Nothing waiting for approval.', { approvals: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'approve_chore',
    {
      title: 'Approve chore',
      description: "Approve a chore waiting for a parent's OK: awards its points (late credit judged by when it was ticked). Defaults to today. Full access only.",
      inputSchema: { choreId: z.string(), date: z.string().optional().describe('YYYY-MM-DD. Default: today.') },
    },
    async ({ choreId, date }) => {
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'POST', `/api/chores/${encodeURIComponent(choreId)}/approve`, { date: day });
      if (res.status >= 400) return errorResult(res.json, 'failed to approve chore');
      const { points } = res.json as { points: number };
      return okResult(`Approved (${points} point${points === 1 ? '' : 's'}).`, { ok: true, points });
    },
  );

  tool(
    'reject_chore',
    {
      title: 'Not yet (reject chore)',
      description: "Say \"Not yet\" to a chore waiting for a parent's OK: removes the tick and shows the optional note on the kid's chore until they tick it again; their devices get a notification. Defaults to today. Full access only.",
      inputSchema: { choreId: z.string(), date: z.string().optional().describe('YYYY-MM-DD. Default: today.'), note: z.string().max(200).optional().describe('e.g. "Please make the bed properly".') },
    },
    async ({ choreId, date, note }) => {
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'POST', `/api/chores/${encodeURIComponent(choreId)}/reject`, { date: day, note });
      if (res.status >= 400) return errorResult(res.json, 'failed to reject chore');
      return okResult('Sent back with "Not yet".', { ok: true });
    },
  );

  // ---- Chores kids suggested (routes/chore-suggestions.ts).
  const suggestionLine = (s: { title: string; emoji: string | null; points: number; memberId: string; rrule: string | null; dueTime: string | null; timerMinutes: number | null; done: boolean; id: string }) =>
    [`${s.emoji ? `${s.emoji} ` : ''}${s.title}`, `asks ${s.points} pts`, s.rrule && `repeats ${s.rrule}`, s.dueTime && `at ${s.dueTime}`, s.timerMinutes && `${s.timerMinutes} min timer`, s.done && 'already done', `id ${s.id}`].filter(Boolean).join(', ');

  tool(
    'list_chore_suggestions',
    {
      title: 'List chores kids suggested',
      description: "Chores kids suggested that are waiting for a parent's answer, oldest first: name, the points they think it's worth, repeat, start time, timer, and whether they already did it. Optionally one person (name or id). Full access only.",
      inputSchema: { member: z.string().optional().describe('Name or id.') },
    },
    async ({ member }) => {
      const memberId = member ? await resolveMember(app, env, auth, member) : undefined;
      const res = await call(app, env, auth, 'GET', `/api/chore-suggestions${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list suggestions');
      const waiting = (res.json as (Parameters<typeof suggestionLine>[0] & { status: string })[]).filter((s) => s.status === 'pending');
      return okResult(waiting.length ? `${waiting.length} waiting: ${waiting.map(suggestionLine).join('; ')}.` : 'No chore suggestions waiting.', { suggestions: waiting as unknown as Record<string, unknown>[] });
    },
  );

  tool(
    'approve_chore_suggestion',
    {
      title: 'Approve a suggested chore',
      description: "Say yes to a chore a kid suggested: makes it a normal chore for them, with the points they asked for or different ones, and optionally a changed repeat, start time or timer. \"Already did it\" ones are recorded as done and earn the points now. A note (praise, or why the points changed) goes to the kid. Full access only.",
      inputSchema: {
        id: z.string().describe('From list_chore_suggestions.'),
        points: z.number().int().min(0).max(1000).optional().describe("Default: what the kid asked for."),
        note: z.string().max(200).optional().describe('e.g. "Love the initiative!"'),
        rrule: z.string().nullable().optional().describe('Change the repeat (e.g. FREQ=WEEKLY;BYDAY=MO,WE,FR); null for once.'),
        dueTime: z.string().nullable().optional().describe('Start time HH:MM; null for none.'),
        timerMinutes: z.number().int().min(1).max(240).nullable().optional().describe('Timer minutes; null for none.'),
      },
    },
    async ({ id, ...body }) => {
      const res = await call(app, env, auth, 'POST', `/api/chore-suggestions/${encodeURIComponent(id)}/approve`, body);
      if (res.status >= 400) return errorResult(res.json, 'failed to approve the suggestion');
      const s = res.json as { title: string; pointsGiven: number };
      return okResult(`Approved "${s.title}" for ${s.pointsGiven} point${s.pointsGiven === 1 ? '' : 's'}.`, { suggestion: res.json as Record<string, unknown> });
    },
  );

  tool(
    'reject_chore_suggestion',
    {
      title: 'Not this time (suggested chore)',
      description: "Say \"Not this time\" to a chore a kid suggested, with an optional note they see on their own device. Full access only.",
      inputSchema: { id: z.string().describe('From list_chore_suggestions.'), note: z.string().max(200).optional().describe('e.g. "Great idea, let\'s talk about it at dinner".') },
    },
    async ({ id, note }) => {
      const res = await call(app, env, auth, 'POST', `/api/chore-suggestions/${encodeURIComponent(id)}/decline`, { note });
      if (res.status >= 400) return errorResult(res.json, 'failed to answer the suggestion');
      return okResult(`Not this time: "${(res.json as { title: string }).title}".`, { suggestion: res.json as Record<string, unknown> });
    },
  );

  tool('list_reward_milestones', {
    title: 'List reward milestones', description: 'Read one-time reward milestones, points or approved-chore progress, earned awards and handoff status. member accepts a name or id. Own devices only see their member. Refused when Rewards is off.',
    inputSchema: { member: z.string().optional(), archived: z.boolean().optional() },
  }, async ({ member, archived }) => {
    let memberId: string | undefined;
    try { memberId = member ? await resolveMember(app, env, auth, member) : undefined; }
    catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const query = new URLSearchParams({ ...(memberId ? { memberId } : {}), ...(archived ? { archived: 'true' } : {}) });
    const res = await call(app, env, auth, 'GET', `/api/reward-milestones?${query}`);
    return res.status >= 400 ? errorResult(res.json, 'failed to list milestones') : okResult('Reward milestones', { milestones: res.json });
  });
  tool('create_reward_milestone', {
    title: 'Create reward milestone', description: 'Full access: enroll explicitly chosen members in a one-time reward milestone. Starts at zero now, earlier work excluded; points are never spent. Target and membership are immutable.',
    inputSchema: MilestoneInputSchema.shape,
  }, async input => {
    let memberIds: string[];
    try { memberIds = await resolveMemberIds(app, env, auth, input.memberIds); }
    catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const res = await call(app, env, auth, 'POST', '/api/reward-milestones', { ...input, memberIds });
    return res.status >= 400 ? errorResult(res.json, 'failed to create milestone') : okResult('Milestone created', { milestone: res.json });
  });
  tool('update_reward_milestone', {
    title: 'Archive or restore reward milestone', description: 'Full access: archive with active=false, restore with active=true. Keeps awards and handoff history.',
    inputSchema: { milestoneId: z.string(), active: z.boolean() },
  }, async ({ milestoneId, active }) => {
    const res = await call(app, env, auth, 'PATCH', `/api/reward-milestones/${encodeURIComponent(milestoneId)}`, { active });
    return res.status >= 400 ? errorResult(res.json, 'failed to update milestone') : okResult('Milestone updated', { ok: true });
  });
  tool('mark_milestone_given', {
    title: 'Mark milestone reward given', description: 'Full access: mark an already earned milestone reward given to one member. Does not spend points. milestoneId comes from list_reward_milestones.',
    inputSchema: { milestoneId: z.string(), member: z.string() },
  }, async ({ milestoneId, member }) => {
    let memberId: string;
    try { memberId = await resolveMember(app, env, auth, member); }
    catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const res = await call(app, env, auth, 'POST', `/api/reward-milestones/${encodeURIComponent(milestoneId)}/given`, { memberId });
    return res.status >= 400 ? errorResult(res.json, 'failed to give milestone reward') : okResult('Milestone reward given', { ok: true });
  });

  // ---- Rewards: thin wrappers over routes/rewards.ts. Members by name or id, like chores.
  const rewardsFor = async (member: string | undefined) => {
    const memberIds = member ? [await resolveMember(app, env, auth, member)] : [];
    return memberIds;
  };
  const who = async (ids: string[] | undefined) => (ids ? resolveMemberIds(app, env, auth, ids) : undefined);
  type Shares = { memberId: string; points: number }[] | null | undefined;
  const memberNames = async () => new Map(((await call(app, env, auth, 'GET', '/api/members')).json as { id: string; name: string }[]).map((m) => [m.id, m.name]));
  const splitText = (shares: Shares, names: Map<string, string>) => (shares ? `split ${shares.map((x) => `${names.get(x.memberId) ?? 'someone'} ${x.points}`).join(', ')}` : '');
  const redemptionLine = (r: { title: string; emoji: string | null; cost: number; status: string; shares?: Shares }, names: Map<string, string>) =>
    `${r.emoji ? `${r.emoji} ` : ''}${r.title} (${[`${r.cost} pts`, splitText(r.shares, names), r.status].filter(Boolean).join(', ')})`;

  tool(
    'list_rewards',
    {
      title: 'List rewards',
      description: 'Rewards members can spend chore points on. With member, only the ones for them; archived=true includes archived ones.',
      inputSchema: { member: z.string().optional().describe('Member name or id.'), archived: z.boolean().optional() },
    },
    async ({ member, archived }) => {
      let memberIds: string[];
      try {
        memberIds = await rewardsFor(member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const q = new URLSearchParams();
      if (memberIds[0]) q.set('memberId', memberIds[0]);
      if (archived) q.set('archived', 'true');
      const res = await call(app, env, auth, 'GET', `/api/rewards?${q}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list rewards');
      const rewards = res.json as { title: string; emoji: string | null; cost: number }[];
      return okResult(rewards.length ? rewards.map((r) => `${r.emoji ? `${r.emoji} ` : ''}${r.title} (${r.cost} pts)`).join(', ') : 'No rewards yet.', { rewards });
    },
  );

  tool(
    'get_countdown',
    {
      title: 'Get holiday countdown',
      description: "Full access: the family's holiday countdown (one calendar, the same for every kid): its title, first day and each day's points or gift. Kids open a day on its date; missed days wait until a week after the last.",
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/countdown');
      if (res.status >= 400) return errorResult(res.json, 'failed to read the countdown');
      const c = res.json as { title: string; start: string | null; days: { day: number; date: string | null; kind: string; points: number; title: string | null }[] };
      if (!c.start) return okResult(`${c.title} is off.`, res.json as Record<string, unknown>);
      const lines = c.days.map((d) => `${d.date}: ${d.kind === 'gift' ? `🎁 ${d.title}${d.points ? ` + ${d.points} pts` : ''}` : `${d.points} pts`}`);
      return okResult(`${c.title} from ${c.start}:\n${lines.join('\n')}`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'set_countdown',
    {
      title: 'Set up holiday countdown',
      description:
        'Full access: set up the holiday countdown, replacing every day. days are in order from start (day 1 = start). Each day gives points (0-500) or a gift (a name, an optional public picture URL, and optional extra points). start null turns it off. Days kids already opened stay opened.',
      inputSchema: {
        title: z.string().max(60).optional().describe('Empty = "Holiday Countdown".'),
        start: z.string().nullable().describe('First day, YYYY-MM-DD (household timezone), or null to turn it off.'),
        days: jsonList(
          z.array(
            z.object({
              kind: z.enum(['points', 'gift']),
              points: z.number().int().min(0).max(500).optional(),
              title: z.string().max(120).optional().describe('Gift days: what it is.'),
              imageUrl: z.string().max(2000).optional().describe('Gift days: a public picture URL.'),
              message: z.string().max(200).optional().describe('A short note the kid sees when they open the day, e.g. "Thanks for helping with dinner!"'),
            }),
          ).max(31),
        ),
        styles: jsonList(z.array(z.enum(['stripes', 'snow', 'stars', 'plaid']))).optional().describe('Wrapping papers to use: stripes (stripes and dots), snow (snowflakes), stars, plaid. Default stripes.'),
        styleOrder: z.enum(['rotate', 'random']).optional().describe('With several papers: rotate takes turns, random mixes them up (never the same two days running).'),
        gate: z.object({ needsOk: z.boolean(), afterChores: z.boolean(), opensAt: z.string().nullable() }).optional().describe("What a kid needs before opening a present: needsOk (a grown-up's OK each day), afterChores (today's chores done), opensAt (not before this time, HH:MM, or null). All off = any time. Left out: unchanged."),
      },
    },
    async (input) => {
      const res = await call(app, env, auth, 'PUT', '/api/countdown', input);
      if (res.status >= 400) return errorResult(res.json, 'failed to set up the countdown');
      const c = res.json as { title: string; start: string | null; days: unknown[] };
      return okResult(c.start ? `${c.title} set: ${c.days.length} days from ${c.start}.` : `${c.title} is off.`, res.json as Record<string, unknown>);
    },
  );

  const rewardFields = {
    dropsAt: z.string().nullable().optional().describe('When it comes into the shop, an ISO time with offset (e.g. "2026-12-15T17:00:00-05:00"); null = now. Before then kids see it as coming; at the time they are told.'),
    stock: z.number().int().min(0).max(9999).nullable().optional().describe('How many are left for the whole family; null = no limit. Each one gotten takes one; declined or taken-back requests put it back.'),
    holiday: z.boolean().optional().describe('Holiday shop: kids see it (and can get it) only while the holiday countdown is on, from its first day to a week after its last, in its own section.'),
    members: jsonList(z.array(z.string())).optional().describe('Who can redeem it, by name or id; empty or omitted = everyone.'),
    needsApproval: z.boolean().optional().describe("Redeeming waits for a parent's OK (default true). A parent's own redeem is approved at once."),
    limit: RewardLimitSchema.optional().describe('Up to count (1-20) per member per day, per week or in total (all time; a holiday shop reward: this holiday season), e.g. { count: 3, period: "day" } or { count: 1, period: "total" }; null = no limit (default).'),
    freeMinutes: z.number().int().min(5).max(240).nullable().optional().describe("Free time reward: minutes of routine-mode Free time it buys (e.g. 15, 30, 60), saved until the child uses them; null = an ordinary reward. Free time rewards don't need approval unless needsApproval is true, and can't be split."),
  };

  tool(
    'create_reward',
    {
      title: 'Create reward',
      description: 'Full access: add a reward members can spend chore points on, e.g. "🍿 Movie night" for 100 points.',
      inputSchema: { title: RewardInputSchema.shape.title, emoji: z.string().optional(), cost: RewardInputSchema.shape.cost.describe('Points it costs (1 or more).'), ...rewardFields },
    },
    async ({ members, ...input }) => {
      let memberIds: string[] | undefined;
      try {
        memberIds = await who(members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/rewards', { ...input, ...(memberIds ? { memberIds } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to create reward');
      const reward = res.json as { title: string; cost: number };
      return okResult(`Added reward "${reward.title}" (${reward.cost} pts).`, { reward: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_reward',
    {
      title: 'Edit reward',
      description: 'Full access: change a reward (use list_rewards for ids); active=false archives it, true brings it back. Only provided fields change.',
      inputSchema: { rewardId: z.string(), title: RewardInputSchema.shape.title.optional(), emoji: z.string().nullable().optional(), cost: RewardInputSchema.shape.cost.optional(), active: z.boolean().optional(), ...rewardFields },
    },
    async ({ rewardId, members, ...input }) => {
      let memberIds: string[] | undefined;
      try {
        memberIds = await who(members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'PATCH', `/api/rewards/${encodeURIComponent(rewardId)}`, { ...input, ...(memberIds ? { memberIds } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to update reward');
      return okResult(`Updated reward "${(res.json as { title: string }).title}".`, { reward: res.json as Record<string, unknown> });
    },
  );

  tool(
    'redeem_reward',
    {
      title: 'Redeem reward',
      description:
        "Spend a member's points on a reward. The points come off at once; it waits for a parent's OK if the reward needs one (a parent's own key approves at once). Refused when short of points or over the reward's daily/weekly limit. shares splits it between several people (member included), adding up to the cost; from a non-admin key only member's share comes off now and the rest when a parent approves.",
      inputSchema: {
        rewardId: z.string(),
        member: z.string().describe('Member name or id: who asks (and pays it all without shares).'),
        shares: jsonList(z.array(z.object({ member: z.string().describe('Member name or id.'), points: z.number().int().min(1) })))
          .optional()
          .describe('Split it, e.g. [{ member: "Sam", points: 200 }, { member: "Leo", points: 100 }] for a 300-point reward.'),
      },
    },
    async ({ rewardId, member, shares }) => {
      let memberId: string;
      let split: { memberId: string; points: number }[] | undefined;
      try {
        memberId = await resolveMember(app, env, auth, member);
        if (shares) split = await Promise.all(shares.map(async (x) => ({ memberId: await resolveMember(app, env, auth, x.member), points: x.points })));
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', `/api/rewards/${encodeURIComponent(rewardId)}/redeem`, { memberId, ...(split ? { shares: split } : {}) });
      if (res.status === 402) {
        const { error, balance, cost } = res.json as { error: string; balance: number; cost: number };
        return errorResult(null, `${error}: ${cost - balance} more needed (has ${balance}, needs ${cost}).`);
      }
      if (res.status >= 400) return errorResult(res.json, 'failed to redeem reward');
      const { redemption, balance } = res.json as { redemption: { status: string; title: string; shares?: Shares }; balance: number };
      const how = redemption.shares ? ` (${splitText(redemption.shares, await memberNames())})` : '';
      return okResult(`${redemption.title}${how}: ${redemption.status === 'pending' ? "waiting for a parent's OK" : 'approved'}. ${balance} points left.`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'list_reward_requests',
    {
      title: 'List reward requests',
      description: "Redeemed rewards. Default: the ones a parent still has to act on (pending = waiting for OK, approved = not given yet), oldest first. status filters (comma-separated: pending, approved, declined, given); member narrows to one person (and splits they chip in to). A split lists who pays what.",
      inputSchema: { status: z.string().optional(), member: z.string().optional().describe('Member name or id.') },
    },
    async ({ status, member }) => {
      let memberIds: string[];
      try {
        memberIds = await rewardsFor(member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const q = new URLSearchParams({ status: status ?? 'pending,approved' });
      if (memberIds[0]) q.set('memberId', memberIds[0]);
      const res = await call(app, env, auth, 'GET', `/api/rewards/redemptions?${q}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list reward requests');
      const requests = res.json as { title: string; emoji: string | null; cost: number; status: string; shares?: Shares }[];
      const names = await memberNames();
      return okResult(requests.length ? requests.map((r) => redemptionLine(r, names)).join(', ') : 'No reward requests.', { requests });
    },
  );

  const decide = (name: string, title: string, description: string, action: string, done: (r: { title: string }) => string, extra: z.ZodRawShape = {}) =>
    tool(name, { title, description, inputSchema: { redemptionId: z.string().describe('From list_reward_requests.'), ...extra } }, async ({ redemptionId, ...body }) => {
      const res = await call(app, env, auth, 'POST', `/api/rewards/redemptions/${encodeURIComponent(String(redemptionId))}/${action}`, action === 'decline' ? body : undefined);
      if (res.status >= 400) return errorResult(res.json, `failed to ${action} reward`);
      return okResult(done(res.json as { title: string }), { redemption: res.json as Record<string, unknown> });
    });
  decide('approve_reward', 'Approve reward', "Full access: approve a redeemed reward waiting for a parent's OK. For a split, this takes the shares not taken yet; refused if someone no longer has theirs.", 'approve', (r) => `Approved ${r.title}.`);
  decide(
    'decline_reward',
    'Not this time (decline reward)',
    "Full access: decline a redeemed reward waiting for OK, or cancel an approved one not given yet. The points go back (every share of a split) and the members' devices are told, with the optional note.",
    'decline',
    (r) => `Declined ${r.title}; the points are back.`,
    { note: z.string().max(200).optional().describe('e.g. "Let\'s do it at the weekend".') },
  );
  decide('mark_reward_given', 'Mark reward given', 'Full access: mark an approved reward as given (delivered). Not for saved Free time rewards: start those with use_free_time.', 'given', (r) => `Marked ${r.title} as given.`);

  // Bonus Free time (routine mode): read it, give it, take it back, or start saved Free time rewards.
  const freeTime = (name: string, title: string, description: string, inputSchema: z.ZodRawShape, run: (memberId: string, input: Record<string, unknown>) => Promise<{ status: number; json: unknown }>) =>
    tool(name, { title, description, inputSchema: { member: z.string().describe('Child name or id.'), ...inputSchema } }, async ({ member, ...input }) => {
      let memberId: string;
      try {
        memberId = await resolveMember(app, env, auth, String(member));
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await run(memberId, input);
      if (res.status >= 400) return errorResult(res.json, `failed: ${title.toLowerCase()}`);
      const d = res.json as { locked: boolean; reason: string; validUntil: string; bonus: z.infer<typeof BonusSchema> };
      const state = d.locked ? 'Locked' : d.bonus.until ? `Free time until ${d.bonus.until}` : 'Free time';
      const saved = d.bonus.bankedMinutes ? ` ${d.bonus.bankedMinutes} min saved${d.bonus.usableNow ? ', usable now' : ''}.` : '';
      return okResult(`${state} (${d.reason}).${saved}`, { member: memberId, locked: d.locked, reason: d.reason, validUntil: d.validUntil, bonus: d.bonus });
    });
  const routinePath = (memberId: string, rest = '') => `/api/routine-mode/${encodeURIComponent(memberId)}${rest}`;
  freeTime('get_free_time', 'Get Free time', "A child's routine-mode Free time now: locked or not and why (reason bonus = only because of bonus time), when it ends, today's bonus windows, and saved Free time reward minutes.", {}, (id) => call(app, env, auth, 'GET', routinePath(id)));
  freeTime('grant_free_time', 'Give Free time', 'Full access: give a child bonus Free time (5-240 minutes) on all their devices. Starts now, or after the Free time they already have; ends by midnight.', { minutes: z.number().int().min(5).max(240) }, (id, input) => call(app, env, auth, 'POST', routinePath(id, '/bonus'), input));
  freeTime('revoke_free_time', 'End Free time', "Full access: end one bonus Free time window now (grantId from get_free_time). Used Free time reward points aren't given back.", { grantId: z.string() }, (id, input) => call(app, env, auth, 'DELETE', routinePath(id, `/bonus/${encodeURIComponent(String(input.grantId))}`)));
  freeTime('use_free_time', 'Use saved Free time', "Full access: start a child's oldest saved Free time reward now (or after the Free time they have). Refused when it can't be used right now (chores not done, too late, or over the daily limit).", {}, (id) => call(app, env, auth, 'POST', routinePath(id, '/bonus/use'), {}));

  tool(
    'get_leaderboard',
    {
      title: 'Get chore leaderboard',
      description: 'Chore leaderboard: points, completions and streaks by member for a period. Default: week.',
      inputSchema: { period: z.enum(['today', 'week', 'month']).optional() },
    },
    async ({ period }) => {
      const res = await call(app, env, auth, 'GET', `/api/leaderboard?period=${period ?? 'week'}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to load leaderboard');
      const entries = res.json as { name: string; points: number }[];
      const summary = entries.map((e) => `${e.name}: ${e.points}pt`).join(', ') || 'no members';
      return okResult(`Leaderboard (${period ?? 'week'}): ${summary}.`, { period: period ?? 'week', leaderboard: entries });
    },
  );

  tool(
    'get_points',
    {
      title: "Get a member's points",
      description: "A member's chore points: balance left to spend on sticker packs, all-time earned and spent, and recent ledger entries (purchases, check-ins, and bonus points with their notes). Read-only - buying happens on the wall.",
      inputSchema: { member: z.string().describe('Member name or id.') },
    },
    async ({ member }) => {
      let memberId: string;
      try {
        memberId = await resolveMember(app, env, auth, member, "Pets don't earn points, so they have no points or profile stats.");
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'GET', `/api/members/${encodeURIComponent(memberId)}/points`);
      if (res.status >= 400) return errorResult(res.json, 'failed to load points');
      const points = res.json as { balance: number; earnedTotal: number; spentTotal: number };
      return okResult(`${member}: ${points.balance} points to spend (${points.earnedTotal} earned, ${points.spentTotal} spent).`, { member: memberId, ...(res.json as Record<string, unknown>) });
    },
  );

  tool(
    'award_points',
    {
      title: 'Give bonus points',
      description: `Full access: give a member bonus points outside a chore (1-${BONUS_MAX}), with an optional short note like "Helped carry groceries". They count like chore points (balance, today, week, leaderboard, profile) but not as a chore, so streaks don't change. Their own devices get a notification. Defaults to today. Undo with delete_point_award (the id is in the result, and in get_points entries with reason "bonus").`,
      inputSchema: {
        member: z.string().describe('Member name or id.'),
        points: z.number().int().min(1).max(BONUS_MAX),
        note: z.string().max(BONUS_NOTE_MAX).optional(),
        date: z.string().optional().describe('YYYY-MM-DD, today or earlier. Default: today.'),
      },
    },
    async ({ member, points, note, date }) => {
      let memberId: string;
      try {
        memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/points/awards', { memberId, points, note, date });
      if (res.status >= 400) return errorResult(res.json, 'failed to give points');
      const out = res.json as { balance: number };
      return okResult(`Gave ${member} ${points} point${points === 1 ? '' : 's'} (${out.balance} to spend).`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'delete_point_award',
    {
      title: 'Take back bonus points',
      description: 'Full access: take back bonus points given by mistake (award_points). The points come off their balance and totals.',
      inputSchema: { id: z.string().describe('The award id (award_points result, or a get_points entry with reason "bonus").') },
    },
    async ({ id }) => {
      const res = await call(app, env, auth, 'DELETE', `/api/points/awards/${encodeURIComponent(id)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to take back points');
      const out = res.json as { ok: boolean; balance: number };
      return okResult(`Taken back (${out.balance} to spend).`, out);
    },
  );

  tool(
    'get_member_profile',
    {
      title: "Get a member's profile",
      description: "A member's profile stats for a period (household days): chores done and points earned (chores plus daily check-ins and bonus points, with the same stretch before), daily check-ins, points spent, streak and best streak, books, sticker book, activity time, milestone badges and birthday countdown. Read-only.",
      inputSchema: { member: z.string().describe('Member name or id.'), period: StatsPeriodSchema.optional().describe('today, week (default), month, year or all.') },
    },
    async ({ member, period }) => {
      let memberId: string;
      try {
        memberId = await resolveMember(app, env, auth, member, "Pets don't earn points, so they have no points or profile stats.");
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'GET', `/api/members/${encodeURIComponent(memberId)}/stats?period=${period ?? 'week'}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to load profile');
      const s = res.json as { choresDone: number; pointsEarned: number; streak: { current: number; best: number } };
      return okResult(`${member}: ${plural(s.choresDone, 'chore')} done, ${s.pointsEarned} points earned (${period ?? 'week'}); streak ${s.streak.current}, best ${s.streak.best}.`, { member: memberId, stats: res.json as Record<string, unknown> });
    },
  );

  tool(
    'get_snapshot',
    {
      title: 'Get a member\'s snapshot',
      description:
        "One family member's day (range=day) or next 7 days (range=week): greeting, weather (if a location is set), their events plus " +
        "everyone's, their chores, their list items that are due or high/urgent, family birthdays, and (day) tomorrow at a glance. " +
        'A feature the family turned off (chores, lists, meals) comes back empty. Good for "what does Maya have today?" or "what\'s my week look like?".',
      inputSchema: {
        member: z.string().describe('Member name or id.'),
        range: z.enum(['day', 'week']).optional().describe('day (default) or week.'),
      },
    },
    async ({ member, range }) => {
      let id: string;
      try {
        id = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'GET', `/api/snapshot?member=${encodeURIComponent(id)}&range=${range ?? 'day'}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to load snapshot');
      const snap = res.json as { greeting: string; events: unknown[]; chores: unknown[]; items: unknown[]; birthdays: unknown[] };
      const n = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
      return okResult(`${snap.greeting}: ${n(snap.events.length, 'event')}, ${n(snap.chores.length, 'chore')}, ${n(snap.items.length, 'list item')}, ${n(snap.birthdays.length, 'birthday')}.`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'get_board',
    {
      title: 'Get the household board',
      description:
        "The household bulletin board: everyone's events plus untagged ones, open list items due soon (or overdue) or high/urgent, " +
        "today's chores per member, late chores from the last 7 days, excluding dates dismissed as not done (overdueChores: a one-off's day, or a repeating chore's last time before today), and birthdays, for today through the next `days` days. A feature the family turned off (chores, lists, meals) " +
        'comes back empty. Good for "what\'s coming up for the family?".',
      inputSchema: { days: z.number().int().min(1).max(14).optional().describe('How many days ahead, starting today (default 7).') },
    },
    async ({ days }) => {
      const res = await call(app, env, auth, 'GET', `/api/board${days ? `?days=${days}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to load board');
      const board = res.json as { events: unknown[]; items: unknown[]; chores: unknown[]; birthdays: unknown[] };
      const n = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
      return okResult(`Board: ${n(board.events.length, 'event')}, ${n(board.items.length, 'list item')}, ${n(board.chores.length, 'chore line')}, ${n(board.birthdays.length, 'birthday')}.`, { board: res.json });
    },
  );

  tool(
    'add_member',
    {
      title: 'Add family member',
      description: 'Add a new family member.',
      inputSchema: {
        kind: z.enum(['person', 'pet']).optional(),
        petType: z.enum(['dog', 'cat', 'fish', 'bird', 'smallAnimal', 'reptile', 'other']).optional(),
        caregiverIds: z.array(z.string()).optional().describe('For a pet: at least one grown-up family member ID, for medicine reminders.'),

        name: z.string(),
        color: z.string().describe('Hex color, e.g. #ff6b6b - drives their calendar/chore color.'),
        avatar: z.string().optional().describe('Emoji or initial.'),
        birthday: z.string().optional().describe(BIRTHDAY_DOC),
        birthdayMessage: BirthdayMessageSchema.nullable().optional().describe("Optional personal birthday welcome message, up to 200 characters (an emoji can count as 2). Empty or null uses the default."),
        grownUp: z.boolean().optional().describe("A parent or other adult: their chores never wait for a parent's OK. Default false."),
        helper: z.boolean().optional().describe("Someone who helps the family but isn't part of it (a nanny, a sitter, a housekeeper): always a grown-up, left out of \"everyone\" (things for no one in particular) and of grown-ups-only things, no points or rewards, and their own devices show only their things. Default false."),
        looksAfter: z.array(z.string()).optional().describe("For a helper: the kids they look after (member names or ids). Those kids' things also show on the helper's own devices."),
      },
    },
    async ({ looksAfter, ...input }) => {
      let kids: string[] | undefined;
      try {
        kids = looksAfter && (await resolveMemberIds(app, env, auth, looksAfter));
      } catch (err) {
        return errorResult({ error: (err as Error).message }, 'member not found');
      }
      const res = await call(app, env, auth, 'POST', '/api/members', { ...input, ...(kids ? { looksAfter: kids } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to add member');
      const member = res.json as { name: string };
      return okResult(`Added member "${member.name}".`, { member: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_member',
    {
      title: 'Update family member',
      description: "Change a family member's name, color, avatar, birthday, whether their chores need a parent's OK, or transition reminders (full access). Only provided fields change. Who is a grown-up or a helper, and which kids a helper looks after, can't be changed here: a parent does that on their own device.",
      inputSchema: {
        member: z.string().describe('Member name or id.'),
        name: z.string().optional(),
        color: z.string().optional().describe('Hex color, e.g. #ff6b6b.'),
        avatar: z.string().nullable().optional().describe('Emoji or initial.'),
        birthday: z.string().nullable().optional().describe(`${BIRTHDAY_DOC} null clears it.`),
        birthdayMessage: BirthdayMessageSchema.nullable().optional().describe("Full access: personal birthday welcome message, up to 200 characters (an emoji can count as 2). Empty or null uses the default."),
        grownUp: z.boolean().optional().describe("Refused when it would change: who is a grown-up decides who reads their private journal, so a parent sets it on their own device (Settings → Family)."),
        helper: z.boolean().optional().describe("Refused when it would change: who is a helper decides what their devices show, so a parent sets it on their own device (Settings → Family)."),
        needsApproval: z.boolean().optional().describe("Their chores need a parent's OK by default (a chore's own setting wins). Ignored for a grown-up."),
        transitionReminders: TransitionRemindersSchema.optional().describe(
          'Full access: pushes to this person\'s own devices before their events. { on, minutes: [10, 5] (1-120, up to 8), repeat: { every: 5, within: 30 } or null, leaveBy: true (count to the leave-by time when there is travel time) }. Replaces the whole setting.',
        ),
        language: LanguageSchema.nullable().optional().describe("The app's language on their own devices and in activities they play ('en', 'de', 'fr', or 'es'); null follows the device and the family's language."),
      },
    },
    async ({ member, ...input }) => {
      let id: string;
      try {
        id = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'PATCH', `/api/members/${encodeURIComponent(id)}`, input);
      if (res.status >= 400) return errorResult(res.json, 'failed to update member');
      const updated = res.json as { name: string };
      return okResult(`Updated member "${updated.name}".`, { member: res.json as Record<string, unknown> });
    },
  );

  tool(
    'list_lists',
    {
      title: 'List lists',
      description: 'List all lists with item and open counts. kind is todo, shopping or reusable; a to-do list with purpose pantry is food at home, with use-by dates (overdueCount is how many have expired); a shopping list\'s catalog is its type: groceries (Groceries) or shopping (other shopping, e.g. a hardware store). isDefault marks the family\'s default list for its type.',
      inputSchema: { archived: z.boolean().optional().describe('Include archived lists. Default: false.') },
    },
    async ({ archived }) => {
      const res = await call(app, env, auth, 'GET', `/api/lists${archived ? '?archived=true' : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list lists');
      const lists = res.json as { name: string; itemCount: number; openCount: number; isDefault?: boolean; catalog?: string | null }[];
      const summary = lists.map((l) => `${l.name}${l.isDefault ? ` (default ${l.catalog === 'shopping' ? 'Shopping' : 'Groceries'})` : ''} (${l.openCount}/${l.itemCount} open)`).join(', ') || 'no lists';
      return okResult(`${plural(lists.length, 'list')}: ${summary}.`, { lists: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'create_list',
    {
      title: 'Create list',
      description: `Create a list. Kinds: ${KIND_DOC}`,
      inputSchema: {
        name: z.string().describe('List name, e.g. "Groceries".'),
        kind: z.enum(['groceries', 'shopping', 'todo', 'reusable', 'pantry']).optional().describe('Default: todo. shopping: a new list named like groceries (Groceries, Food, Market...) is made a Groceries list.'),
        emoji: z.string().optional().describe('A single emoji shown with the list.'),
        members: jsonList(z.array(z.string())).optional().describe('Owner member names or ids. Default: the whole family.'),
        restock: z.boolean().optional().describe('Pantry lists: add food to the grocery list when it\'s checked off (used up). Default false.'),
        startsOn: z.string().optional().describe('Pantry lists: make it an occasion (food set aside for a holiday, a party or a trip) from this day, YYYY-MM-DD. Send endsOn too.'),
        endsOn: z.string().optional().describe('Occasions: the last day, roughly (YYYY-MM-DD, on or after startsOn; the same day for one party). Grown-ups get one reminder that day while food is left.'),
      },
    },
    async ({ name, kind, emoji, members, restock, startsOn, endsOn }) => {
      let memberIds: string[];
      try {
        memberIds = await resolveMemberIds(app, env, auth, members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/lists', { name, ...listKind(kind ?? 'todo', false), emoji, memberIds, ...(restock !== undefined ? { restock } : {}), ...(startsOn ? { startsOn } : {}), ...(endsOn ? { endsOn } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to create list');
      const list = res.json as { name: string; kind: string; catalog: string | null; purpose?: string | null };
      return okResult(`Created ${list.purpose ?? list.catalog ?? list.kind} list "${list.name}".`, { list: res.json as Record<string, unknown> });
    },
  );

  tool(
    'get_list',
    {
      title: 'Get list',
      description: 'Get a list by id or name (case-insensitive), including its items (in the list sortBy order, each with its ordered steps and, on a shopping list, the aisle it was kept in at each store), group ordering, store/category/aisle suggestions from the list\'s own type (shopping lists; empty on others; the family\'s default store for the type first, as defaultStore) and that type\'s stores\' aisle orders. With store, also `trip`: the list as shopped at that store - items in aisle order with their aisle there, then those with no aisle known there, then those planned for other stores. An item with no aisle known there whose category (department) names one of the store\'s aisles, any case, shows in that aisle (not saved).',
      inputSchema: { list: z.string().describe('List id or name.'), store: z.string().optional().describe('Shopping at this store: adds the trip view.') },
    },
    async ({ list, store }) => {
      let id: string;
      try {
        id = (await resolveList(app, env, auth, list)).id;
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'list lookup failed');
      }
      const res = await call(app, env, auth, 'GET', `/api/lists/${encodeURIComponent(id)}${store ? `?store=${encodeURIComponent(store)}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to get list');
      const detail = res.json as { list: { name: string }; items: unknown[]; trip?: { items: { title: string; aisle: string | null; section: string; done: boolean }[] } };
      const trip = detail.trip?.items.map((i) => `${i.done ? '[x] ' : ''}${i.title}${i.section === 'aisle' ? ` (${i.aisle})` : i.section === 'unknown' ? ' (aisle unknown)' : ' (other store)'}`).join(', ');
      return okResult(`"${detail.list.name}": ${plural(detail.items.length, 'item')}.${trip ? ` At ${store}: ${trip}.` : ''}`, detail as Record<string, unknown>);
    },
  );

  tool(
    'add_list_items',
    {
      title: 'Add list items',
      description: `Add one or more items to a list. Provide plain titles, or objects for more detail (notes, quantity, store, category, aisle, onSale, member, forMembers, dueDate, eventId, priority, steps). ${REMEMBER_DOC}`,
      inputSchema: {
        listId: z.string().optional().describe('List id (use this or listName).'),
        listName: z.string().optional().describe("List name, case-insensitive (use this or listId). Neither: the family's default Groceries list (else the first Groceries list)."),
        items: jsonList(z.array(
          z.union([
            z.string().describe('Plain item title.'),
            z.object({
              title: z.string(),
              notes: z.string().optional(),
              quantity: z.string().optional().describe('Free text, e.g. "2" or "1 lb".'),
              store: z.string().optional(),
              category: z.string().optional().describe(CATEGORY_DOC),
              aisle: z.string().optional().describe(AISLE_DOC),
              onSale: z.boolean().optional().describe('Shopping lists: true when it is on sale. Cleared when it is checked off.'),
              member: z.string().optional().describe('Member name or id to assign this item to.'),
              forMembers: jsonList(z.array(z.string())).optional().describe('Who it is for: member or pet names or ids, e.g. ["Maya"] for a watch band for Maya or ["Pepper"] for cat food. Left out = for everyone. Use this instead of writing the name in the title.'),
              dueDate: z.string().optional().describe('YYYY-MM-DD. On a pantry list, the use-by (or best-by) date.'),
              gotOn: z.iso.date().nullable().optional().describe('YYYY-MM-DD food was bought or received (pantry lists). Omitted or null means unknown.'),
              eventId: z.string().optional().describe(EVENT_ID_DOC),
              priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().describe(PRIORITY_DOC),
              steps: jsonList(z.array(z.string())).optional().describe('Ordered sub-steps, e.g. ["Pick up toys", "Fluff cushions"]. The item completes when every step is done.'),
            }),
          ]),
        )),
      },
    },
    async ({ listId, listName, items }) => {
      let resolvedListId: string;
      try {
        if (listId) {
          resolvedListId = listId;
        } else if (listName) {
          resolvedListId = (await resolveList(app, env, auth, listName)).id;
        } else {
          // No list named ("add milk"): the default Groceries list, else the first Groceries list.
          const all = (await call(app, env, auth, 'GET', '/api/lists')).json as { id: string; kind: string; catalog: string | null; isDefault?: boolean; archived: boolean }[];
          const groceries = all.filter((l) => l.kind === 'shopping' && l.catalog === 'groceries' && !l.archived);
          const pick = groceries.find((l) => l.isDefault) ?? groceries[0];
          if (!pick) return errorResult(null, 'listId or listName is required (there is no Groceries list)');
          resolvedListId = pick.id;
        }
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'list lookup failed');
      }
      const body: Record<string, unknown>[] = [];
      for (const item of items) {
        if (typeof item === 'string') {
          body.push({ title: item });
          continue;
        }
        const { member, forMembers, ...rest } = item;
        let memberId: string | undefined;
        let forMemberIds: string[] | undefined;
        try {
          if (member) memberId = await resolveMember(app, env, auth, member);
          if (forMembers) forMemberIds = await resolveMemberIds(app, env, auth, forMembers);
        } catch (err) {
          return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
        }
        body.push({ ...rest, memberId, forMemberIds });
      }
      const res = await call(app, env, auth, 'POST', `/api/lists/${encodeURIComponent(resolvedListId)}/items`, body);
      if (res.status >= 400) return errorResult(res.json, 'failed to add list items');
      const added = res.json as unknown[];
      return okResult(`Added ${plural(added.length, 'item')}.`, { items: res.json as Record<string, unknown>[] });
    },
  );

  tool('list_contacts', {
    title: 'Find household contacts',
    description: 'List or search people, services and places in the household directory (search matches names, relationships, organizations and tags). Results follow the key: an admin key sees every contact; a device key sees only what its visibility allows. Use get_contact for one record.',
    inputSchema: { search: z.string().optional(), kind: ContactInputSchema.shape.kind.optional(), category: z.string().uuid().optional() },
  }, async ({ search, kind, category }) => {
    const query = new URLSearchParams();
    if (search) query.set('search', search);
    if (kind) query.set('kind', kind);
    if (category) query.set('category', category);
    const res = await call(app, env, auth, 'GET', `/api/contacts?${query}`);
    return res.status >= 400 ? errorResult(res.json, 'failed to list contacts') : okResult('Household contacts', { contacts: res.json as Record<string, unknown>[] });
  });
  tool('get_contact', { title: 'Get household contact', description: 'Read a contact by id or an exact display name when it resolves to one record. Display keys cannot read private contacts and see redacted private fields on household contacts.', inputSchema: { id: z.string().uuid().optional(), name: z.string().optional() } }, async ({ id, name }) => {
    let resolved = id;
    if (!resolved && name) {
      const matches = await call(app, env, auth, 'GET', `/api/contacts?search=${encodeURIComponent(name)}`);
      const exact = (matches.json as { id: string; name: string }[]).filter(c => c.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      if (exact.length !== 1) return errorResult(null, exact.length ? 'contact name is ambiguous' : 'contact not found');
      resolved = exact[0].id;
    }
    if (!resolved) return errorResult(null, 'id or exact name is required');
    const res = await call(app, env, auth, 'GET', `/api/contacts/${encodeURIComponent(resolved)}`);
    return res.status >= 400 ? errorResult(res.json, 'contact not found') : okResult('Contact', { contact: res.json as Record<string, unknown> });
  });
  tool('create_contact', { title: 'Create household contact', description: 'Full access: add a person or organization. visibility private hides the whole record from display keys; privateFields hides selected fields on household contacts. A phone can carry its phone menu (phones[].menu: wait N seconds, press keys, or wait for the caller), which Call dials through.', inputSchema: ContactInputSchema.shape }, async (input) => {
    const res = await call(app, env, auth, 'POST', '/api/contacts', input);
    return res.status >= 400 ? errorResult(res.json, 'failed to create contact') : okResult('Contact created', { contact: res.json as Record<string, unknown> });
  });
  tool('update_contact', { title: 'Update household contact', description: 'Full access: change only the provided fields of a contact. Use id from list_contacts. phones replaces every phone; keep each phone\'s menu (phones[].menu) when changing others.', inputSchema: { id: z.string().uuid(), ...ContactPatchSchema.shape } }, async ({ id, ...input }) => {
    const res = await call(app, env, auth, 'PATCH', `/api/contacts/${encodeURIComponent(id)}`, input);
    return res.status >= 400 ? errorResult(res.json, 'failed to update contact') : okResult('Contact updated', { contact: res.json as Record<string, unknown> });
  });
  tool('list_contact_categories', { title: 'List contact categories', description: 'List the household directory\'s built-in and custom categories, separate from calendar event categories.', inputSchema: {} }, async () => {
    const res = await call(app, env, auth, 'GET', '/api/contact-categories');
    return res.status >= 400 ? errorResult(res.json, 'failed to list contact categories') : okResult('Contact categories', { categories: res.json as Record<string, unknown>[] });
  });
  tool('create_contact_category', { title: 'Create contact category', description: 'Full access: create a custom directory category.', inputSchema: ContactCategoryInputSchema.shape }, async (input) => {
    const res = await call(app, env, auth, 'POST', '/api/contact-categories', input);
    return res.status >= 400 ? errorResult(res.json, 'failed to create contact category') : okResult('Contact category created', { category: res.json as Record<string, unknown> });
  });
  tool('update_contact_category', { title: 'Update contact category', description: 'Full access: change a custom directory category.', inputSchema: { id: z.string().uuid(), ...ContactCategoryInputSchema.partial().shape } }, async ({ id, ...input }) => {
    const res = await call(app, env, auth, 'PATCH', `/api/contact-categories/${encodeURIComponent(id)}`, input);
    return res.status >= 400 ? errorResult(res.json, 'failed to update contact category') : okResult('Contact category updated', { category: res.json as Record<string, unknown> });
  });
  tool('delete_contact', { title: 'Delete household contact', description: 'Full access: permanently delete a contact. This cannot be undone.', inputSchema: { id: z.string().uuid() } }, async ({ id }) => {
    const res = await call(app, env, auth, 'DELETE', `/api/contacts/${encodeURIComponent(id)}`);
    return res.status >= 400 ? errorResult(res.json, 'failed to delete contact') : okResult('Contact deleted', { ok: true });
  });
  tool('delete_contact_category', { title: 'Delete contact category', description: 'Full access: permanently delete a custom directory category and remove it from contacts. Contacts remain.', inputSchema: { id: z.string().uuid() } }, async ({ id }) => {
    const res = await call(app, env, auth, 'DELETE', `/api/contact-categories/${encodeURIComponent(id)}`);
    return res.status >= 400 ? errorResult(res.json, 'failed to delete contact category') : okResult('Contact category deleted', { ok: true });
  });
  tool('preview_contact_import', { title: 'Preview contact import', description: 'Full access: preview normalized contact drafts and possible duplicates without saving them. Takes drafts, not vCard text; the Kinwall app sends vCard files to the server itself.', inputSchema: { contacts: z.array(ContactInputSchema).max(1000) } }, async ({ contacts }) => {
    const res = await call(app, env, auth, 'POST', '/api/contacts/import/preview', { contacts });
    return res.status >= 400 ? errorResult(res.json, 'failed to preview contact import') : okResult('Contact import preview', res.json as Record<string, unknown>);
  });
  tool('import_contacts', { title: 'Import contacts', description: 'Full access: import approved normalized contact drafts. Merge requires an explicit target ID for every draft and confirmMerge.', inputSchema: { contacts: z.array(ContactInputSchema).max(1000), strategy: z.enum(['skip', 'merge', 'create']).optional(), mergeTargets: z.array(z.string().uuid()).optional(), confirmMerge: z.boolean().optional() } }, async ({ contacts, strategy, mergeTargets, confirmMerge }) => {
    const res = await call(app, env, auth, 'POST', '/api/contacts/import', { contacts, strategy: strategy ?? 'skip', mergeTargets, confirmMerge });
    return res.status >= 400 ? errorResult(res.json, 'failed to import contacts') : okResult('Contacts imported', res.json as Record<string, unknown>);
  });
  tool('merge_contacts', { title: 'Merge household contacts', description: 'Full access: explicitly merge sourceId into targetId, preserving unique methods and metadata.', inputSchema: { targetId: z.string().uuid(), sourceId: z.string().uuid() } }, async ({ targetId, sourceId }) => {
    const res = await call(app, env, auth, 'POST', '/api/contacts/merge', { targetId, sourceId, confirm: true });
    return res.status >= 400 ? errorResult(res.json, 'failed to merge contacts') : okResult('Contacts merged', { contact: res.json as Record<string, unknown> });
  });

  tool(
    'list_categories',
    {
      title: 'List event categories',
      description: 'List event categories (name, emoji, color, keywords), ordered by sort. A category\'s color overrides the assigned member\'s color on the calendar.',
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/categories');
      if (res.status >= 400) return errorResult(res.json, 'failed to list categories');
      const categories = res.json as { name: string }[];
      const summary = categories.map((cat) => cat.name).join(', ') || 'no categories';
      return okResult(`${categories.length} categor${categories.length === 1 ? 'y' : 'ies'}: ${summary}.`, { categories: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'update_category',
    {
      title: 'Update event category',
      description: 'Change an event category: name, emoji, color, or keywords (used to auto-match events by title). Only provided fields change.',
      inputSchema: {
        category: z.string().describe('Category name or id.'),
        name: z.string().optional(),
        emoji: z.string().nullable().optional(),
        color: z.string().optional().describe('Hex color, e.g. #3366ff.'),
        keywords: jsonList(z.array(z.string())).optional(),
      },
    },
    async ({ category, ...input }) => {
      let id: string;
      try {
        id = (await resolveCategory(app, env, auth, category)).id;
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'category lookup failed');
      }
      const res = await call(app, env, auth, 'PATCH', `/api/categories/${encodeURIComponent(id)}`, input);
      if (res.status >= 400) return errorResult(res.json, 'failed to update category');
      const updated = res.json as { name: string };
      return okResult(`Updated category "${updated.name}".`, { category: res.json as Record<string, unknown> });
    },
  );

  tool(
    'set_event_category',
    {
      title: 'Set event category',
      description: 'Set or clear an event\'s category override. Clearing (omit category) falls back to a keyword match or the calendar\'s default category.',
      inputSchema: {
        id: z.string(),
        category: z.string().optional().describe('Category name or id. Omit to clear the override.'),
        scope: z
          .enum(['occurrence', 'series'])
          .optional()
          .describe('For a recurring synced event: apply to just this occurrence, or every occurrence in the series. Default: occurrence.'),
      },
    },
    async ({ id, category, scope }) => {
      let categoryId: string | null = null;
      if (category) {
        try {
          categoryId = (await resolveCategory(app, env, auth, category)).id;
        } catch (err) {
          return errorResult(null, err instanceof Error ? err.message : 'category lookup failed');
        }
      }
      const res = await call(app, env, auth, 'PATCH', `/api/events/${encodeURIComponent(id)}`, { categoryId, scope });
      if (res.status >= 400) return errorResult(res.json, 'failed to set event category');
      const event = res.json as { title: string };
      return okResult(categoryId ? `Set "${event.title}"'s category.` : `Cleared "${event.title}"'s category override.`, { event: res.json as Record<string, unknown> });
    },
  );

  tool(
    'send_notification',
    {
      title: 'Send push notification',
      description: 'Send a custom push notification now to devices following the given members (or all devices if none given). Full access only.',
      inputSchema: {
        title: z.string(),
        body: z.string(),
        members: jsonList(z.array(z.string())).optional().describe('Member names or ids to target; omit to notify every device.'),
      },
    },
    async ({ title, body, members }) => {
      let memberIds: string[] = [];
      try {
        memberIds = await resolveMemberIds(app, env, auth, members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/notify', { title, body, memberIds: memberIds.length ? memberIds : undefined });
      if (res.status >= 400) return errorResult(res.json, 'failed to send notification');
      const result = res.json as { sent: number };
      return okResult(`Sent to ${plural(result.sent, 'device')}.`, { result });
    },
  );

  tool(
    'set_night_screen',
    {
      title: 'Start or end the Night screen',
      description:
        "Start (on: true) or end (on: false) the Night screen on the family's wall screens, e.g. when nobody's home. Omit displays for every wall screen. " +
        'Each wall uses its own Night screen settings and a tap still wakes it. "On" runs out after hours (default 12). Full access only.',
      inputSchema: {
        on: z.boolean(),
        displays: jsonList(z.array(z.string())).optional().describe('Paired display names or ids; omit for every wall screen.'),
        hours: z.number().positive().max(168).optional().describe('How long "on" lasts. Default 12.'),
      },
    },
    async ({ on, displays, hours }) => {
      let ids: string[] | undefined;
      if (displays?.length) {
        try {
          ids = [];
          for (const d of displays) ids.push((await resolveExact(app, env, auth, '/api/displays/night-screen', d, 'display', (j) => (j as { displays: { id: string; name: string }[] }).displays)).id);
        } catch (err) {
          return errorResult(null, err instanceof Error ? err.message : 'display lookup failed');
        }
      }
      const res = await call(app, env, auth, 'POST', '/api/displays/night-screen', { on, displays: ids, hours });
      if (res.status >= 400) return errorResult(res.json, 'failed to set the Night screen');
      const state = res.json as { displays: { id: string; name: string }[] };
      const names = ids ? state.displays.filter((d) => ids.includes(d.id)).map((d) => d.name).join(', ') : 'every wall screen';
      return okResult(`Night screen ${on ? 'on' : 'off'} for ${names}.`, state as unknown as Record<string, unknown>);
    },
  );

  tool('list_inbox', { title: 'List the inbox', description: "Full access: the quick-capture inbox, thoughts a parent jotted down to sort out later, newest first, then the 20 most recently sorted (with where each went: a task, event or note) or cleared. Not chores and not anything the family has to do yet.", inputSchema: {} }, async () => {
    const res = await call(app, env, auth, 'GET', '/api/inbox');
    return res.status >= 400 ? errorResult(res.json, 'Could not read the inbox') : okResult('The inbox.', res.json as Record<string, unknown>);
  });
  tool('add_to_inbox', { title: 'Add to the inbox', description: "Full access: jot a thought down in the quick-capture inbox, as said (\"Permission slip for Friday\"), to sort into a task, event or note later in Kinwall. Use this when someone wants to remember something without deciding yet what it is; never guess a date or make a task or event from it.", inputSchema: { text: z.string().trim().min(1).max(200) } }, async ({ text }) => {
    const res = await call(app, env, auth, 'POST', '/api/inbox', { id: crypto.randomUUID(), text });
    return res.status >= 400 ? errorResult(res.json, 'Could not add that to the inbox') : okResult(`In the inbox: ${(res.json as { text: string }).text}`, { item: res.json });
  });
  tool('list_announcements', { title: 'List family announcements', description: 'Active scheduled messages shown at the top of the Board. Parents may use status=all to include future and expired messages. Timestamps are UTC; startsAt is inclusive and expiresAt exclusive.', inputSchema: { status: z.enum(['active', 'all']).optional() } }, async ({ status }) => {
    const res = await call(app, env, auth, 'GET', '/api/announcements' + (status ? `?status=${status}` : ''));
    return res.status >= 400 ? errorResult(res.json, 'Could not read announcements') : okResult('Family announcements.', res.json as Record<string, unknown>);
  });
  tool('create_announcement', { title: 'Schedule a family announcement', description: 'Full access: create a Board announcement with a title, optional details, startsAt and expiresAt (ISO timestamps with UTC or an explicit offset), and normal or important priority.', inputSchema: AnnouncementInputSchema.shape }, async input => {
    const res = await call(app, env, auth, 'POST', '/api/announcements', input);
    return res.status >= 400 ? errorResult(res.json, 'Could not save announcement') : okResult('Announcement saved.', { announcement: res.json });
  });
  tool('update_announcement', { title: 'Update a family announcement', description: 'Full access: change a scheduled Board announcement by id. Only supplied fields change; the end must remain after the start.', inputSchema: { id: z.string(), ...AnnouncementPatchSchema.shape } }, async ({ id, ...input }) => {
    const res = await call(app, env, auth, 'PATCH', `/api/announcements/${encodeURIComponent(id)}`, input);
    return res.status >= 400 ? errorResult(res.json, 'Could not save announcement') : okResult('Announcement saved.', { announcement: res.json });
  });
  tool('delete_announcement', { title: 'Delete a family announcement', description: 'Full access: permanently delete a scheduled Board announcement by id.', inputSchema: { id: z.string() } }, async ({ id }) => {
    const res = await call(app, env, auth, 'DELETE', `/api/announcements/${encodeURIComponent(id)}`);
    return res.status >= 400 ? errorResult(res.json, 'Could not delete announcement') : okResult('Announcement deleted.', res.json as Record<string, unknown>);
  });

  // Family polls: a poll by id or its exact question; left out, the one open poll.
  const findPoll = async (ref: string | undefined): Promise<{ id: string; question: string; options: { id: string; label: string; votes: string[] }[] }> => {
    const res = await call(app, env, auth, 'GET', '/api/polls');
    if (res.status >= 400) throw new MemberResolutionError(String((res.json as { error?: string })?.error ?? 'failed to read polls'));
    const polls = res.json as { id: string; question: string; status: string; options: { id: string; label: string; votes: string[] }[] }[];
    const hits = ref ? polls.filter((p) => p.id === ref || p.question.toLowerCase() === ref.trim().toLowerCase()) : polls.filter((p) => p.status === 'open');
    if (hits.length === 1) return hits[0];
    throw new MemberResolutionError(ref ? (hits.length ? `"${ref}" matches ${hits.length} polls; use the id` : `no poll with id or question "${ref}"`) : hits.length ? `${hits.length} polls are open: ${hits.map((p) => `"${p.question}"`).join(', ')}; say which` : 'no poll is open');
  };
  const findOption = (poll: { options: { id: string; label: string }[] }, ref: string) => {
    const q = ref.trim().toLowerCase();
    const hit = poll.options.find((o) => o.id === ref) ?? poll.options.find((o) => o.label.toLowerCase() === q) ?? (poll.options.filter((o) => o.label.toLowerCase().includes(q)).length === 1 ? poll.options.find((o) => o.label.toLowerCase().includes(q)) : undefined);
    if (!hit) throw new MemberResolutionError(`no choice matching "${ref}"; the choices are ${poll.options.map((o) => o.label).join(', ')}`);
    return hit;
  };
  const tally = (p: { question: string; status: string; options: { label: string; votes: string[] }[] }) => `"${p.question}" (${p.status}): ${p.options.map((o) => `${o.label} ${o.votes.length}`).join(', ')}`;
  tool(
    'list_polls',
    { title: 'List family polls', description: 'Family polls ("Where are we eating Friday?", "Which movie tonight?"), open ones first, each choice with the member ids who voted for it (see get_household for names), the winner once closed, and the meal planned from it. A poll with date/slot is about that meal.', inputSchema: { status: z.enum(['open', 'closed']).optional() } },
    async ({ status }) => {
      const res = await call(app, env, auth, 'GET', `/api/polls${status ? `?status=${status}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read polls');
      const polls = res.json as Parameters<typeof tally>[0][];
      return okResult(polls.length ? polls.slice(0, 5).map(tally).join('; ') : 'No polls.', { polls: polls as unknown as Record<string, unknown>[] });
    },
  );
  tool(
    'create_poll',
    { title: 'Start a family poll', description: 'Full access: ask the family a question everyone votes on, kids too (one vote each), and notify every device. Choices: ideas (typed text), recipes from the recipe book and/or restaurants from the binder (ids or exact names; both need Meals on), at least two in all. date and slot tie it to a meal; when it closes, a parent can plan the winner from the app.', inputSchema: { question: z.string().min(1).max(200), ideas: jsonList(z.array(z.string().min(1).max(120))).optional(), recipes: jsonList(z.array(z.string())).optional().describe('Recipe ids or exact names.'), restaurants: jsonList(z.array(z.string())).optional().describe('Restaurant ids or exact names (see list_restaurants).'), date: z.string().optional().describe('YYYY-MM-DD of the meal it decides.'), slot: MealSlotSchema.optional() } },
    async ({ question, ideas = [], recipes = [], restaurants = [], date, slot }) => {
      let recipeIds: string[], restaurantIds: string[];
      try {
        recipeIds = await Promise.all(recipes.map(async (r) => (await resolveExact(app, env, auth, '/api/recipes', r, 'recipe')).id));
        restaurantIds = await Promise.all(restaurants.map(async (r) => (await resolveExact(app, env, auth, '/api/restaurants', r, 'restaurant')).id));
      } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
      const res = await call(app, env, auth, 'POST', '/api/polls', { question, date, slot: date ? slot ?? 'dinner' : undefined, options: [...ideas.map((label) => ({ label })), ...recipeIds.map((recipeId) => ({ recipeId })), ...restaurantIds.map((restaurantId) => ({ restaurantId }))] });
      return res.status >= 400 ? errorResult(res.json, 'failed to start the poll') : okResult(`Poll started: ${tally(res.json as Parameters<typeof tally>[0])}`, { poll: res.json });
    },
  );
  tool(
    'vote_poll',
    { title: 'Vote in a family poll', description: "Set or change a family member's vote in an open poll (one vote each; option null takes it back). poll: its id or exact question, left out for the one open poll. option: the choice's id or label.", inputSchema: { member: z.string().describe('Member name (case-insensitive) or id.'), option: z.string().nullable(), poll: z.string().optional() } },
    async ({ member, option, poll }) => {
      let body: { memberId: string; optionId: string | null }, id: string;
      try { const p = await findPoll(poll); id = p.id; body = { memberId: await resolveMember(app, env, auth, member), optionId: option === null ? null : findOption(p, option).id }; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
      const res = await call(app, env, auth, 'PUT', `/api/polls/${encodeURIComponent(id)}/vote`, body);
      return res.status >= 400 ? errorResult(res.json, 'failed to vote') : okResult(`Voted. ${tally(res.json as Parameters<typeof tally>[0])}`, { poll: res.json });
    },
  );
  tool(
    'give_kudos',
    { title: 'Give kudos', description: "Post a thank-you from one family member to another in Newscast, with a preset kind phrase: help (Thanks for helping!), kindness (That was so kind.), teamwork (Great teamwork!), laugh (You made me laugh.), share (Thanks for sharing.), tried (You kept trying.), brave (That was brave.) or proud (So proud of you!). No free text. Optional bonus points (a grown-up's sign-in only). Nobody gets a push.", inputSchema: { from: z.string().describe("Who's giving it: member name (case-insensitive) or id."), to: z.string().describe("Who it's for: member name or id."), kudo: z.enum(Object.keys(KUDOS) as [string, ...string[]]), points: z.number().int().min(1).max(500).optional() } },
    async ({ from, to, kudo, points }) => {
      let body: { memberId: string; to: string; kudo: string; points?: number };
      try { body = { memberId: await resolveMember(app, env, auth, from), to: await resolveMember(app, env, auth, to), kudo, ...(points ? { points } : {}) }; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
      const res = await call(app, env, auth, 'POST', '/api/newscast/kudos', body);
      return res.status >= 400 ? errorResult(res.json, 'failed to give kudos') : okResult(`Posted: ${(res.json as { title: string }).title}`, { item: res.json });
    },
  );
  tool(
    'close_poll',
    { title: 'End voting on a family poll', description: 'Full access: end voting on a poll and pick the winner: option (id or label), else the choice with the most votes (a tie goes to the one listed first). On a poll whose voting already ended, changes the winner. Plan the winning meal with create_meal if it was about one.', inputSchema: { poll: z.string().optional().describe('Id or exact question; left out, the one open poll.'), option: z.string().optional() } },
    async ({ poll, option }) => {
      let id: string, optionId: string | undefined;
      try { const p = await findPoll(poll); id = p.id; optionId = option ? findOption(p, option).id : undefined; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
      const res = await call(app, env, auth, 'POST', `/api/polls/${encodeURIComponent(id)}/close`, { optionId });
      if (res.status >= 400) return errorResult(res.json, 'failed to end voting');
      const p = res.json as { winnerOptionId: string | null; options: { id: string; label: string }[] } & Parameters<typeof tally>[0];
      return okResult(`Voting ended. Winner: ${p.options.find((o) => o.id === p.winnerOptionId)?.label ?? 'none'}. ${tally(p)}`, { poll: p });
    },
  );

  // Home upkeep: a job by id or its exact title (or the one title containing it); a thing likewise by
  // name; an area by id or name. Costs only reach a parent's sign-in (routes/upkeep.ts leaves them out).
  type JobOut = { id: string; title: string; emoji: string | null; nextDue: string | null; status: string; lastDone: { doneOn: string } | null; thingId: string | null };
  const findBy = async <T extends { id: string }>(path: string, ref: string, label: (x: T) => string, what: string): Promise<T> => {
    const res = await call(app, env, auth, 'GET', path);
    if (res.status >= 400) throw new MemberResolutionError(String((res.json as { error?: string })?.error ?? `failed to read ${what}s`));
    const all = res.json as T[];
    const q = ref.trim().toLowerCase();
    const byId = all.filter((x) => x.id === ref), exact = all.filter((x) => label(x).toLowerCase() === q), some = all.filter((x) => label(x).toLowerCase().includes(q));
    const hits = byId.length ? byId : exact.length ? exact : some;
    if (hits.length === 1) return hits[0];
    throw new MemberResolutionError(hits.length ? `"${ref}" matches ${hits.length} ${what}s (${hits.slice(0, 5).map((x) => `"${label(x)}"`).join(', ')}); use the id` : `no ${what} with id or name "${ref}"`);
  };
  const findJob = (ref: string) => findBy<JobOut>('/api/upkeep/jobs?archived=all', ref, (j) => j.title, 'upkeep job');
  const findThing = (ref: string) => findBy<{ id: string; name: string }>('/api/upkeep/things?archived=all', ref, (t) => t.name, 'thing');
  const jobLine = (j: JobOut) => `${j.emoji ? `${j.emoji} ` : ''}${j.title} [${j.id}]: ${j.status === 'done' ? 'done' : `${j.status}, due ${j.nextDue}`}${j.lastDone ? `, last done ${j.lastDone.doneOn}` : ', never done'}`;
  const UpkeepJobFields = {
    ...UpkeepJobPatchSchema.omit({ thingId: true, memberId: true, areaId: true, contactId: true }).shape,
    thing: z.string().nullable().optional().describe('Thing name or id (see list_upkeep_things); null for none.'),
    member: z.string().nullable().optional().describe('Who usually does it: member name or id; null for any grown-up.'),
    area: z.string().nullable().optional().describe('Area name or id (see list_upkeep_things); null for none.'),
  };
  const area = async (ref: string | null | undefined) => (ref === undefined ? undefined : !ref ? null : (await resolveExact(app, env, auth, '/api/upkeep/areas', ref, 'area')).id);
  const jobBody = async ({ thing, member, area: a, ...rest }: { thing?: string | null; member?: string | null; area?: string | null } & Record<string, unknown>) => ({
    ...rest, ...(thing !== undefined ? { thingId: thing ? (await findThing(thing)).id : null } : {}), ...(member !== undefined ? { memberId: member ? await resolveMember(app, env, auth, member) : null } : {}), ...(a !== undefined ? { areaId: await area(a) } : {}),
  });
  tool('list_upkeep_jobs', { title: 'List home upkeep jobs', description: "The family's home upkeep jobs (furnace filter, smoke alarms, oil change…), soonest due first, each with its status (overdue, due today, soon within its heads-up days, later, or done for a one-off), next due date and the last time it was done. status: only those; thing/member: name or id.", inputSchema: { status: jsonList(z.array(z.enum(['overdue', 'due', 'soon', 'later', 'done']))).optional(), thing: z.string().optional(), member: z.string().optional(), include_archived: z.boolean().optional() } }, async (a) => {
    const q = new URLSearchParams();
    try {
      if (a.status?.length) q.set('status', a.status.join(','));
      if (a.thing) q.set('thing', (await findThing(a.thing)).id);
      if (a.member) q.set('member', await resolveMember(app, env, auth, a.member));
      if (a.include_archived) q.set('archived', 'all');
    } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'GET', `/api/upkeep/jobs?${q}`);
    if (res.status >= 400) return errorResult(res.json, 'failed to read upkeep jobs');
    const list = res.json as JobOut[];
    return okResult(list.length ? list.slice(0, 20).map(jobLine).join('; ') + (list.length > 20 ? `; and ${list.length - 20} more` : '') : 'No upkeep jobs match.', { jobs: list as unknown as Record<string, unknown>[] });
  });
  tool('get_upkeep_job', { title: 'Get a home upkeep job', description: 'One upkeep job (id or title): its schedule, steps, supplies, who does it, next due date and last time done.', inputSchema: { job: z.string() } }, async ({ job }) => {
    try { const j = await findJob(job); const res = await call(app, env, auth, 'GET', `/api/upkeep/jobs/${encodeURIComponent(j.id)}`); return res.status >= 400 ? errorResult(res.json, 'job not found') : okResult(jobLine(res.json as JobOut), { job: res.json }); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
  });
  tool('create_upkeep_job', { title: 'Add a home upkeep job', description: "Full access: add an upkeep job. repeatKind after (the default: every + unit day/week/month/year from the last time it's done), on (onMonths 1-12 and onDay: every April 15 and October 15) or once (dueOn). startOn: first due date if never done. headsUpDays: how early it shows as due soon. supplies [{name}] go on the shopping list suppliesDays before it's due. chorePoints with a kid as member: it becomes their chore on the day.", inputSchema: { ...UpkeepJobFields, title: z.string().min(1).max(200) } }, async (input) => {
    let b;
    try { b = await jobBody(input); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'POST', '/api/upkeep/jobs', b);
    return res.status >= 400 ? errorResult(res.json, 'failed to add the job') : okResult(`Added to home upkeep: ${jobLine(res.json as JobOut)}`, { job: res.json });
  });
  tool('update_upkeep_job', { title: 'Change a home upkeep job', description: 'Full access: change an upkeep job (id or title): any field of create_upkeep_job; archived true puts it away (its history stays).', inputSchema: { job: z.string(), ...UpkeepJobFields } }, async ({ job, ...input }) => {
    let id, b;
    try { id = (await findJob(job)).id; b = await jobBody(input); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'PATCH', `/api/upkeep/jobs/${encodeURIComponent(id)}`, b);
    return res.status >= 400 ? errorResult(res.json, 'failed to change the job') : okResult(`Saved: ${jobLine(res.json as JobOut)}`, { job: res.json });
  });
  tool('delete_upkeep_job', { title: 'Remove a home upkeep job', description: 'Full access: archive an upkeep job (kept, no more reminders), or with hard: true delete it for good. Its history stays either way.', inputSchema: { job: z.string(), hard: z.boolean().optional() } }, async ({ job, hard }) => {
    let id;
    try { id = (await findJob(job)).id; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    if (hard) { const res = await call(app, env, auth, 'DELETE', `/api/upkeep/jobs/${encodeURIComponent(id)}`); return res.status >= 400 ? errorResult(res.json, 'failed to delete the job') : okResult('Deleted. Its history stays.', { ok: true }); }
    const res = await call(app, env, auth, 'PATCH', `/api/upkeep/jobs/${encodeURIComponent(id)}`, { archived: true });
    return res.status >= 400 ? errorResult(res.json, 'failed to archive the job') : okResult('Archived. update_upkeep_job with archived false brings it back.', { ok: true, job: res.json });
  });
  tool('log_upkeep_done', { title: 'Log a home upkeep job as done', description: 'Mark an upkeep job (id or title) done: doneOn YYYY-MM-DD (default today), member (who did it, name or id), cost in dollars, reading (odometer or hours) with readingUnit mi/km/h, notes. Moves its next due date. Cost, reading and notes need an admin sign-in.', inputSchema: { job: z.string(), doneOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), member: z.string().optional(), cost: z.number().min(0).max(1_000_000).optional().describe('Dollars, like 54.99.'), reading: z.number().int().min(0).optional(), readingUnit: z.enum(['mi', 'km', 'h']).optional(), notes: z.string().max(10_000).optional() } }, async ({ job, member, cost, ...rest }) => {
    let id, memberId;
    try { id = (await findJob(job)).id; memberId = member ? await resolveMember(app, env, auth, member) : undefined; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'POST', `/api/upkeep/jobs/${encodeURIComponent(id)}/done`, { ...rest, ...(memberId ? { memberId } : {}), ...(cost !== undefined ? { costCents: Math.round(cost * 100) } : {}) });
    if (res.status >= 400) return errorResult(res.json, 'failed to log it');
    const r = res.json as { job: JobOut; entry: { doneOn: string } | null; pending?: boolean };
    return okResult(r.entry ? `Done on ${r.entry.doneOn}. ${jobLine(r.job)}` : 'Waiting for a grown-up to approve the chore. The upkeep schedule has not changed.', r as unknown as Record<string, unknown>);
  });
  tool('list_upkeep_history', { title: 'Home upkeep history', description: 'Every time an upkeep job was done, newest first ("when did we last change the furnace filter?"): who, cost (full access), reading and notes. Filter by job or thing (id or name), member, year (YYYY) or search (titles and notes).', inputSchema: { job: z.string().optional(), thing: z.string().optional(), member: z.string().optional(), year: z.string().regex(/^\d{4}$/).optional(), search: z.string().max(200).optional() } }, async (a) => {
    const q = new URLSearchParams({ limit: '200' });
    try {
      if (a.job) q.set('job', (await findJob(a.job)).id);
      if (a.thing) q.set('thing', (await findThing(a.thing)).id);
      if (a.member) q.set('member', await resolveMember(app, env, auth, a.member));
      if (a.year) q.set('year', a.year);
      if (a.search) q.set('q', a.search);
    } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'GET', `/api/upkeep/log?${q}`);
    if (res.status >= 400) return errorResult(res.json, 'failed to read the history');
    const list = res.json as { title: string; doneOn: string; costCents: number | null }[];
    return okResult(list.length ? list.slice(0, 20).map((e) => `${e.doneOn} ${e.title}${e.costCents != null ? ` ($${(e.costCents / 100).toFixed(2)})` : ''}`).join('; ') : 'Nothing logged yet.', { entries: list as unknown as Record<string, unknown>[] });
  });
  tool('list_upkeep_things', { title: 'List things the family looks after', description: 'The things home upkeep tracks (furnace, fridge, the van…) with their room, brand, model, part notes and warranty (full access), plus the areas they sit in.', inputSchema: { include_archived: z.boolean().optional() } }, async ({ include_archived }) => {
    const [things, areas] = await Promise.all([call(app, env, auth, 'GET', `/api/upkeep/things${include_archived ? '?archived=all' : ''}`), call(app, env, auth, 'GET', '/api/upkeep/areas')]);
    if (things.status >= 400) return errorResult(things.json, 'failed to read things');
    const list = things.json as { id: string; name: string; room: string | null }[];
    return okResult(list.length ? list.map((t) => `${t.name}${t.room ? ` (${t.room})` : ''} [${t.id}]`).join('; ') : 'No things yet.', { things: list as unknown as Record<string, unknown>[], areas: areas.json as Record<string, unknown>[] });
  });
  const ThingFields = { ...UpkeepThingPatchSchema.omit({ areaId: true }).shape, area: z.string().nullable().optional().describe('Area name or id; null for none.') };
  tool('create_upkeep_thing', { title: 'Add a thing to look after', description: 'Full access: add a thing for home upkeep: name, room, brand, model, serial, partNotes (what to buy for it), boughtOn, priceCents, warrantyUntil (YYYY-MM-DD), manualUrl, notes.', inputSchema: { ...ThingFields, name: z.string().min(1).max(200) } }, async ({ area: a, ...input }) => {
    let areaId;
    try { areaId = await area(a); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'POST', '/api/upkeep/things', { ...input, ...(areaId !== undefined ? { areaId } : {}) });
    return res.status >= 400 ? errorResult(res.json, 'failed to add the thing') : okResult(`Added a thing to home upkeep: ${(res.json as { name: string }).name}`, { thing: res.json });
  });
  tool('update_upkeep_thing', { title: 'Change a thing', description: 'Full access: change a thing (id or name): any field of create_upkeep_thing; archived true is "Sold or gone" (its jobs go quiet, its history stays).', inputSchema: { thing: z.string(), ...ThingFields } }, async ({ thing, area: a, ...input }) => {
    let id, areaId;
    try { id = (await findThing(thing)).id; areaId = await area(a); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'PATCH', `/api/upkeep/things/${encodeURIComponent(id)}`, { ...input, ...(areaId !== undefined ? { areaId } : {}) });
    return res.status >= 400 ? errorResult(res.json, 'failed to change the thing') : okResult(`Saved: ${(res.json as { name: string }).name}`, { thing: res.json });
  });

  // School: kids by name or id (each must be in school), a subject by id or exact name. Time a kid
  // logs from their own device may wait for a parent's approval (routes/school.ts); a full-access
  // sign-in's log never waits.
  const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`);
  tool('log_school', { title: 'Log school time', description: 'Log school time (homeschool lessons, homework, practice, a field trip) for one kid or several: one entry per kid. kids: names or ids of kids in school. subject: a subject name (Math, Reading…) or id; omit for none. date defaults to today. Fails while School is turned off.', inputSchema: { kids: jsonList(z.array(z.string()).min(1)), subject: z.string().optional(), minutes: z.number().int().min(1).max(1440), date: z.string().regex(DATE_ONLY).optional(), title: z.string().max(200).optional(), notes: z.string().max(2000).optional() } }, async ({ kids, subject, ...rest }) => {
    let memberIds: string[], subjectId: string | undefined;
    try {
      memberIds = await resolveMemberIds(app, env, auth, kids);
      if (subject) subjectId = (await resolveExact(app, env, auth, '/api/school/subjects', subject, 'subject')).id;
    } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'POST', '/api/school/logs', { memberIds, subjectId, ...rest });
    if (res.status >= 400) return errorResult(res.json, 'failed to log school time');
    const logs = (res.json as { logs: { pending: boolean }[] }).logs;
    const waiting = logs.filter((l) => l.pending).length;
    return okResult(`Logged ${hm(rest.minutes)}${subject ? ` of ${subject}` : ''} for ${plural(logs.length, 'kid')}${waiting ? `; ${waiting} waiting for a parent to approve` : ''}.`, { logs });
  });
  tool('get_school_summary', { title: 'School time summary', description: 'Approved school minutes by kid and subject between from and to (YYYY-MM-DD, inclusive; default the last 7 days). kid: only that kid (name or id). Answers "how much math did Maya do this month?". Fails while School is turned off.', inputSchema: { from: z.string().regex(DATE_ONLY).optional(), to: z.string().regex(DATE_ONLY).optional(), kid: z.string().optional() } }, async ({ from, to, kid }) => {
    let only: string | undefined;
    try { if (kid) only = await resolveMember(app, env, auth, kid); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
    const [sum, subjects, members] = await Promise.all([call(app, env, auth, 'GET', `/api/school/summary?${q}`), call(app, env, auth, 'GET', '/api/school/subjects?archived=all'), call(app, env, auth, 'GET', '/api/members')]);
    if (sum.status >= 400) return errorResult(sum.json, 'failed to read school time');
    const data = sum.json as z.infer<typeof SchoolSummarySchema>;
    const rows = data.rows.filter((r) => !only || r.memberId === only);
    const subjectName = new Map(((subjects.json ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
    const memberName = new Map(((members.json ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]));
    const byKid = new Map<string, string[]>();
    for (const r of rows) byKid.set(r.memberId, [...(byKid.get(r.memberId) ?? []), `${r.subjectId ? subjectName.get(r.subjectId) ?? 'a removed subject' : 'no subject'} ${hm(r.minutes)}`]);
    const text = byKid.size ? [...byKid].map(([id, parts]) => `${memberName.get(id) ?? 'A removed member'}: ${parts.join(', ')}`).join('; ') : 'No school time logged.';
    return okResult(`${data.from} to ${data.to}. ${text}`, { ...data, rows });
  });

  // School lunch (school-lunch.ts): what each kid who goes to a school has for lunch on a day, and
  // picking school lunch or packed. Lives in Meals, so it needs Meals on too.
  const lunchText = async (data: z.infer<typeof SchoolLunchSchema>) => {
    const names = new Map((((await call(app, env, auth, 'GET', '/api/members')).json ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]));
    return data.kids.length ? data.kids.map((k) => `${names.get(k.memberId) ?? 'A kid'}: ${k.day !== 'school' && k.day !== 'half' ? 'no school' : k.choice === 'packed' ? 'packed lunch' : `school lunch${k.menu.length ? ` (${k.menu.join(', ')})` : ''}`}`).join('; ') : 'No kids go to a school.';
  };
  tool('get_school_lunch', { title: 'School lunch', description: 'What each kid who goes to a school has for lunch on a day (YYYY-MM-DD, default tomorrow): school lunch (with the menu from Meals) or a packed lunch, and their lunch setting (school, packed, or ask: asked after school the day before). Fails while School or Meals is turned off.', inputSchema: { date: z.string().regex(DATE_ONLY).optional() } }, async ({ date }) => {
    const res = await call(app, env, auth, 'GET', `/api/school/lunch${date ? `?date=${date}` : ''}`);
    if (res.status >= 400) return errorResult(res.json, 'failed to read school lunch');
    const data = res.json as z.infer<typeof SchoolLunchSchema>;
    return okResult(`${data.date}. ${await lunchText(data)}`, data);
  });
  // A kid's school day (routes/school.ts /days, /kids, /lunch; routes/away.ts): what kind of day, the
  // hours, and the ride there and home (the bus, or a grown-up's member id; on a half day home at the
  // half-day time). A kid's own device sees only that kid.
  const DAY_WORDS: Record<string, string> = { school: 'school day', half: 'half day', off: 'no school', weekend: 'no school (not a school day of the week)', summer: 'no school (summer break)' };
  tool('get_school_day', { title: 'School day, bus and pickup', description: "How each kid in school spends a day (YYYY-MM-DD, default today): a school day, a half day (early release) or no school, and why when known (a school calendar event, or a grown-up marked it); school hours; how they get to school and home: by the bus, or which grown-up drops them off or picks them up, and at what time (on a half day, the half-day pickup); lunch (school, packed, or ask), when Meals is on; and whether they're away. Answers \"when does the bus come tomorrow?\" and \"who's picking Leo up on the half day?\". kid: name or id; omit for every kid in school. A kid's own device sees only that kid. Fails while School is turned off.", inputSchema: { kid: z.string().optional(), date: z.string().regex(DATE_ONLY).optional() } }, async ({ kid, date }) => {
    const day = date ?? await todayInHousehold(env);
    const [kidsRes, daysRes, membersRes, awayRes, me, lunchRes] = await Promise.all(['/api/school/kids', `/api/school/days?from=${day}&to=${day}`, '/api/members', `/api/away?from=${day}&to=${day}`, '/api/me', `/api/school/lunch?date=${day}`].map((p) => call(app, env, auth, 'GET', p)));
    if (kidsRes.status >= 400) return errorResult(kidsRes.json, 'failed to read school');
    if (daysRes.status >= 400) return errorResult(daysRes.json, 'failed to read school days');
    const names = new Map(((membersRes.json ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]));
    let kids = kidsRes.json as z.infer<typeof SchoolKidSchema>[];
    const self = me.json as { scope?: string; deviceKind?: string | null; owner?: string | null } | null;
    const owner = self?.scope === 'display' && self.deviceKind === 'kid' && self.owner && self.owner !== 'shared' ? self.owner : null;
    if (owner) kids = kids.filter((k) => k.memberId === owner);
    if (kid) {
      let memberId: string;
      try { memberId = await resolveMember(app, env, auth, kid); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
      kids = kids.filter((k) => k.memberId === memberId);
      if (!kids.length) return errorResult(null, `${names.get(memberId) ?? kid} isn't in school${owner ? ' or this device can only see its own kid' : ''}.`);
    }
    const days = new Map((daysRes.json as { days: z.infer<typeof SchoolDaySchema>[] }).days.map((d) => [d.memberId, d]));
    const away = new Set(((awayRes.status < 400 ? awayRes.json : []) as { people: { memberId: string; effectiveFrom: string | null; effectiveTo: string | null }[] }[]).flatMap((p) => p.people).filter((p) => p.effectiveFrom && p.effectiveTo && p.effectiveFrom <= day && p.effectiveTo >= day).map((p) => p.memberId));
    const lunch = lunchRes.status < 400 ? new Map((lunchRes.json as z.infer<typeof SchoolLunchSchema>).kids.map((k) => [k.memberId, k])) : null;
    const ride = (by: string | null, time: string | null) => (by ? { by, name: by === 'bus' ? null : names.get(by) ?? null, time } : null);
    const out = kids.map((k) => {
      const d = days.get(k.memberId), kind = d?.kind ?? 'school', on = kind === 'school' || kind === 'half', half = kind === 'half', l = lunch?.get(k.memberId);
      return {
        memberId: k.memberId, name: names.get(k.memberId) ?? null, day: kind, reason: d?.reason ?? null, marked: d?.marked ?? false, last: d?.last ?? false,
        start: on ? k.dayStart : null, end: on ? (half ? k.halfDayEnd : k.dayEnd) : null,
        toSchool: on ? ride(k.toSchoolBy, k.toSchoolTime) : null, home: on ? ride(k.fromSchoolBy, half ? k.halfFromSchoolTime : k.fromSchoolTime) : null,
        ...(l ? { lunch: { setting: l.lunch, choice: l.choice } } : {}), away: away.has(k.memberId),
      };
    });
    const leg = (r: ReturnType<typeof ride>, there: boolean) => !r ? '' : r.by === 'bus' ? ` ${there ? 'To school' : 'Home'}: the bus${r.time ? ` at ${r.time}` : ''}.` : ` ${there ? 'To school' : 'Home'}: ${r.name ?? 'a grown-up'} ${there ? 'drops off' : 'picks up'}${r.time ? ` at ${r.time}` : ''}.`;
    const text = out.length ? out.map((k) => {
      const why = k.marked ? ' (a grown-up marked it)' : k.reason ? ` (${k.reason})` : '';
      const hours = k.start && k.end ? `, ${k.start} to ${k.end}` : k.end ? `, out at ${k.end}` : '';
      return `${k.name ?? 'A kid'}: ${DAY_WORDS[k.day]}${why}${hours}.${k.away ? ' Away that day.' : ''}${leg(k.toSchool, true)}${leg(k.home, false)}${k.lunch && (k.day === 'school' || k.day === 'half') ? ` ${k.lunch.choice === 'packed' ? 'Packed lunch' : 'School lunch'}.` : ''}${k.last ? ' Last day of school.' : ''}`;
    }).join(' ') : 'No kids are in school.';
    return okResult(`${day}. ${text}`, { date: day, kids: out });
  });
  tool('set_school_lunch', { title: 'Pick school lunch or packed', description: "Pick school lunch or a packed lunch for a kid who goes to a school on a day (default tomorrow). A packed lunch shows in Meals and gives whoever packs a chore. A kid's own sign-in picks only for that kid, and only until that morning's cutoff. kid: name or id.", inputSchema: { kid: z.string(), choice: z.enum(['school', 'packed']), date: z.string().regex(DATE_ONLY).optional() } }, async ({ kid, choice, date }) => {
    let memberId: string;
    try { memberId = await resolveMember(app, env, auth, kid); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const day = date ?? shiftDay(await todayInHousehold(env), 1);
    const res = await call(app, env, auth, 'PUT', `/api/school/lunch/${encodeURIComponent(memberId)}/${day}`, { choice });
    if (res.status >= 400) return errorResult(res.json, 'failed to pick the lunch');
    return okResult(`Saved: ${choice === 'packed' ? 'packed lunch' : 'school lunch'} on ${day}.`, res.json as z.infer<typeof SchoolLunchSchema>);
  });

  tool('get_school_grades', { title: 'Report card grades', description: "Full access: a kid's report card grades by term and subject for a school year (year: its first calendar year, 2026 for 2026-27; default the kid's current school year, which starts on their school year start). kid: name or id.", inputSchema: { kid: z.string(), year: z.number().int().optional() } }, async ({ kid, year }) => {
    let memberId: string;
    try { memberId = await resolveMember(app, env, auth, kid); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const today = await todayInHousehold(env);
    const kidRow = ((await call(app, env, auth, 'GET', '/api/school/kids')).json as { memberId: string; yearStart?: string }[] | null)?.find((k) => k.memberId === memberId);
    const y = year ?? schoolYearOf(today, kidRow?.yearStart);
    const [res, subjects] = await Promise.all([call(app, env, auth, 'GET', `/api/school/grades?memberId=${encodeURIComponent(memberId)}&year=${y}`), call(app, env, auth, 'GET', '/api/school/subjects?archived=all')]);
    if (res.status >= 400) return errorResult(res.json, 'failed to read grades');
    const grades = res.json as z.infer<typeof SchoolGradeSchema>[];
    const name = new Map(((subjects.json ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
    const text = grades.length ? grades.map((g) => `Term ${g.term} ${name.get(g.subjectId) ?? 'a removed subject'}: ${g.grade}`).join('; ') : 'No grades saved.';
    return okResult(`${y}-${String((y + 1) % 100).padStart(2, '0')}. ${text}`, { grades });
  });

  // Outings: an outing by id or its exact title (or the one title containing it); a category by id or name.
  type OutingOut = { id: string; title: string; kind: string; startsOn: string | null; endsOn: string | null; startTime: string | null; priceCents: number | null; interest: { memberId: string; level: string }[]; calendarEventId: string | null };
  const findOuting = async (ref: string): Promise<OutingOut> => {
    const res = await call(app, env, auth, 'GET', '/api/outings?past=all&archived=all');
    if (res.status >= 400) throw new MemberResolutionError(String((res.json as { error?: string })?.error ?? 'failed to read outings'));
    const all = res.json as OutingOut[];
    const q = ref.trim().toLowerCase();
    const byId = all.filter((o) => o.id === ref);
    const exact = all.filter((o) => o.title.toLowerCase() === q);
    const some = all.filter((o) => o.title.toLowerCase().includes(q));
    const hits = byId.length ? byId : exact.length ? exact : some;
    if (hits.length === 1) return hits[0];
    throw new MemberResolutionError(hits.length ? `"${ref}" matches ${hits.length} outings (${hits.slice(0, 5).map((o) => `"${o.title}"`).join(', ')}); use the id` : `no outing with id or title "${ref}"`);
  };
  const outingCategory = async (ref: string | null | undefined): Promise<string | null | undefined> => {
    if (ref === undefined || ref === null || ref === '') return ref === undefined ? undefined : null;
    return (await resolveExact(app, env, auth, '/api/outing-categories', ref, 'outing category')).id;
  };
  const when = (o: OutingOut) => (o.kind === 'place' ? 'any time' : !o.startsOn ? 'date not announced' : o.endsOn ? `${o.startsOn} to ${o.endsOn}` : `${o.startsOn}${o.startTime ? ` ${o.startTime}` : ''}`);
  const line = (o: OutingOut) => `${o.title} (${when(o)}${o.priceCents === 0 ? ', free' : ''}${o.interest.length ? `, ${o.interest.filter((i) => i.level === 'really').length} ⭐ ${o.interest.filter((i) => i.level === 'interested').length} 👀` : ''})`;
  const OutingFields = {
    ...OutingPatchSchema.omit({ categoryId: true, memberIds: true, audience: true }).shape,
    category: z.string().nullable().optional().describe('Category id or name (see list_outing_categories); null for none.'),
    audience: jsonList(z.array(z.enum(['kids', 'family', 'grownups']))).optional().describe('Who it is for: kids (with ageMin/ageMax), family, grownups.'),
    members: jsonList(z.array(z.string())).optional().describe('Specific people it is for, by name or id (not who is interested).'),
  };
  const outingBody = async ({ category, members, ...rest }: { category?: string | null; members?: string[] } & Record<string, unknown>) => ({
    ...rest, ...(category !== undefined ? { categoryId: await outingCategory(category) } : {}), ...(members ? { memberIds: await resolveMemberIds(app, env, auth, members) } : {}),
  });
  tool(
    'list_outings',
    { title: 'List outings', description: 'The family\'s Outings: things to do (kind upcoming: a date, a run like "open all October", or a date not announced yet) and places to go any time (kind place), soonest first, each with who marked interest (interested 👀 or really ⭐, member ids; see get_household) and its calendar event once added. Filters: from/to (on in that window), for (member names or ids, by the "for me" rule: named, kids by age range, family, grown-ups; or kids/family/grownups), interested_by (names or ids, or "any"), really_only, free, max_price (dollars), category (names or ids), past (true: only past ones), include_archived ("Not for us"). A kid\'s own device never sees grown-ups-only outings.', inputSchema: { kind: z.enum(['upcoming', 'place']).optional(), from: z.string().optional(), to: z.string().optional(), for: jsonList(z.array(z.string())).optional(), interested_by: jsonList(z.array(z.string())).optional(), really_only: z.boolean().optional(), free: z.boolean().optional(), max_price: z.number().min(0).optional(), category: jsonList(z.array(z.string())).optional(), past: z.boolean().optional(), include_archived: z.boolean().optional() } },
    async (a) => {
      const q = new URLSearchParams();
      try {
        if (a.kind) q.set('kind', a.kind); if (a.from) q.set('from', a.from); if (a.to) q.set('to', a.to);
        if (a.for?.length) q.set('for', (await Promise.all(a.for.map((f) => (['kids', 'family', 'grownups'].includes(f) ? f : resolveMember(app, env, auth, f))))).join(','));
        if (a.interested_by?.length) q.set('interestedBy', (await Promise.all(a.interested_by.map((f) => (f === 'any' ? f : resolveMember(app, env, auth, f))))).join(','));
        if (a.category?.length) q.set('category', (await Promise.all(a.category.map((c) => outingCategory(c)))).join(','));
      } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
      if (a.really_only) q.set('reallyOnly', 'true'); if (a.free) q.set('free', 'true'); if (a.max_price !== undefined) q.set('maxPrice', String(Math.round(a.max_price * 100)));
      if (a.past) q.set('past', 'true'); if (a.include_archived) q.set('archived', 'all');
      const res = await call(app, env, auth, 'GET', `/api/outings?${q}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read outings');
      const list = res.json as OutingOut[];
      return okResult(list.length ? list.slice(0, 15).map(line).join('; ') + (list.length > 15 ? `; and ${list.length - 15} more` : '') : 'No outings match.', { outings: list as unknown as Record<string, unknown>[] });
    },
  );
  tool('get_outing', { title: 'Get an outing', description: 'One outing or place (id or title), with who marked it, its tickets and buy-by dates, and its calendar event.', inputSchema: { outing: z.string() } }, async ({ outing }) => {
    try { const o = await findOuting(outing); const res = await call(app, env, auth, 'GET', `/api/outings/${encodeURIComponent(o.id)}`); return res.status >= 400 ? errorResult(res.json, 'outing not found') : okResult(line(res.json as OutingOut), { outing: res.json }); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
  });
  tool('create_outing', { title: 'Add an outing', description: 'Add something to do (kind upcoming, the default: startsOn YYYY-MM-DD, or left out when the date is not announced; endsOn for a run) or a place to go any time (kind place). priceCents 0 = free. ticketsOnSaleAt (ISO time) and buyBy (YYYY-MM-DD) are shown on the outing.', inputSchema: { ...OutingFields, title: z.string().min(1).max(200) } }, async (input) => {
    let b: Record<string, unknown>;
    try { b = await outingBody(input); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'POST', '/api/outings', b);
    return res.status >= 400 ? errorResult(res.json, 'failed to add the outing') : okResult(`Added to outings: ${line(res.json as OutingOut)}`, { outing: res.json });
  });
  tool('update_outing', { title: 'Change an outing', description: 'Change an outing or place (id or title): any field of create_outing; visitStatus been and lastVisitedOn for a place you went to; gotTickets; archived true is "Not for us".', inputSchema: { outing: z.string(), ...OutingFields } }, async ({ outing, ...input }) => {
    let id: string, b: Record<string, unknown>;
    try { id = (await findOuting(outing)).id; b = await outingBody(input); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'PATCH', `/api/outings/${encodeURIComponent(id)}`, b);
    return res.status >= 400 ? errorResult(res.json, 'failed to change the outing') : okResult(`Saved: ${line(res.json as OutingOut)}`, { outing: res.json });
  });
  tool('delete_outing', { title: 'Remove an outing', description: 'Full access: mark an outing "Not for us" (archived, kept), or with hard: true delete it and its interest marks for good. Its calendar event stays either way.', inputSchema: { outing: z.string(), hard: z.boolean().optional() } }, async ({ outing, hard }) => {
    let id: string;
    try { id = (await findOuting(outing)).id; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    if (hard) { const res = await call(app, env, auth, 'DELETE', `/api/outings/${encodeURIComponent(id)}`); return res.status >= 400 ? errorResult(res.json, 'failed to delete the outing') : okResult('Deleted.', { ok: true }); }
    const res = await call(app, env, auth, 'PATCH', `/api/outings/${encodeURIComponent(id)}`, { archived: true });
    return res.status >= 400 ? errorResult(res.json, 'failed to remove the outing') : okResult('Marked "Not for us". It\'s kept; update_outing with archived false brings it back.', { ok: true, outing: res.json });
  });
  tool('mark_outing_interest', { title: 'Mark interest in an outing', description: "Set how much a family member wants to go: interested (👀), really (⭐ really want to go, which gets reminders) or none to clear.", inputSchema: { outing: z.string(), member: z.string().describe('Member name (case-insensitive) or id.'), level: z.enum(['none', 'interested', 'really']) } }, async ({ outing, member, level }) => {
    let id: string, memberId: string;
    try { id = (await findOuting(outing)).id; memberId = await resolveMember(app, env, auth, member); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'PUT', `/api/outings/${encodeURIComponent(id)}/interest`, { memberId, level: level === 'none' ? null : level });
    return res.status >= 400 ? errorResult(res.json, 'failed to mark interest') : okResult(`Marked. ${line(res.json as OutingOut)}`, { outing: res.json });
  });
  tool('add_outing_to_calendar', { title: 'Add an outing to the calendar', description: 'Full access: put an outing on the family calendar as a normal event in the "🎟 Outing" category, linked both ways. date: first day (needed for a run or an undated outing); endDate: last day, inclusive for all-day events (left out: date); timed visits spanning days require endTime; startTime/endTime HH:MM (null for all day; left out: the outing\'s); calendarId (left out: the default calendar); members going (names or ids; left out: who ⭐ it and who it\'s for).', inputSchema: { outing: z.string(), ...OutingCalendarInputSchema.omit({ memberIds: true }).shape, members: jsonList(z.array(z.string())).optional() } }, async ({ outing, members, ...input }) => {
    let id: string, memberIds: string[] | undefined;
    try { id = (await findOuting(outing)).id; memberIds = members ? await resolveMemberIds(app, env, auth, members) : undefined; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    const res = await call(app, env, auth, 'POST', `/api/outings/${encodeURIComponent(id)}/calendar`, { ...input, ...(memberIds ? { memberIds } : {}) });
    return res.status >= 400 ? errorResult(res.json, 'failed to add it to the calendar') : okResult(`On the calendar: ${(res.json as { calendarEventStart: string }).calendarEventStart}`, { outing: res.json });
  });
  tool('suggest_outings', { title: 'Suggest outings', description: 'Ideas from the family\'s Outings, by simple rules (no AI): this weekend (ranked by who ⭐ or 👀 it, family and free first, leaving out ones that clash with busy events), an open stretch on the weekend, rain (indoor ideas from the forecast), nothing planned next weekend, free things, next month, date night (grown-ups), places not visited in a while, and a surprise pick. Also returns the weekend\'s open time and the forecast, so you can answer asks like "something for Leo on a rainy Sunday under $20" in your own words. when: this_weekend, next_weekend or next_month narrows the cards; for: names or ids ("for me" rule); free_only.', inputSchema: { when: z.enum(['this_weekend', 'next_weekend', 'next_month']).optional(), for: jsonList(z.array(z.string())).optional(), free_only: z.boolean().optional() } }, async ({ when, for: forWho, free_only }) => {
    const q = new URLSearchParams();
    try { if (forWho?.length) q.set('for', (await resolveMemberIds(app, env, auth, forWho)).join(',')); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'lookup failed'); }
    if (free_only) q.set('free', 'true');
    const res = await call(app, env, auth, 'GET', `/api/outings/ideas?${q}`);
    if (res.status >= 400) return errorResult(res.json, 'failed to read ideas');
    const data = res.json as { ideas: { key: string; title: string; note: string | null; outingIds: string[] }[]; outings: { id: string; title: string }[] } & Record<string, unknown>;
    const keep = (k: string) => !when || (when === 'this_weekend' ? k === 'weekend' || k === 'rain' || k.startsWith('open-') : when === 'next_weekend' ? k === 'next-weekend' : k === 'next-month');
    const ideas = data.ideas.filter((i) => keep(i.key));
    const title = new Map(data.outings.map((o) => [o.id, o.title]));
    return okResult(ideas.length ? ideas.map((i) => `${i.title}${i.note ? ` (${i.note})` : ''}: ${i.outingIds.map((id) => title.get(id)).join(', ')}`).join('; ') : 'No ideas right now: add some outings first.', { ...data, ideas });
  });
  tool('import_outing', { title: 'Add an outing from a link or a flyer', description: "Full access: add an outing from a web page (its schema.org Event, or a place to visit like a park or museum; an Apple or Google Maps link is a place to visit) or a flyer's or invite's text (its name, date, time, place, cost like \"$15\" or \"free\", ticket dates like \"tickets on sale Oct 1\" or \"register by Oct 3\", and ages like \"ages 7-10\"; \"Cost:\", \"Ends:\", \"Tickets:\" and \"Ages:\" lines help). Check first: preview true (the default) answers with what would be saved (preview.lines, preview.outing) and saves nothing; show it to the person, then call again with preview false (a link: with preview.token) to save. An outing with the same name on the same day (a place: the same name) only gets its empty fields filled in. To change fields before saving, send outing (preview.outing, changed) instead of url and text.", inputSchema: {
    url: z.string().max(5000).optional(), text: z.string().max(100000).optional(), outing: OutingPatchSchema.optional(), preview: z.boolean().optional().describe('Default true.'), token: z.string().max(100).optional(),
  } }, async ({ preview, ...input }) => {
    const res = await call(app, env, auth, 'POST', '/api/share', { kind: 'outing', ...input, preview: preview ?? true });
    return res.status >= 400 ? errorResult(res.json, 'failed to read the outing') : okResult((res.json as { summary: string }).summary, res.json as Record<string, unknown>);
  });
  tool('list_outing_categories', { title: 'List outing categories', description: "Outings' categories (Food, Music, Outdoors & nature…), for picking one by name.", inputSchema: {} }, async () => {
    const res = await call(app, env, auth, 'GET', '/api/outing-categories');
    return res.status >= 400 ? errorResult(res.json, 'failed to read categories') : okResult((res.json as { name: string; emoji: string | null }[]).map((c) => `${c.emoji ?? ''} ${c.name}`.trim()).join(', '), { categories: res.json as Record<string, unknown>[] });
  });

  tool(
    'list_newscast',
    {
      title: 'List Newscast',
      description: "Newscast: what the family did and shared, newest first, grouped per person per day (chores finished, rewards given, new photos and drawings, books finished, memories, birthdays, announcements) with their reactions. Never health, journals, check-ins or points. Good for reading the week back.",
      inputSchema: {
        days: z.number().int().min(1).max(30).optional().describe('How many days (default 7, ending today, or the day before `before`).'),
        before: z.string().optional().describe('YYYY-MM-DD: only days before this one (for earlier days, up to 30 back).'),
      },
    },
    async ({ days, before }) => {
      const qs = new URLSearchParams({ ...(days ? { days: String(days) } : {}), ...(before ? { before } : {}) });
      const res = await call(app, env, auth, 'GET', `/api/newscast?${qs}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read Newscast');
      const feed = res.json as { from: string; to: string; items: { title: string; date: string }[] };
      const summary = feed.items.slice(0, 5).map((i) => `${i.title} (${i.date})`).join('; ') || 'nothing yet';
      return okResult(`${plural(feed.items.length, 'item')} from ${feed.from} to ${feed.to}: ${summary}.`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'get_on_this_day',
    {
      title: 'Get On this day',
      description: "The family's own On this day: memories (headlines only), family photos, drawings and finished books from today's date in earlier years, newest first. Never health, journals or check-ins. Good for \"what were we doing a year ago?\"",
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/on-this-day');
      if (res.status >= 400) return errorResult(res.json, 'failed to read On this day');
      const r = res.json as { items: { title: string; detail: string | null; yearsAgo: number }[] };
      const summary = r.items.slice(0, 5).map((i) => `${i.yearsAgo === 1 ? '1 year ago' : `${i.yearsAgo} years ago`}: ${i.title}${i.detail ? ` ${i.detail}` : ''}`).join('; ') || 'nothing from this day in earlier years';
      return okResult(`${summary}.`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'get_together_goal',
    {
      title: 'Get the together goal',
      description: "This week's together goal: the chores the whole family has done together toward its weekly goal, how many are left, the reward the family agreed on and how many weeks in a row it met the goal; plus each person's chores this week beside their own best week (personal best). Never a ranking. Good for \"how close are we to our goal?\"",
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/together');
      if (res.status === 404) return okResult('The together goal and personal best are turned off.', { from: '', to: '', goal: null, best: null });
      if (res.status >= 400) return errorResult(res.json, 'failed to read the together goal');
      const g = (res.json as { goal: { chores: number; done: number; met: boolean; reward: string | null; streak: number } | null }).goal;
      const text = !g ? 'The together goal is off.'
        : g.met ? `Goal met: ${g.done} of ${g.chores} chores this week${g.reward ? ` (${g.reward})` : ''}; ${g.streak} weeks in a row.`
        : `${g.done} of ${g.chores} chores this week, ${g.chores - g.done} to go${g.reward ? ` for ${g.reward}` : ''}.`;
      return okResult(text, res.json as Record<string, unknown>);
    },
  );

  tool(
    'get_our_week',
    {
      title: 'Get Our week',
      description: "Our week: the family's last full week in counts (chores done, dinners cooked at home, books finished, pictures added, outings, rewards picked, pets looked after) plus a look at the week ahead. People's counts are in the family's member order, never a ranking. Never health, check-ins, journals or insights. Good for \"how was our week?\"",
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/our-week');
      if (res.status >= 400) return errorResult(res.json, 'failed to read Our week');
      const w = res.json as { from: string; to: string; chores: { done: number } | null; dinners: number | null; books: { finished: number } | null; pictures: number | null; outings: number | null };
      const parts = [w.chores && `${w.chores.done} chores done`, w.dinners && `${w.dinners} dinners cooked at home`, w.books && `${w.books.finished} books finished`, w.pictures && `${w.pictures} photos and drawings`, w.outings && `${w.outings} outings`].filter(Boolean);
      return okResult(`${w.from} to ${w.to}: ${parts.join(', ') || 'a quiet week'}.`, res.json as Record<string, unknown>);
    },
  );

  tool(
    'get_question_of_the_day',
    {
      title: 'Get the question of the day',
      description: "Today's family question of the day (the same on every screen), everyone's answers so far, and a family trivia question built from what Newscast shows (a book someone finished, a dinner cooked). No scores. Good for \"what's today's question?\" at the dinner table.",
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/questions/today');
      if (res.status >= 400) return errorResult(res.json, 'failed to read the question of the day');
      const q = res.json as { question: { text: string } | null; answers: unknown[] };
      return okResult(q.question ? `${q.question.text} (${q.answers.length} answered)` : 'Question of the day is off.', res.json as Record<string, unknown>);
    },
  );

  tool(
    'list_notifications',
    {
      title: 'List notifications',
      description: 'Recent notifications Kinwall sent (event reminders, daily summaries, chore nudges, list updates, messages), newest first - the same feed as the bell in the app.',
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional().describe('Default 20.'),
        before: z.string().optional().describe('ISO time: only notifications older than this.'),
      },
    },
    async ({ limit, before }) => {
      const qs = new URLSearchParams({ limit: String(limit ?? 20), ...(before ? { before } : {}) });
      const res = await call(app, env, auth, 'GET', `/api/notifications?${qs}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list notifications');
      const rows = res.json as { at: string; title: string }[];
      const summary = rows.slice(0, 5).map((n) => `${n.title} (${n.at})`).join('; ') || 'none';
      return okResult(`${plural(rows.length, 'notification')}: ${summary}.`, { notifications: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'set_list_item_done',
    {
      title: 'Set list item done',
      description: 'Mark a list item done or not done. Marking it done ticks all its steps; not done unticks them. On a pantry list, done means used up; with the list\'s restock on, that also adds it to the grocery list (and not done takes it back off).',
      inputSchema: { listId: z.string(), itemId: z.string(), done: z.boolean() },
    },
    async ({ listId, itemId, done }) => {
      const res = await call(app, env, auth, 'PATCH', `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`, { done });
      if (res.status >= 400) return errorResult(res.json, 'failed to update item');
      return okResult(done ? 'Marked item done.' : 'Marked item not done.', { item: res.json as Record<string, unknown> });
    },
  );

  tool(
    'move_list_items',
    {
      title: 'Move list items',
      description: 'Move items to another list of the same type (to-do, reusable, Groceries or Shopping lists; e.g. from Groceries to another Groceries list). Each keeps everything on it: notes, steps, assignee, due date, store and aisle, discussion and the meals it was added for.',
      inputSchema: {
        list: z.string().describe('The list they are on: id or name.'),
        items: jsonList(z.array(z.string())).describe('Item ids (from get_list) or titles (case ignored).'),
        toList: z.string().describe('The list to move them to: id or name.'),
      },
    },
    async ({ list, items, toList }) => {
      let from: string, to: string;
      try {
        from = (await resolveList(app, env, auth, list)).id;
        to = (await resolveList(app, env, auth, toList)).id;
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'list lookup failed');
      }
      const detail = await call(app, env, auth, 'GET', `/api/lists/${encodeURIComponent(from)}?suggestions=false`);
      if (detail.status >= 400) return errorResult(detail.json, 'failed to read the list');
      const onList = (detail.json as { items: { id: string; title: string }[] }).items;
      const itemIds: string[] = [];
      for (const it of items) {
        const found = onList.find((i) => i.id === it) ?? onList.find((i) => i.title.toLowerCase() === it.trim().toLowerCase());
        if (!found) return errorResult(null, `"${it}" is not on that list.`);
        itemIds.push(found.id);
      }
      const res = await call(app, env, auth, 'POST', `/api/lists/${encodeURIComponent(from)}/items/move`, { itemIds, toListId: to });
      if (res.status >= 400) return errorResult(res.json, 'failed to move items');
      const moved = res.json as { title: string }[];
      return okResult(`Moved ${moved.map((i) => i.title).join(', ')}.`, { items: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'set_step_done',
    {
      title: 'Set step done',
      description: 'Tick or untick one step of a list item (step ids come from get_list). Ticking the last open step completes the item; unticking a step of a done item re-opens it.',
      inputSchema: { list: z.string().describe('List id or name.'), itemId: z.string(), stepId: z.string(), done: z.boolean() },
    },
    async ({ list, itemId, stepId, done }) => {
      let listId: string;
      try {
        listId = (await resolveList(app, env, auth, list)).id;
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'list lookup failed');
      }
      const res = await call(app, env, auth, 'PATCH', `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/steps/${encodeURIComponent(stepId)}`, { done });
      if (res.status >= 400) return errorResult(res.json, 'failed to update step');
      const item = res.json as { title: string; done: boolean; stepsDone: number; stepsTotal: number };
      const progress = `${item.stepsDone} of ${item.stepsTotal} steps done`;
      return okResult(`"${item.title}": ${progress}${item.done ? ' - item complete.' : '.'}`, { item: res.json as Record<string, unknown> });
    },
  );

  // The pantry: food at home on pantry lists, with use-by dates (routes/pantry.ts).
  const pantryQuery = async (days: number | undefined, list: string | undefined, extra: Record<string, string> = {}) => {
    const query = new URLSearchParams(extra);
    if (days !== undefined) query.set('days', String(days));
    if (list) query.set('listId', (await resolveList(app, env, auth, list)).id);
    return query;
  };
  const useByText = (i: { title: string; useBy: string | null; daysLeft: number | null; kept: string | null; quantity: string | null }) => {
    const when = i.daysLeft === null ? 'no date' : i.daysLeft < 0 ? `expired ${i.useBy}` : i.daysLeft === 0 ? 'use today' : i.daysLeft === 1 ? 'use by tomorrow' : `use by ${i.useBy}`;
    return `${i.title}${i.quantity ? ` (${i.quantity})` : ''}: ${when}${i.kept ? `, ${i.kept}` : ''}`;
  };
  const pantryDays = z.number().int().min(0).max(365).optional().describe('Expiring means a use-by date within this many days (0: today and anything past it). Default 7.');
  const pantryList = z.string().optional().describe('Only this pantry list (id or name). Default: every pantry list.');

  tool(
    'get_expiring_food',
    {
      title: 'Get expiring food',
      description: 'Food to use soon: open items on the family\'s pantry lists whose use-by date is within `days`, soonest first, expired ones included (status expired, today, soon = within 3 days, later). Each has where it\'s kept and its item id; mark one used up with set_list_item_done, or change its date with update_list_item (dueDate).',
      inputSchema: { days: pantryDays, list: pantryList },
    },
    async ({ days, list }) => {
      let query: URLSearchParams;
      try { query = await pantryQuery(days, list); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'list lookup failed'); }
      const res = await call(app, env, auth, 'GET', `/api/pantry/expiring?${query}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read the pantry');
      const data = res.json as { days: number; items: Parameters<typeof useByText>[0][] };
      return okResult(data.items.length ? `${data.items.length} to use within ${plural(data.days, 'day')}: ${data.items.map(useByText).join('; ')}.` : `Nothing in the pantry expires within ${plural(data.days, 'day')}.`, data as unknown as Record<string, unknown>);
    },
  );

  tool(
    'get_recent_pantry',
    {
      title: 'Get food just put away',
      description: 'What came into the pantry lately, like receipts: open food on the pantry lists (occasions too) got on in the last `days` (default 14), one receipt per day and who added it (a grocery order a store sync added, or what someone put away), newest first. To set some aside for a holiday, a party or a trip, make an occasion with create_list (kind pantry, startsOn, endsOn) or pick one from list_lists (a pantry list with endsOn), then move_list_items from the list each came from. Items already on an occasion show its name as listName.',
      inputSchema: { days: z.number().int().min(1).max(60).optional().describe('How many days back, today included. Default 14.') },
    },
    async ({ days }) => {
      const res = await call(app, env, auth, 'GET', `/api/pantry/recent${days ? `?days=${days}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read the pantry');
      const data = res.json as { receipts: { gotOn: string; addedBy: { label?: string } | null; items: { title: string; listName: string }[] }[] };
      return okResult(data.receipts.length
        ? data.receipts.map((r) => `${r.gotOn}${r.addedBy?.label ? ` (${r.addedBy.label})` : ''}: ${r.items.map((i) => `${i.title} [${i.listName}]`).join(', ')}`).join('\n')
        : 'Nothing was put in the pantry lately.', data as unknown as Record<string, unknown>);
    },
  );

  tool(
    'suggest_meals_from_pantry',
    {
      title: 'Suggest meals from the pantry',
      description: 'What to eat to use up food before it expires. Ranks the family\'s own meal recipes by the expiring pantry items they use (sooner counts more), with which items each uses, what else it uses from the pantry, and what\'s missing (salt, pepper, oil and water are assumed). Optional `similar` lists other recipes that use the same main food as an expiring item. Present them separately as ideas. When planning one, omit pantryItemIds and do not claim the pantry item replaces the recipe ingredient. `unmatched` lists expiring items no suggested recipe uses: suggest new ideas for those yourself (simple, family-friendly, using what the pantry has), and if the family likes one, save it with create_recipe. To put a meal on the plan use create_meal (recipeId, date, slot, pantryItemIds from the suggestion’s uses, excluding food set aside for an occasion); to buy what\'s missing use add_list_items on the Groceries list. Expired items are listed too: say so plainly and let the family decide whether they are still good.',
      inputSchema: { days: pantryDays, limit: z.number().int().min(1).max(50).optional().describe('How many recipes. Default 10.'), list: pantryList },
    },
    async ({ days, limit, list }) => {
      let query: URLSearchParams;
      try { query = await pantryQuery(days, list, limit !== undefined ? { limit: String(limit) } : {}); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'list lookup failed'); }
      const res = await call(app, env, auth, 'GET', `/api/pantry/suggestions?${query}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to suggest meals');
      const data = res.json as { days: number; expiring: unknown[]; similar?: { recipe: { name: string }; item: { title: string; status: string | null }; ingredient: string }[]; suggestions: { recipe: { name: string }; uses: { title: string; daysLeft: number | null }[]; missing: string[] }[]; unmatched: Parameters<typeof useByText>[0][] };
      if (!data.expiring.length) return okResult(`Nothing in the pantry expires within ${plural(data.days, 'day')}.`, data as unknown as Record<string, unknown>);
      const lines = data.suggestions.map((s, n) => `${n + 1}. ${s.recipe.name}: uses ${s.uses.map((u) => u.title).join(', ')}${s.missing.length ? `; needs ${s.missing.join(', ')}` : '; nothing to buy'}`);
      const similar = data.similar?.map(s => `- ${s.recipe.name}: Uses ${s.ingredient}, like your ${s.item.title}${s.item.status === 'expired' ? ' (expired)' : ''}`);
      const rest = data.unmatched.length ? `No saved recipe uses: ${data.unmatched.map(useByText).join('; ')}.` : '';
      return okResult([lines.length ? `Recipes that use up what's expiring:\n${lines.join('\n')}` : 'None of the saved recipes use what\'s expiring.', similar?.length ? `Similar food:\n${similar.join('\n')}` : '', rest].filter(Boolean).join('\n'), data as unknown as Record<string, unknown>);
    },
  );

  // A ready-made request for assistants that show prompts (a slash command in some clients).
  server.registerPrompt('tag_my_recipes', {
    title: 'Tag my recipes', description: 'Review the family’s recipes and propose useful tags before saving anything.',
  }, () => ({ messages: [{ role: 'user', content: { type: 'text', text: 'Help our family tag our recipes. Call list_recipe_tags and list_recipes, then find recipes without tags and call suggest_recipe_tags for each one. Prefer our existing tags first. Propose new tags only when clearly useful across several recipes, and explain why. Show the recipe names, proposed tags and reasons in a short review. Ask the person before saving any changes. After approval, use update_recipe with tagIds, preserving any tags already on each recipe. New tag ideas need to be created by a grown-up in Manage tags before using their IDs. Use only the access the connected tools allow; read access does not allow saving.' } }] }));
  server.registerPrompt(
    'use_it_up',
    {
      title: 'Use it up',
      description: 'Plan meals around the food that expires soonest.',
      argsSchema: { days: z.string().regex(/^\d{1,3}$/).optional().describe('Look this many days ahead (default 7).') },
    },
    ({ days }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Help our family use up food before it goes bad. Call suggest_meals_from_pantry${days ? ` with days ${days}` : ''}. Then suggest what to eat over the next few days: start with whatever expires first, prefer our own recipes, and for expiring food none of them use, suggest a few simple, kid-friendly ideas. If the tool returns similar food, show those recipes separately as ideas and plan them without pantry links. Say plainly if something has already expired so we can check it. Keep it short. Ask before planning a meal (create_meal), saving a new recipe (create_recipe) or adding missing ingredients to the grocery list (add_list_items).`,
        },
      }],
    }),
  );

  tool(
    'update_list',
    {
      title: 'Update list',
      description: `Change a list: rename it, switch its kind (${KIND_DOC}), emoji, owners, item sort order, grouping, whether checked items stay in place, make it its type's default list, or archive it. Only provided fields change.`,
      inputSchema: {
        list: z.string().describe('List id or name.'),
        name: z.string().optional(),
        kind: z.enum(['groceries', 'shopping', 'todo', 'reusable', 'pantry']).optional(),
        emoji: z.string().optional(),
        members: jsonList(z.array(z.string())).optional().describe('Owner member names or ids; [] = the whole family.'),
        sortBy: z.enum(['manual', 'added', 'due', 'priority', 'alpha', 'aisle']).optional().describe(SORT_BY_DOC),
        groupBy: z.enum(['store', 'category', 'aisle', 'none']).optional().describe('Group items under store, category or aisle headings, or none. Shopping lists group by aisle, store or none (category reads as aisle there); category is for to-do, reusable and pantry lists (on a pantry list, where it\'s kept).'),
        keepChecked: z.boolean().optional().describe('Checked items stay in place, crossed off, until Checkout (or Reset). Default on for shopping and reusable lists, off for to-do (and pantry) lists.'),
        archived: z.boolean().optional(),
        restock: z.boolean().optional().describe("Pantry lists: true adds food to the family's default Groceries list when it's checked off (used up), unless it's already there; unticking takes it back off. Turned off when the list stops being a pantry list."),
        isDefault: z.boolean().optional().describe("Shopping lists: true makes it the family's default list for its type (Groceries or Shopping), which add_list_items, barcode scans, meal ingredients and the app's widgets and Siri use; the type's previous default stops being it. false clears it. Full access only."),
        startsOn: z.string().nullable().optional().describe('Pantry lists: an occasion\'s first day (YYYY-MM-DD). null with endsOn null makes it a plain pantry list again. Full access only.'),
        endsOn: z.string().nullable().optional().describe('Occasions: the last day (YYYY-MM-DD). Moving it later gives one more last-day reminder. Full access only.'),
      },
    },
    async ({ list, members, kind, ...input }) => {
      let listId: string;
      let memberIds: string[] | undefined;
      try {
        listId = (await resolveList(app, env, auth, list)).id;
        if (members) memberIds = await resolveMemberIds(app, env, auth, members);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const res = await call(app, env, auth, 'PATCH', `/api/lists/${encodeURIComponent(listId)}`, { ...input, ...(kind ? listKind(kind, true) : {}), ...(memberIds ? { memberIds } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to update list');
      const updated = res.json as { name: string; kind: string; catalog: string | null; purpose?: string | null };
      return okResult(`Updated ${updated.purpose ?? updated.catalog ?? updated.kind} list "${updated.name}".`, { list: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_list_item',
    {
      title: 'Update list item',
      description: 'Edit a list item: title, notes, quantity, store, category, aisle, on sale, assignee, who it is for, due date, linked event, priority. Only provided fields change; pass member: null to unassign, forMembers: [] for everyone. A shopping item\'s store/category/aisle is remembered for next time.',
      inputSchema: {
        list: z.string().describe('List id or name.'),
        itemId: z.string(),
        title: z.string().optional(),
        notes: z.string().nullable().optional(),
        quantity: z.string().nullable().optional(),
        store: z.string().nullable().optional(),
        category: z.string().nullable().optional().describe(CATEGORY_DOC),
        aisle: z.string().nullable().optional().describe(`${AISLE_DOC} null to clear.`),
        onSale: z.boolean().optional().describe('Shopping lists: on sale or not. Checking the item off clears it.'),
        member: z.string().nullable().optional().describe('Member name or id to assign; null to unassign.'),
        forMembers: jsonList(z.array(z.string())).optional().describe('Who it is for: member names or ids; replaces the whole set. [] = for everyone.'),
        dueDate: z.string().nullable().optional().describe('YYYY-MM-DD, or null to clear. On a pantry list, the use-by (or best-by) date.'),
        gotOn: z.iso.date().nullable().optional().describe('YYYY-MM-DD food was bought or received (pantry lists), or null to clear.'),
        eventId: z.string().nullable().optional().describe(`${EVENT_ID_DOC} null to unlink.`),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().describe(PRIORITY_DOC),
      },
    },
    async ({ list, itemId, member, forMembers, ...input }) => {
      let listId: string;
      let memberId: string | null | undefined;
      let forMemberIds: string[] | undefined;
      try {
        listId = (await resolveList(app, env, auth, list)).id;
        if (member !== undefined) memberId = member === null ? null : await resolveMember(app, env, auth, member);
        if (forMembers) forMemberIds = await resolveMemberIds(app, env, auth, forMembers);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const body = { ...input, ...(memberId !== undefined ? { memberId } : {}), ...(forMemberIds ? { forMemberIds } : {}) };
      const res = await call(app, env, auth, 'PATCH', `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`, body);
      if (res.status >= 400) return errorResult(res.json, 'failed to update item');
      return okResult(`Updated "${(res.json as { title: string }).title}".`, { item: res.json as Record<string, unknown> });
    },
  );

  tool(
    'set_store_aisle_order',
    {
      title: 'Set store aisle order',
      description: 'Set the order you walk a store\'s aisles in, e.g. ["Produce", "Bakery", "Deli", "Aisle 4", "Frozen", "Aisle 5", "Dairy"]. Shopping lists sorted or grouped by aisle follow it; aisles not in it come after, in natural order. Every aisle in it is offered when picking an aisle for that store. An empty list clears it. Each list type keeps its own: catalog groceries (the default) for Groceries lists, shopping for the others; a store used by both has an order in each. get_list returns the list\'s type\'s orders as aisleOrder.',
      inputSchema: {
        store: z.string().nullable().describe('Store name (as on the items), or null for items with no store.'),
        aisles: jsonList(z.array(z.string())).describe('Aisle names in walking order.'),
        catalog: CATALOG_ARG,
      },
    },
    async ({ store, aisles, catalog }) => {
      const res = await call(app, env, auth, 'PUT', '/api/lists/aisles', { store, aisles, ...(catalog ? { catalog } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to set aisle order');
      const order = res.json as { aisles: string[] };
      return okResult(order.aisles.length ? `Set ${store ?? 'no-store'} aisle order: ${order.aisles.join(', ')}.` : `Cleared ${store ?? 'no-store'} aisle order.`, { order: res.json as Record<string, unknown> });
    },
  );

  tool(
    'list_remembered_items',
    {
      title: 'List catalog',
      description: 'A catalog: every item the family has added before to lists of one type (groceries, the default, or shopping), by name, with its department (category), the family\'s own categories (tags, e.g. "Breakfast", "Lunchbox") and the stores it is found at, each with its aisle there. lastStore is where a new add goes. search matches names; store keeps items found at that store; tag keeps items in that category. They combine.',
      inputSchema: { catalog: CATALOG_ARG, search: z.string().optional(), store: z.string().optional().describe('Store name, as on the items.'), tag: z.string().optional().describe('A category (tag) from the items, case ignored.') },
    },
    async ({ catalog, search, store, tag }) => {
      const qs = new URLSearchParams({ ...(catalog ? { catalog } : {}), ...(search ? { q: search } : {}), ...(store ? { store } : {}), ...(tag ? { tag } : {}) }).toString();
      const res = await call(app, env, auth, 'GET', `/api/lists/remembered${qs ? `?${qs}` : ''}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list the catalog');
      const items = res.json as { title: string }[];
      return okResult(`${plural(items.length, 'item')}${items.length ? `: ${items.slice(0, 50).map((i) => i.title).join(', ')}${items.length > 50 ? ', ...' : ''}` : ''}.`, { items: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'update_remembered_item',
    {
      title: 'Edit catalog item',
      description: 'Edit an item in a catalog (list_remembered_items; groceries unless catalog says shopping): title respells or renames it, category sets its department, tags replaces its own categories (e.g. ["Breakfast", "Lunchbox"]; [] clears them), places replaces the stores it is found at, each with its aisle there (stores left out are forgotten). Only given fields change. Adds on lists of that type then use them. create: true adds it to the catalog when it is not there yet.',
      inputSchema: {
        catalog: CATALOG_ARG,
        name: z.string().describe('The item\'s name or key from list_remembered_items (case and simple plurals ignored).'),
        title: z.string().optional(),
        category: z.string().nullable().optional().describe(CATEGORY_DOC),
        places: jsonList(z.array(z.object({ store: z.string(), aisle: z.string().nullable().optional().describe(AISLE_DOC) }))).optional(),
        tags: jsonList(z.array(z.string())).optional().describe('Its categories (up to 10). Use the family\'s existing ones from list_remembered_items when they fit.'),
        create: z.boolean().optional(),
      },
    },
    async ({ catalog = 'groceries', name, create, ...edit }) => {
      // A key as given, else the name's key (a key isn't always its own key: "chees" is cheese's).
      const qs = `?catalog=${catalog}`;
      const all = await call(app, env, auth, 'GET', `/api/lists/remembered${qs}`);
      if (all.status >= 400) return errorResult(all.json, 'failed to read the catalog');
      const found = (all.json as { key: string }[]).find((i) => i.key === name) ?? (all.json as { key: string }[]).find((i) => i.key === itemKey(name));
      if (!found && !create) return errorResult(null, `"${name}" is not in the ${catalog === 'groceries' ? 'grocery' : 'shopping'} catalog.`);
      const res = found
        ? await call(app, env, auth, 'PUT', `/api/lists/remembered/${encodeURIComponent(found.key)}${qs}`, edit)
        : await call(app, env, auth, 'POST', `/api/lists/remembered${qs}`, { ...edit, title: edit.title ?? name });
      if (res.status >= 400) return errorResult(res.json, 'failed to update the catalog');
      return okResult(`Saved "${(res.json as { title: string }).title}" in the ${catalog === 'groceries' ? 'grocery' : 'shopping'} catalog.`, { item: res.json as Record<string, unknown> });
    },
  );

  tool(
    'list_notes',
    {
      title: 'List notes',
      description: 'The notes thread on an event or list item (family members\' messages, oldest first; memberId null = "Someone"). list_events and get_list show a noteCount.',
      inputSchema: { target: z.string().describe(NOTE_TARGET_DOC) },
    },
    async ({ target }) => {
      const res = await call(app, env, auth, 'GET', `/api/notes?target=${encodeURIComponent(target)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list notes');
      const notes = res.json as unknown[];
      return okResult(`${plural(notes.length, 'note')}.`, { notes: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'add_note',
    {
      title: 'Add note',
      description: 'Add a note to the thread on an event or list item, posted as a member (or "Someone" if omitted). Separate thoughts go in separate notes.',
      inputSchema: {
        target: z.string().describe(NOTE_TARGET_DOC),
        body: z.string().describe('The note, up to 2000 characters.'),
        member: z.string().optional().describe('Who is posting: member name or id.'),
      },
    },
    async ({ target, body, member }) => {
      let memberId: string | undefined;
      try {
        if (member) memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'member lookup failed');
      }
      const res = await call(app, env, auth, 'POST', '/api/notes', { target, body, memberId });
      if (res.status >= 400) return errorResult(res.json, 'failed to add note');
      return okResult('Note added.', { note: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_note',
    {
      title: 'Update note',
      description: "Replace a note's text (note ids come from list_notes).",
      inputSchema: { noteId: z.string(), body: z.string().describe('The new text, up to 2000 characters.') },
    },
    async ({ noteId, body }) => {
      const res = await call(app, env, auth, 'PATCH', `/api/notes/${encodeURIComponent(noteId)}`, { body });
      if (res.status >= 400) return errorResult(res.json, 'failed to update note');
      return okResult('Note updated.', { note: res.json as Record<string, unknown> });
    },
  );
  // ---- Medicine refills (routes/medication-refills.ts). The REST routes refuse every MCP call until the
  // family turns on aiHealthAccess, as for the rest of medications, so these need no check of their own.
  const MEDS_DOC = 'Medicines are private: this works only once a parent turned on "Let connected apps see health entries" (Settings → Connected apps).';
  const findMedicine = async (medicine: string, member: string | undefined): Promise<string | CallToolResult> => {
    let memberId: string | undefined;
    try { memberId = member ? await resolveMember(app, env, auth, member) : undefined; } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
    const res = await call(app, env, auth, 'GET', `/api/medications${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`);
    if (res.status >= 400) return errorResult(res.json, 'failed to look up medicines');
    const meds = res.json as { id: string; name: string }[];
    const q = medicine.toLowerCase();
    const found = meds.filter((m) => m.id === medicine || m.name.toLowerCase() === q);
    const hits = found.length ? found : meds.filter((m) => m.name.toLowerCase().includes(q));
    if (hits.length === 1) return hits[0].id;
    return errorResult(null, hits.length ? `"${medicine}" matches more than one medicine; say whose (member).` : `no medicine found matching "${medicine}"`);
  };
  tool(
    'get_medication_refill',
    {
      title: 'How to ask for a refill',
      description: `A medicine's refill card: where to ask (the contact picked for refills: its phone numbers, each with its phone-menu steps and a tel: link that dials them, and its websites and app links), what to say on the message (filled in with the person, date of birth, medicine, dose, how often, pharmacy and callback number; a blank nobody entered is in [brackets]), and any open "Request refill" to-do. ${MEDS_DOC}`,
      inputSchema: { medicine: z.string().describe('The medicine by name or id.'), member: z.string().optional().describe("Whose medicine: member name or id (needed when two people's medicines share a name).") },
    },
    async ({ medicine, member }) => {
      const m = await findMedicine(medicine as string, member as string | undefined);
      if (typeof m !== 'string') return m;
      const res = await call(app, env, auth, 'GET', `/api/medications/${encodeURIComponent(m)}/refill`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read the refill card');
      return okResult('Refill card.', { refill: res.json as Record<string, unknown> });
    },
  );
  tool(
    'request_medication_refill',
    {
      title: 'Request a refill',
      description: `Start a "Request refill" to-do for a medicine (it shows on the medicine's page and in the bell for parents and that person; asking again while one is open changes nothing: created false), or with done: true mark it requested. Doesn't contact anyone: use get_medication_refill for how to ask. ${MEDS_DOC}`,
      inputSchema: { medicine: z.string().describe('The medicine by name or id.'), member: z.string().optional().describe('Whose medicine: member name or id.'), done: z.boolean().optional().describe('true: the refill was requested, so close the to-do.') },
    },
    async ({ medicine, member, done }) => {
      const m = await findMedicine(medicine as string, member as string | undefined);
      if (typeof m !== 'string') return m;
      const res = await call(app, env, auth, 'POST', `/api/medications/${encodeURIComponent(m)}/refill-request`, { action: done ? 'done' : 'open' });
      if (res.status >= 400) return errorResult(res.json, 'failed to update the refill request');
      const r = res.json as { request: unknown; created: boolean };
      return okResult(done ? 'Marked requested.' : r.created ? 'Refill request added.' : 'A refill request was already open.', r as Record<string, unknown>);
    },
  );

  // A contact by name or id; `prefer` picks among several partial matches (pharmacies, offices).
  const findContact = async (ref: string, prefer: RegExp): Promise<{ id: string; name: string } | undefined | CallToolResult> => {
    const res = await call(app, env, auth, 'GET', '/api/contacts');
    if (res.status >= 400) return errorResult(res.json, 'failed to look up contacts');
    const all = res.json as { id: string; name: string; organization?: string | null; relationship?: string | null; kind: string }[];
    const q = ref.toLowerCase();
    const named = (c: (typeof all)[number]) => c.name.toLowerCase() === q || c.organization?.toLowerCase() === q;
    const hits = all.filter((c) => c.id === ref || named(c));
    const partial = hits.length ? hits : all.filter((c) => c.name.toLowerCase().includes(q));
    const preferred = partial.filter((c) => prefer.test(`${c.name} ${c.organization ?? ''} ${c.relationship ?? ''}`));
    return (preferred.length === 1 ? preferred : partial.length === 1 ? partial : [])[0];
  };
  tool(
    'set_medication_pharmacy',
    {
      title: 'Set a medicine\'s pharmacy',
      description: `Full access: where a medicine's refills go. pharmacy: a contact's name or id from the family's contacts (pharmacies first), or a pharmacy's name when it isn't a contact; '' clears it. The refill message and card use it. ${MEDS_DOC}`,
      inputSchema: { medicine: z.string().describe('The medicine by name or id.'), member: z.string().optional().describe('Whose medicine: member name or id.'), pharmacy: z.string().describe('A contact name or id, or a pharmacy name.') },
    },
    async ({ medicine, member, pharmacy }) => {
      const m = await findMedicine(medicine as string, member as string | undefined);
      if (typeof m !== 'string') return m;
      const ref = (pharmacy as string).trim();
      const contact = ref ? await findContact(ref, /pharm/i) : undefined;
      if (contact && 'content' in contact) return contact;
      const refill = contact ? { pharmacyContactId: contact.id, pharmacy: contact.name } : { pharmacyContactId: null, pharmacy: ref };
      const res = await call(app, env, auth, 'PATCH', `/api/medications/${encodeURIComponent(m)}`, { refill });
      if (res.status >= 400) return errorResult(res.json, 'failed to set the pharmacy');
      return okResult(contact ? `Pharmacy set to the contact ${contact.name}.` : ref ? `Pharmacy set to "${ref}" (not a contact).` : 'Pharmacy cleared.', { pharmacy: { contactId: refill.pharmacyContactId, name: refill.pharmacy } });
    },
  );
  tool(
    'set_medication_refill_contact',
    {
      title: 'Set where to ask for a medicine\'s refills',
      description: `Full access: which contact to ask for a medicine's refills, like the doctor's office (its phone numbers with their phone menus, and its websites, show on the refill card). contact: a contact's name or id from the family's contacts; '' clears it. To add a phone menu, change the contact (update_contact, phones[].menu). ${MEDS_DOC}`,
      inputSchema: { medicine: z.string().describe('The medicine by name or id.'), member: z.string().optional().describe('Whose medicine: member name or id.'), contact: z.string().describe("A contact's name or id, or '' to clear.") },
    },
    async ({ medicine, member, contact: ref }) => {
      const m = await findMedicine(medicine as string, member as string | undefined);
      if (typeof m !== 'string') return m;
      const q = (ref as string).trim();
      const contact = q ? await findContact(q, /doctor|medical|pediatric|clinic|office|pharm/i) : undefined;
      if (contact && 'content' in contact) return contact;
      if (q && !contact) return errorResult(null, `no single contact matches "${q}"; use its exact name or id, or add it with create_contact`);
      const res = await call(app, env, auth, 'PATCH', `/api/medications/${encodeURIComponent(m)}`, { refill: { contactId: contact?.id ?? null } });
      if (res.status >= 400) return errorResult(res.json, 'failed to set where to ask for refills');
      return okResult(contact ? `Refills: ask ${contact.name}.` : 'Cleared where to ask for refills.', { contact: contact ? { id: contact.id, name: contact.name } : null });
    },
  );

  // ---- Trackers: reading log, memories, health visits. Health is refused to display-scoped callers,
  // and to every MCP call until the family turns on aiHealthAccess, by the REST route (healthBlock),
  // so these tools need no check of their own.
  const HEALTH_DOC = 'Health entries are hidden, and can\'t be added or changed here, unless a parent turned on "Let connected apps see health entries" (Settings → Connected apps).';
  const TRACKER_DATA_DOC =
    'The kind\'s fields. reading: {format: book|audiobook (default book), author, status: want|reading|finished, pagesRead, totalPages (books), ' +
    'narrator, minutesListened, totalMinutes (audiobooks, whole minutes: 4h 30m = 270), finishedOn (YYYY-MM-DD), rating 1-5, notes, coverUrl (public https image), log (read-only: [{date, amount}] pages or minutes read each day)}. ' +
    'memory: {text, mood (one emoji)}. health: {type: checkup|dentist|specialist|vaccine|sick|other, time (HH:MM), provider, notes, ' +
    'height {value, unit: in|cm}, weight {value, unit: lb|kg}, temperature {value, unit: F|C}, followUp (YYYY-MM-DD), eventId (the linked calendar event)}.';
  const trackerMember = async (member: string | undefined) => (member ? await resolveMember(app, env, auth, member) : undefined);

  tool(
    'list_tracker_entries',
    {
      title: 'List tracker entries',
      description: `The family's trackers, newest first: reading (books and audiobooks, progress, ratings), memory (daily journal) and health (doctor/dentist visits; admin keys only). memberId null = the whole family. ${HEALTH_DOC}`,
      inputSchema: {
        kind: z.enum(TRACKER_KINDS).optional(),
        member: z.string().optional().describe('Member name or id.'),
        from: z.string().optional().describe('YYYY-MM-DD, inclusive.'),
        to: z.string().optional().describe('YYYY-MM-DD, inclusive.'),
        q: z.string().optional().describe('Search titles and fields.'),
      },
    },
    async ({ kind, member, from, to, q }) => {
      let memberId: string | undefined;
      try { memberId = await trackerMember(member); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
      const query = new URLSearchParams(Object.entries({ kind, memberId, from, to, q }).filter((e): e is [string, string] => !!e[1]));
      const res = await call(app, env, auth, 'GET', `/api/trackers?${query}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to list tracker entries');
      const entries = res.json as unknown[];
      return okResult(`${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}.`, { entries: res.json as Record<string, unknown>[] });
    },
  );

  tool(
    'add_tracker_entry',
    {
      title: 'Add tracker entry',
      description: `Log a book, a memory or a health visit. title: the book (required for reading), a memory's headline, or a visit's reason. A book also joins the family's library (data.bookId comes back: the library book with the same title and author, or a new one the family has, even for status want; the wishlist is only books marked wanted with add_to_library or update_library_book, and reading or finishing one takes it off). ${HEALTH_DOC}`,
      inputSchema: {
        kind: z.enum(TRACKER_KINDS),
        member: z.string().optional().describe('Whose entry: member name or id. Omit for the whole family.'),
        date: z.string().optional().describe('YYYY-MM-DD: a book\'s start, a memory\'s day, a visit\'s day. Default: today.'),
        title: z.string().optional(),
        data: z.record(z.string(), z.unknown()).optional().describe(TRACKER_DATA_DOC),
        eventId: z.string().optional().describe('Health only: make this calendar event (id from list_events) a visit, linked to it (data.eventId). Its day and time, title (the reason), location (doctor or office), notes, its one member, and a type guessed from the title fill whatever you leave out. Nothing is written to the event.'),
      },
    },
    async ({ kind, member, date, title, data, eventId }) => {
      let memberId: string | undefined;
      try { memberId = await trackerMember(member); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
      if (eventId) {
        if (kind !== 'health') return errorResult(null, 'eventId: only a health visit can come from a calendar event');
        const ev = await call(app, env, auth, 'GET', `/api/events/${encodeURIComponent(eventId)}`);
        if (ev.status >= 400) return errorResult(ev.json, 'event not found');
        const tz = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value || hostTimezone();
        const v = visitFromEvent(ev.json as EventFacts, tz);
        memberId ??= v.memberId;
        date ??= v.date;
        title ??= v.title;
        data = { type: v.type, time: v.time, provider: v.provider, notes: v.notes, ...data, eventId };
      }
      const res = await call(app, env, auth, 'POST', '/api/trackers', { kind, memberId, date, title, data: data ?? {} });
      if (res.status >= 400) return errorResult(res.json, 'failed to add tracker entry');
      return okResult('Entry added.', { entry: res.json as Record<string, unknown> });
    },
  );

  tool(
    'update_tracker_entry',
    {
      title: 'Update tracker entry',
      description: `Edit an entry (ids from list_tracker_entries), e.g. log pages read or rate a book. data is merged over the entry's fields; null clears one. A book's reading on an earlier day goes in logDay (it replaces that day's amount and moves the page by the difference). ${HEALTH_DOC}`,
      inputSchema: {
        entryId: z.string(),
        member: z.string().nullable().optional().describe('Member name or id; null = the whole family.'),
        date: z.string().optional(),
        title: z.string().optional(),
        data: z.record(z.string(), z.unknown()).optional().describe(TRACKER_DATA_DOC),
        logDay: z.object({ date: z.string().describe('YYYY-MM-DD, today back to about a year.'), amount: z.number().int().min(0).describe('Pages read that day (minutes for an audiobook); 0 takes the day out.') }).optional()
          .describe("A book's reading on an earlier day, e.g. pages someone forgot to log yesterday."),
      },
    },
    async ({ entryId, member, date, title, data, logDay }) => {
      let memberId: string | null | undefined = member === null ? null : undefined;
      try { if (member) memberId = await trackerMember(member); } catch (err) { return errorResult(null, err instanceof Error ? err.message : 'member lookup failed'); }
      const res = await call(app, env, auth, 'PATCH', `/api/trackers/${encodeURIComponent(entryId)}`, { memberId, date, title, data, logDay });
      if (res.status >= 400) return errorResult(res.json, 'failed to update tracker entry');
      return okResult('Entry updated.', { entry: res.json as Record<string, unknown> });
    },
  );

  // ---- Color schemes: the household's scheme and the family's own saved schemes. A device can
  // override the scheme in the app, but that's stored on the device, so it isn't reachable here.
  type Custom = z.infer<typeof CustomSchemeSchema>;
  const loadSchemes = async () => {
    const res = await call(app, env, auth, 'GET', '/api/settings');
    if (res.status >= 400) return { ok: false as const, error: errorResult(res.json, 'failed to load settings') };
    const settings = res.json as { colorScheme: string; customSchemes: Custom[] };
    return { ok: true as const, settings, customs: settings.customSchemes ?? [] };
  };
  const findScheme = (ref: string, customs: Custom[]): { id: string; name: string } | null => {
    const r = ref.trim().toLowerCase();
    if (r === 'seasonal') return { id: 'seasonal', name: 'Seasonal' };
    // Names first: "Meadow" is the green scheme, even though Peach's id is 'meadow'.
    const all = [...BUILTIN_SCHEMES, ...customs];
    return all.find((x) => x.name.toLowerCase() === r) ?? all.find((x) => x.id.toLowerCase() === r) ?? null;
  };
  const schemeNames = (customs: Custom[]) => ['Seasonal', ...BUILTIN_SCHEMES.map((b) => b.name), ...customs.map((c) => c.name)].join(', ');
  const PaletteIn = z.object({
    bg: z.string().describe('Background, #RRGGBB.'),
    card: z.string().describe('Cards, #RRGGBB.'),
    text: z.string().describe('Text, #RRGGBB.'),
    accent: z.string().describe('Accent for buttons and highlights, #RRGGBB. Buttons deepen it as needed for readable labels.'),
  });

  tool(
    'list_color_schemes',
    {
      title: 'List color schemes',
      description:
        "The household's color scheme and every scheme it can use: Seasonal, the built-in schemes (by the name people see, " +
        'e.g. Peacock (the deep blue one) is the default, Eucalyptus the gray-teal one, Peach the warm one and Meadow the green one), and the family\'s own saved schemes with their light and dark palettes.',
      inputSchema: {},
    },
    async () => {
      const got = await loadSchemes();
      if (!got.ok) return got.error;
      const { settings, customs } = got;
      const schemes = [
        { id: 'seasonal', name: 'Seasonal', emoji: '🗓️', kind: 'seasonal' as const },
        ...BUILTIN_SCHEMES.map((b) => ({ ...b, kind: 'built-in' as const })),
        ...customs.map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, kind: 'custom' as const, light: c.light, dark: c.dark })),
      ];
      const current = findScheme(settings.colorScheme, customs)?.name ?? settings.colorScheme;
      return okResult(`The household uses ${current}. ${schemes.length} schemes available (${customs.length} of the family's own).`, { current: settings.colorScheme, schemes });
    },
  );

  tool(
    'set_color_scheme',
    {
      title: 'Set color scheme',
      description: "Set the household's color scheme, for every device that follows the family setting. Use a name from list_color_schemes (or Seasonal).",
      inputSchema: { scheme: z.string().describe('Scheme name or id, e.g. "Peach", "Meadow", "Seasonal", or one of the family\'s own.') },
    },
    async ({ scheme }) => {
      const got = await loadSchemes();
      if (!got.ok) return got.error;
      const found = findScheme(scheme, got.customs);
      if (!found) return errorResult(null, `No color scheme called "${scheme}". Choose one of: ${schemeNames(got.customs)}.`);
      const res = await call(app, env, auth, 'PATCH', '/api/settings', { colorScheme: found.id });
      if (res.status >= 400) return errorResult(res.json, 'failed to set the color scheme');
      return okResult(`The household now uses ${found.name}.`, { settings: res.json as Record<string, unknown> });
    },
  );

  tool(
    'save_color_scheme',
    {
      title: 'Save a color scheme',
      description:
        "Create one of the family's own color schemes, or replace one (pass `replace`). Give four colors for light mode and four for dark mode. " +
        'Text must reach 4.5:1 contrast on the background and on cards in both modes (dim text is derived and checked too); a failing scheme ' +
        `is refused with the ratios that fell short. A family can keep up to ${MAX_CUSTOM_SCHEMES}. Set use: true to make it the household's scheme.`,
      inputSchema: {
        name: z.string().describe('Up to 30 characters.'),
        emoji: z.string().optional().describe('One emoji shown on its chip.'),
        light: PaletteIn,
        dark: PaletteIn,
        replace: z.string().optional().describe("Name or id of one of the family's own schemes to overwrite."),
        use: z.boolean().optional().describe("Also make it the household's scheme. Default false."),
      },
    },
    async ({ name, emoji, light, dark, replace, use }) => {
      const got = await loadSchemes();
      if (!got.ok) return got.error;
      const { customs } = got;
      let id: string;
      if (replace) {
        const target = customs.find((c) => c.id === replace || c.name.toLowerCase() === replace.trim().toLowerCase());
        if (!target) return errorResult(null, `The family has no scheme called "${replace}" to replace.`);
        id = target.id;
      } else {
        if (customs.length >= MAX_CUSTOM_SCHEMES) return errorResult(null, `The family already has ${MAX_CUSTOM_SCHEMES} schemes. Delete one or pass replace.`);
        if (findScheme(name, customs)) return errorResult(null, `A scheme called "${name}" already exists. Pick another name, or pass replace to overwrite one of the family's own.`);
        id = `custom-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      }
      const scheme = { id, name: name.trim(), emoji: emoji ?? '🎨', light, dark };
      const list = replace ? customs.map((c) => (c.id === id ? scheme : c)) : [...customs, scheme];
      const res = await call(app, env, auth, 'PATCH', '/api/settings', { customSchemes: list, ...(use ? { colorScheme: id } : {}) });
      if (res.status >= 400) return errorResult(res.json, 'failed to save the color scheme');
      const saved = (res.json as { customSchemes: Custom[] }).customSchemes.find((c) => c.id === id)!;
      return okResult(`Saved ${saved.name}${use ? ' and made it the household\'s scheme' : ''}.`, { scheme: saved, settings: res.json as Record<string, unknown> });
    },
  );

  tool(
    'delete_color_scheme',
    {
      title: 'Delete a color scheme',
      description: "Delete one of the family's own color schemes. Screens using it go back to Peacock, the default.",
      inputSchema: { scheme: z.string().describe("Name or id of one of the family's own schemes.") },
    },
    async ({ scheme }) => {
      const got = await loadSchemes();
      if (!got.ok) return got.error;
      const { settings, customs } = got;
      const target = customs.find((c) => c.id === scheme || c.name.toLowerCase() === scheme.trim().toLowerCase());
      if (!target) return errorResult(null, `The family has no scheme called "${scheme}". Built-in schemes can't be deleted.`);
      const res = await call(app, env, auth, 'PATCH', '/api/settings', {
        customSchemes: customs.filter((c) => c.id !== target.id),
        ...(settings.colorScheme === target.id ? { colorScheme: 'peacock' } : {}),
      });
      if (res.status >= 400) return errorResult(res.json, 'failed to delete the color scheme');
      return okResult(`Deleted ${target.name}.`, { settings: res.json as Record<string, unknown> });
    },
  );

  // Deletes: irreversible, so each says so and names what goes with it. Scope is the REST route's
  // (lists, items, steps and notes are allowed to display keys; the rest need full access).
  // Members, calendars, keys, webhooks and photos are deliberately not deletable over MCP.
  const lookupError = (err: unknown) => errorResult(null, err instanceof Error ? err.message : 'lookup failed');
  const remove = async (path: string, fallback: string, summary: string) => {
    const res = await call(app, env, auth, 'DELETE', path);
    return res.status >= 400 ? errorResult(res.json, fallback) : okResult(summary, { ok: true });
  };
  const NO_UNDO = 'Permanent: it cannot be undone.';

  tool(
    'delete_list',
    {
      title: 'Delete list',
      description: `Delete a whole list with all its items, their steps and notes, and its groups. ${NO_UNDO} To keep it out of the way instead, use update_list archived: true. Takes the list id or its exact name.`,
      inputSchema: { list: z.string().describe('List id or exact name (any case).') },
    },
    async ({ list }) => {
      let target: { id: string; name: string };
      try {
        target = await resolveExact(app, env, auth, '/api/lists?archived=true', list, 'list');
      } catch (err) {
        return lookupError(err);
      }
      return remove(`/api/lists/${encodeURIComponent(target.id)}`, 'failed to delete list', `Deleted list "${target.name}".`);
    },
  );

  tool(
    'delete_list_item',
    {
      title: 'Delete list item',
      description: `Delete an item from a list, with its steps and notes (item ids come from get_list). ${NO_UNDO} To just tick it off, use set_list_item_done.`,
      inputSchema: { list: z.string().describe('List id or name.'), itemId: z.string() },
    },
    async ({ list, itemId }) => {
      let target: { id: string; name: string };
      try {
        target = await resolveList(app, env, auth, list);
      } catch (err) {
        return lookupError(err);
      }
      return remove(`/api/lists/${encodeURIComponent(target.id)}/items/${encodeURIComponent(itemId)}`, 'failed to delete item', `Deleted the item from "${target.name}".`);
    },
  );

  tool(
    'delete_list_step',
    {
      title: 'Delete step',
      description: `Delete one step of a list item (step ids come from get_list). ${NO_UNDO} If every remaining step is done, the item becomes done.`,
      inputSchema: { list: z.string().describe('List id or name.'), itemId: z.string(), stepId: z.string() },
    },
    async ({ list, itemId, stepId }) => {
      let listId: string;
      try {
        listId = (await resolveList(app, env, auth, list)).id;
      } catch (err) {
        return lookupError(err);
      }
      const res = await call(app, env, auth, 'DELETE', `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/steps/${encodeURIComponent(stepId)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to delete step');
      const item = res.json as { title: string; stepsDone: number; stepsTotal: number };
      return okResult(`Deleted the step. "${item.title}": ${item.stepsDone} of ${item.stepsTotal} steps done.`, { item: res.json as Record<string, unknown> });
    },
  );

  tool(
    'delete_note',
    {
      title: 'Delete note',
      description: `Delete one note from an event's or list item's thread (note ids come from list_notes). ${NO_UNDO}`,
      inputSchema: { noteId: z.string() },
    },
    async ({ noteId }) => remove(`/api/notes/${encodeURIComponent(noteId)}`, 'failed to delete note', 'Deleted the note.'),
  );

  tool(
    'delete_chore',
    {
      title: 'Delete chore',
      description: `Full access: delete a chore, with every copy of a chore for several people (same groupId). One that was ever done is archived: it leaves every list for good, but its completion history and the points members earned from it stay. ${NO_UNDO} To pause a chore and bring it back later, use update_chore active: false instead.`,
      inputSchema: { choreId: z.string() },
    },
    async ({ choreId }) => remove(`/api/chores/${encodeURIComponent(choreId)}`, 'failed to delete chore', 'Deleted the chore.'),
  );

  tool(
    'delete_tracker_entry',
    {
      title: 'Delete tracker entry',
      description: `Full access: delete a book, memory or health entry (ids come from list_tracker_entries). A memory's own photo goes with it, unless it's also a family photo. ${HEALTH_DOC} ${NO_UNDO}`,
      inputSchema: { entryId: z.string() },
    },
    async ({ entryId }) => remove(`/api/trackers/${encodeURIComponent(entryId)}`, 'failed to delete entry', 'Deleted the entry.'),
  );

  tool(
    'delete_meal',
    {
      title: 'Delete meal',
      description: `Full access: remove a planned meal (ids come from list_meals), with the calendar event Kinwall created for it and that event's notes. A linked event of your own and groceries already added to a list stay. ${NO_UNDO}`,
      inputSchema: { mealId: z.string() },
    },
    async ({ mealId }) => remove(`/api/meals/${encodeURIComponent(mealId)}`, 'failed to delete meal', 'Deleted the meal.'),
  );

  tool(
    'delete_recipe',
    {
      title: 'Delete recipe',
      description: `Full access: delete a recipe and its ingredients. Meals already planned from it keep their own copy. ${NO_UNDO} To hide it instead, use update_recipe archived: true. Takes the recipe id or its exact name.`,
      inputSchema: { recipe: z.string().describe('Recipe id or exact name (any case).') },
    },
    async ({ recipe }) => {
      let target: { id: string; name: string };
      try {
        target = await resolveExact(app, env, auth, '/api/recipes?archived=true', recipe, 'recipe');
      } catch (err) {
        return lookupError(err);
      }
      return remove(`/api/recipes/${encodeURIComponent(target.id)}`, 'failed to delete recipe', `Deleted recipe "${target.name}".`);
    },
  );

  tool(
    'delete_reward',
    {
      title: 'Delete reward',
      description: `Full access: delete a reward. Past requests for it stay in history, and anyone saving for it no longer has a goal. ${NO_UNDO} To retire it instead, use update_reward active: false. Takes the reward id or its exact title.`,
      inputSchema: { reward: z.string().describe('Reward id or exact title (any case).') },
    },
    async ({ reward }) => {
      let target: { id: string; name: string };
      try {
        target = await resolveExact(app, env, auth, '/api/rewards?archived=true', reward, 'reward');
      } catch (err) {
        return lookupError(err);
      }
      return remove(`/api/rewards/${encodeURIComponent(target.id)}`, 'failed to delete reward', `Deleted reward "${target.name}".`);
    },
  );
  // ---- Activity actions: what an activity plugin lets other apps ask of it (its manifest's
  // "actions"), like adding a spelling list. Queued; the activity applies it when that person opens it.
  tool(
    'list_activity_actions',
    {
      title: 'List activity actions',
      description: 'Installed activities (plugins) that take actions, with each action\'s description and the input it takes (properties with their types, and which are required). Queue one with run_activity_action.',
      inputSchema: {},
    },
    async () => {
      const res = await call(app, env, auth, 'GET', '/api/plugins');
      if (res.status >= 400) return errorResult(res.json, 'failed to list activities');
      const activities = (res.json as { id: string; name: string; emoji: string; enabled: boolean; actions?: Record<string, unknown> }[])
        .filter((p) => p.actions && Object.keys(p.actions).length)
        .map(({ id, name, emoji, enabled, actions }) => ({ id, name, emoji, enabled, actions }));
      return okResult(activities.length ? `Activities with actions: ${activities.map((a) => a.name).join(', ')}.` : 'No installed activity takes actions.', { activities });
    },
  );

  tool(
    'run_activity_action',
    {
      title: 'Run activity action',
      description:
        "Full access: ask an activity (plugin) to do one of its actions for a person, e.g. add this week's spelling list to Spelling practice. See list_activity_actions for each action's input. " +
        "It's queued and applies the next time that person opens the activity in Kinwall; the input is checked against the action's declared shape first.",
      inputSchema: {
        activity: z.string().describe('The activity, by name or id.'),
        member: z.string().optional().describe("Whose data, by name or id. Omit for the family's shared data (someone \"just playing\")."),
        action: z.string().describe('The action name, e.g. addList.'),
        input: z.record(z.string(), z.unknown()).optional().describe("The action's input, as list_activity_actions describes it."),
      },
    },
    async ({ activity, member, action, input }) => {
      let plugin: { id: string; name: string };
      let memberId = '';
      try {
        plugin = await findPlugin(app, env, auth, activity);
        if (member) memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const res = await call(app, env, auth, 'POST', `/api/plugins/${encodeURIComponent(plugin.id)}/actions/${encodeURIComponent(action)}`, { member: memberId, input: input ?? {} });
      if (res.status >= 400) return errorResult(res.json, 'failed to queue the action');
      const who = member ?? 'the family';
      return okResult(`Queued ${action} in ${plugin.name} for ${who}. It applies the next time ${member ? `${member} opens` : 'someone opens'} ${plugin.name} in Kinwall.`, { item: res.json as Record<string, unknown> });
    },
  );

  tool(
    'reset_activity_time',
    {
      title: 'Reset activity time',
      description:
        "Full access: clear one person's counted play time for an activity on a day (default today), e.g. after a parent opened it as their kid to check something. " +
        'Activity chores linked to it start counting from zero; one the play already completed stays done (use uncomplete_chore to undo that). Returns their linked chores due that day.',
      inputSchema: {
        activity: z.string().describe('The activity, by name or id.'),
        member: z.string().describe('Whose time, by name or id.'),
        date: z.string().optional().describe('YYYY-MM-DD. Default: today.'),
      },
    },
    async ({ activity, member, date }) => {
      let plugin: { id: string; name: string };
      let memberId: string;
      try {
        plugin = await findPlugin(app, env, auth, activity);
        memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const day = date ?? await todayInHousehold(env);
      const res = await call(app, env, auth, 'DELETE', `/api/plugins/${encodeURIComponent(plugin.id)}/playtime?member=${encodeURIComponent(memberId)}&date=${encodeURIComponent(day)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to reset the time');
      const chores = res.json as { title: string; completed: boolean }[];
      const kept = chores.filter((c) => c.completed).map((c) => c.title);
      return okResult(`Reset ${member}'s ${plugin.name} time for ${day}.${kept.length ? ` Still done: ${kept.join(', ')} (uncomplete_chore undoes that).` : ''}`, { chores });
    },
  );

  tool(
    'get_activity_data',
    {
      title: 'Get activity data',
      description: "What an activity (plugin) saved for one person, as { key: value }: progress, scores, lists. The format is the activity's own. Omit member for the family's shared data. Read-only.",
      inputSchema: {
        activity: z.string().describe('The activity, by name or id.'),
        member: z.string().optional().describe('Whose data, by name or id; omit for shared.'),
      },
    },
    async ({ activity, member }) => {
      let pluginId: string;
      let memberId = '';
      try {
        pluginId = await resolvePlugin(app, env, auth, activity);
        if (member) memberId = await resolveMember(app, env, auth, member);
      } catch (err) {
        return errorResult(null, err instanceof Error ? err.message : 'lookup failed');
      }
      const res = await call(app, env, auth, 'GET', `/api/plugins/${encodeURIComponent(pluginId)}/data?member=${encodeURIComponent(memberId)}`);
      if (res.status >= 400) return errorResult(res.json, 'failed to read activity data');
      return okResult(`Saved data for ${member ?? 'the family'}.`, { data: res.json as Record<string, unknown> });
    },
  );
}

// Mounted as `app.all('/mcp', ...)` in app.ts, passing the app itself so tools can call back
// into it. Auth: same bearer keys as REST, checked once up front (401 + WWW-Authenticate if
// missing/invalid) via the same resolveKey() requireAuth uses - scope enforcement itself still
// happens per-tool-call via the forwarded Authorization header hitting the real REST route.
export async function handleMcp(c: Context<{ Bindings: Env }>, app: App): Promise<Response> {
  const resolved = await resolveKey(c);
  const auth = c.req.header('Authorization') ?? '';
  if (!resolved || !auth) {
    // resource_metadata is how an OAuth-capable MCP client discovers where to
    // sign in (MCP authorization spec / RFC 9728). Header-based API keys keep working as before.
    const base = ((await effectivePublicUrl(c.env, c.env.DB)).value || new URL(c.req.url).origin).replace(/\/$/, '');
    return c.body(JSON.stringify({ error: 'unauthorized' }), 401, {
      'Content-Type': 'application/json',
      'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
    });
  }
  // No standalone SSE stream: a stateless server never sends on it, and a client holding one open
  // keeps a hosted family's Durable Object awake (billed) around the clock. The spec's answer for
  // "no stream here" is 405, which clients handle by just POSTing.
  if (c.req.method === 'GET') return c.body(null, 405, { Allow: 'POST, DELETE' });

  // Icon + website let clients show Kinwall's own icon instead of a letter placeholder.
  const origin = new URL(c.req.url).origin;
  const server = new McpServer({
    name: 'kinwall',
    title: 'Kinwall',
    version: VERSION,
    websiteUrl: origin,
    icons: [
      { src: `${origin}/icon-512.png`, mimeType: 'image/png', sizes: ['512x512'] },
      { src: `${origin}/icon-192.png`, mimeType: 'image/png', sizes: ['192x192'] },
      { src: `${origin}/icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] },
    ],
  });
  // Building every tool (~200, each with its zod schemas) costs more CPU than a Cloudflare Free
  // plan allows a whole request, so the definitions are built once per app and a request registers
  // only what it needs: the tool it calls, or any one tool so the server still offers tools. The
  // tools/list result is kept too, since no tool depends on the caller or settings.
  const defs = toolDefs(app);
  const rpc = await peekRpc(c.req.raw);
  const listing = rpc?.method === 'tools/list';
  const names = !rpc || (listing && !cachedToolsJson) ? [...defs.tools.keys()]
    : rpc.method === 'tools/call' && typeof rpc.tool === 'string' && defs.tools.has(rpc.tool) ? [rpc.tool]
    : [defs.tools.keys().next().value!];
  for (const name of names) defs.tools.get(name)!(server);
  toolsRegistered += names.length;
  for (const prompt of defs.prompts) prompt(server);
  // enableJsonResponse: plain JSON responses (no SSE stream) - simplest thing that works for a
  // stateless, request/response tool server; a client is free to ask for SSE and still gets it
  // for server-initiated messages mid-request, this only affects the final response framing.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await caller.run({ env: c.env, auth }, () => transport.handleRequest(c.req.raw));
  if (!res.headers.get('Content-Type')?.includes('application/json')) return res;
  const body = await res.text();
  const msg = listing ? JSON.parse(body) : undefined;
  if (!msg?.result?.tools) return new Response(body.includes('"outputSchema"') ? JSON.stringify(looseToolList(JSON.parse(body))) : body, res);
  if (names.length === defs.tools.size) cachedToolsJson = JSON.stringify(looseToolList(msg).result.tools);
  // Spliced in as text: re-serializing ~850 KB of schemas costs CPU of its own.
  const { result, ...envelope } = msg;
  return new Response(`${JSON.stringify(envelope).slice(0, -1)},"result":${JSON.stringify({ ...result, tools: [] }).replace('"tools":[]', () => `"tools":${cachedToolsJson}`)}}`, res);
}

// The tools/list result, built on the first list and kept: no tool depends on the caller or settings.
let cachedToolsJson: string | undefined;

// Each definition registers itself on a request's server with the arguments registerTools gave it.
type Register = (server: McpServer) => void;
type ToolDefs = { tools: Map<string, Register>; prompts: Register[] };
const defsByApp = new WeakMap<App, ToolDefs>();
let toolsRegistered = 0;
/** How many tools /mcp has registered since the process started: tests check a call registers only what it needs. */
export const mcpToolsRegistered = () => toolsRegistered;

/** Every tool and prompt, built once per app with stand-ins for the caller (see `caller`). */
function toolDefs(app: App): ToolDefs {
  let defs = defsByApp.get(app);
  if (!defs) {
    const built: ToolDefs = { tools: new Map(), prompts: [] };
    const later = (method: 'registerTool' | 'registerPrompt', args: unknown[]): Register => server => void Reflect.apply(server[method], server, args);
    const recorder = {
      registerTool: (...args: unknown[]) => void built.tools.set(args[0] as string, later('registerTool', args)),
      registerPrompt: (...args: unknown[]) => void built.prompts.push(later('registerPrompt', args)),
    } as unknown as McpServer;
    registerTools(recorder, app, callerEnv, CALLER_AUTH);
    defsByApp.set(app, defs = built);
  }
  return defs;
}

/** The JSON-RPC method (and tool name, for a call) of a single-message POST; undefined otherwise. */
async function peekRpc(req: Request): Promise<{ method: unknown; tool: unknown } | undefined> {
  if (req.method !== 'POST') return undefined;
  try {
    const msg = await req.clone().json() as { method?: unknown; params?: { name?: unknown } };
    if (!msg || Array.isArray(msg) || typeof msg !== 'object') return undefined;
    return { method: msg.method, tool: msg.params?.name };
  } catch {
    return undefined;
  }
}

// The SDK publishes output schemas with additionalProperties: false, so a client that cached
// tools/list (OpenClaw does) rejects every result once a field is added. Dropping it makes new
// fields safe for older copies; the server still validates results against the full schema.
function looseToolList(msg: any): any {
  if (Array.isArray(msg)) return msg.map(looseToolList);
  for (const t of msg?.result?.tools ?? []) if (t.outputSchema) t.outputSchema = JSON.parse(JSON.stringify(t.outputSchema, (k, v) => (k === 'additionalProperties' && v === false ? undefined : v)));
  return msg;
}
